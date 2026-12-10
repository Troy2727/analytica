import { test, expect } from "@playwright/test";
import { type Bucket, buildBuckets } from "@/lib/buckets";
import { AUTO_PREVIOUS_MAX_ROWS, autoLoadsPrevious, hasPreviousData } from "@/lib/compare";
import { addImportedDays, type ImportedDay } from "@/lib/imported";
import { MAX_BARS, mergeRuns, MIN_PCT, sparkBuckets, sparkHeights, sparkSummary, sparkValue, TALLEST_PCT } from "@/lib/sparkline";
import { isHourly, withinTimeframe } from "@/lib/timeframe";
import type { PageView, Visit } from "@/types";

// Pure functions only. Run also with TZ=America/New_York for the daylight-saving case.

const SLOT_PX = 40;

const pv = (iso: string, session: string | null = null): PageView => ({
  id: `${iso}|${session}`,
  domain: "site.test",
  page: "https://site.test/",
  created_at: iso,
  client_session_id: session,
});
const visit = (iso: string, id = iso): Visit => ({ session_id: id, event: "session_start", created_at: iso, source: null });
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).toISOString();
/** The tile bars over rows: their buckets, as the General tab's overview gives them. */
const spark = ({ pageViews, visits, ...rest }: { pageViews: PageView[]; visits: Visit[]; timeframe: string; asOf: number; imported?: ImportedDay[] }) =>
  sparkBuckets({ buckets: buildBuckets(pageViews, visits, isHourly(rest.timeframe)), ...rest });
const bucket = (start: number, values: Partial<Bucket> = {}): Bucket => ({
  start,
  pageViews: 0,
  visits: 0,
  bounceRate: null,
  visitDuration: null,
  ...values,
});

test("empty days are filled in: counts 0, rates null", () => {
  const asOf = new Date(2026, 10, 20, 15).getTime();
  const buckets = spark({
    pageViews: [pv(at(2026, 10, 14), "a"), pv(at(2026, 10, 18), "b")],
    visits: [visit(at(2026, 10, 14)), visit(at(2026, 10, 18))],
    timeframe: "last 7 days",
    asOf,
  });
  expect(buckets).toHaveLength(8); // Nov 13 (partial) through Nov 20 (today)
  expect(buckets.map((b) => new Date(b.start).getDate())).toEqual([13, 14, 15, 16, 17, 18, 19, 20]);
  expect(buckets[1]).toMatchObject({ visits: 1, pageViews: 1, bounceRate: 100 });
  expect(buckets[2]).toMatchObject({ visits: 0, pageViews: 0, bounceRate: null, visitDuration: null });
});

test("a day is 25 hourly buckets; the last hour is too few points to draw", () => {
  const asOf = new Date(2026, 10, 20, 15, 30).getTime();
  expect(spark({ pageViews: [], visits: [], timeframe: "last 1 day", asOf })).toHaveLength(25);
  const hour = spark({ pageViews: [pv(new Date(asOf - 10 * 60_000).toISOString())], visits: [], timeframe: "last 1 hour", asOf });
  expect(hour).toHaveLength(2);
  expect(sparkHeights(hour.map((b) => sparkValue(b, "pageViews")), "pageViews")).toEqual([]);
});

test("daily steps follow calendar days across a daylight-saving change", () => {
  // US clocks sprang forward on Mar 8, 2026 (a 23-hour day in New York).
  const asOf = new Date(2026, 2, 11, 12).getTime();
  const days = spark({ pageViews: [], visits: [], timeframe: "last 7 days", asOf }).map((b) => new Date(b.start));
  expect(days.map((d) => d.getDate())).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
  expect(days.every((d) => d.getHours() === 0 && d.getMinutes() === 0)).toBe(true);
});

test("bar values match the chart's buckets; imported days count only in day mode", () => {
  const asOf = new Date(2026, 10, 20, 15).getTime();
  const views = [pv(at(2026, 10, 15, 9), "a"), pv(new Date(2026, 10, 15, 9, 30).toISOString(), "a"), pv(at(2026, 10, 16, 10), "b")];
  const visits = [visit(at(2026, 10, 15, 9)), visit(at(2026, 10, 16, 10))];
  const chart = buildBuckets(withinTimeframe(views, "last 7 days", asOf), withinTimeframe(visits, "last 7 days", asOf), false);
  const bars = spark({ pageViews: views, visits, timeframe: "last 7 days", asOf });
  for (const b of chart) {
    const bar = bars.find((x) => x.start === b.start)!;
    for (const metric of ["visits", "pageViews", "bounceRate", "visitDuration"] as const) {
      expect(sparkValue(bar, metric)).toBe(b[metric]);
    }
  }

  const imported: ImportedDay[] = [{ day: "2026-11-17", visitors: 3, visits: 4, page_views: 9, bounces: 2, duration_s: 80 }];
  const withImport = spark({ pageViews: views, visits, timeframe: "last 7 days", asOf, imported });
  const nov17 = withImport.find((b) => new Date(b.start).getDate() === 17)!;
  expect(nov17).toEqual(addImportedDays([], imported)[0]);
  const hourly = spark({ pageViews: [], visits: [], timeframe: "last 1 day", asOf, imported });
  expect(hourly.every((b) => b.visits === 0)).toBe(true);
});

test("long ranges merge into runs of whole buckets", () => {
  const asOf = new Date(2026, 10, 20, 15).getTime();
  expect(spark({ pageViews: [], visits: [], timeframe: "last 90 days", asOf })).toHaveLength(23); // 91 days in runs of 4
  expect(spark({ pageViews: [], visits: [], timeframe: "last 365 days", asOf })).toHaveLength(29); // 366 days in runs of 13

  const days = Array.from({ length: 91 }, (_, i) =>
    bucket(i, { visits: i % 3, pageViews: 2 * (i % 3) + 1, bounceRate: i % 3 ? 50 + (i % 2) * 10 : null })
  );
  const merged = mergeRuns(days);
  expect(merged).toHaveLength(23);
  const sum = (list: Bucket[], k: "visits" | "pageViews") => list.reduce((s, b) => s + b[k], 0);
  expect(sum(merged, "visits")).toBe(sum(days, "visits"));
  expect(sum(merged, "pageViews")).toBe(sum(days, "pageViews"));
  // Pages per session of a run = its page views / its visits.
  const run = days.slice(0, 4);
  expect(sparkValue(merged[0], "pagesPerSession")).toBeCloseTo(sum(run, "pageViews") / sum(run, "visits"));
  // A rate is weighted by visits and skips buckets without one: days 1 (60%, 1 visit) and 2 (50%, 2 visits).
  expect(merged[0].bounceRate).toBe(Math.round((60 * 1 + 50 * 2) / 3));

  const short = days.slice(0, MAX_BARS - 1);
  expect(mergeRuns(short)).toBe(short);
});

test("pages per session is null without visits", () => {
  expect(sparkValue(bucket(0, { pageViews: 3, visits: 0 }), "pagesPerSession")).toBeNull();
  expect(sparkValue(bucket(0, { pageViews: 3, visits: 2 }), "pagesPerSession")).toBe(1.5);
});

test("bar heights", () => {
  const heights = sparkHeights([10, 5, 0, null, 0.01], "visits");
  expect(heights[0]).toEqual({ pct: TALLEST_PCT });
  expect(heights[1]).toEqual({ pct: TALLEST_PCT / 2 });
  expect(heights[2]).toEqual({ pct: 0, stub: true });
  expect(heights[3]).toBeNull();
  expect((heights[4]!.pct / 100) * SLOT_PX).toBeGreaterThanOrEqual(2);
  expect(MIN_PCT).toBeGreaterThan(0);

  const bounce = sparkHeights([100, 50, 20], "bounceRate");
  [73, 36.5, 14.6].forEach((pct, i) => expect(bounce[i]!.pct).toBeCloseTo(pct));
  expect(sparkHeights([0, 0, null, 0], "visits")).toEqual([]);
  expect(sparkHeights([1, 2], "visits")).toEqual([]);
});

test("the trend summary names the peak and the low, never a tile label", () => {
  const start = new Date(2026, 10, 5).getTime();
  const next = new Date(2026, 10, 9).getTime();
  const text = sparkSummary([bucket(start, { visits: 120 }), bucket(next, { visits: 3 })], "visits", String, false);
  expect(text).toBe("Trend: peak 120 on Nov 5, low 3 on Nov 9");
  for (const label of ["Total Visits", "Page Views", "Bounce Rate", "Visit Duration", "Pages/Session"]) {
    expect(text).not.toContain(label);
  }
});

test("whether a previous period has data", () => {
  expect(hasPreviousData(null)).toBe(false);
  expect(hasPreviousData({ pageViews: [], visits: [], imported: null })).toBe(false);
  expect(hasPreviousData({ pageViews: [], visits: [], imported: { daily: [{}] } })).toBe(true);
  expect(hasPreviousData({ pageViews: [{}], visits: [] })).toBe(true);
  expect(hasPreviousData({ pageViews: [], visits: [], overview: { pageViews: 0, visits: 0 } })).toBe(false);
  expect(hasPreviousData({ pageViews: [], visits: [], overview: { pageViews: 0, visits: 3 } })).toBe(true);
});

test("large previous periods load only with Compare on", () => {
  expect(autoLoadsPrevious(AUTO_PREVIOUS_MAX_ROWS, false)).toBe(true);
  expect(autoLoadsPrevious(AUTO_PREVIOUS_MAX_ROWS + 1, false)).toBe(false);
  expect(autoLoadsPrevious(AUTO_PREVIOUS_MAX_ROWS + 1, true)).toBe(true);
});
