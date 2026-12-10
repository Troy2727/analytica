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

const row = (name: string, events: BrowserEvent[]): EventRow => eventRow(name, events.length, visitsOf(events));

/** An EventRow from its counts, as events_report (migration 044) returns them. */
export const eventRow = (name: string, count: number, visits: number): EventRow => ({ name, count, visits, perVisit: visits ? count / visits : null });

const byCount = (a: EventRow, b: EventRow) => b.count - a.count || a.name.localeCompare(b.name);

/** One row per event name, most sent first, plus the totals row. */
export function eventsReport(events: BrowserEvent[]): { rows: EventRow[]; total: EventRow } {
  const groups = new Map<string, BrowserEvent[]>();
  for (const e of events) {
    const group = groups.get(e.name);
    if (group) group.push(e);
    else groups.set(e.name, [e]);
  }
  const rows = [...groups].map(([name, group]) => row(name, group));
  rows.sort(byCount);
  return { rows, total: row("Total", events) };
}

/** eventsReport from events_report's counts. */
export function eventsFromSums(
  sums: { name: string; count: number; visits: number }[],
  total: { count: number; visits: number }
): { rows: EventRow[]; total: EventRow } {
  return { rows: sums.map((s) => eventRow(s.name, s.count, s.visits)).sort(byCount), total: eventRow("Total", total.count, total.visits) };
}

export interface CountRow {
  key: string;
  count: number;
  share: number; // percent of the event's count
}

export interface KeyCount {
  key: string;
  count: number;
}

function counted(keys: string[]): CountRow[] {
  const counts = new Map<string, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  return countRows([...counts].map(([key, count]) => ({ key, count })));
}

/** Counted keys with their share of all of them, most first, as event_detail (migration 044) returns them. */
export function countRows(counts: KeyCount[]): CountRow[] {
  const total = counts.reduce((sum, c) => sum + c.count, 0);
  return counts
    .map(({ key, count }) => ({ key, count, share: total ? (count / total) * 100 : 0 }))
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

/** detailValues from event_detail's counts of one property's values over `events` events. */
export function detailValuesFromCounts(values: KeyCount[], events: number): CountRow[] {
  const counts = new Map(values.map((v) => [v.key, v.count]));
  const unset = events - values.reduce((sum, v) => sum + v.count, 0);
  if (unset > 0) counts.set(NO_VALUE, (counts.get(NO_VALUE) ?? 0) + unset);
  return countRows([...counts].map(([key, count]) => ({ key, count })));
}

/** Events per page path. */
export const eventPages = (events: BrowserEvent[]): CountRow[] => counted(events.map((e) => `/${pathOf(e.page)}`));

/** Events per visitor country, from the page views of the same visit. */
export function eventCountries(events: BrowserEvent[], pageViews: PageView[]): CountRow[] {
  const country = new Map<string, string>();
  for (const v of pageViews) if (v.client_session_id && v.country && !country.has(v.client_session_id)) country.set(v.client_session_id, v.country);
  return counted(events.map((e) => (e.client_session_id && country.get(e.client_session_id)) || UNKNOWN));
}
