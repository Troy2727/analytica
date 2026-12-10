// The General tab's numbers for one period: totals, chart buckets, breakdowns,
// per-page stats and top links. The owner view reads them from site_overview
// (migration 040, getOverview in lib/queries.ts), which computes them in the
// database; shared links, and databases without that function, compute them
// here from the raw rows.
// e2e/site-overview.spec.ts checks that both give the same result.

import { buildSessions, pageSessionStats, type PageSessionStats, tally, topLinks, topPages, topSources, UNKNOWN } from "@/lib/analytics";
import { type Bucket, buildBuckets } from "@/lib/buckets";
import { applyFilters, cityKey, type Filter, inSessionsOf } from "@/lib/filters";
import { NOT_SET } from "@/lib/sources-report";
import type { Engagement, LinkEvent, PageView, Tally, Visit } from "@/types";

export type OverviewList = "page" | "country" | "city" | "os" | "device" | "browser" | "screen" | "language" | "source" | "type";

export interface Overview {
  pageViews: number;
  visits: number;
  /** Sessions built from page views, and the raw sums their bounce rate and duration come from. */
  sessions: number;
  bounces: number;
  seconds: number;
  buckets: Bucket[];
  /** Each breakdown, most first. City labels are "city|region|country". */
  lists: Record<OverviewList, Tally[]>;
  pageStats: Map<string, PageSessionStats>;
  links: { outbound: Tally[]; download: Tally[] };
}

export interface OverviewRows {
  pageViews: PageView[];
  visits: Visit[];
  engagement?: Engagement[];
  linkEvents?: LinkEvent[];
}

/** The overview of rows already read, with `filters` applied as the dashboard applies them. */
export function overviewFromRows(rows: OverviewRows, filters: Filter[], hourly: boolean): Overview {
  const { pageViews, visits } = applyFilters(rows.pageViews, rows.visits, filters);
  const engagement = filters.length ? inSessionsOf(rows.engagement ?? [], pageViews) : (rows.engagement ?? []);
  const links = filters.length ? inSessionsOf(rows.linkEvents ?? [], pageViews) : (rows.linkEvents ?? []);
  const sessions = buildSessions(pageViews);
  const time = (view: PageView) => new Date(view.created_at).getTime();
  return {
    pageViews: pageViews.length,
    visits: visits.length,
    sessions: sessions.length,
    bounces: sessions.filter((session) => session.length === 1).length,
    seconds: sessions.reduce((sum, session) => sum + (time(session[session.length - 1]) - time(session[0])) / 1000, 0),
    buckets: buildBuckets(pageViews, visits, hourly),
    lists: {
      page: topPages(pageViews),
      country: tally(pageViews, (v) => v.country || UNKNOWN),
      city: tally(pageViews, cityKey),
      os: tally(pageViews, (v) => v.operating_system || UNKNOWN),
      device: tally(pageViews, (v) => v.device_type || UNKNOWN),
      browser: tally(pageViews, (v) => v.browser_name || UNKNOWN),
      screen: tally(pageViews, (v) => v.screen_size || UNKNOWN),
      language: tally(pageViews, (v) => v.language || UNKNOWN),
      source: topSources(visits),
      type: tally(visits, (v) => v.traffic_type || NOT_SET),
    },
    pageStats: pageSessionStats(pageViews, engagement),
    links: { outbound: topLinks(links, "outbound"), download: topLinks(links, "download") },
  };
}
