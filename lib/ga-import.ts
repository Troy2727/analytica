// Importing a GA4 property's daily totals (migration 023). Pure: Google rows
// in, Analytica rows out, plus the step-by-step worker. The network and the
// database are passed in (lib/google-analytics.ts, lib/import-store.ts), so the
// whole import can run against fakes in tests.

import { trafficType } from "@/lib/traffic-types";

export const MAX_IMPORTS_PER_SITE = 5;
export const ROWS_PER_REQUEST = 100_000;
/** An import that makes no progress for this long (Google keeps refusing) is given up. */
export const GIVE_UP_AFTER_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const UNKNOWN = "Unknown";

export type Dimension = "page" | "source" | "country" | "city" | "device" | "browser" | "os" | "type";

export interface GaReport {
  key: "daily" | Dimension;
  dimensions: string[]; // always starts with "date"
  metrics: string[];
}

/** One request per report per year of history. The daily report runs first. */
export const GA_REPORTS: GaReport[] = [
  { key: "daily", dimensions: ["date"], metrics: ["totalUsers", "sessions", "screenPageViews", "engagedSessions", "averageSessionDuration"] },
  { key: "page", dimensions: ["date", "pagePath"], metrics: ["screenPageViews"] },
  { key: "source", dimensions: ["date", "sessionSource"], metrics: ["sessions"] },
  { key: "country", dimensions: ["date", "country"], metrics: ["screenPageViews"] },
  { key: "city", dimensions: ["date", "city", "region", "country"], metrics: ["screenPageViews"] },
  { key: "device", dimensions: ["date", "deviceCategory"], metrics: ["screenPageViews"] },
  { key: "browser", dimensions: ["date", "browser"], metrics: ["screenPageViews"] },
  { key: "os", dimensions: ["date", "operatingSystem"], metrics: ["screenPageViews"] },
  // Last, so imports already under way keep their place. Classified with our own traffic types (lib/traffic-types).
  { key: "type", dimensions: ["date", "sessionSource", "sessionMedium", "sessionCampaignName"], metrics: ["sessions"] },
];

/** A row as the Data API returns it. */
export interface GaRow {
  dimensionValues?: { value?: string }[];
  metricValues?: { value?: string }[];
}

export interface DailyRow {
  day: string; // YYYY-MM-DD
  visitors: number;
  visits: number;
  page_views: number;
  bounces: number;
  duration_s: number;
}

export interface BreakdownRow {
  day: string;
  dimension: Dimension;
  value: string;
  count: number;
}

const text = (row: GaRow, i: number) => row.dimensionValues?.[i]?.value ?? "";
const num = (row: GaRow, i: number) => {
  const n = Number(row.metricValues?.[i]?.value ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
/** Google's placeholders for "no value". */
const known = (value: string) => (value && value !== "(not set)" && value !== "(other)" ? value : UNKNOWN);

/** "20240105" → "2024-01-05"; null for anything else. */
export function gaDate(value: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** A GA page path as Analytica keys pages: no leading slash, no query or fragment ("" is the home page). */
export function pageKey(path: string): string {
  if (!path || path === "(not set)") return UNKNOWN;
  return path.split(/[?#]/)[0].replace(/^\/+/, "").slice(0, 1000);
}

const OS_NAMES: Record<string, string> = { Macintosh: "MacOS", "Mac OS X": "MacOS" };

/** One GA value as the matching Analytica card shows it. */
export function dimensionValue(dimension: Dimension, row: GaRow): string {
  switch (dimension) {
    case "page":
      return pageKey(text(row, 1));
    case "source": {
      const source = text(row, 1);
      return source === "(direct)" || !source || source === "(not set)" ? "direct" : source.slice(0, 1000);
    }
    case "type": {
      // GA writes "(direct)", "(none)", "(organic)"... where a value is missing.
      const value = (i: number) => (/^\(.*\)$/.test(text(row, i)) ? null : text(row, i) || null);
      return trafficType({ source: value(1) ?? "direct", medium: value(2), campaign: value(3) });
    }
    case "city":
      return [known(text(row, 1)), known(text(row, 2)), known(text(row, 3))].join("|");
    case "device":
      return known(text(row, 1)).toLowerCase() === "unknown" ? UNKNOWN : text(row, 1).toLowerCase();
    case "os": {
      const os = known(text(row, 1));
      return OS_NAMES[os] ?? os;
    }
    default:
      return known(text(row, 1));
  }
}

/** The daily report's rows. GA's bounce is a session that wasn't engaged. */
export function mapDaily(rows: GaRow[]): DailyRow[] {
  const out: DailyRow[] = [];
  for (const row of rows) {
    const day = gaDate(text(row, 0));
    if (!day) continue;
    const visits = Math.round(num(row, 1));
    out.push({
      day,
      visitors: Math.round(num(row, 0)),
      visits,
      page_views: Math.round(num(row, 2)),
      bounces: Math.max(0, visits - Math.round(num(row, 3))),
      duration_s: Math.round(num(row, 4) * visits),
    });
  }
  return out;
}

/** A breakdown report's rows, keeping only `days`, with values that map to the same key summed. */
export function mapBreakdown(dimension: Dimension, rows: GaRow[], days: ReadonlySet<string>): BreakdownRow[] {
  const sums = new Map<string, BreakdownRow>();
  for (const row of rows) {
    const day = gaDate(text(row, 0));
    if (!day || !days.has(day)) continue;
    const count = Math.round(num(row, 0));
    if (!count) continue;
    const value = dimensionValue(dimension, row);
    const key = `${day}|${value}`;
    const sum = sums.get(key) ?? { day, dimension, value, count: 0 };
    sum.count += count;
    sums.set(key, sum);
  }
  return [...sums.values()];
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);

/**
 * Days to import: from the property's creation up to the day before the site's
 * first native page view (yesterday when there is none). Null when that's empty.
 */
export function importRange(propertyCreated: string, firstNativeView: string | null, now: number): { start: string; end: string } | null {
  const created = Date.parse(propertyCreated);
  if (!Number.isFinite(created)) return null;
  const start = isoDay(created);
  const until = firstNativeView ? Date.parse(firstNativeView) : now;
  const end = isoDay(dayMs(isoDay(until)) - DAY_MS);
  return start <= end ? { start, end } : null;
}

/** The range cut at calendar years, one Data API date range each. */
export function yearChunks(start: string, end: string): { startDate: string; endDate: string }[] {
  const chunks: { startDate: string; endDate: string }[] = [];
  for (let from = start; from <= end; ) {
    const yearEnd = `${from.slice(0, 4)}-12-31`;
    const to = yearEnd < end ? yearEnd : end;
    chunks.push({ startDate: from, endDate: to });
    from = isoDay(dayMs(to) + DAY_MS);
  }
  return chunks;
}

export const stepsFor = (start: string, end: string) => yearChunks(start, end).length * GA_REPORTS.length;

export interface Cursor {
  chunk: number;
  report: number;
  offset: number;
}

export const FIRST_CURSOR: Cursor = { chunk: 0, report: 0, offset: 0 };

/** Where to go after a request that returned `received` of `rowCount` rows. */
export function nextCursor(cursor: Cursor, received: number, rowCount: number): { cursor: Cursor; stepDone: boolean } {
  if (received > 0 && cursor.offset + received < rowCount) {
    return { cursor: { ...cursor, offset: cursor.offset + received }, stepDone: false };
  }
  const report = cursor.report + 1;
  return report < GA_REPORTS.length
    ? { cursor: { chunk: cursor.chunk, report, offset: 0 }, stepDone: true }
    : { cursor: { chunk: cursor.chunk + 1, report: 0, offset: 0 }, stepDone: true };
}

// --- The worker ---

export class GoogleApiError extends Error {
  constructor(
    readonly kind: "revoked" | "denied" | "retry",
    message: string
  ) {
    super(message);
  }
}

export interface GoogleClient {
  refresh(refreshToken: string): Promise<{ accessToken: string; expiresAt: number }>;
  runReport(
    accessToken: string,
    propertyId: string,
    body: { dimensions: { name: string }[]; metrics: { name: string }[]; dateRanges: { startDate: string; endDate: string }[]; limit: number; offset: number; keepEmptyRows: boolean }
  ): Promise<{ rows: GaRow[]; rowCount: number }>;
}

export interface ImportJob {
  id: string;
  domain: string;
  property_id: string;
  range_start: string;
  range_end: string;
  cursor: Cursor | null;
  step: number;
  page_views: number;
  last_progress_at: string | null;
  created_at: string;
}

/** How long a claimed import is held; shorter than the cron interval so the next tick can take it. */
export const CLAIM_MS = 55_000;

export interface ImportStore {
  /** Take the oldest queued/running import not held, marking it running and held for CLAIM_MS. */
  claimNext(now: number): Promise<ImportJob | null>;
  tokens(id: string): Promise<{ refresh_token: string; access_token: string | null; expires_at: string | null } | null>;
  saveAccessToken(id: string, accessToken: string, expiresAt: number): Promise<void>;
  /** Insert days not held by any import of the domain; returns the days actually kept. */
  insertDaily(job: ImportJob, rows: DailyRow[]): Promise<DailyRow[]>;
  /** Days this import holds within [from, to]. */
  heldDays(id: string, from: string, to: string): Promise<Set<string>>;
  insertBreakdown(job: ImportJob, rows: BreakdownRow[]): Promise<void>;
  saveProgress(id: string, progress: { cursor: Cursor; step: number; page_views: number; last_progress_at: string }): Promise<void>;
  /** Done or failed: unlock, stamp, and delete the import's Google tokens. False if the import is gone. */
  finish(id: string, status: "done" | "failed", error: string | null, now: number): Promise<void>;
  release(id: string): Promise<void>;
}

export const FAILURE_TEXT = {
  revoked: "Google access was removed. Connect Google again and start a new import.",
  denied: "Google refused access to this property. Check you can still see it in Google Analytics.",
  stalled: "Google kept refusing for a day. Try a new import later.",
} as const;

/** The import's access token, refreshed when it expires within a minute. */
export async function accessToken(store: ImportStore, google: GoogleClient, importId: string, now: number): Promise<string> {
  const saved = await store.tokens(importId);
  if (!saved) throw new GoogleApiError("revoked", "no tokens");
  if (saved.access_token && saved.expires_at && Date.parse(saved.expires_at) > now + 60_000) return saved.access_token;
  const fresh = await google.refresh(saved.refresh_token);
  await store.saveAccessToken(importId, fresh.accessToken, fresh.expiresAt);
  return fresh.accessToken;
}

/** One request: fetch a page of one report for one year and store it. Returns false when the import is finished. */
async function runStep(store: ImportStore, google: GoogleClient, job: ImportJob, now: number): Promise<boolean> {
  const chunks = yearChunks(job.range_start, job.range_end);
  const cursor = job.cursor ?? FIRST_CURSOR;
  if (cursor.chunk >= chunks.length) return false;
  const chunk = chunks[cursor.chunk];
  const report = GA_REPORTS[cursor.report];
  const token = await accessToken(store, google, job.id, now);
  const { rows, rowCount } = await google.runReport(token, job.property_id, {
    dimensions: report.dimensions.map((name) => ({ name })),
    metrics: report.metrics.map((name) => ({ name })),
    dateRanges: [chunk],
    limit: ROWS_PER_REQUEST,
    offset: cursor.offset,
    keepEmptyRows: false,
  });

  let added = 0;
  if (report.key === "daily") {
    const kept = await store.insertDaily(job, mapDaily(rows));
    added = kept.reduce((sum, row) => sum + row.page_views, 0);
  } else {
    const days = await store.heldDays(job.id, chunk.startDate, chunk.endDate);
    const mapped = mapBreakdown(report.key, rows, days);
    if (mapped.length) await store.insertBreakdown(job, mapped);
  }

  const next = nextCursor(cursor, rows.length, rowCount);
  job.cursor = next.cursor;
  job.step += next.stepDone ? 1 : 0;
  job.page_views += added;
  job.last_progress_at = new Date(now).toISOString();
  await store.saveProgress(job.id, { cursor: job.cursor, step: job.step, page_views: job.page_views, last_progress_at: job.last_progress_at });
  return job.cursor.chunk < chunks.length;
}

/**
 * Advance imports until `deadline`. Google errors that may pass (quota, 5xx)
 * leave the import for the next tick; revoked or denied access fails it.
 */
export async function runImports(
  store: ImportStore,
  google: GoogleClient,
  deadline: number,
  clock: () => number = Date.now
): Promise<{ steps: number; finished: number; failed: number }> {
  const result = { steps: 0, finished: 0, failed: 0 };
  while (clock() < deadline) {
    const job = await store.claimNext(clock());
    if (!job) break;
    try {
      let more = true;
      while (more && clock() < deadline) {
        more = await runStep(store, google, job, clock());
        result.steps += 1;
      }
      if (!more) {
        await store.finish(job.id, "done", null, clock());
        result.finished += 1;
      } else {
        await store.release(job.id);
      }
    } catch (error) {
      if (error instanceof GoogleApiError && error.kind !== "retry") {
        await store.finish(job.id, "failed", FAILURE_TEXT[error.kind], clock());
        result.failed += 1;
      } else {
        const since = Date.parse(job.last_progress_at ?? job.created_at);
        if (clock() - since > GIVE_UP_AFTER_MS) {
          await store.finish(job.id, "failed", FAILURE_TEXT.stalled, clock());
          result.failed += 1;
        } else if (!(error instanceof GoogleApiError)) {
          console.error("Import step failed:", error instanceof Error ? error.message : "unknown");
        }
        // Otherwise it stays held until its claim runs out, so this run moves on and a later tick retries it.
      }
    }
  }
  return result;
}
