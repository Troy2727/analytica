import { test, expect } from "@playwright/test";
import { detectBelowRange, expectedAt, forecast, mad, median, readiness, toHourly, type HourRow } from "@/lib/traffic-forecast";

// --- Expected traffic (pure functions, no page) ---

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-02T12:20:00Z"); // 20 minutes into the 12:00 hour

/** Hourly rows from `days` ago until now; `views(t)` decides each hour. */
function history(days: number, views: (t: number) => number): HourRow[] {
  const rows: HourRow[] = [];
  const start = Math.floor(NOW / HOUR) * HOUR - days * DAY;
  for (let t = start; t <= NOW; t += HOUR) {
    const v = views(t);
    if (v > 0) rows.push({ hour: new Date(t).toISOString(), views: String(v) }); // bigint arrives as text
  }
  return rows;
}
const load = (rows: HourRow[], days = 29) => toHourly(rows, NOW - days * DAY, NOW);
const daily = (t: number) => (new Date(t).getUTCHours() >= 8 && new Date(t).getUTCHours() < 20 ? 40 : 4); // busy days, quiet nights

test("median and median absolute deviation", () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 3, 2])).toBe(2.5);
  expect(mad([1, 2, 3, 4, 100])).toBe(1); // one odd week doesn't blow up the spread
});

test("missing hours count as zero; text counts are numbers", () => {
  const data = load([{ hour: new Date(NOW - 2 * HOUR).toISOString(), views: "7" }], 1);
  expect(data.counts.get(Math.floor(NOW / HOUR) * HOUR - 2 * HOUR)).toBe(7);
  expect(data.counts.get(Math.floor(NOW / HOUR) * HOUR - 3 * HOUR)).toBe(0);
  expect(data.firstData).toBe(Math.floor(NOW / HOUR) * HOUR - 2 * HOUR);
});

test("expected range: same hour in earlier weeks, with a count-noise floor", () => {
  const data = load(history(28, daily));
  const noon = Math.floor(NOW / HOUR) * HOUR;
  const busy = expectedAt(data, noon)!;
  expect(busy.expected).toBe(40);
  // identical weeks have no spread, so the floor 2√40 ≈ 12.6 sets the width
  expect(busy.lower).toBeCloseTo(40 - 2 * Math.sqrt(40));
  expect(busy.upper).toBeCloseTo(40 + 2 * Math.sqrt(40));
  const night = expectedAt(data, noon - 10 * HOUR)!; // 02:00
  expect(night.expected).toBe(4);
  expect(night.lower).toBe(0);
});

test("a new site is learning: hours before its first view are not samples", () => {
  const noon = Math.floor(NOW / HOUR) * HOUR;
  const tenDays = load(history(10, daily)); // 10 days of history inside a 29-day load
  expect(expectedAt(tenDays, noon)).toBeNull(); // 1 week back has data, 2 weeks back is before the first view
  expect(readiness(tenDays, NOW)).toEqual({ state: "learning", days: 10 });
  const fifteenDays = load(history(15, daily));
  expect(expectedAt(fifteenDays, noon)!.expected).toBe(40); // 2 earlier weeks: enough for a range
  expect(readiness(fifteenDays, NOW).state).toBe("ready");
  expect(readiness(load([]), NOW)).toEqual({ state: "learning", days: 0 });
  // Before the first view there is no actual (not a run of zeros)
  const shown = forecast(tenDays, noon - 12 * DAY, noon, NOW);
  expect(shown[0].actual).toBeNull();
  expect(shown.at(-1)!.actual).toBe(40);
});

test("readiness: ready, or low traffic below the alert minimum", () => {
  expect(readiness(load(history(28, daily)), NOW).state).toBe("ready"); // ~22/h
  expect(readiness(load(history(28, () => 2)), NOW).state).toBe("low_traffic"); // 6 per 3 h
});

test("forecast: finished hours have actuals, the current hour and the future don't; low hours are flagged", () => {
  const H = Math.floor(NOW / HOUR) * HOUR;
  const rows = history(28, (t) => (t >= H - 3 * HOUR ? 5 : daily(t))); // 09:00 onwards collapses to 5
  const data = load(rows);
  const points = forecast(data, H - 6 * HOUR, H + 2 * HOUR, NOW);
  expect(points).toHaveLength(8);
  const current = points.find((p) => p.t === Math.floor(NOW / HOUR) * HOUR)!;
  expect(current.actual).toBeNull();
  expect(points.at(-1)!.actual).toBeNull();
  expect(points.at(-1)!.expected).toBe(40); // the future still has a range
  const collapsed = points.filter((p) => p.below);
  expect(collapsed.length).toBe(3); // 09:00, 10:00, 11:00 finished hours at 5 vs ~40
});

test("traffic alert: fires below the range, not on low volume, a tight band, or a down site", () => {
  const collapsed = load(history(28, (t) => (t >= NOW - 3 * HOUR - HOUR ? 5 : daily(t))));
  const result = detectBelowRange(collapsed, NOW, false);
  expect(result).toMatchObject({ fire: true, actual: 15, expected: 120 });
  expect(result.lower).toBeLessThan(120);
  expect(result.upper).toBeGreaterThan(120);

  expect(detectBelowRange(collapsed, NOW, true).fire).toBe(false); // site down: the downtime alert covers it
  expect(detectBelowRange(load(history(28, daily)), NOW, false).fire).toBe(false); // normal day

  // Low volume: expected 3 × 6 = 18 < 30, even a total stop doesn't alert.
  const small = load(history(28, (t) => (t >= NOW - 4 * HOUR ? 0 : 6)));
  expect(detectBelowRange(small, NOW, false).fire).toBe(false);

  // A dip that is below the band but still over 60% of expected doesn't alert.
  const steady = load(history(28, (t) => (t >= NOW - 4 * HOUR ? 700 : 1000)));
  const dip = detectBelowRange(steady, NOW, false);
  expect(dip.actual).toBeLessThan(dip.lower);
  expect(dip.fire).toBe(false);

  // Not enough history for every hour: no alert.
  expect(detectBelowRange(load(history(8, daily)), NOW, false).fire).toBe(false);
});
