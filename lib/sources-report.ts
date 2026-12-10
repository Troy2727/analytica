// The Sources tab's table: visits grouped by where they came from, with how
// engaged each group was. Visits link to their page views, time on page,
// browser events and goals through client_session_id.

import { pathOf } from "@/lib/analytics";
import type { BrowserEvent } from "@/lib/browser-events";
import { patternMatcher } from "@/lib/goals";
import type { Engagement, PageView, Visit } from "@/types";

export type SourceDimension = "type" | "source_medium" | "medium" | "source" | "campaign" | "referrer";

export const SOURCE_DIMENSIONS: { value: SourceDimension; label: string }[] = [
  { value: "type", label: "Traffic type" },
  { value: "source_medium", label: "Source / medium" },
  { value: "medium", label: "Medium" },
  { value: "source", label: "Source" },
  { value: "campaign", label: "Campaign" },
  { value: "referrer", label: "Referring site" },
];

export const NONE = "(none)";
export const NOT_SET = "(not set)";

/** A visit's value for a dimension, as the table's first column shows it. */
export function dimensionValue(visit: Visit, dimension: SourceDimension): string {
  const source = visit.source || "direct";
  switch (dimension) {
    case "type":
      return visit.traffic_type || NOT_SET;
    case "source":
      return source;
    case "medium":
      return visit.medium || NONE;
    case "source_medium":
      return `${source} / ${visit.medium || NONE}`;
    case "campaign":
      return visit.campaign || NONE;
    case "referrer":
      return visit.referrer || NONE;
  }
}

export interface SourceRow {
  key: string;
  visits: number;
  engaged: number;
  engagedRate: number | null; // percent
  avgTimeS: number | null;
  viewsPerVisit: number | null;
  eventsPerVisit: number | null;
  goalVisits: number;
  goalRate: number | null; // percent
}

/** An engaged visit: 10 s or more on the site, 2+ pages, or a goal reached. */
export const ENGAGED_MS = 10_000;

interface SessionFacts {
  views: number;
  engagedMs: number;
  events: number;
  goal: boolean;
}

export function sessionFacts(
  pageViews: PageView[],
  engagement: Engagement[],
  browserEvents: BrowserEvent[],
  goalPatterns: string[]
): Map<string, SessionFacts> {
  const facts = new Map<string, SessionFacts>();
  const of = (id: string) => {
    let f = facts.get(id);
    if (!f) facts.set(id, (f = { views: 0, engagedMs: 0, events: 0, goal: false }));
    return f;
  };
  const goals = goalPatterns.map(patternMatcher);
  for (const view of pageViews) {
    if (!view.client_session_id) continue;
    const f = of(view.client_session_id);
    f.views += 1;
    if (!f.goal && goals.length) {
      const path = `/${pathOf(view.page)}`;
      f.goal = goals.some((matches) => matches(path));
    }
  }
  for (const row of engagement) if (row.client_session_id) of(row.client_session_id).engagedMs += row.engaged_ms;
  for (const event of browserEvents) if (event.client_session_id) of(event.client_session_id).events += 1;
  return facts;
}

const ratio = (part: number, whole: number) => (whole ? part / whole : null);

/** A group's sums: what sources_report (migration 041) returns per key. */
export interface SourceSums {
  key: string;
  visits: number;
  engaged: number;
  goalVisits: number;
  ms: number;
  views: number;
  events: number;
}

export function summarize(key: string, visits: Pick<Visit, "client_session_id">[], facts: Map<string, SessionFacts>): SourceRow {
  let engaged = 0;
  let goalVisits = 0;
  let ms = 0;
  let views = 0;
  let events = 0;
  for (const visit of visits) {
    const f = visit.client_session_id ? facts.get(visit.client_session_id) : undefined;
    if (!f) continue;
    ms += f.engagedMs;
    views += f.views;
    events += f.events;
    if (f.goal) goalVisits += 1;
    if (f.engagedMs >= ENGAGED_MS || f.views >= 2 || f.goal) engaged += 1;
  }
  return fromSums({ key, visits: visits.length, engaged, goalVisits, ms, views, events });
}

/** A table row from a group's sums. */
export function fromSums({ key, visits: n, engaged, goalVisits, ms, views, events }: SourceSums): SourceRow {
  const rate = (part: number) => (n ? (part / n) * 100 : null);
  return {
    key,
    visits: n,
    engaged,
    engagedRate: rate(engaged),
    avgTimeS: n ? ms / n / 1000 : null,
    viewsPerVisit: ratio(views, n),
    eventsPerVisit: ratio(events, n),
    goalVisits,
    goalRate: rate(goalVisits),
  };
}

/** One row per dimension value, most visits first, plus the totals row. */
export function sourcesReport(
  { visits, pageViews, engagement, browserEvents }: { visits: Visit[]; pageViews: PageView[]; engagement: Engagement[]; browserEvents: BrowserEvent[] },
  dimension: SourceDimension,
  goalPatterns: string[]
): { rows: SourceRow[]; total: SourceRow } {
  const facts = sessionFacts(pageViews, engagement, browserEvents, goalPatterns);
  const groups = new Map<string, Visit[]>();
  for (const visit of visits) {
    const key = dimensionValue(visit, dimension);
    const group = groups.get(key);
    if (group) group.push(visit);
    else groups.set(key, [visit]);
  }
  const rows = [...groups].map(([key, group]) => summarize(key, group, facts));
  rows.sort(byVisits);
  return { rows, total: summarize("Total", visits, facts) };
}

const byVisits = (a: SourceRow, b: SourceRow) => b.visits - a.visits || a.key.localeCompare(b.key);

/** The same table from the database's sums per key: rows in the same order, and the totals row. */
export function sourcesFromSums(sums: SourceSums[]): { rows: SourceRow[]; total: SourceRow } {
  const add = (field: Exclude<keyof SourceSums, "key">) => sums.reduce((sum, s) => sum + s[field], 0);
  const total = fromSums({
    key: "Total",
    visits: add("visits"),
    engaged: add("engaged"),
    goalVisits: add("goalVisits"),
    ms: add("ms"),
    views: add("views"),
    events: add("events"),
  });
  return { rows: sums.map(fromSums).sort(byVisits), total };
}
