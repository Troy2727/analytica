import { test, expect } from "@playwright/test";
import { demoApi, rows, type Api } from "./demo-api";
import { errorsReport, type ErrorsReport } from "@/lib/js-errors";
import { vitalsReport, type VitalsReport } from "@/lib/web-vitals";
import type { JsError, WebVital } from "@/types";

// vitals_report and errors_report (migration 046) must give the Performance and
// Errors tabs exactly what vitalsReport and errorsReport give over the raw rows
// (the tabs' path before that migration), and an error group's occurrences
// read on their own must be the ones the rows give it. They read the demo site
// as the demo account, so they run against a database that has the functions
// (the local one in e2e-local.yml).

const DOMAIN = "analytica-phi.vercel.app";
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const HOUR = 3_600_000;
const BARS = 24;

async function rpc<T>(api: Api, name: string, body: Record<string, unknown>) {
  const res = await fetch(`${api.rest}/rpc/${name}`, { method: "POST", headers: api.headers, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as T };
}

const vitalsSql = (api: Api, from: Date, to: Date) =>
  rpc<VitalsReport>(api, "vitals_report", { p_domain: DOMAIN, p_from: from.toISOString(), p_to: to.toISOString(), p_tz: TZ });

const errorsSql = (api: Api, from: Date, to: Date, end: Date) =>
  rpc<ErrorsReport>(api, "errors_report", { p_domain: DOMAIN, p_from: from.toISOString(), p_to: to.toISOString(), p_end: end.toISOString(), p_bars: BARS });

// Timestamps compared as instants (the row and the report may print them differently).
const instants = (report: ErrorsReport) => ({ ...report, groups: report.groups.map((g) => ({ ...g, lastSeen: Date.parse(g.lastSeen) })) });

test.describe("vitals_report and errors_report match the tabs' own numbers", () => {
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
      const probe = await vitalsSql(api, to, to);
      test.skip(probe.status === 404, "this database has no vitals_report (migration 046)");

      const range = `created_at=gte.${encodeURIComponent(from.toISOString())}&created_at=lt.${encodeURIComponent(to.toISOString())}`;
      const [vitals, errors] = await Promise.all([
        rows<WebVital>(api, "web_vitals", `select=*&domain=eq.${DOMAIN}&${range}&order=id`),
        rows<JsError>(api, "js_errors", `select=*&domain=eq.${DOMAIN}&${range}&order=created_at.desc,id`),
      ]);
      if (c.hours > 24) {
        expect(vitals.length).toBeGreaterThan(0);
        expect(errors.length).toBeGreaterThan(0);
      }

      const v = await vitalsSql(api, from, to);
      expect(v.status).toBe(200);
      expect(v.body).toEqual(vitalsReport(vitals));

      // The sparkline ends at asOf; an earlier end checks bars that leave rows out.
      for (const end of [to, new Date(asOf - (c.hours / 2) * HOUR)]) {
        const e = await errorsSql(api, from, to, end);
        expect(e.status).toBe(200);
        expect(instants(e.body)).toEqual(instants(errorsReport(errors, end.getTime(), BARS)));
      }

      // The three most frequent errors' newest occurrences, read as the tab reads them when one is opened.
      const top = errorsReport(errors, asOf, BARS).groups.slice(0, 3);
      for (const group of top) {
        const read = await rows<JsError>(
          api,
          "js_errors",
          `select=*&domain=eq.${DOMAIN}&name=eq.${encodeURIComponent(group.name)}&message=eq.${encodeURIComponent(group.message)}&${range}&order=created_at.desc,id&limit=15`
        );
        const mine = errors.filter((row) => row.name === group.name && row.message === group.message);
        expect(read.map((row) => row.id)).toEqual(mine.slice(0, 15).map((row) => row.id));
      }
    });
  }
});

test("Performance and Errors ask the database, and read an error's occurrences only when it's opened", async ({ page, isMobile }) => {
  test.skip(isMobile, "Same requests on every viewport");
  test.setTimeout(90_000);
  const api = await demoApi(page);
  const now = new Date();
  const probe = await vitalsSql(api, now, now);
  test.skip(probe.status === 404, "this database has no vitals_report (migration 046)");

  const tableReads: string[] = [];
  page.on("request", (r) => {
    const m = r.method() === "GET" && r.url().match(/\/rest\/v1\/(web_vitals|js_errors)\?/);
    if (m) tableReads.push(r.url());
  });
  await page.goto(`/site/${DOMAIN}`);
  await expect(page.getByText("Top Pages")).toBeVisible({ timeout: 30_000 });

  const vitalsCall = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/vitals_report"));
  await page.getByRole("tab", { name: "Performance", exact: true }).click();
  await vitalsCall;
  await expect(page.getByText("Real-user Web Vitals")).toBeVisible({ timeout: 30_000 });

  const errorsCall = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/errors_report"));
  await page.getByRole("tab", { name: "Errors", exact: true }).click();
  await errorsCall;
  await expect(page.getByText("JavaScript Errors")).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  expect(tableReads).toEqual([]);

  const occurrences = page.waitForRequest((r) => r.method() === "GET" && r.url().includes("/rest/v1/js_errors?"));
  await page.getByRole("tabpanel").locator("button[aria-expanded]").first().click();
  await occurrences;
  await expect(page.getByText("Loading occurrences…")).toHaveCount(0, { timeout: 30_000 });
  expect(tableReads.length).toBeGreaterThan(0);
  for (const url of tableReads) expect(url).toMatch(/js_errors\?.*name=eq\./);
});
