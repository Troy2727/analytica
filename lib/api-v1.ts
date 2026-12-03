// Read-only stats API (`/api/v1/...`) for the CLI, the MCP server and scripts.
// Requests carry `Authorization: Bearer <API key>` and have no user session, so
// the route uses the service-role client and every handler checks here that the
// site belongs to the key's owner. Nothing in this API writes.

import type { SupabaseClient } from "@supabase/supabase-js";

export const PERIODS = { "24h": 24, "7d": 24 * 7, "30d": 24 * 30, "90d": 24 * 90, "1y": 24 * 365 } as const;
export type Period = keyof typeof PERIODS;
export const DEFAULT_PERIOD: Period = "7d";
export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 50;
const HOUR_MS = 3_600_000;
const ERROR_SAMPLE = 1000; // newest error rows grouped by message
const INCIDENT_LIMIT = 20;
const MAX_SPAN_MS = 366 * 24 * HOUR_MS; // longest from/to window
const AUTO_HOURLY_MS = 3 * 24 * HOUR_MS; // interval=auto uses hours up to this span
const MAX_BUCKETS = 1000;
export const RESOURCES = ["stats", "live", "errors", "performance", "uptime", "timeseries"] as const;
export type Resource = (typeof RESOURCES)[number];

export interface Reply {
  status: number;
  body: unknown;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface Window {
  period: Period | "custom";
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
}

/** A time from the query: epoch milliseconds (Grafana's `${__from}`) or an ISO date. */
function parseTime(raw: string, name: string): number {
  const ms = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  if (!Number.isFinite(ms)) throw new ApiError(400, `${name} must be epoch milliseconds or an ISO date`);
  return ms;
}

/**
 * The window to report on, and the window of the same length before it: the
 * period ending now, or the exact `from`/`to` range (what Grafana's time picker
 * sends; `to` is exclusive).
 */
export function periodWindow(raw: string | null, now: number, range: { from: string | null; to: string | null } = { from: null, to: null }): Window {
  const iso = (ms: number) => new Date(ms).toISOString();
  if (range.from !== null || range.to !== null) {
    if (raw !== null) throw new ApiError(400, "Use period, or from and to, not both.");
    if (range.from === null || range.to === null) throw new ApiError(400, "Send both from and to.");
    const from = parseTime(range.from, "from");
    const to = parseTime(range.to, "to");
    if (from >= to) throw new ApiError(400, "from must be before to.");
    if (to - from > MAX_SPAN_MS) throw new ApiError(400, "from and to can be at most 366 days apart.");
    return { period: "custom", from: iso(from), to: iso(to), prevFrom: iso(from - (to - from)), prevTo: iso(from) };
  }
  const period = (raw ?? DEFAULT_PERIOD) as Period;
  if (!(period in PERIODS)) throw new ApiError(400, `period must be one of ${Object.keys(PERIODS).join(", ")}`);
  const span = PERIODS[period] * HOUR_MS;
  return { period, from: iso(now - span), to: iso(now + 1), prevFrom: iso(now - 2 * span), prevTo: iso(now - span) };
}

/** `interval` for timeseries: hour or day; auto picks hours for spans up to 3 days. */
export function pickBucket(raw: string | null, w: Window): "hour" | "day" {
  const choice = raw ?? "auto";
  if (!["auto", "hour", "day"].includes(choice)) throw new ApiError(400, "interval must be one of auto, hour, day");
  const span = Date.parse(w.to) - Date.parse(w.from);
  const bucket = choice === "auto" ? (span <= AUTO_HOURLY_MS ? "hour" : "day") : (choice as "hour" | "day");
  const size = bucket === "hour" ? HOUR_MS : 24 * HOUR_MS;
  if (Math.ceil(span / size) + 1 > MAX_BUCKETS) throw new ApiError(400, `Too many points (over ${MAX_BUCKETS}); use interval=day.`);
  return bucket;
}

/** `limit` from the query: a whole number from 1 to MAX_LIMIT, DEFAULT_LIMIT when absent. */
export function parseLimit(raw: string | null): number {
  if (raw === null || raw === "") return DEFAULT_LIMIT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) throw new ApiError(400, `limit must be a whole number from 1 to ${MAX_LIMIT}`);
  return n;
}

/** The API key from an `Authorization: Bearer <key>` header, or null. */
export function bearerKey(header: string | null): string | null {
  const match = header?.match(/^Bearer\s+(\S+)\s*$/i);
  return match ? match[1] : null;
}

/**
 * Requests per key per minute, counted per server instance. Serverless
 * instances don't share memory, so this is a guard against runaway loops in
 * scripts and agents, not a hard global quota.
 */
export function createRateLimiter(limit = 60, windowMs = 60_000) {
  const hits = new Map<string, number[]>();
  return (key: string, now: number): { ok: boolean; retryAfter: number } => {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) {
      hits.set(key, recent);
      return { ok: false, retryAfter: Math.ceil((recent[0] + windowMs - now) / 1000) };
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10_000) hits.delete(hits.keys().next().value!); // bound memory
    return { ok: true, retryAfter: 0 };
  };
}

const fail = (error: { message: string } | null) => {
  if (error) throw new Error(error.message);
};

async function ownerOf(db: SupabaseClient, key: string): Promise<string> {
  const { data, error } = await db.from("users").select("id").eq("api", key).maybeSingle<{ id: string }>();
  fail(error);
  if (!data) throw new ApiError(401, "Invalid API key. Find yours in Analytica under Settings.");
  return data.id;
}

// The same rule as the dashboard's RLS (006): a key reads a domain's analytics
// when its owner has a website with that name. Analytics rows are domain-keyed
// and shared by every owner of the domain by design (see 018), so this exposes
// nothing the dashboard doesn't. Owner-only data (webhooks, reports) is never read here.
async function ownSite(db: SupabaseClient, ownerId: string, domain: string): Promise<void> {
  const { data, error } = await db.from("websites").select("id").eq("name", domain).eq("user_id", ownerId).limit(1);
  fail(error);
  // Same answer for "doesn't exist" and "not yours", so a key can't probe other accounts.
  if (!data?.length) throw new ApiError(404, `No site named ${domain} on this account. See your sites with "analytica sites", the list_sites tool or /api/v1/sites.`);
}

async function sites(db: SupabaseClient, ownerId: string) {
  const { data, error } = await db.from("websites").select("name, created_at").eq("user_id", ownerId).order("created_at", { ascending: true });
  fail(error);
  return { sites: (data ?? []).map((s) => ({ domain: s.name as string, created_at: s.created_at as string })) };
}

const change = (now: number, before: number) => (before === 0 ? null : Math.round(((now - before) / before) * 1000) / 10);

async function stats(db: SupabaseClient, domain: string, w: Window, limit: number) {
  const { data, error } = await db.rpc("report_period_summary", {
    p_domain: domain,
    p_from: w.from,
    p_to: w.to,
    p_prev_from: w.prevFrom,
    p_prev_to: w.prevTo,
    p_limit: limit,
  });
  fail(error);
  const s = (data ?? {}) as Record<string, unknown>;
  const n = (k: string) => Number(s[k] ?? 0);
  const rows = (k: string) => ((s[k] as { label: string; count: number }[] | null) ?? []).map((r) => ({ label: String(r.label), count: Number(r.count) }));
  return {
    domain,
    period: w.period,
    from: w.from,
    to: w.to,
    visitors: n("visitors"),
    page_views: n("views"),
    previous: { visitors: n("prev_visitors"), page_views: n("prev_views") },
    change_percent: { visitors: change(n("visitors"), n("prev_visitors")), page_views: change(n("views"), n("prev_views")) },
    top_pages: rows("top_pages"),
    pages_total: n("pages_total"),
    top_sources: rows("top_sources"),
    sources_total: n("sources_total"),
    top_countries: rows("top_countries"),
    countries_total: n("countries_total"),
  };
}

async function live(db: SupabaseClient, domain: string, limit: number) {
  const { data, error } = await db.rpc("live_snapshot", { p_domain: domain, p_window_seconds: 300, p_feed_limit: limit });
  fail(error);
  const s = (data ?? {}) as Record<string, unknown>;
  return {
    domain,
    now: s.now,
    window_seconds: Number(s.window_seconds ?? 300),
    visitors: Number(s.visitors ?? 0),
    page_views: Number(s.views ?? 0),
    countries: s.countries ?? [],
    recent_page_views: s.feed ?? [],
  };
}

async function errors(db: SupabaseClient, domain: string, w: Window, limit: number) {
  const { data, error, count } = await db
    .from("js_errors")
    .select("name, message, page, browser_name, created_at", { count: "exact" })
    .eq("domain", domain)
    .gte("created_at", w.from)
    .lt("created_at", w.to)
    .order("created_at", { ascending: false })
    .limit(ERROR_SAMPLE);
  fail(error);
  const groups = new Map<string, { name: string; message: string; count: number; last_seen: string; pages: Set<string> }>();
  for (const e of (data ?? []) as { name: string; message: string; page: string; created_at: string }[]) {
    const key = `${e.name}\u0000${e.message}`;
    const g = groups.get(key) ?? { name: e.name, message: e.message, count: 0, last_seen: e.created_at, pages: new Set<string>() };
    g.count++;
    if (g.pages.size < 5) g.pages.add(e.page);
    groups.set(key, g);
  }
  const top = [...groups.values()]
    .sort((a, b) => b.count - a.count || b.last_seen.localeCompare(a.last_seen))
    .slice(0, limit)
    .map((g) => ({ name: g.name, message: g.message, count: g.count, last_seen: g.last_seen, pages: [...g.pages] }));
  return { domain, period: w.period, from: w.from, to: w.to, total: count ?? data?.length ?? 0, grouped_from: data?.length ?? 0, top_errors: top };
}

async function performance(db: SupabaseClient, domain: string, w: Window) {
  const { data, error } = await db.rpc("report_vitals", { p_domain: domain, p_from: w.from, p_to: w.to });
  fail(error);
  const vitals = ((data ?? []) as { metric: string; samples: number; p75: number | null }[]).map((v) => ({
    metric: v.metric,
    samples: Number(v.samples),
    p75: v.p75 === null ? null : Number(v.p75),
    unit: v.metric === "cls" ? "score" : "ms",
  }));
  return { domain, period: w.period, from: w.from, to: w.to, web_vitals: vitals };
}

async function uptime(db: SupabaseClient, domain: string, w: Window) {
  const range = { p_domain: domain, p_from: w.from, p_to: w.to };
  const [summary, incidents, state] = await Promise.all([
    db.rpc("report_uptime", range),
    db.rpc("report_incidents", { ...range, p_limit: INCIDENT_LIMIT }),
    db.from("uptime_state").select("status, since, last_checked_at").eq("domain", domain).maybeSingle(),
  ]);
  fail(summary.error);
  fail(incidents.error);
  fail(state.error);
  const s = ((summary.data ?? []) as { total: number; up: number }[])[0];
  const total = Number(s?.total ?? 0);
  const up = Number(s?.up ?? 0);
  const rows = (incidents.data ?? []) as { started_at: string; recovered_at: string | null; total: number }[];
  return {
    domain,
    period: w.period,
    from: w.from,
    to: w.to,
    current: state.data ? { status: state.data.status, since: state.data.since, last_checked_at: state.data.last_checked_at } : null,
    checks: total,
    checks_up: up,
    uptime_percent: total === 0 ? null : Math.round((up / total) * 10000) / 100,
    incidents_total: Number(rows[0]?.total ?? 0),
    incidents: rows.map((i) => ({ started_at: i.started_at, recovered_at: i.recovered_at })),
  };
}

// Grafana's Infinity data source (and most chart tools) read a top-level array
// of flat rows, so the two answers below are plain arrays.

/** Page views and visitors per UTC hour or day, oldest first, empty buckets as 0. */
async function timeseries(db: SupabaseClient, domain: string, w: Window, bucket: "hour" | "day") {
  const { data, error } = await db.rpc("views_timeseries", { p_domain: domain, p_from: w.from, p_to: w.to, p_bucket: bucket });
  fail(error);
  return ((data ?? []) as { bucket: string; views: number; visitors: number }[]).map((r) => ({
    time: new Date(r.bucket).toISOString(),
    page_views: Number(r.views),
    visitors: Number(r.visitors),
  }));
}

/** One row per site of the key's owner over the window: a report comparing sites. */
async function grafanaReport(db: SupabaseClient, ownerId: string, w: Window) {
  const owned = (await sites(db, ownerId)).sites.slice(0, MAX_LIMIT);
  const rows = await Promise.all(
    owned.map(async ({ domain }) => {
      const range = { p_domain: domain, p_from: w.from, p_to: w.to };
      const [summary, checks, vitals, errorCount] = await Promise.all([
        db.rpc("report_period_summary", { ...range, p_prev_from: w.prevFrom, p_prev_to: w.prevTo, p_limit: 1 }),
        db.rpc("report_uptime", range),
        db.rpc("report_vitals", range),
        db.from("js_errors").select("*", { count: "exact", head: true }).eq("domain", domain).gte("created_at", w.from).lt("created_at", w.to),
      ]);
      fail(summary.error);
      fail(checks.error);
      fail(vitals.error);
      fail(errorCount.error);
      const s = (summary.data ?? {}) as Record<string, unknown>;
      const views = Number(s.views ?? 0);
      const prevViews = Number(s.prev_views ?? 0);
      const c = ((checks.data ?? []) as { total: number; up: number }[])[0];
      const total = Number(c?.total ?? 0);
      const lcp = ((vitals.data ?? []) as { metric: string; p75: number | null }[]).find((v) => v.metric === "lcp")?.p75;
      return {
        site: domain,
        visitors: Number(s.visitors ?? 0),
        page_views: views,
        previous_page_views: prevViews,
        change_percent: change(views, prevViews),
        uptime_percent: total === 0 ? null : Math.round((Number(c?.up ?? 0) / total) * 10000) / 100,
        js_errors: errorCount.count ?? 0,
        lcp_p75_ms: lcp === null || lcp === undefined ? null : Number(lcp),
      };
    })
  );
  const allViews = rows.reduce((sum, r) => sum + r.page_views, 0);
  return rows.map((r) => ({ ...r, share_percent: allViews === 0 ? null : Math.round((r.page_views / allViews) * 1000) / 10 }));
}

/**
 * Routes `/api/v1/<path>`: `sites`, `grafana/report`, or
 * `sites/<domain>/<resource>` with resource one of RESOURCES. Windowed answers
 * take `period`, or `from` and `to`. Throws ApiError for client errors.
 */
export async function handleV1(path: string[], query: URLSearchParams, key: string | null, db: SupabaseClient, now: number): Promise<Reply> {
  if (!key) throw new ApiError(401, "Missing API key. Send it as: Authorization: Bearer <your API key>.");
  const ownerId = await ownerOf(db, key);

  const range = { from: query.get("from"), to: query.get("to") };

  if (path.length === 1 && path[0] === "sites") return { status: 200, body: await sites(db, ownerId) };

  if (path.length === 2 && path[0] === "grafana" && path[1] === "report") {
    return { status: 200, body: await grafanaReport(db, ownerId, periodWindow(query.get("period"), now, range)) };
  }

  if (path.length === 3 && path[0] === "sites") {
    const [, domain, resource] = path;
    if (!(RESOURCES as readonly string[]).includes(resource)) {
      throw new ApiError(404, `Unknown resource "${resource}". Use one of: ${RESOURCES.join(", ")}.`);
    }
    const limit = parseLimit(query.get("limit"));
    const w = resource === "live" ? null : periodWindow(query.get("period"), now, range);
    const bucket = resource === "timeseries" ? pickBucket(query.get("interval"), w!) : null;
    await ownSite(db, ownerId, domain);
    switch (resource as Resource) {
      case "stats":
        return { status: 200, body: await stats(db, domain, w!, limit) };
      case "live":
        return { status: 200, body: await live(db, domain, limit) };
      case "errors":
        return { status: 200, body: await errors(db, domain, w!, limit) };
      case "performance":
        return { status: 200, body: await performance(db, domain, w!) };
      case "uptime":
        return { status: 200, body: await uptime(db, domain, w!) };
      case "timeseries":
        return { status: 200, body: await timeseries(db, domain, w!, bucket!) };
    }
  }

  throw new ApiError(404, "Unknown endpoint. Try /api/v1/sites or /api/v1/sites/<domain>/stats.");
}
