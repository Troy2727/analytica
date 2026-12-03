import { test, expect } from "@playwright/test";
import {
  allowedBad,
  burnRate,
  burndown,
  checkBurn,
  formatBudget,
  formatBurn,
  formatMinutes,
  formatSli,
  remainingBudget,
  statusOf,
  targetError,
  windowCounts,
  type SeriesPoint,
} from "@/lib/health-targets";

// --- Health target math (pure functions, no page) ---

const MIN = 60_000;
const NOW = Date.parse("2026-12-02T12:00:00Z");

/** 5-minute uptime buckets over the last 6 h; `failedAt` lists minutes-ago of failed checks. */
function checks(failedAt: number[] = [], spanMin = 360): SeriesPoint[] {
  return Array.from({ length: spanMin / 5 }, (_, i) => {
    const minutesAgo = spanMin - i * 5;
    const failed = failedAt.some((m) => m <= minutesAgo && m > minutesAgo - 5);
    return { bucket: new Date(NOW - minutesAgo * MIN).toISOString(), good: failed ? 0 : 1, total: 1 };
  });
}

test("burn rate and remaining budget", () => {
  // 99.5% target: budget 0.5%. 1% bad = burning twice as fast as allowed, half the budget left... per unit of traffic
  expect(burnRate({ good: 99, total: 100 }, 99.5)).toBeCloseTo(2);
  expect(remainingBudget({ good: 99, total: 100 }, 99.5)).toBeCloseTo(-1);
  expect(remainingBudget({ good: 999, total: 1000 }, 99.5)).toBeCloseTo(0.8);
  expect(burnRate({ good: 0, total: 0 }, 99.5)).toBeNull();
  expect(remainingBudget({ good: 0, total: 0 }, 99.5)).toBeNull();
});

test("burndown only falls and ends at the window's remaining budget", () => {
  const series: SeriesPoint[] = [
    { bucket: "2026-12-01T02:00:00Z", good: 500, total: 500 },
    { bucket: "2026-12-01T00:00:00Z", good: 499, total: 500 }, // out of order on purpose
    { bucket: "2026-12-01T01:00:00Z", good: 498, total: 500 },
  ];
  const points = burndown(series, 99.5);
  expect(points.map((p) => p.bucket)).toEqual(["2026-12-01T00:00:00Z", "2026-12-01T01:00:00Z", "2026-12-01T02:00:00Z"]);
  for (let i = 1; i < points.length; i++) expect(points[i].remaining).toBeLessThanOrEqual(points[i - 1].remaining);
  expect(points.at(-1)!.remaining).toBeCloseTo(remainingBudget({ good: 1497, total: 1500 }, 99.5)!);
  expect(burndown([], 99.5)).toEqual([]);
});

test("status: no data, missed, at risk, on target", () => {
  expect(statusOf({ good: 19, total: 19 }, 99)).toBe("no_data");
  expect(statusOf({ good: 198, total: 200 }, 99.5)).toBe("missed");
  expect(statusOf({ good: 199, total: 200 }, 99.5)).toBe("at_risk"); // exactly on target: budget all spent
  expect(statusOf({ good: 1000, total: 1000 }, 99.5)).toBe("on_target");
  expect(statusOf({ good: 1000, total: 1000 }, 99.5, true)).toBe("at_risk"); // a firing fast burn
  expect(statusOf({ good: 996, total: 1000 }, 99.5)).toBe("at_risk"); // 20% left
  expect(statusOf({ good: 997, total: 1000 }, 99.5)).toBe("on_target"); // 40% left
});

test("windows sum only the buckets inside them", () => {
  const series = checks([3]);
  expect(windowCounts(series, NOW, 15 * MIN)).toEqual({ good: 2, total: 3 });
  expect(windowCounts(series, NOW, 60 * MIN)).toEqual({ good: 11, total: 12 });
  expect(windowCounts(series, NOW, 360 * MIN)).toEqual({ good: 71, total: 72 });
});

test("burn alerts: one failed check never fires, a sustained outage fires fast, a slow leak fires slow", () => {
  const level = (series: SeriesPoint[], target = 99.5) =>
    checkBurn(series, target, NOW)
      .filter((c) => c.fire)
      .map((c) => c.level);

  expect(level(checks())).toEqual([]);
  expect(level(checks([3]))).toEqual([]); // one blip: under the 2-bad-event guard
  expect(level(checks([3, 8, 13]))).toEqual(["fast", "slow"]); // 15 min down right now
  expect(level(checks([40, 45]))).toEqual([]); // two failures 40 min ago: short windows are clean again
  // Slow leak: a failure every 50 min for 6 h, the latest one 20 min ago. 7/72 bad ≈ 19× over 6 h; 1/12 over 1 h, 0/3 over 15 min.
  expect(level(checks([20, 70, 120, 170, 220, 270, 320]))).toEqual(["slow"]);
  // A loose target (90%) shrugs off the same leak.
  expect(level(checks([20, 70, 120, 170, 220, 270, 320]), 90)).toEqual([]);
  // Not enough events in the long window: nothing fires.
  expect(level(checks([3, 8], 30))).toEqual([]);
});

test("the budget in plain words", () => {
  expect(allowedBad("uptime", 99.5, 28)).toBe("That allows 3 h 21 min of downtime in 28 days");
  expect(allowedBad("uptime", 99.9, 7)).toBe("That allows 10 min of downtime in 7 days");
  expect(allowedBad("fast_pages", 75, 28)).toBe("That allows 1 in 4 page loads to be slow");
  expect(allowedBad("error_free", 99.99, 28)).toBe("That allows 1 in 10,000 visits to hit an error");
  expect(formatMinutes(0.5)).toBe("30 s");
  expect(formatMinutes(120)).toBe("2 h");
  expect(formatMinutes(1440 * 2 + 61)).toBe("2 d 1 h");
});

test("number formats", () => {
  expect(formatSli(0.9)).toBe("90.0%");
  expect(formatSli(0.99755)).toBe("99.75%");
  expect(formatSli(0.99999)).toBe("99.99%"); // never rounds up to a perfect score
  expect(formatSli(1)).toBe("100.0%");
  expect(formatSli(null)).toBe("—");
  expect(formatBudget(0.6676)).toBe("66.8%");
  expect(formatBudget(-0.2)).toBe("Used up");
  expect(formatBurn(0.39)).toBe("0.39×");
  expect(formatBurn(14.44)).toBe("14×");
});

test("target validation matches the database checks", () => {
  expect(targetError("99.5")).toBeNull();
  expect(targetError("50")).toBeNull();
  expect(targetError("99.99")).toBeNull();
  expect(targetError("99.95")).toBeNull();
  expect(targetError("100")).toMatch(/between/);
  expect(targetError("49.99")).toMatch(/between/);
  expect(targetError("99.555")).toMatch(/two decimals/);
  expect(targetError("abc")).toMatch(/percentage/);
  expect(targetError("")).toMatch(/percentage/);
});
