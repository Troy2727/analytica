// Browser-side reads. They run with the signed-in user's session, so RLS
// only returns rows for websites that user owns.

import { allRows } from "@/lib/all-rows";
import { supabase } from "@/lib/supabase";
import { timeframeStart, timeframeUntil } from "@/lib/timeframe";
import type { CountryRow, HeatRow } from "@/lib/audience";
import type { ImportedSummary } from "@/lib/imported";
import type { Marker } from "@/lib/markers";
import type { BrowserEvent } from "@/lib/browser-events";
import type { CustomEvent, Engagement, JsError, LinkEvent, PageView, Visit, WebVital, Website } from "@/types";

export interface SiteData {
  pageViews: PageView[];
  visits: Visit[];
  events: CustomEvent[];
  /** window.your_tracking events in the timeframe (empty before migration 032). */
  browserEvents: BrowserEvent[];
  engagement: Engagement[];
  linkEvents: LinkEvent[];
  webVitals: WebVital[];
  jsErrors: JsError[];
  /** Finished Google Analytics imports in the timeframe (null before migration 023). */
  imported: ImportedSummary | null;
  markers: Marker[];
  asOf: number; // the moment the timeframe was measured back from
}

/** Page views and visits within the timeframe, plus every custom event, for one domain. */
export async function getSiteData(domain: string, timeframe: string, asOf = Date.now()): Promise<SiteData> {
  const since = timeframeStart(timeframe, asOf)?.toISOString();
  // Calendar ranges that end before now (Yesterday, a custom range) also get an upper bound.
  const untilMs = timeframeUntil(timeframe);
  const until = untilMs === null ? undefined : new Date(untilMs).toISOString();
  // Applies the period's bounds to a query on a timestamp column.
  const bounded = <Q extends { gte: (c: string, v: string) => Q; lt: (c: string, v: string) => Q }>(q: Q, column = "created_at"): Q => {
    const from = since ? q.gte(column, since) : q;
    return until ? from.lt(column, until) : from;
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
  const markers = bounded(supabase.from("markers").select("id, at, label, kind, source, link").eq("domain", domain).order("at"), "at");
  const events = () =>
    supabase
      .from("events")
      .select("*")
      .eq("website_id", domain)
      .order("created_at", { ascending: false })
      .order("id")
      .returns<CustomEvent[]>();

  const [v, s, e, g, l, w, j, imported, m, b] = await Promise.all([
    allRows(views),
    allRows(visits),
    allRows(events),
    allRows(engagement),
    allRows(links),
    allRows(vitals),
    allRows(errors),
    getImportedSummary(domain, since ? Date.parse(since) : null, untilMs),
    markers.returns<Marker[]>(),
    allRows(browserEvents),
  ]);
  const error = v.error ?? s.error ?? e.error;
  if (error) throw new Error(error.message);
  // Engagement and link events are extra detail: without them (e.g. before
  // migrations 007/010) the dashboard still works.
  if (g.error) console.error("Engagement query failed:", g.error.message);
  if (l.error) console.error("Link events query failed:", l.error.message);
  if (w.error) console.error("Web vitals query failed:", w.error.message); // before migration 013
  if (j.error) console.error("JavaScript errors query failed:", j.error.message); // before migration 014
  if (m.error) console.error("Markers query failed:", m.error.message); // before migration 022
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
    imported,
    markers: m.data ?? [],
    asOf,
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
  pageViews: PageView[];
  visits: Visit[];
  imported: ImportedSummary | null;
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
