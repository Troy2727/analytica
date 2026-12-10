import { test, expect } from "@playwright/test";
import { demoApi, rows, type Api } from "./demo-api";
import type { BrowserEvent } from "@/lib/browser-events";
import {
  countRows,
  detailNames,
  detailValues,
  detailValuesFromCounts,
  eventCountries,
  eventPages,
  eventsFromSums,
  eventsReport,
} from "@/lib/events-report";
import type { EventDetailData, EventsData } from "@/lib/queries";
import { countSeries, seriesFromBuckets } from "@/lib/report-series";
import type { PageView } from "@/types";

// events_report and event_detail (migration 044) must give the Events tab
// exactly what eventsReport, countSeries, detailNames, detailValues,
// eventCountries and eventPages give over the raw rows (the tab's path before
// that migration). They read the demo site as the demo account, so they run
// against a database that has the functions (the local one in e2e-local.yml).

const DOMAIN = "analytica-phi.vercel.app";
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const HOUR = 3_600_000;

async function rpc<T>(api: Api, name: string, body: Record<string, unknown>) {
  const res = await fetch(`${api.rest}/rpc/${name}`, { method: "POST", headers: api.headers, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as T };
}

const eventsSql = (api: Api, from: Date, to: Date, hourly: boolean, keys: string[] | null) =>
  rpc<EventsData>(api, "events_report", { p_domain: DOMAIN, p_from: from.toISOString(), p_to: to.toISOString(), p_tz: TZ, p_hourly: hourly, p_keys: keys });

const detailSql = (api: Api, from: Date, to: Date, name: string) =>
  rpc<EventDetailData>(api, "event_detail", { p_domain: DOMAIN, p_from: from.toISOString(), p_to: to.toISOString(), p_name: name });

test.describe("events_report and event_detail match the Events tab's own numbers", () => {
  test.skip(({ isMobile }) => isMobile, "Same data on every viewport");
  test.describe.configure({ timeout: 180_000 });

  // Ends two hours ago, so the example-traffic job (every 5 minutes) can't add rows mid-test.
  const asOf = Math.floor(Date.now() / HOUR) * HOUR - 2 * HOUR;

  for (const c of [
    { timeframe: "last 30 days", hours: 30 * 24 },
    { timeframe: "last 1 day", hours: 24 },
  ]) {
    test(c.timeframe, async ({ page }) => {
      const api = await demoApi(page);
      const to = new Date(asOf);
      const from = new Date(asOf - c.hours * HOUR);
      const hourly = c.timeframe === "last 1 day";
      const range = `created_at=gte.${encodeURIComponent(from.toISOString())}&created_at=lt.${encodeURIComponent(to.toISOString())}`;
      const [browserEvents, pageViews] = await Promise.all([
        rows<BrowserEvent>(api, "browser_events", `select=*&domain=eq.${DOMAIN}&${range}&order=created_at,id`),
        rows<PageView>(api, "page_views", `select=*&domain=eq.${DOMAIN}&${range}&order=id`),
      ]);
      expect(browserEvents.length).toBeGreaterThan(0);

      const { status, body: sql } = await eventsSql(api, from, to, hourly, null);
      test.skip(status === 404, "this database has no events_report (migration 044)");
      expect(status, JSON.stringify(sql)).toBe(200);

      const native = eventsReport(browserEvents);
      expect(eventsFromSums(sql.rows, sql.total)).toEqual(native);

      // The chart, for the top events and for events asked for by name.
      const series = (keys: string[]) => countSeries(browserEvents, (e) => e.name, keys, c.timeframe, asOf);
      const top = native.rows.slice(0, 5).map((r) => r.name);
      expect(seriesFromBuckets(sql.buckets, sql.first, top, c.timeframe, asOf)).toEqual(series(top));
      const picked = native.rows.slice(-2).map((r) => r.name);
      const { body: pickedSql } = await eventsSql(api, from, to, hourly, picked);
      expect(pickedSql.keys).toEqual(picked);
      expect(seriesFromBuckets(pickedSql.buckets, pickedSql.first, picked, c.timeframe, asOf)).toEqual(series(picked));

      // Each of the top events opened: its details and their values, countries and pages.
      let withDetails = 0;
      for (const name of top.slice(0, 3)) {
        const events = browserEvents.filter((e) => e.name === name);
        const { status: detailStatus, body: detail } = await detailSql(api, from, to, name);
        expect(detailStatus, JSON.stringify(detail)).toBe(200);
        const names = detailNames(events);
        expect(countRows(detail.names).map((r) => r.key)).toEqual(names);
        for (const d of names) {
          expect(detailValuesFromCounts(detail.values.filter((v) => v.detail === d), detail.events), `${name}.${d}`).toEqual(detailValues(events, d));
        }
        withDetails += names.length ? 1 : 0;
        expect(countRows(detail.countries)).toEqual(eventCountries(events, pageViews));
        expect(countRows(detail.pages)).toEqual(eventPages(events));
      }
      if (c.timeframe === "last 30 days") expect(withDetails, "some events carry details").toBeGreaterThan(0);
    });
  }
});

test("the Events tab asks events_report and event_detail and reads no browser events or page views", async ({ page, isMobile }) => {
  test.skip(isMobile, "Same requests on every viewport");
  const api = await demoApi(page);
  const now = new Date();
  const probe = await eventsSql(api, new Date(now.getTime() - 24 * HOUR), now, true, null);
  test.skip(probe.status === 404, "this database has no events_report (migration 044)");

  const rowReads: string[] = [];
  page.on("request", (r) => {
    const m = r.method() === "GET" && r.url().match(/\/rest\/v1\/(page_views|browser_events)\?/);
    if (m) rowReads.push(m[1]);
  });
  await page.goto(`/site/${DOMAIN}`);
  await expect(page.getByText("Top Pages")).toBeVisible({ timeout: 30_000 });
  const call = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/events_report"));
  await page.getByRole("tab", { name: "Events", exact: true }).click();
  await call;
  await expect(page.getByText("Sent from your pages")).toBeVisible({ timeout: 30_000 });

  const detail = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/event_detail"));
  await page.getByRole("button", { name: /^Open event / }).first().click();
  await detail;
  await expect(page.getByText("Countries")).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  expect(rowReads).toEqual([]);
});
