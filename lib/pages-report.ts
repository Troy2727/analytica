// The Pages tab's table: every page, the pages visits started on (entry pages)
// and the pages they ended on (exit pages). A visit's page views are linked by
// client_session_id; the first in time is its entry, the last its exit.

import { pathOf } from "@/lib/analytics";
import type { BrowserEvent } from "@/lib/browser-events";
import { sessionFacts, type SourceRow, type SourceSums, sourcesFromSums, summarize } from "@/lib/sources-report";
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

  const rows = [...views].map(([key, n]) =>
    pageRow({ key, views: n, visits: sessions.get(key)?.size ?? 0, ms: ms.get(key) ?? 0, entries: entryCounts.get(key) ?? 0, exits: exitCounts.get(key) ?? 0 })
  );
  rows.sort(byCount((r) => r.views));
  const allSessions = new Set(pageViews.flatMap((v) => (v.client_session_id ? [v.client_session_id] : [])));
  const allMs = engagement.reduce((sum, r) => sum + r.engaged_ms, 0);
  return { rows, total: pageRow({ key: "Total", views: pageViews.length, visits: allSessions.size, ms: allMs, entries: entries.length, exits: exits.length }) };
}

/** A page's counts: what pages_report (migration 042) returns per page for All pages. */
export interface PageSums {
  key: string;
  views: number;
  visits: number;
  ms: number;
  entries: number;
  exits: number;
}

/** A table row from a page's counts. */
function pageRow({ key, views, visits, ms, entries, exits }: PageSums): PageRow {
  return {
    key,
    views,
    visits,
    avgTimeS: views ? ms / views / 1000 : null,
    entries,
    exits,
    exitRate: views ? (exits / views) * 100 : null,
  };
}

/** The three tables from the database's counts, in the same order as from rows. */
export function pagesFromSums(all: PageSums[], total: Omit<PageSums, "key">, entry: SourceSums[]) {
  const allRows = all.map(pageRow).sort(byCount((r) => r.views));
  // Exit pages are counted without time on page, as exitPagesReport does.
  const exitRows = all.filter((p) => p.exits > 0).map((p) => pageRow({ ...p, ms: 0 })).sort(byCount((r) => r.exits));
  const entryTable = sourcesFromSums(entry);
  return {
    all: { rows: allRows, total: pageRow({ key: "Total", ...total }) },
    entry: { rows: entryTable.rows.sort(byCount((r) => r.visits)), total: entryTable.total },
    exit: { rows: exitRows, total: pageRow({ key: "Total", ...total, ms: 0 }) },
  };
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
