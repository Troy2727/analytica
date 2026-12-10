// Counts over time for the Sources and Events charts: one line per chosen key
// plus a total, in hourly or daily buckets (the traffic chart's rule).

import { isHourly, timeframeEnd, timeframeStart, timeframeUntil } from "@/lib/timeframe";

export interface SeriesPoint {
  at: number; // bucket start, ms
  total: number;
  [key: string]: number;
}

/** Where the i-th key's count is stored on a point; row values like "total" or "at" can't collide. */
export const lineKey = (i: number) => `l${i}`;

const HOUR = 60 * 60 * 1000;

function bucketStart(ms: number, hourly: boolean): number {
  const d = new Date(ms);
  if (hourly) d.setMinutes(0, 0, 0);
  else d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function nextBucket(ms: number, hourly: boolean): number {
  if (hourly) return ms + HOUR;
  const d = new Date(ms);
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

/**
 * Rows counted per bucket from the timeframe's start (or the first row, for
 * Lifetime) to `asOf`. `keyOf` names the line a row belongs to; rows whose key
 * is not in `keys` count toward the total only.
 */
export function countSeries<T extends { created_at: string }>(
  rows: T[],
  keyOf: (row: T) => string,
  keys: string[],
  timeframe: string,
  asOf: number
): SeriesPoint[] {
  const hourly = isHourly(timeframe);
  const times = rows.map((r) => Date.parse(r.created_at));
  const { points, index } = emptyPoints(times.length ? Math.min(...times) : null, keys, timeframe, asOf);

  const line = new Map(keys.map((key, k) => [key, lineKey(k)]));
  rows.forEach((row, i) => {
    const point = index.get(bucketStart(times[i], hourly));
    if (!point) return;
    point.total += 1;
    const field = line.get(keyOf(row));
    if (field) point[field] += 1;
  });
  return points;
}

/** Zeroed points from the timeframe's start (or `first`, for Lifetime) to `asOf`, and each by its start. */
function emptyPoints(first: number | null, keys: string[], timeframe: string, asOf: number) {
  const hourly = isHourly(timeframe);
  const start = timeframeStart(timeframe, asOf)?.getTime() ?? first ?? asOf;
  const points: SeriesPoint[] = [];
  const index = new Map<number, SeriesPoint>();
  // The last moment inside the period: now, or just before a calendar range's fixed end.
  const last = timeframeUntil(timeframe) === null ? asOf : timeframeEnd(timeframe, asOf) - 1;
  for (let at = bucketStart(start, hourly); at <= last; at = nextBucket(at, hourly)) {
    const point: SeriesPoint = { at, total: 0 };
    keys.forEach((_, k) => (point[lineKey(k)] = 0));
    points.push(point);
    index.set(at, point);
  }
  return { points, index };
}

/** A bucket the database counted: its local start ("YYYY-MM-DDTHH:MM:SS"), the total and each drawn key's count. */
export interface CountedBucket {
  at: string;
  total: number;
  counts: Record<string, number>;
}

/** countSeries' points from counts the database made per bucket; `first` is the first row's time, for Lifetime. */
export function seriesFromBuckets(buckets: CountedBucket[], first: number | null, keys: string[], timeframe: string, asOf: number): SeriesPoint[] {
  const { points, index } = emptyPoints(first, keys, timeframe, asOf);
  for (const bucket of buckets) {
    // Local wall-clock starts without an offset, which Date reads as this browser's time.
    const point = index.get(new Date(bucket.at).getTime());
    if (!point) continue;
    point.total += bucket.total;
    keys.forEach((key, k) => (point[lineKey(k)] += bucket.counts[key] ?? 0));
  }
  return points;
}
