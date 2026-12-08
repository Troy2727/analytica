// The Events tab's report on events sent from the browser: counts per event
// name, and for one event its details (properties), countries and pages.

import { pathOf, UNKNOWN } from "@/lib/analytics";
import type { BrowserEvent } from "@/lib/browser-events";
import type { PageView } from "@/types";

export interface EventRow {
  name: string;
  count: number;
  visits: number; // distinct visits (sessions) that sent it; events without a session count once each
  perVisit: number | null;
}

const visitsOf = (events: BrowserEvent[]) => {
  const ids = new Set<string>();
  let loose = 0;
  for (const e of events) {
    if (e.client_session_id) ids.add(e.client_session_id);
    else loose += 1;
  }
  return ids.size + loose;
};

function row(name: string, events: BrowserEvent[]): EventRow {
  const visits = visitsOf(events);
  return { name, count: events.length, visits, perVisit: visits ? events.length / visits : null };
}

/** One row per event name, most sent first, plus the totals row. */
export function eventsReport(events: BrowserEvent[]): { rows: EventRow[]; total: EventRow } {
  const groups = new Map<string, BrowserEvent[]>();
  for (const e of events) {
    const group = groups.get(e.name);
    if (group) group.push(e);
    else groups.set(e.name, [e]);
  }
  const rows = [...groups].map(([name, group]) => row(name, group));
  rows.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { rows, total: row("Total", events) };
}

export interface CountRow {
  key: string;
  count: number;
  share: number; // percent of the event's count
}

function counted(keys: string[]): CountRow[] {
  const counts = new Map<string, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  const total = keys.length;
  return [...counts]
    .map(([key, count]) => ({ key, count, share: total ? (count / total) * 100 : 0 }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/** Property names any of these events carries, most common first. */
export function detailNames(events: BrowserEvent[]): string[] {
  return counted(events.flatMap((e) => Object.keys(e.props ?? {}))).map((r) => r.key);
}

export const NO_VALUE = "(not set)";

/** How often each value of one property was sent; events without it show as "(not set)". */
export const detailValues = (events: BrowserEvent[], detail: string): CountRow[] =>
  counted(events.map((e) => (e.props && detail in e.props ? String(e.props[detail]) : NO_VALUE)));

/** Events per page path. */
export const eventPages = (events: BrowserEvent[]): CountRow[] => counted(events.map((e) => `/${pathOf(e.page)}`));

/** Events per visitor country, from the page views of the same visit. */
export function eventCountries(events: BrowserEvent[], pageViews: PageView[]): CountRow[] {
  const country = new Map<string, string>();
  for (const v of pageViews) if (v.client_session_id && v.country && !country.has(v.client_session_id)) country.set(v.client_session_id, v.country);
  return counted(events.map((e) => (e.client_session_id && country.get(e.client_session_id)) || UNKNOWN));
}
