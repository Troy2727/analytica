/** Timeframes offered on the site page. `value` is what the select stores. */
export const TIMEFRAMES = [
  { value: "0", label: "Lifetime", hours: Infinity },
  { value: "last 1 hour", label: "Last 1 hour", hours: 1 },
  { value: "last 1 day", label: "Last 1 day", hours: 24 },
  { value: "last 7 days", label: "Last 7 days", hours: 24 * 7 },
  { value: "last 28 days", label: "Last 28 days", hours: 24 * 28 },
  { value: "last 30 days", label: "Last 30 days", hours: 24 * 30 },
  { value: "last 90 days", label: "Last 90 days", hours: 24 * 90 },
  { value: "last 365 days", label: "Last 365 days", hours: 24 * 365 },
] as const;

export type Timeframe = (typeof TIMEFRAMES)[number]["value"];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Besides the rolling timeframes above, a timeframe can be a calendar range picked in the
 * date range picker: "range:<startMs>:<endMs>", with an empty end for one that runs up to now
 * (Today, This month). lib/date-range.ts makes them from the site's timezone.
 */
export const rangeTimeframe = (start: number, end: number | null) => `range:${start}:${end ?? ""}`;

function parseRange(timeframe: string): { start: number; end: number | null } | null {
  const m = /^range:(\d+):(\d*)$/.exec(timeframe);
  return m ? { start: Number(m[1]), end: m[2] ? Number(m[2]) : null } : null;
}

function hoursIn(timeframe: string): number {
  return TIMEFRAMES.find((t) => t.value === timeframe)?.hours ?? Infinity;
}

/** Earliest timestamp inside the timeframe, or null for "Lifetime". */
export function timeframeStart(timeframe: string, now = Date.now()): Date | null {
  const range = parseRange(timeframe);
  if (range) return new Date(range.start);
  const hours = hoursIn(timeframe);
  return Number.isFinite(hours) ? new Date(now - hours * HOUR_MS) : null;
}

/** A calendar range's fixed end (exclusive), or null when the timeframe runs up to now. */
export function timeframeUntil(timeframe: string): number | null {
  return parseRange(timeframe)?.end ?? null;
}

/** Where the timeframe stops as of `now`: its fixed end if that is earlier, else `now`. */
export function timeframeEnd(timeframe: string, now = Date.now()): number {
  const until = timeframeUntil(timeframe);
  return until === null ? now : Math.min(until, now);
}

/** Keep only rows created within the timeframe. */
export function withinTimeframe<T extends { created_at: string }>(
  rows: T[],
  timeframe: string,
  now = Date.now()
): T[] {
  const start = timeframeStart(timeframe, now);
  const until = timeframeUntil(timeframe);
  if (!start) return rows;
  return rows.filter((row) => {
    const at = new Date(row.created_at);
    return at >= start && (until === null || at.getTime() < until);
  });
}

export interface ComparisonWindows {
  currentStart: number;
  currentEnd: number;
  previousStart: number; // inclusive
  previousEnd: number; // exclusive
  windowMs: number; // how far back the previous period sits: currentStart - previousStart
}

/**
 * What the current period is compared with: the same length just before ("previous"), that
 * moved back to the same weekdays ("weekday"), the same dates a year earlier ("year"), or a
 * picked calendar range (a "range:" timeframe).
 */
export type CompareWith = "previous" | "weekday" | "year" | string;

const yearEarlier = (ms: number) => {
  const d = new Date(ms);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return d.getTime();
};

/**
 * The timeframe as of `asOf` and the period it is compared with, or null when there is no
 * previous period (Lifetime, unknown values).
 */
export function comparisonWindows(timeframe: string, asOf: number, compareWith: CompareWith = "previous"): ComparisonWindows | null {
  const start = timeframeStart(timeframe, asOf);
  if (!start) return null;
  const currentStart = start.getTime();
  const currentEnd = timeframeEnd(timeframe, asOf);
  const window = (previousStart: number, previousEnd: number) => ({
    currentStart,
    currentEnd,
    previousStart,
    previousEnd,
    windowMs: currentStart - previousStart,
  });

  const picked = parseRange(compareWith);
  if (picked) return window(picked.start, picked.end ?? picked.start + (currentEnd - currentStart));
  if (compareWith === "year") return window(yearEarlier(currentStart), yearEarlier(currentEnd));

  // Calendar ranges move back by whole days, so "Today so far" meets yesterday up to the same time.
  const range = parseRange(timeframe);
  const length = currentEnd - currentStart;
  let shift = !range ? length : range.end === null ? Math.ceil(length / DAY_MS) * DAY_MS : Math.round(length / DAY_MS) * DAY_MS;
  if (compareWith === "weekday") shift = Math.ceil(shift / (7 * DAY_MS)) * 7 * DAY_MS;
  return window(currentStart - shift, currentEnd - shift);
}

/** True for timeframes short enough to chart by hour instead of by day. */
export function isHourly(timeframe: string): boolean {
  const range = parseRange(timeframe);
  if (range) return (range.end ?? Date.now()) - range.start <= 25 * HOUR_MS; // a day with a clock change can last 25 hours
  return hoursIn(timeframe) <= 24;
}
