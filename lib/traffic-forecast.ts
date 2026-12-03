// Expected traffic: the normal range of page views for each hour, learned from
// the same hour of the same weekday in the last 4 weeks, and the alert rule
// "traffic is below that range". Simple on purpose: a median and its spread,
// no model to train. Hours are UTC, so around a daylight-saving change the
// pattern is one hour off for a week. Pure: no database or network access.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

export const FORECAST = {
  weeks: 4, // same hour in each of the last 4 weeks
  minSamples: 2,
  readyDays: 14,
  alertHours: 3,
  minExpected: 30, // expected views over the alert window; below this, no alerts
  maxShare: 0.6, // and actual must be at most 60% of expected
  horizonHours: 48,
} as const;

export interface HourRow {
  hour: string;
  views: number | string; // bigint arrives as a string from PostgREST
}

export interface Hourly {
  counts: Map<number, number>; // hour start (ms) → views; hours inside the loaded range default to 0
  from: number; // first loaded hour
  to: number; // end of the loaded range (exclusive)
  firstData: number | null; // first hour with any views
}

export interface Expected {
  expected: number;
  lower: number;
  upper: number;
}

export interface ForecastPoint {
  t: number;
  actual: number | null; // null for the current (unfinished) hour and the future
  expected: number | null;
  lower: number | null;
  upper: number | null;
  below: boolean;
}

export const hourStart = (ms: number) => Math.floor(ms / HOUR) * HOUR;

/** The RPC rows as a lookup with every hour in [from, to) present (missing hours are 0). */
export function toHourly(rows: HourRow[], from: number, to: number): Hourly {
  const start = hourStart(from);
  const counts = new Map<number, number>();
  for (let t = start; t < to; t += HOUR) counts.set(t, 0);
  let firstData: number | null = null;
  for (const row of rows) {
    const t = hourStart(Date.parse(row.hour));
    const views = Number(row.views);
    if (!counts.has(t) || !(views > 0)) continue;
    counts.set(t, views);
    if (firstData === null || t < firstData) firstData = t;
  }
  return { counts, from: start, to, firstData };
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Median absolute deviation: a spread that one odd week can't blow up. */
export function mad(values: number[]): number {
  const m = median(values);
  return median(values.map((v) => Math.abs(v - m)));
}

/**
 * The normal range for hour `t`, or null while there are fewer than 2 earlier
 * weeks to learn from. Hours before the site's first page view don't count as
 * samples, so a new site isn't expected to have zero traffic.
 */
export function expectedAt(data: Hourly, t: number): Expected | null {
  if (data.firstData === null) return null;
  const samples: number[] = [];
  for (let k = 1; k <= FORECAST.weeks; k++) {
    const at = t - k * WEEK;
    if (at < data.firstData) continue;
    const v = data.counts.get(at);
    if (v !== undefined) samples.push(v);
  }
  if (samples.length < FORECAST.minSamples) return null;
  const expected = median(samples);
  // 2 × the robust spread, but never narrower than the count noise of a small site (2√n) or 1 view.
  const width = Math.max(2 * 1.4826 * mad(samples), 2 * Math.sqrt(expected), 1);
  return { expected, lower: Math.max(0, expected - width), upper: expected + width };
}

/** Actual and expected per hour from `from` to `to`; `now` splits finished hours from the rest. */
export function forecast(data: Hourly, from: number, to: number, now: number): ForecastPoint[] {
  const current = hourStart(now);
  const points: ForecastPoint[] = [];
  for (let t = hourStart(from); t < to; t += HOUR) {
    const e = expectedAt(data, t);
    // No actual before the first view (the site wasn't sending yet), for the unfinished hour, or the future.
    const seen = data.firstData !== null && t >= data.firstData;
    const actual = seen && t < current ? (data.counts.get(t) ?? null) : null;
    points.push({
      t,
      actual,
      expected: e?.expected ?? null,
      lower: e?.lower ?? null,
      upper: e?.upper ?? null,
      below: actual !== null && e !== null && actual < e.lower,
    });
  }
  return points;
}

export type Readiness = { state: "learning"; days: number } | { state: "low_traffic"; perHour: number } | { state: "ready"; perHour: number };

/** Learning until 2 weeks of history; then "low traffic" while a 3-hour window averages under the alert minimum. */
export function readiness(data: Hourly, now: number): Readiness {
  if (data.firstData === null) return { state: "learning", days: 0 };
  const days = Math.floor((hourStart(now) - data.firstData) / DAY);
  if (days < FORECAST.readyDays) return { state: "learning", days };
  let views = 0;
  let hours = 0;
  for (const [t, v] of data.counts) {
    if (t >= data.firstData && t < hourStart(now)) {
      views += v;
      hours++;
    }
  }
  const perHour = hours ? views / hours : 0;
  return perHour * FORECAST.alertHours < FORECAST.minExpected ? { state: "low_traffic", perHour } : { state: "ready", perHour };
}

export interface BelowRange {
  fire: boolean;
  actual: number;
  expected: number;
  lower: number;
  upper: number;
}

/**
 * The traffic alert: the last 3 finished hours together are below their normal
 * range, at most 60% of what was expected, with enough expected traffic to mean
 * something, and the site isn't down (the downtime alert covers that).
 */
export function detectBelowRange(data: Hourly, now: number, siteDown: boolean): BelowRange {
  const end = hourStart(now);
  const sums = { actual: 0, expected: 0, lower: 0, upper: 0 };
  let complete = true;
  for (let t = end - FORECAST.alertHours * HOUR; t < end; t += HOUR) {
    const e = expectedAt(data, t);
    if (!e) complete = false;
    sums.actual += data.counts.get(t) ?? 0;
    sums.expected += e?.expected ?? 0;
    sums.lower += e?.lower ?? 0;
    sums.upper += e?.upper ?? 0;
  }
  const fire =
    complete &&
    !siteDown &&
    sums.expected >= FORECAST.minExpected &&
    sums.actual < sums.lower &&
    sums.actual <= FORECAST.maxShare * sums.expected;
  return {
    fire,
    actual: sums.actual,
    expected: Math.round(sums.expected),
    lower: Math.round(sums.lower),
    upper: Math.round(sums.upper),
  };
}

/** The span the alert rule needs loaded: 4 weeks before the first hour it checks, up to now. */
export const alertSpan = (now: number) => ({ from: hourStart(now) - FORECAST.alertHours * HOUR - FORECAST.weeks * WEEK, to: now });

/** The span the panel loads: 4 weeks before the first shown hour, up to now (the future needs no data). */
export const panelSpan = (now: number, shownDays: number) => ({ from: hourStart(now) - shownDays * DAY - FORECAST.weeks * WEEK, to: now });
