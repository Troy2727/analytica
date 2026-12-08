// The small trend bars inside the dashboard's stat tiles: the main chart's
// buckets with the quiet hours/days filled in, merged down to a few dozen bars.

import { type Bucket, bucketStart, buildBuckets } from "@/lib/buckets";
import { addImportedDays, type ImportedDay } from "@/lib/imported";
import { isHourly, timeframeEnd, timeframeStart, timeframeUntil, withinTimeframe } from "@/lib/timeframe";
import type { PageView, Visit } from "@/types";

export type SparkMetric = "visits" | "pageViews" | "bounceRate" | "visitDuration" | "pagesPerSession";

export const MAX_BARS = 30;
/** The tallest bar's share of the slot, leaving headroom above it. */
export const TALLEST_PCT = 73;
/** A non-zero value is drawn at least this tall (2 px of the 40 px slot). */
export const MIN_PCT = 5;

const HOUR_MS = 60 * 60 * 1000;

/** The bucket after `start`: the next hour, or the next local calendar day (a daylight-saving day is one step). */
function nextStart(start: number, hourly: boolean): number {
  if (hourly) return start + HOUR_MS;
  const date = new Date(start);
  date.setDate(date.getDate() + 1);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Visits-weighted mean of the members' rates, skipping buckets without one. */
function weightedRate(members: Bucket[], key: "bounceRate" | "visitDuration"): number | null {
  const rated = members.filter((b) => b[key] !== null);
  if (!rated.length) return null;
  const weight = rated.reduce((sum, b) => sum + b.visits, 0);
  const total = weight
    ? rated.reduce((sum, b) => sum + (b[key] as number) * b.visits, 0) / weight
    : rated.reduce((sum, b) => sum + (b[key] as number), 0) / rated.length;
  return Math.round(total);
}

/**
 * Consecutive buckets merged in runs so at most `maxBars` remain. Counts are summed;
 * bounce rate and duration are approximated by the visits-weighted mean of the members.
 */
export function mergeRuns(buckets: Bucket[], maxBars = MAX_BARS): Bucket[] {
  if (buckets.length <= maxBars) return buckets;
  const size = Math.ceil(buckets.length / maxBars);
  const merged: Bucket[] = [];
  for (let i = 0; i < buckets.length; i += size) {
    const members = buckets.slice(i, i + size);
    merged.push({
      start: members[0].start,
      pageViews: members.reduce((sum, b) => sum + b.pageViews, 0),
      visits: members.reduce((sum, b) => sum + b.visits, 0),
      bounceRate: weightedRate(members, "bounceRate"),
      visitDuration: weightedRate(members, "visitDuration"),
    });
  }
  return merged;
}

/**
 * One bucket per hour (24 hours or less) or day across the timeframe, the same
 * buckets as the traffic chart but with empty ones filled in, merged to `maxBars`.
 * Lifetime runs from the first to the last bucket with data.
 */
export function sparkBuckets({
  pageViews,
  visits,
  timeframe,
  asOf,
  imported,
  maxBars = MAX_BARS,
}: {
  pageViews: PageView[];
  visits: Visit[];
  timeframe: string;
  /** The moment the timeframe is measured back from; defaults to now. */
  asOf?: number;
  imported?: ImportedDay[];
  maxBars?: number;
}): Bucket[] {
  const hourly = isHourly(timeframe);
  const now = asOf ?? Date.now();
  const native = buildBuckets(withinTimeframe(pageViews, timeframe, now), withinTimeframe(visits, timeframe, now), hourly);
  const filled = hourly ? native : addImportedDays(native, imported ?? []);
  const byStart = new Map(filled.map((b) => [b.start, b]));

  const windowStart = timeframeStart(timeframe, now);
  const first = windowStart ? bucketStart(windowStart.toISOString(), hourly) : filled[0]?.start;
  const last = windowStart ? bucketStart(new Date(timeframeUntil(timeframe) === null ? now : timeframeEnd(timeframe, now) - 1).toISOString(), hourly) : filled[filled.length - 1]?.start;
  if (first === undefined || last === undefined) return [];

  const buckets: Bucket[] = [];
  for (let start = first; start <= last; start = nextStart(start, hourly)) {
    buckets.push(byStart.get(start) ?? { start, pageViews: 0, visits: 0, bounceRate: null, visitDuration: null });
  }
  return mergeRuns(buckets, maxBars);
}

/** A bucket's value for one tile; rates are null when the bucket has no sessions. */
export function sparkValue(bucket: Bucket, metric: SparkMetric): number | null {
  if (metric === "pagesPerSession") return bucket.visits ? bucket.pageViews / bucket.visits : null;
  return bucket[metric];
}

/** One bar: its height as a % of the slot, a faint 1 px stub for exactly 0, or nothing for no data. */
export type SparkBar = { pct: number; stub?: boolean } | null;

/**
 * Bar heights from zero: the largest value reaches `TALLEST_PCT` (bounce rate uses a
 * fixed 0-100 scale), anything above 0 is at least `MIN_PCT`. Fewer than 3 points or
 * nothing but zeros and gaps gives no bars at all.
 */
export function sparkHeights(values: (number | null)[], metric: SparkMetric): SparkBar[] {
  if (values.length < 3 || values.every((v) => !v)) return [];
  const top = metric === "bounceRate" ? 100 : Math.max(...values.map((v) => v ?? 0));
  return values.map((v) => {
    if (v === null) return null;
    if (v === 0) return { pct: 0, stub: true };
    return { pct: Math.max(MIN_PCT, (v / top) * TALLEST_PCT) };
  });
}

/** "Trend: peak 120 on Nov 5, low 3 on Nov 9" for screen readers; never repeats the tile's label. */
export function sparkSummary(buckets: Bucket[], metric: SparkMetric, format: (n: number) => string, hourly: boolean): string {
  const points = buckets
    .map((b) => ({ start: b.start, value: sparkValue(b, metric) }))
    .filter((p): p is { start: number; value: number } => p.value !== null);
  if (!points.length) return "";
  const when = (ms: number) =>
    hourly
      ? new Date(ms).toLocaleTimeString("en-US", { hour: "numeric" })
      : new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const peak = points.reduce((a, b) => (b.value > a.value ? b : a));
  const low = points.reduce((a, b) => (b.value < a.value ? b : a));
  return `Trend: peak ${format(peak.value)} on ${when(peak.start)}, low ${format(low.value)} on ${when(low.start)}`;
}
