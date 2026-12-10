import { test, expect } from "@playwright/test";
import { demoApi, rows, type Api } from "./demo-api";
import { pathOf } from "@/lib/analytics";
import type { BrowserEvent } from "@/lib/browser-events";
import { likePattern } from "@/lib/goals";
import {
  allPagesReport,
  entriesAndExits,
  entryPagesReport,
  exitPagesReport,
  pageKey,
  pagesFromSums,
  type PageShow,
  unlinkedViews,
} from "@/lib/pages-report";
import type { PagesData } from "@/lib/queries";
import { countSeries, seriesFromBuckets } from "@/lib/report-series";
import type { Engagement, PageView } from "@/types";

// pages_report (migration 042) must give the Pages tab exactly what
// allPagesReport, entryPagesReport, exitPagesReport and countSeries give over the
// raw rows (the tab's path before that migration): the same three tables, totals
// rows and chart. It reads the demo site as the demo account, so it runs against
// a database that has the function (the local one in e2e-local.yml).

const DOMAIN = "analytica-phi.vercel.app";
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const HOUR = 3_600_000;

async function pagesSql(api: Api, from: Date, to: Date, show: PageShow, goals: string[], hourly: boolean, keys: string[] | null) {
  const res = await fetch(`${api.rest}/rpc/pages_report`, {
    method: "POST",
    headers: api.headers,
    body: JSON.stringify({
      p_domain: DOMAIN,
      p_from: from.toISOString(),
      p_to: to.toISOString(),
      p_show: show,
      p_goals: goals.map(likePattern),
      p_tz: TZ,
      p_hourly: hourly,
      p_keys: keys,
    }),
  });
  return { status: res.status, body: (await res.json()) as PagesData };
}

test.describe("pages_report matches the Pages tab's own numbers", () => {
  test.skip(({ isMobile }) => isMobile, "Same data on every viewport");
  test.describe.configure({ timeout: 180_000 });

  // Ends two hours ago, so the example-traffic job (every 5 minutes) can't add rows mid-test.
  const asOf = Math.floor(Date.now() / HOUR) * HOUR - 2 * HOUR;

  const cases: { name: string; timeframe: string; hours: number; show: PageShow; goals: boolean }[] = [
    { name: "All pages, 30 days", timeframe: "last 30 days", hours: 30 * 24, show: "all", goals: true },
    { name: "Entry pages, 30 days, with goals", timeframe: "last 30 days", hours: 30 * 24, show: "entry", goals: true },
    { name: "Exit pages, 30 days", timeframe: "last 30 days", hours: 30 * 24, show: "exit", goals: false },
    { name: "Entry pages, 1 day hourly, no goals", timeframe: "last 1 day", hours: 24, show: "entry", goals: false },
  ];

  for (const c of cases) {
    test(c.name, async ({ page }) => {
      const api = await demoApi(page);
      const to = new Date(asOf);
      const from = new Date(asOf - c.hours * HOUR);
      const hourly = c.timeframe === "last 1 day";
      const range = `created_at=gte.${encodeURIComponent(from.toISOString())}&created_at=lt.${encodeURIComponent(to.toISOString())}`;
      const [pageViews, engagement, browserEvents] = await Promise.all([
        rows<PageView>(api, "page_views", `select=*&domain=eq.${DOMAIN}&${range}&order=id`),
        rows<Engagement>(api, "page_engagement", `select=*&domain=eq.${DOMAIN}&${range}&order=id`),
        rows<BrowserEvent>(api, "browser_events", `select=*&domain=eq.${DOMAIN}&${range}&order=created_at,id`),
      ]);
      expect(pageViews.length).toBeGreaterThan(0);
      // The most viewed page exactly, and a wildcard that matches many.
      const goals = c.goals ? [`/${pathOf(pageViews[0].page)}`, "/*a*"] : [];

      const { status, body: sql } = await pagesSql(api, from, to, c.show, goals, hourly, null);
      test.skip(status === 404, "this database has no pages_report (migration 042)");
      expect(status, JSON.stringify(sql)).toBe(200);

      const tables = pagesFromSums(sql.all, sql.total, sql.entry);
      expect(tables.all).toEqual(allPagesReport(pageViews, engagement));
      const entry = entryPagesReport(pageViews, engagement, browserEvents, goals);
      if (goals.length) expect(entry.total.goalVisits, "the goals reach some visits").toBeGreaterThan(0);
      expect(tables.entry).toEqual(entry);
      expect(tables.exit).toEqual(exitPagesReport(pageViews));
      expect(sql.unlinked).toBe(unlinkedViews(pageViews));

      // The chart counts the shown table's page views, for the top pages and for pages asked for by name.
      const split = entriesAndExits(pageViews);
      const charted = c.show === "all" ? pageViews : c.show === "entry" ? split.entries : split.exits;
      const nativeSeries = (keys: string[]) => countSeries(charted, pageKey, keys, c.timeframe, asOf);
      const top = tables[c.show].rows.slice(0, 5).map((r) => r.key);
      expect(seriesFromBuckets(sql.buckets, sql.first, top, c.timeframe, asOf)).toEqual(nativeSeries(top));
      const picked = tables[c.show].rows.slice(-2).map((r) => r.key);
      const { body: pickedSql } = await pagesSql(api, from, to, c.show, goals, hourly, picked);
      expect(pickedSql.keys).toEqual(picked);
      expect(seriesFromBuckets(pickedSql.buckets, pickedSql.first, picked, c.timeframe, asOf)).toEqual(nativeSeries(picked));
    });
  }
});

test("the Pages tab asks pages_report and reads no rows until Paths is opened", async ({ page, isMobile }) => {
  test.skip(isMobile, "Same requests on every viewport");
  const api = await demoApi(page);
  const now = new Date();
  const probe = await pagesSql(api, new Date(now.getTime() - 24 * HOUR), now, "all", [], true, null);
  test.skip(probe.status === 404, "this database has no pages_report (migration 042)");

  const rowReads: string[] = [];
  page.on("request", (r) => {
    const m = r.method() === "GET" && r.url().match(/\/rest\/v1\/(page_views|page_engagement|browser_events)\?/);
    if (m) rowReads.push(m[1]);
  });
  await page.goto(`/site/${DOMAIN}`);
  await expect(page.getByText("Top Pages")).toBeVisible({ timeout: 30_000 });
  const call = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/pages_report"));
  await page.getByRole("tab", { name: "Pages", exact: true }).click();
  await call;
  await expect(page.getByRole("table")).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  expect(rowReads).toEqual([]);

  const viewsRead = page.waitForRequest((r) => r.method() === "GET" && r.url().includes("/rest/v1/page_views?"));
  await page.getByRole("combobox", { name: "Show", exact: true }).click();
  await page.getByRole("option", { name: "Paths" }).click();
  await viewsRead;
  await page.waitForLoadState("networkidle");
  expect([...new Set(rowReads)]).toEqual(["page_views"]);
});
