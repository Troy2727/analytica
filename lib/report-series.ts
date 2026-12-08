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
  const start = timeframeStart(timeframe, asOf)?.getTime() ?? (times.length ? Math.min(...times) : asOf);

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
