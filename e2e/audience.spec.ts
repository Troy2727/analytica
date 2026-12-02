import { test, expect } from "@playwright/test";
import {
  RAMP,
  SURFACE,
  ZERO,
  NO_DATA,
  bucketOf,
  contrast,
  legendSteps,
  linearScale,
  quantileScale,
  textToneOn,
} from "@/lib/color-scale";
import {
  buildHeatGrid,
  heatInsights,
  heatKind,
  hourLabel,
  mergeCountryRows,
  periodLabel,
  shareLabel,
  slotLabel,
  thinLabels,
  type HeatRow,
} from "@/lib/audience";
import { countryCodeOf } from "@/lib/countries";
import { angleToward, facing, project } from "@/lib/geo/globe";

// --- Colour scale (pure functions, no page) ---

test("quantile buckets spread power-law values over the ramp", () => {
  const scale = quantileScale([1, 1, 2, 3, 5, 8, 13, 21, 34, 55]);
  expect(scale.bounds).toEqual([1, 2, 5, 13, 34]);
  expect(scale.steps).toEqual([1, 2, 3, 4, 5]);
  const buckets = [1, 2, 3, 5, 8, 13, 21, 34, 55].map((v) => scale.steps.indexOf(bucketOf(scale, v)));
  expect(buckets).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  expect(bucketOf(scale, 0)).toBe(0);
});

test("quantile buckets handle few distinct values and outliers", () => {
  expect(quantileScale([7, 7, 7])).toEqual({ bounds: [7], steps: [5] });
  expect(quantileScale([1, 100])).toEqual({ bounds: [1, 100], steps: [1, 5] });
  expect(quantileScale([1, 1, 1, 1, 1, 1, 1, 1, 1000]).bounds).toEqual([1, 1000]);
  expect(quantileScale([0, 0])).toEqual({ bounds: [], steps: [] });
  expect(quantileScale([]).bounds).toEqual([]);
  expect(quantileScale([1, 2, 3]).steps).toEqual([1, 3, 5]);
  expect(quantileScale([1, 2, 3, 4]).steps).toEqual([1, 2, 4, 5]);
});

test("linear buckets measure closeness to the peak and skip empty steps", () => {
  const s100 = linearScale(100);
  expect([1, 20, 21, 80, 81, 100].map((v) => bucketOf(s100, v))).toEqual([1, 1, 2, 4, 5, 5]);
  expect(s100.bounds).toEqual([1, 21, 41, 61, 81]);
  const s3 = linearScale(3);
  expect([1, 2, 3].map((v) => bucketOf(s3, v))).toEqual([2, 4, 5]);
  expect(legendSteps(s3, 3).map((l) => l.step)).toEqual([2, 4, 5]);
  expect(bucketOf(linearScale(1), 1)).toBe(5);
  expect(legendSteps(s100, 100).map((l) => [l.lower, l.upper])).toEqual([
    [1, 20], [21, 40], [41, 60], [61, 80], [81, 100],
  ]);
});

test("the ramp gets lighter at every step and stays readable", () => {
  const onSurface = RAMP.map((c) => contrast(c, SURFACE));
  for (let i = 1; i < onSurface.length; i++) expect(onSurface[i]).toBeGreaterThan(onSurface[i - 1]);
  for (const c of onSurface) expect(c).toBeGreaterThanOrEqual(3);
  RAMP.forEach((color, i) => expect(contrast(textToneOn(i + 1), color)).toBeGreaterThanOrEqual(4.5));
  expect(contrast(textToneOn(0), ZERO)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(ZERO, SURFACE)).not.toBeCloseTo(contrast(NO_DATA, SURFACE), 2);
});

// --- Countries ---

test("country names resolve to codes, including renamed ones", () => {
  expect(countryCodeOf("United States")).toBe("US");
  expect(countryCodeOf("Hong Kong SAR China")).toBe("HK");
  expect(countryCodeOf("Narnia")).toBeNull();
});

test("country rows merge by code, rank, and account for every visit", () => {
  const summary = mergeCountryRows(
    [
      { country_code: "US", country: null, views: 10, sessions: 4 },
      { country_code: null, country: "United States", views: 2, sessions: 1 },
      { country_code: null, country: "Turkey", views: 3, sessions: 3 },
      { country_code: null, country: "Türkiye", views: 1, sessions: 1 },
      { country_code: "SG", country: null, views: 4, sessions: 2 },
      { country_code: "DE", country: null, views: 4, sessions: 2 },
      { country_code: null, country: "Unknown", views: 5, sessions: 5 },
      { country_code: null, country: "Narnia", views: 1, sessions: 1 },
    ],
    "views",
    new Set(["US", "TR", "DE"])
  );
  expect(summary.countries.map((c) => [c.code, c.views, c.rank])).toEqual([
    ["US", 12, 1],
    ["DE", 4, 2], // tie with SG and TR broken by name
    ["SG", 4, 3],
    ["TR", 4, 4],
  ]);
  expect(summary.unlocated).toEqual({ views: 6, sessions: 6 });
  expect(summary.total).toBe(30);
  expect(summary.countries.find((c) => c.code === "SG")?.drawn).toBe(false);
  const shares = summary.countries.reduce((s, c) => s + c.share, 0) + (100 * 6) / 30;
  expect(shares).toBeCloseTo(100, 6);
  // switching metric re-ranks
  expect(mergeCountryRows([
    { country_code: "US", country: null, views: 10, sessions: 1 },
    { country_code: "DE", country: null, views: 1, sessions: 5 },
  ], "sessions").countries[0].code).toBe("DE");
});

test("names written by the server's ICU resolve in any browser", () => {
  const { countries } = mergeCountryRows([{ country_code: null, country: "Hong Kong SAR China", views: 2, sessions: 1 }], "views");
  expect(countries.map((c) => c.code)).toEqual(["HK"]);
});

// --- Heatmap ---

const heatRows = (fill: (dow: number, hour: number) => number | null): HeatRow[] =>
  Array.from({ length: 168 }, (_, i) => {
    const dow = Math.floor(i / 24) + 1;
    const hour = i % 24;
    const v = fill(dow, hour);
    return { dow, hour, views: v, sessions: v };
  });

test("the heat grid keeps no-data apart from zero and finds the extremes", () => {
  const grid = buildHeatGrid(
    heatRows((d, h) => (d === 7 ? null : d === 2 && h === 14 ? 128 : d === 1 && h === 4 ? 3 : h === 9 ? 10 : 0))
  );
  expect(grid).toHaveLength(7);
  expect(grid.every((row) => row.length === 24)).toBe(true);
  expect(heatKind(grid[6][0], "views")).toBe("nodata");
  expect(heatKind(grid[0][0], "views")).toBe("zero");
  expect(heatKind(grid[1][14], "views")).toBe("value");
  const insights = heatInsights(grid, "views");
  expect([insights.busiest?.dow, insights.busiest?.hour, insights.max]).toEqual([2, 14, 128]);
  expect([insights.quietest?.dow, insights.quietest?.hour]).toEqual([1, 4]);
  expect(insights.total).toBe(128 + 3 + 6 * 10);
});

test("an all-empty grid has no busiest slot, and one slot has no quietest", () => {
  expect(heatInsights(buildHeatGrid(heatRows(() => null)), "views").busiest).toBeNull();
  const one = heatInsights(buildHeatGrid(heatRows((d, h) => (d === 1 && h === 1 ? 5 : 0))), "views");
  expect(one.busiest?.hour).toBe(1);
  expect(one.quietest).toBeNull();
});

test("hour labels thin out on narrow screens", () => {
  expect(thinLabels(24, 13.5)).toEqual([0, 3, 6, 9, 12, 15, 18, 21]);
  expect(thinLabels(24, 28)).toHaveLength(24);
  expect(thinLabels(24, 20)).toEqual(Array.from({ length: 12 }, (_, i) => i * 2));
  expect(thinLabels(24, 5)).toEqual([0, 6, 12, 18]);
  expect(thinLabels(24, 1)).toEqual([0, 12]);
  expect(thinLabels(24, 13.5).map(hourLabel)).toEqual(["12a", "3a", "6a", "9a", "12p", "3p", "6p", "9p"]);
});

test("slot, share and period labels", () => {
  expect(slotLabel(2, 14)).toBe("Tuesday, 14:00 - 15:00");
  expect(slotLabel(7, 23)).toBe("Sunday, 23:00 - 00:00");
  expect(shareLabel(0.04)).toBe("<0.1%");
  expect(shareLabel(18.44)).toBe("18.4%");
  expect(shareLabel(0)).toBe("0.0%");
  expect(periodLabel("last 30 days")).toBe("Last 30 days");
  expect(periodLabel("0")).toBe("Lifetime");
});

// --- Globe projection ---

test("a country turned to face the viewer sits in the middle of the globe", () => {
  for (const at of [[39.5, -97.5], [22.7, 79.4], [-30, 25], [0, 0]] as [number, number][]) {
    const p = project(at, { ...facing(at), flatten: 0, scale: 1, aspect: 1, elevation: 0 });
    expect(p.visible).toBe(true);
    expect(p.x).toBeCloseTo(0.5, 6);
    // theta is capped at 0.6 rad, so far-north points sit a little above centre
    if (Math.abs(at[0]) < 34) expect(p.y).toBeCloseTo(0.5, 6);
  }
});

test("the far side of the globe is hidden, and the flat map shows everything west to east", () => {
  const view = { ...facing([0, 0]), flatten: 0, scale: 1, aspect: 2 };
  expect(project([0, 180], view).visible).toBe(false);
  expect(project([0, 10], view).visible).toBe(true);
  const flat = { ...view, flatten: 1 };
  const xs = [-150, -60, 0, 60, 150].map((lng) => project([0, lng], flat));
  expect(xs.every((p) => p.visible)).toBe(true);
  for (let i = 1; i < xs.length; i++) expect(xs[i].x).toBeGreaterThan(xs[i - 1].x);
});

test("turning to a country takes the short way round", () => {
  expect(angleToward(0, 3 * Math.PI / 2)).toBeCloseTo(-Math.PI / 2, 9);
  expect(angleToward(10 * Math.PI, 10 * Math.PI + 0.5)).toBeCloseTo(10 * Math.PI + 0.5, 9);
});
