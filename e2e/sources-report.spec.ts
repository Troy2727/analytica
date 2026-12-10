import { test, expect } from "@playwright/test";
import { demoApi, rows, type Api } from "./demo-api";
import { pathOf } from "@/lib/analytics";
import type { BrowserEvent } from "@/lib/browser-events";
import { likePattern } from "@/lib/goals";
import { countSeries, seriesFromBuckets, type CountedBucket } from "@/lib/report-series";
import { dimensionValue, SOURCE_DIMENSIONS, type SourceDimension, type SourceSums, sourcesFromSums, sourcesReport } from "@/lib/sources-report";
import type { Engagement, PageView, Visit } from "@/types";

// sources_report (migration 041) must give the Sources tab exactly what
// sourcesReport and countSeries give over the raw rows (the tab's path before
// that migration): the same table, totals row and chart, for every grouping, with
// and without goals. It reads the demo site as the demo account, so it runs
// against a database that has the function (the local one in e2e-local.yml).

const DOMAIN = "analytica-phi.vercel.app";
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const HOUR = 3_600_000;

interface SqlReport {
  rows: SourceSums[];
  keys: string[];
  buckets: CountedBucket[];
  first: number | null;
}

async function sourcesSql(api: Api, from: Date, to: Date, dimension: SourceDimension, goals: string[], hourly: boolean, keys: string[] | null) {
  const res = await fetch(`${api.rest}/rpc/sources_report`, {
    method: "POST",
    headers: api.headers,
    body: JSON.stringify({
      p_domain: DOMAIN,
      p_from: from.toISOString(),
      p_to: to.toISOString(),
      p_dimension: dimension,
      p_goals: goals.map(likePattern),
      p_tz: TZ,
      p_hourly: hourly,
      p_keys: keys,
    }),
  });
  return { status: res.status, body: (await res.json()) as SqlReport };
}

test.describe("sources_report matches the Sources tab's own numbers", () => {
  test.skip(({ isMobile }) => isMobile, "Same data on every viewport");
  test.describe.configure({ timeout: 180_000 });

  // Ends two hours ago, so the example-traffic job (every 5 minutes) can't add rows mid-test.
  const asOf = Math.floor(Date.now() / HOUR) * HOUR - 2 * HOUR;

  const cases: { name: string; timeframe: string; hours: number; dimension: SourceDimension; goals: (views: PageView[]) => string[] }[] = [
    ...SOURCE_DIMENSIONS.map((d) => ({
      name: `${d.label}, 30 days, with goals`,
      timeframe: "last 30 days",
      hours: 30 * 24,
      dimension: d.value,
      // The most viewed page exactly, and a wildcard that matches many.
      goals: (views: PageView[]) => [`/${pathOf(views[0].page)}`, "/*a*"],
    })),
    { name: "Traffic type, 1 day hourly, no goals", timeframe: "last 1 day", hours: 24, dimension: "type", goals: () => [] },
  ];

  for (const c of cases) {
    test(c.name, async ({ page }) => {
      const api = await demoApi(page);
      const to = new Date(asOf);
      const from = new Date(asOf - c.hours * HOUR);
      const range = `created_at=gte.${encodeURIComponent(from.toISOString())}&created_at=lt.${encodeURIComponent(to.toISOString())}`;
      const [visits, pageViews, engagement, browserEvents] = await Promise.all([
        rows<Visit>(api, "visits", `select=*&website_id=eq.${DOMAIN}&${range}&order=session_id`),
        rows<PageView>(api, "page_views", `select=*&domain=eq.${DOMAIN}&${range}&order=id`),
        rows<Engagement>(api, "page_engagement", `select=*&domain=eq.${DOMAIN}&${range}&order=id`),
        rows<BrowserEvent>(api, "browser_events", `select=*&domain=eq.${DOMAIN}&${range}&order=created_at,id`),
      ]);
      expect(visits.length).toBeGreaterThan(0);
      const goals = c.goals(pageViews);

      const { status, body: sql } = await sourcesSql(api, from, to, c.dimension, goals, c.timeframe === "last 1 day", null);
      test.skip(status === 404, "this database has no sources_report (migration 041)");
      expect(status, JSON.stringify(sql)).toBe(200);

      const native = sourcesReport({ visits, pageViews, engagement, browserEvents }, c.dimension, goals);
      if (goals.length) expect(native.total.goalVisits, "the goals reach some visits").toBeGreaterThan(0);
      expect(sourcesFromSums(sql.rows)).toEqual(native);

      // The chart, for the top keys and for keys asked for by name.
      const top = native.rows.slice(0, 5).map((r) => r.key);
      const nativeSeries = (keys: string[]) => countSeries(visits, (v) => dimensionValue(v, c.dimension), keys, c.timeframe, asOf);
      expect(seriesFromBuckets(sql.buckets, sql.first, top, c.timeframe, asOf)).toEqual(nativeSeries(top));
      const picked = native.rows.slice(-2).map((r) => r.key);
      const { body: pickedSql } = await sourcesSql(api, from, to, c.dimension, goals, c.timeframe === "last 1 day", picked);
      expect(pickedSql.keys).toEqual(picked);
      expect(seriesFromBuckets(pickedSql.buckets, pickedSql.first, picked, c.timeframe, asOf)).toEqual(nativeSeries(picked));
    });
  }
});

test("the Sources tab asks sources_report and reads no rows", async ({ page, isMobile }) => {
  test.skip(isMobile, "Same requests on every viewport");
  const api = await demoApi(page);
  const now = new Date();
  const probe = await sourcesSql(api, new Date(now.getTime() - 24 * HOUR), now, "type", [], true, null);
  test.skip(probe.status === 404, "this database has no sources_report (migration 041)");

  const rowReads: string[] = [];
  page.on("request", (r) => {
    const m = r.method() === "GET" && r.url().match(/\/rest\/v1\/(page_views|visits|page_engagement|browser_events)\?/);
    if (m) rowReads.push(m[1]);
  });
  await page.goto(`/site/${DOMAIN}`);
  await expect(page.getByText("Top Pages")).toBeVisible({ timeout: 30_000 });
  const call = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/sources_report"));
  await page.getByRole("tab", { name: "Sources", exact: true }).click();
  await call;
  await expect(page.getByRole("table")).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  expect(rowReads).toEqual([]);
});
