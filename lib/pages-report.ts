// The Pages tab's table: every page, the pages visits started on (entry pages)
// and the pages they ended on (exit pages). A visit's page views are linked by
// client_session_id; the first in time is its entry, the last its exit.

import { pathOf } from "@/lib/analytics";
import type { BrowserEvent } from "@/lib/browser-events";
import { sessionFacts, type SourceRow, summarize } from "@/lib/sources-report";
import type { Engagement, PageView } from "@/types";

export type PageShow = "all" | "entry" | "exit";

export const PAGE_SHOWS: { value: PageShow; label: string }[] = [
  { value: "all", label: "All pages" },
  { value: "entry", label: "Entry pages" },
  { value: "exit", label: "Exit pages" },
];

/** A row's key: the page's path with its slash ("/", "/pricing"). */
export const pageKey = (view: Pick<PageView, "page">) => `/${pathOf(view.page)}`;

export interface PageRow {
  key: string;
  views: number;
  visits: number;
  avgTimeS: number | null; // time on this page per view
  entries: number;
  exits: number;
  exitRate: number | null; // percent of this page's views that ended a visit
}

export type EntryRow = SourceRow;

/** Each visit's page views in time order; views without a visit are left out. */
export function viewsByVisit(pageViews: PageView[]): Map<string, PageView[]> {
  const visits = new Map<string, PageView[]>();
  for (const view of pageViews) {
    if (!view.client_session_id) continue;
    const list = visits.get(view.client_session_id);
    if (list) list.push(view);
    else visits.set(view.client_session_id, [view]);
  }
  for (const list of visits.values()) list.sort((a, b) => a.created_at.localeCompare(b.created_at) || String(a.id).localeCompare(String(b.id)));
  return visits;
}

/** The first (entry) and last (exit) page view of every visit. */
export function entriesAndExits(pageViews: PageView[]): { entries: PageView[]; exits: PageView[] } {
  const entries: PageView[] = [];
  const exits: PageView[] = [];
  for (const list of viewsByVisit(pageViews).values()) {
    entries.push(list[0]);
    exits.push(list[list.length - 1]);
  }
  return { entries, exits };
}

const byCount = <R extends { key: string }>(count: (r: R) => number) => (a: R, b: R) => count(b) - count(a) || a.key.localeCompare(b.key);

function tallyKeys(views: PageView[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const view of views) counts.set(pageKey(view), (counts.get(pageKey(view)) ?? 0) + 1);
  return counts;
}

/** All pages: views, visits that saw the page, time on page, entries, exits and exit rate. */
export function allPagesReport(pageViews: PageView[], engagement: Engagement[]): { rows: PageRow[]; total: PageRow } {
  const { entries, exits } = entriesAndExits(pageViews);
  const entryCounts = tallyKeys(entries);
  const exitCounts = tallyKeys(exits);
  const views = tallyKeys(pageViews);
  const sessions = new Map<string, Set<string>>();
  for (const view of pageViews) {
    if (!view.client_session_id) continue;
    const key = pageKey(view);
    const set = sessions.get(key);
    if (set) set.add(view.client_session_id);
    else sessions.set(key, new Set([view.client_session_id]));
  }
  const ms = new Map<string, number>();
  for (const row of engagement) ms.set(pageKey(row), (ms.get(pageKey(row)) ?? 0) + row.engaged_ms);

  const row = (key: string, viewCount: number, visits: number, engagedMs: number, entryCount: number, exitCount: number): PageRow => ({
    key,
    views: viewCount,
    visits,
    avgTimeS: viewCount ? engagedMs / viewCount / 1000 : null,
    entries: entryCount,
    exits: exitCount,
    exitRate: viewCount ? (exitCount / viewCount) * 100 : null,
  });
  const rows = [...views].map(([key, n]) => row(key, n, sessions.get(key)?.size ?? 0, ms.get(key) ?? 0, entryCounts.get(key) ?? 0, exitCounts.get(key) ?? 0));
  rows.sort(byCount((r) => r.views));
  const allSessions = new Set(pageViews.flatMap((v) => (v.client_session_id ? [v.client_session_id] : [])));
  const allMs = engagement.reduce((sum, r) => sum + r.engaged_ms, 0);
  return { rows, total: row("Total", pageViews.length, allSessions.size, allMs, entries.length, exits.length) };
}

/** Entry pages: visits grouped by the page they started on, with the Sources tab's engagement columns. */
export function entryPagesReport(
  pageViews: PageView[],
  engagement: Engagement[],
  browserEvents: BrowserEvent[],
  goalPatterns: string[]
): { rows: EntryRow[]; total: EntryRow } {
  const facts = sessionFacts(pageViews, engagement, browserEvents, goalPatterns);
  const groups = new Map<string, PageView[]>();
  const { entries } = entriesAndExits(pageViews);
  for (const view of entries) {
    const key = pageKey(view);
    const group = groups.get(key);
    if (group) group.push(view);
    else groups.set(key, [view]);
  }
  const rows = [...groups].map(([key, group]) => summarize(key, group, facts));
  rows.sort(byCount((r) => r.visits));
  return { rows, total: summarize("Total", entries, facts) };
}

/** Exit pages: how many visits ended on each page, out of its views. */
export function exitPagesReport(pageViews: PageView[]): { rows: PageRow[]; total: PageRow } {
  const { rows, total } = allPagesReport(pageViews, []);
  return { rows: rows.filter((r) => r.exits > 0).sort(byCount((r) => r.exits)), total };
}

/** Page views that can't be linked to a visit, so they count in All pages only. */
export const unlinkedViews = (pageViews: PageView[]) => pageViews.filter((v) => !v.client_session_id).length;
