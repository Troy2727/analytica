import { test, expect } from "@playwright/test";
import { type Api, demoApi, rows } from "./demo-api";
import { topPages, topSources, UNKNOWN } from "@/lib/analytics";
import { cityKey, type Filter } from "@/lib/filters";
import { totalsOf } from "@/lib/imported";
import { overviewFromRows, type OverviewList } from "@/lib/overview";
import { NOT_SET } from "@/lib/sources-report";
import type { Engagement, LinkEvent, PageView, Visit } from "@/types";

// site_overview (migration 040) must give the General tab exactly what
// overviewFromRows gives over the raw rows (shared links and the row path use it):
// same totals, buckets, breakdowns (order included), per-page stats and links,
// with and without filters. It reads the
// demo site as the demo account, so it runs against a database that has the
// function (the local one in e2e-local.yml) and skips elsewhere.

const DOMAIN = "analytica-phi.vercel.app";
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const HOUR = 3_600_000;


async function overview(api: Api, from: Date, to: Date, filters: Filter[], hourly: boolean) {
  const res = await fetch(`${api.rest}/rpc/site_overview`, {
    method: "POST",
    headers: api.headers,
    body: JSON.stringify({ p_domain: DOMAIN, p_from: from.toISOString(), p_to: to.toISOString(), p_filters: filters, p_tz: TZ, p_hourly: hourly }),
  });
  return { status: res.status, body: await res.json() };
}

const pairs = (rows: { label: string; count: number }[]) => rows.map(({ label, count }) => [label, count]);

test.describe("site_overview matches the dashboard's own numbers", () => {
  test.skip(({ isMobile }) => isMobile, "Same data on every viewport");
  test.describe.configure({ timeout: 180_000 });

  // Ends two hours ago, so the example-traffic job (every 5 minutes) can't add rows mid-test.
  const to = new Date(Math.floor(Date.now() / HOUR) * HOUR - 2 * HOUR);

  const cases: { name: string; days: number; hourly: boolean; filters: (views: PageView[], visits: Visit[]) => Filter[] }[] = [
    { name: "30 days, no filter", days: 30, hourly: false, filters: () => [] },
    { name: "1 day, hourly", days: 1, hourly: true, filters: () => [] },
    { name: "a page filter", days: 30, hourly: false, filters: (views) => [{ dimension: "page", value: topPages(views)[1].label }] },
    { name: "a source filter", days: 30, hourly: false, filters: (_v, visits) => [{ dimension: "source", value: topSources(visits)[0].label }] },
    {
      name: "country and device together",
      days: 30,
      hourly: false,
      filters: (views) => [
        { dimension: "country", value: views[0].country || UNKNOWN },
        { dimension: "device", value: views[0].device_type || UNKNOWN },
      ],
    },
    { name: "a city and a traffic type", days: 30, hourly: false, filters: (views, visits) => [
        { dimension: "city", value: cityKey(views[0]) },
        { dimension: "type", value: visits.find((v) => v.traffic_type)?.traffic_type || NOT_SET },
      ] },
  ];

  for (const c of cases) {
    test(c.name, async ({ page }) => {
      const api = await demoApi(page);
      const from = new Date(to.getTime() - c.days * 24 * HOUR);
      const range = `created_at=gte.${encodeURIComponent(from.toISOString())}&created_at=lt.${encodeURIComponent(to.toISOString())}`;
      const [allViews, allVisits, allEngagement, allLinks] = await Promise.all([
        rows<PageView>(api, "page_views", `select=*&domain=eq.${DOMAIN}&${range}&order=id`),
        rows<Visit>(api, "visits", `select=*&website_id=eq.${DOMAIN}&${range}&order=session_id`),
        rows<Engagement>(api, "page_engagement", `select=*&domain=eq.${DOMAIN}&${range}&order=id`),
        rows<LinkEvent>(api, "link_events", `select=*&domain=eq.${DOMAIN}&${range}&order=created_at.desc,id`),
      ]);
      expect(allViews.length).toBeGreaterThan(0);

      const filters = c.filters(allViews, allVisits);
      const { status, body: sql } = await overview(api, from, to, filters, c.hourly);
      test.skip(status === 404, "this database has no site_overview (migration 040)");
      expect(status, JSON.stringify(sql)).toBe(200);

      // The rows' own overview, as shared links and the row path compute it (lib/overview.ts).
      const native = overviewFromRows({ pageViews: allViews, visits: allVisits, engagement: allEngagement, linkEvents: allLinks }, filters, c.hourly);

      expect(sql.pageViews).toBe(native.pageViews);
      expect(sql.visits).toBe(native.visits);
      expect(sql.sessions).toBe(native.sessions);
      expect(sql.bounces).toBe(native.bounces);
      // Postgres keeps microseconds that JavaScript dates drop: under a millisecond per session.
      expect(Math.abs(sql.seconds - native.seconds)).toBeLessThan(0.001 * native.sessions + 1e-6);
      const totals = totalsOf(native, null);
      expect(totalsOf(sql, null)).toEqual(totals);
      expect(sql.bounceRate).toBe(totals.bounceRate);
      expect(sql.visitDuration).toBe(totals.visitDuration);

      expect(
        sql.buckets.map((b: { start: string; pageViews: number; visits: number; bounceRate: number | null; visitDuration: number | null }) => ({
          ...b,
          start: new Date(b.start).getTime(), // local wall time in TZ, as bucketStart gives
        }))
      ).toEqual(native.buckets);

      const lists = sql.lists as Record<OverviewList, [string, number][]>;
      for (const list of Object.keys(native.lists) as OverviewList[]) {
        expect(lists[list] ?? [], list).toEqual(pairs(native.lists[list]));
      }
      expect(sql.pageStats).toEqual(Object.fromEntries([...native.pageStats].map(([path, s]) => [path, [s.bounceRate, s.timeOnPage]])));
      expect(sql.links.outbound).toEqual(pairs(native.links.outbound));
      expect(sql.links.download).toEqual(pairs(native.links.download));
    });
  }
});

test("the General tab reads site_overview; raw rows load only for the tabs that list them", async ({ page, isMobile }) => {
  test.skip(isMobile, "Same requests on every viewport");
  const api = await demoApi(page);
  const probe = await overview(api, new Date(Date.now() - 24 * HOUR), new Date(), [], true);
  test.skip(probe.status === 404, "this database has no site_overview (migration 040)");

  const rowReads: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && r.url().includes("/rest/v1/page_views?")) rowReads.push(r.url());
  });
  const overviewCall = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/site_overview"));
  await page.goto(`/site/${DOMAIN}`);
  await overviewCall;
  await expect(page.getByText("Top Pages")).toBeVisible({ timeout: 30_000 });
  expect(rowReads).toEqual([]);

  // The Events tab lists the server's events.
  const rowRead = page.waitForRequest((r) => r.method() === "GET" && r.url().includes("/rest/v1/events?"));
  await page.getByRole("tab", { name: "Events", exact: true }).click();
  await rowRead;
});

test("a tab reads only its own tables", async ({ page, isMobile }) => {
  test.skip(isMobile, "Same requests on every viewport");
  const api = await demoApi(page);
  const probe = await overview(api, new Date(Date.now() - 24 * HOUR), new Date(), [], true);
  test.skip(probe.status === 404, "this database has no site_overview (migration 040)");

  const tables = new Set<string>();
  page.on("request", (r) => {
    // The Supabase client resends a read after a 503 or a network error (X-Retry-Count): still the same read.
    if (r.headers()["x-retry-count"]) return;
    const m = r.method() === "GET" && r.url().match(/\/rest\/v1\/(page_views|visits|events|browser_events|page_engagement|link_events|web_vitals|js_errors)\?/);
    if (m) tables.add(m[1]);
  });
  await page.goto(`/site/${DOMAIN}`);
  await expect(page.getByText("Top Pages")).toBeVisible({ timeout: 30_000 });

  const eventsRead = page.waitForRequest((r) => r.method() === "GET" && r.url().includes("/rest/v1/events?"));
  await page.getByRole("tab", { name: "Events", exact: true }).click();
  await eventsRead;
  await page.waitForLoadState("networkidle");
  expect([...tables]).toEqual(["events"]);

  // Errors asks the database for its groups and reads no table; back on Events, events aren't read again.
  tables.clear();
  const errorsCall = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/errors_report"));
  await page.getByRole("tab", { name: "Errors", exact: true }).click();
  await errorsCall;
  await page.waitForLoadState("networkidle");
  await page.getByRole("tab", { name: "Events", exact: true }).click();
  await page.waitForLoadState("networkidle");
  expect([...tables]).toEqual([]);
});
