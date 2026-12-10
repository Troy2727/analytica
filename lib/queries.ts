// Browser-side reads. They run with the signed-in user's session, so RLS
// only returns rows for websites that user owns.

import { allRows } from "@/lib/all-rows";
import { supabase } from "@/lib/supabase";
import { isHourly, timeframeStart, timeframeUntil } from "@/lib/timeframe";
import type { CountryRow, HeatRow } from "@/lib/audience";
import type { ImportedSummary } from "@/lib/imported";
import type { Marker } from "@/lib/markers";
import type { Filter } from "@/lib/filters";
import type { Overview, OverviewList } from "@/lib/overview";
import type { BrowserEvent } from "@/lib/browser-events";
import type { KeyCount } from "@/lib/events-report";
import type { ErrorsReport } from "@/lib/js-errors";
import type { VitalsReport } from "@/lib/web-vitals";
import type { CountedBucket } from "@/lib/report-series";
import type { SourceDimension, SourceSums } from "@/lib/sources-report";
import type { PageShow, PageSums } from "@/lib/pages-report";
import type { CustomEvent, Engagement, JsError, LinkEvent, PageView, Tally, Visit, WebVital, Website } from "@/types";

/** The period's raw rows, for the tabs that list or regroup them. */
export interface SiteRows {
  pageViews: PageView[];
  visits: Visit[];
  events: CustomEvent[];
  /** window.your_tracking events in the timeframe (empty before migration 032). */
  browserEvents: BrowserEvent[];
  engagement: Engagement[];
  linkEvents: LinkEvent[];
  webVitals: WebVital[];
  jsErrors: JsError[];
}

/** One of the raw-row tables; a tab reads only the ones it uses. */
export type RowTable = keyof SiteRows;
export const ALL_ROW_TABLES: readonly RowTable[] = ["pageViews", "visits", "events", "browserEvents", "engagement", "linkEvents", "webVitals", "jsErrors"];

/** `base` with the `tables` of `add` put in. */
export function mergeRows(base: SiteRows, add: SiteRows, tables: readonly RowTable[]): SiteRows {
  const merged = { ...base };
  for (const table of tables) (merged as Record<RowTable, unknown[]>)[table] = add[table];
  return merged;
}

export interface SiteData {
  /** The General tab's numbers without filters; null before migration 040, when `rows` load with the period. */
  overview: Overview | null;
  /** Page views and visits of the last 24 hours (with `overview`; otherwise counted from `rows`). */
  recent: { pageViews: number; visits: number } | null;
  /** Read only when a tab needs them (or without `overview`); tables not in `rowTables` are empty. */
  rows: SiteRows | null;
  /** The tables `rows` holds. */
  rowTables: readonly RowTable[];
  /** Finished Google Analytics imports in the timeframe (null before migration 023). */
  imported: ImportedSummary | null;
  markers: Marker[];
  asOf: number; // the moment the timeframe was measured back from
}

/**
 * One domain's period: the General tab's numbers, imported history and markers, plus the raw
 * rows of `tables`, or of every table before migration 040 (the numbers are then computed from them).
 */
export async function getSiteData(domain: string, timeframe: string, asOf: number, tables: readonly RowTable[]): Promise<SiteData> {
  // [start, until), null for an open side.
  const start = timeframeStart(timeframe, asOf)?.getTime() ?? null;
  const until = timeframeUntil(timeframe);
  let markers = supabase.from("markers").select("id, at, label, kind, source, link").eq("domain", domain).order("at");
  if (start !== null) markers = markers.gte("at", new Date(start).toISOString());
  if (until !== null) markers = markers.lt("at", new Date(until).toISOString());
  const [overview, rows, imported, m] = await Promise.all([
    getOverview(domain, start, until, [], isHourly(timeframe)),
    tables.length ? getSiteRows(domain, timeframe, asOf, tables) : null,
    getImportedSummary(domain, start, until),
    markers.returns<Marker[]>(),
  ]);
  if (m.error) console.error("Markers query failed:", m.error.message); // before migration 022
  // Without the overview the General tab computes from rows, so the tables not read yet load too.
  const rest = overview ? [] : ALL_ROW_TABLES.filter((table) => !tables.includes(table));
  const extra = rest.length ? await getSiteRows(domain, timeframe, asOf, rest) : null;
  return {
    overview,
    recent: overview ? await countRecent(domain, start, until) : null,
    rows: extra ? mergeRows(rows ?? extra, extra, rest) : rows,
    rowTables: overview ? tables : ALL_ROW_TABLES,
    imported,
    markers: m.data ?? [],
    asOf,
  };
}

/**
 * Page views, visits and the other raw rows within the timeframe, plus every custom event, for one domain.
 * Only `tables` are read; the others come back empty. With `sessionIds`, only those sessions' rows.
 */
export async function getSiteRows(
  domain: string,
  timeframe: string,
  asOf: number,
  tables: readonly RowTable[] = ALL_ROW_TABLES,
  sessionIds?: readonly string[]
): Promise<SiteRows> {
  const since = timeframeStart(timeframe, asOf)?.toISOString();
  // Calendar ranges that end before now (Yesterday, a custom range) also get an upper bound.
  const untilMs = timeframeUntil(timeframe);
  const until = untilMs === null ? undefined : new Date(untilMs).toISOString();
  // Applies the period's bounds to a query on a timestamp column.
  const bounded = <Q extends { gte: (c: string, v: string) => Q; lt: (c: string, v: string) => Q; in: (c: string, v: readonly string[]) => Q }>(
    q: Q,
    column = "created_at"
  ): Q => {
    const from = since ? q.gte(column, since) : q;
    const to = until ? from.lt(column, until) : from;
    return sessionIds ? to.in("client_session_id", sessionIds) : to;
  };
  const views = () => {
    const q = supabase.from("page_views").select("*").eq("domain", domain).order("id");
    return bounded(q).returns<PageView[]>();
  };
  const visits = () => {
    const q = supabase.from("visits").select("*").eq("website_id", domain).order("session_id");
    return bounded(q).returns<Visit[]>();
  };
  const engagement = () => {
    const q = supabase.from("page_engagement").select("*").eq("domain", domain).order("id");
    return bounded(q).returns<Engagement[]>();
  };
  const links = () => {
    const q = supabase.from("link_events").select("*").eq("domain", domain).order("created_at", { ascending: false }).order("id");
    return bounded(q).returns<LinkEvent[]>();
  };
  const vitals = () => {
    const q = supabase.from("web_vitals").select("*").eq("domain", domain).order("id");
    return bounded(q).returns<WebVital[]>();
  };
  const errors = () => {
    const q = supabase.from("js_errors").select("*").eq("domain", domain).order("created_at", { ascending: false }).order("id");
    return bounded(q).returns<JsError[]>();
  };
  const browserEvents = () => {
    const q = supabase.from("browser_events").select("*").eq("domain", domain).order("created_at").order("id");
    return bounded(q).returns<BrowserEvent[]>();
  };
  const events = () =>
    supabase
      .from("events")
      .select("*")
      .eq("website_id", domain)
      .order("created_at", { ascending: false })
      .order("id")
      .returns<CustomEvent[]>();

  const skipped = { data: [], error: null };
  const read = async <T,>(table: RowTable, query: Parameters<typeof allRows<T>>[0]): Promise<{ data: T[]; error: { message: string } | null }> =>
    tables.includes(table) ? allRows(query) : skipped;
  const [v, s, e, g, l, w, j, b] = await Promise.all([
    read("pageViews", views),
    read("visits", visits),
    read("events", events),
    read("engagement", engagement),
    read("linkEvents", links),
    read("webVitals", vitals),
    read("jsErrors", errors),
    read("browserEvents", browserEvents),
  ]);
  const error = v.error ?? s.error ?? e.error;
  if (error) throw new Error(error.message);
  // Engagement and link events are extra detail: without them (e.g. before
  // migrations 007/010) the dashboard still works.
  if (g.error) console.error("Engagement query failed:", g.error.message);
  if (l.error) console.error("Link events query failed:", l.error.message);
  if (w.error) console.error("Web vitals query failed:", w.error.message); // before migration 013
  if (j.error) console.error("JavaScript errors query failed:", j.error.message); // before migration 014
  if (b.error) console.error("Browser events query failed:", b.error.message); // before migration 032

  return {
    pageViews: v.data ?? [],
    visits: s.data ?? [],
    events: e.data ?? [],
    browserEvents: b.data ?? [],
    engagement: g.data ?? [],
    linkEvents: l.data ?? [],
    webVitals: w.data ?? [],
    jsErrors: j.data ?? [],
  };
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Finished imports summed over [since, until) by day (null bounds are open).
 * Null on error, e.g. before migration 023, so the dashboard still works.
 */
export async function getImportedSummary(domain: string, since: number | null, until: number | null): Promise<ImportedSummary | null> {
  const { data, error } = await supabase.rpc("imported_summary", {
    p_domain: domain,
    p_since: since === null ? null : isoDay(since),
    p_until: until === null ? null : isoDay(until),
  });
  if (error) {
    console.error("Imported history query failed:", error.message); // before migration 023
    return null;
  }
  return data as ImportedSummary;
}

export interface PeriodData {
  /** Empty when `overview` is given. */
  pageViews: PageView[];
  visits: Visit[];
  imported: ImportedSummary | null;
  /** The period from site_overview without filters (migration 040); without it the rows are read. */
  overview?: Overview;
}

/** Page views and visits in [start, end), for comparing with an earlier period. */
export async function getPeriodData(domain: string, start: number, end: number): Promise<PeriodData> {
  const from = new Date(start).toISOString();
  const to = new Date(end).toISOString();
  const [v, s, imported] = await Promise.all([
    allRows(() =>
      supabase.from("page_views").select("*").eq("domain", domain).gte("created_at", from).lt("created_at", to).order("id").returns<PageView[]>()
    ),
    allRows(() =>
      supabase.from("visits").select("*").eq("website_id", domain).gte("created_at", from).lt("created_at", to).order("session_id").returns<Visit[]>()
    ),
    getImportedSummary(domain, start, end),
  ]);
  const error = v.error ?? s.error;
  if (error) throw new Error(error.message);
  return { pageViews: v.data ?? [], visits: s.data ?? [], imported };
}

export interface ReturningData {
  visits: { visitor_id: string | null; client_session_id: string | null; created_at: string }[];
  engagement: { client_session_id: string | null; engaged_ms: number; created_at: string }[];
  /** Each visitor's first visit ever, from all history (visitor_first_seen, migration 038). */
  firstSeen: Map<string, string>;
}

const FIRST_SEEN_BATCH = 500;

/** Visits with a visitor id and engagement in [start, end), plus every visitor's first visit. */
export async function getReturningData(domain: string, start: number, end: number): Promise<ReturningData> {
  const from = new Date(start).toISOString();
  const to = new Date(end).toISOString();
  const [v, e] = await Promise.all([
    allRows(() =>
      supabase
        .from("visits")
        .select("visitor_id, client_session_id, created_at")
        .eq("website_id", domain)
        .not("visitor_id", "is", null)
        .gte("created_at", from)
        .lt("created_at", to)
        .order("session_id")
        .returns<ReturningData["visits"]>()
    ),
    allRows(() =>
      supabase
        .from("page_engagement")
        .select("client_session_id, engaged_ms, created_at")
        .eq("domain", domain)
        .gte("created_at", from)
        .lt("created_at", to)
        .order("id")
        .returns<ReturningData["engagement"]>()
    ),
  ]);
  const error = v.error ?? e.error;
  if (error) throw error;
  const ids = [...new Set(v.data.map((r) => r.visitor_id).filter((id): id is string => !!id))];
  const firstSeen = new Map<string, string>();
  for (let i = 0; i < ids.length; i += FIRST_SEEN_BATCH) {
    const { data, error: rpcError } = await supabase.rpc("visitor_first_seen", { p_domain: domain, p_ids: ids.slice(i, i + FIRST_SEEN_BATCH) });
    if (rpcError) throw rpcError;
    for (const row of (data ?? []) as { visitor_id: string; first_seen: string }[]) firstSeen.set(row.visitor_id, row.first_seen);
  }
  return { visits: v.data, engagement: e.data, firstSeen };
}

/** How many page views plus visits [start, end) holds, without reading them. */
export async function countPeriodRows(domain: string, start: number, end: number): Promise<number> {
  const from = new Date(start).toISOString();
  const to = new Date(end).toISOString();
  const [v, s] = await Promise.all([
    supabase.from("page_views").select("id", { count: "exact", head: true }).eq("domain", domain).gte("created_at", from).lt("created_at", to),
    supabase.from("visits").select("session_id", { count: "exact", head: true }).eq("website_id", domain).gte("created_at", from).lt("created_at", to),
  ]);
  const error = v.error ?? s.error;
  if (error) throw new Error(error.message);
  return (v.count ?? 0) + (s.count ?? 0);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Page views and visits from 24 hours ago (or the period's start, if later) to the period's end. */
async function countRecent(domain: string, start: number | null, until: number | null): Promise<{ pageViews: number; visits: number }> {
  const from = Math.max(start ?? 0, Date.now() - DAY_MS);
  if (until !== null && until <= from) return { pageViews: 0, visits: 0 };
  const bound = <Q extends { gte: (c: string, v: string) => Q; lt: (c: string, v: string) => Q }>(q: Q): Q => {
    const after = q.gte("created_at", new Date(from).toISOString());
    return until === null ? after : after.lt("created_at", new Date(until).toISOString());
  };
  const [v, s] = await Promise.all([
    bound(supabase.from("page_views").select("id", { count: "exact", head: true }).eq("domain", domain)),
    bound(supabase.from("visits").select("session_id", { count: "exact", head: true }).eq("website_id", domain)),
  ]);
  const error = v.error ?? s.error;
  if (error) throw new Error(error.message);
  return { pageViews: v.count ?? 0, visits: s.count ?? 0 };
}

/** Page views in the last `minutes` minutes: a rough "people on the site now". */
export async function getActiveUsers(domain: string, minutes = 10): Promise<number> {
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  const { count, error } = await supabase
    .from("page_views")
    .select("id", { count: "exact", head: true })
    .eq("domain", domain)
    .gte("created_at", since);
  if (error) console.error("Active users query failed:", error.message);
  return count ?? 0;
}

async function countRows(table: "visits" | "page_views", domain: string, since?: string) {
  let query = supabase
    .from(table)
    .select("*", { count: "exact", head: true })
    .eq(table === "visits" ? "website_id" : "domain", domain);
  if (since) query = query.gte("created_at", since);
  const { count } = await query;
  return count ?? 0;
}

export interface WebsiteSummary extends Website {
  visits: { total: number; lastDay: number };
  pageViews: { total: number; lastDay: number };
}

/** The user's websites, newest first, with all-time and last-24-hour traffic counts. */
export async function getWebsiteSummaries(userId: string): Promise<WebsiteSummary[]> {
  const { data, error } = await supabase
    .from("websites")
    .select("id, name, user_id, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .returns<Website[]>();
  if (error) {
    console.error("Loading websites failed:", error.message);
    return [];
  }
  return withCounts(data ?? []);
}

/** Sites the user was invited to view as a teammate, oldest invite first. */
export async function getSharedWebsiteSummaries(userId: string): Promise<WebsiteSummary[]> {
  const { data, error } = await supabase
    .from("website_members")
    .select("websites!inner(id, name, user_id, created_at)")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) {
    console.error("Loading shared websites failed:", error.message); // before migration 035
    return [];
  }
  return withCounts((data ?? []).map((row) => (row as unknown as { websites: Website }).websites));
}

async function withCounts(sites: Website[]): Promise<WebsiteSummary[]> {
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  return Promise.all(
    sites.map(async (site) => {
      const [visits, visitsDay, views, viewsDay] = await Promise.all([
        countRows("visits", site.name),
        countRows("visits", site.name, dayAgo),
        countRows("page_views", site.name),
        countRows("page_views", site.name, dayAgo),
      ]);
      return {
        ...site,
        visits: { total: visits, lastDay: visitsDay },
        pageViews: { total: views, lastDay: viewsDay },
      };
    })
  );
}

export interface AudienceData {
  countries: CountryRow[];
  heat: HeatRow[];
}

/** Visitors by country and the weekday x hour grid, aggregated in the database (migration 019). */
export async function getAudienceData(domain: string, timeframe: string, asOf: number): Promise<AudienceData> {
  const range = {
    p_domain: domain,
    p_from: (timeframeStart(timeframe, asOf) ?? new Date(0)).toISOString(),
    p_to: new Date(timeframeUntil(timeframe) ?? asOf + 1).toISOString(),
  };
  const [countries, heat] = await Promise.all([
    supabase.rpc("visitor_countries", range),
    supabase.rpc("traffic_heatmap", range),
  ]);
  if (countries.error) throw countries.error;
  if (heat.error) throw heat.error;
  return { countries: (countries.data ?? []) as CountryRow[], heat: (heat.data ?? []) as HeatRow[] };
}

type Pairs = [string, number][];

interface OverviewJson {
  pageViews: number;
  visits: number;
  sessions: number;
  bounces: number;
  seconds: number;
  buckets: { start: string; pageViews: number; visits: number; bounceRate: number | null; visitDuration: number | null }[];
  lists: Partial<Record<OverviewList, Pairs>>;
  pageStats: Record<string, [number | null, number | null]>;
  links: { outbound: Pairs; download: Pairs };
}

const LISTS: OverviewList[] = ["page", "country", "city", "os", "device", "browser", "screen", "language", "source", "type"];
const tallies = (pairs: Pairs | undefined): Tally[] => (pairs ?? []).map(([label, count]) => ({ label, count }));

/**
 * The overview of [start, end) (null: no bound) from site_overview, with buckets in this
 * browser's timezone. Null when the database has no site_overview (before migration 040).
 */
/** What sources_report (migration 041) returns. */
export interface SourcesData {
  sums: SourceSums[];
  /** The keys `buckets` counts per key: `keys` asked for, or the 5 with most visits. */
  keys: string[];
  buckets: CountedBucket[];
  /** The first visit's time, ms (null without visits). */
  first: number | null;
}

/** The Sources tab's sums and chart counts, computed in the database; null before migration 041. */
export async function getSourcesReport(
  domain: string,
  start: number | null,
  end: number | null,
  dimension: SourceDimension,
  goals: string[],
  hourly: boolean,
  keys: string[] | null
): Promise<SourcesData | null> {
  const { data, error, status } = await supabase.rpc("sources_report", {
    p_domain: domain,
    p_from: start === null ? null : new Date(start).toISOString(),
    p_to: end === null ? null : new Date(end).toISOString(),
    p_dimension: dimension,
    p_goals: goals,
    p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    p_hourly: hourly,
    p_keys: keys,
  });
  if (error) {
    if (error.code === "PGRST202" || status === 404) return null;
    throw new Error(error.message);
  }
  const json = data as { rows: SourceSums[]; keys: string[]; buckets: CountedBucket[]; first: number | null };
  return { sums: json.rows, keys: json.keys, buckets: json.buckets, first: json.first };
}

/** What pages_report (migration 042) returns. */
export interface PagesData {
  all: PageSums[];
  total: Omit<PageSums, "key">;
  entry: SourceSums[];
  /** Page views without a visit, which count in All pages only. */
  unlinked: number;
  keys: string[];
  buckets: CountedBucket[];
  first: number | null;
}

/** The Pages tab's counts and chart for `show`, computed in the database; null before migration 042. */
export async function getPagesReport(
  domain: string,
  start: number | null,
  end: number | null,
  show: PageShow,
  goals: string[],
  hourly: boolean,
  keys: string[] | null
): Promise<PagesData | null> {
  const { data, error, status } = await supabase.rpc("pages_report", {
    p_domain: domain,
    p_from: start === null ? null : new Date(start).toISOString(),
    p_to: end === null ? null : new Date(end).toISOString(),
    p_show: show,
    p_goals: goals,
    p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    p_hourly: hourly,
    p_keys: keys,
  });
  if (error) {
    if (error.code === "PGRST202" || status === 404) return null;
    throw new Error(error.message);
  }
  return data as PagesData;
}

/** What goals_report (migration 043) returns: tracked sessions, each goal's counts in order, and each funnel step's sessions. */
export interface GoalsData {
  sessions: number;
  goals: { uniques: number; total: number }[];
  funnel: number[];
}

/** The Goals tab's counts, computed in the database; null before migration 043. Patterns are LIKE patterns (likePattern). */
export async function getGoalsReport(
  domain: string,
  start: number | null,
  end: number | null,
  goals: string[],
  funnel: string[]
): Promise<GoalsData | null> {
  const { data, error, status } = await supabase.rpc("goals_report", {
    p_domain: domain,
    p_from: start === null ? null : new Date(start).toISOString(),
    p_to: end === null ? null : new Date(end).toISOString(),
    p_goals: goals,
    p_funnel: funnel,
  });
  if (error) {
    if (error.code === "PGRST202" || status === 404) return null;
    throw new Error(error.message);
  }
  return data as GoalsData;
}

/** What sessions_page (migration 045) returns: session counts and one page of matching session ids, newest first. */
export interface SessionsPageData {
  total: number;
  matching: number;
  without: number;
  ids: string[];
}

/** One page of the Sessions tab's list, picked in the database; null before migration 045. `query` is matchPage's, trimmed. */
export async function getSessionsPage(
  domain: string,
  start: number | null,
  end: number | null,
  query: string,
  limit: number,
  offset: number
): Promise<SessionsPageData | null> {
  const { data, error, status } = await supabase.rpc("sessions_page", {
    p_domain: domain,
    p_from: start === null ? null : new Date(start).toISOString(),
    p_to: end === null ? null : new Date(end).toISOString(),
    p_query: query,
    p_limit: limit,
    p_offset: offset,
  });
  if (error) {
    if (error.code === "PGRST202" || status === 404) return null;
    throw new Error(error.message);
  }
  return data as SessionsPageData;
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/** The Performance tab's real-user Web Vitals, computed in the database; null before migration 046. */
export async function getVitalsReport(domain: string, start: number | null, end: number | null): Promise<VitalsReport | null> {
  const { data, error, status } = await supabase.rpc("vitals_report", {
    p_domain: domain,
    p_from: iso(start),
    p_to: iso(end),
    p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  if (error) {
    if (error.code === "PGRST202" || status === 404) return null;
    throw new Error(error.message);
  }
  return data as VitalsReport;
}

/** The Errors tab's groups, computed in the database; null before migration 046. Sparklines end at `asOf`. */
export async function getErrorsReport(domain: string, start: number | null, end: number | null, asOf: number, bars: number): Promise<ErrorsReport | null> {
  const { data, error, status } = await supabase.rpc("errors_report", {
    p_domain: domain,
    p_from: iso(start),
    p_to: iso(end),
    p_end: iso(asOf),
    p_bars: bars,
  });
  if (error) {
    if (error.code === "PGRST202" || status === 404) return null;
    throw new Error(error.message);
  }
  return data as ErrorsReport;
}

/** The newest `limit` occurrences of one error (same name and message) in the period. */
export async function getErrorOccurrences(
  domain: string,
  start: number | null,
  end: number | null,
  error: { name: string; message: string },
  limit: number
): Promise<JsError[]> {
  let q = supabase.from("js_errors").select("*").eq("domain", domain).eq("name", error.name).eq("message", error.message);
  if (start !== null) q = q.gte("created_at", new Date(start).toISOString());
  if (end !== null) q = q.lt("created_at", new Date(end).toISOString());
  const { data, error: failed } = await q.order("created_at", { ascending: false }).order("id").limit(limit).returns<JsError[]>();
  if (failed) throw new Error(failed.message);
  return data ?? [];
}

/** What events_report (migration 044) returns. */
export interface EventsData {
  rows: { name: string; count: number; visits: number }[];
  total: { count: number; visits: number };
  keys: string[];
  buckets: CountedBucket[];
  first: number | null;
}

/** The Events tab's table and chart of events sent from pages, computed in the database; null before migration 044. */
export async function getEventsReport(domain: string, start: number | null, end: number | null, hourly: boolean, keys: string[] | null): Promise<EventsData | null> {
  const { data, error, status } = await supabase.rpc("events_report", {
    p_domain: domain,
    p_from: start === null ? null : new Date(start).toISOString(),
    p_to: end === null ? null : new Date(end).toISOString(),
    p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    p_hourly: hourly,
    p_keys: keys,
  });
  if (error) {
    if (error.code === "PGRST202" || status === 404) return null;
    throw new Error(error.message);
  }
  return data as EventsData;
}

/** What event_detail (migration 044) returns for one event. */
export interface EventDetailData {
  events: number;
  names: KeyCount[];
  values: (KeyCount & { detail: string })[];
  countries: KeyCount[];
  pages: KeyCount[];
}

/** One event's details, countries and pages, computed in the database; null before migration 044. */
export async function getEventDetail(domain: string, start: number | null, end: number | null, name: string): Promise<EventDetailData | null> {
  const { data, error, status } = await supabase.rpc("event_detail", {
    p_domain: domain,
    p_from: start === null ? null : new Date(start).toISOString(),
    p_to: end === null ? null : new Date(end).toISOString(),
    p_name: name,
  });
  if (error) {
    if (error.code === "PGRST202" || status === 404) return null;
    throw new Error(error.message);
  }
  return data as EventDetailData;
}

export async function getOverview(domain: string, start: number | null, end: number | null, filters: Filter[], hourly: boolean): Promise<Overview | null> {
  const { data, error, status } = await supabase.rpc("site_overview", {
    p_domain: domain,
    p_from: start === null ? null : new Date(start).toISOString(),
    p_to: end === null ? null : new Date(end).toISOString(),
    p_filters: filters,
    p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    p_hourly: hourly,
  });
  if (error) {
    if (error.code === "PGRST202" || status === 404) return null;
    throw new Error(error.message);
  }
  const json = data as OverviewJson;
  return {
    pageViews: json.pageViews,
    visits: json.visits,
    sessions: json.sessions,
    bounces: json.bounces,
    seconds: json.seconds,
    // Local wall-clock starts without an offset, which Date reads as this browser's time.
    buckets: json.buckets.map((b) => ({ ...b, start: new Date(b.start).getTime() })),
    lists: Object.fromEntries(LISTS.map((list) => [list, tallies(json.lists[list])])) as Record<OverviewList, Tally[]>,
    pageStats: new Map(Object.entries(json.pageStats).map(([path, [bounceRate, timeOnPage]]) => [path, { bounceRate, timeOnPage }])),
    links: { outbound: tallies(json.links.outbound), download: tallies(json.links.download) },
  };
}
