import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError, handleV1, periodWindow, pickBucket } from "@/lib/api-v1";
import { DASHBOARD_FILE, grafanaDashboard, grafanaUrls, INFINITY_PLUGIN } from "@/lib/grafana-dashboard";

// --- An in-memory stand-in for the service-role Supabase client ---------------

type Row = Record<string, unknown>;
type Rpc = (args: Row) => unknown;

function fakeDb(tables: Record<string, Row[]>, rpcs: Record<string, Rpc> = {}) {
  const calls: { rpc: string; args: Row }[] = [];
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), q),
      gte: (k: string, v: string) => ((rows = rows.filter((r) => String(r[k]) >= v)), q),
      lt: (k: string, v: string) => ((rows = rows.filter((r) => String(r[k]) < v)), q),
      order: (k: string) => (rows.sort((a, b) => String(a[k]).localeCompare(String(b[k]))), q),
      limit: () => q,
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: rows, error: null, count: rows.length }),
    };
    return q;
  };
  const rpc = (name: string, args: Row) => {
    calls.push({ rpc: name, args });
    return Promise.resolve({ data: rpcs[name]?.(args) ?? null, error: null });
  };
  return { db: { from, rpc } as unknown as SupabaseClient, calls };
}

const NOW = Date.parse("2026-12-02T12:00:00Z");
const DAY = 24 * 3_600_000;
const TABLES = {
  users: [
    { id: "u1", api: "key-one" },
    { id: "u2", api: "key-two" },
  ],
  websites: [
    { name: "one.test", user_id: "u1", created_at: "2026-01-01T00:00:00Z" },
    { name: "quiet.test", user_id: "u1", created_at: "2026-02-01T00:00:00Z" },
    { name: "two.test", user_id: "u2", created_at: "2026-01-05T00:00:00Z" },
  ],
  js_errors: [
    { domain: "one.test", created_at: "2026-11-28T10:00:00Z" },
    { domain: "one.test", created_at: "2026-11-29T10:00:00Z" },
    { domain: "one.test", created_at: "2026-10-01T10:00:00Z" }, // outside the window
    { domain: "two.test", created_at: "2026-11-28T10:00:00Z" },
  ],
};
const SUMMARY: Record<string, Row> = {
  "one.test": { views: 300, prev_views: 200, visitors: 120 },
  "quiet.test": { views: 100, prev_views: 0, visitors: 40 },
  "two.test": { views: 999, prev_views: 1, visitors: 9 },
};
const RPCS: Record<string, Rpc> = {
  report_period_summary: (a) => SUMMARY[a.p_domain as string],
  report_uptime: (a) => (a.p_domain === "one.test" ? [{ total: 400, up: 399 }] : [{ total: 0, up: 0 }]),
  report_vitals: (a) => (a.p_domain === "one.test" ? [{ metric: "lcp", samples: 10, p75: 1840 }] : [{ metric: "lcp", samples: 0, p75: null }]),
  views_timeseries: () => [
    { bucket: "2026-11-22 00:00:00+00", views: "3", visitors: "2" },
    { bucket: "2026-11-23 00:00:00+00", views: 0, visitors: 0 },
  ],
};

const FROM = String(Date.parse("2026-11-25T00:00:00Z"));
const TO = String(Date.parse("2026-12-02T00:00:00Z"));
const v1 = (path: string, query = "", key: string | null = "key-one", db = fakeDb(TABLES, RPCS).db) =>
  handleV1(path.split("/"), new URLSearchParams(query), key, db, NOW);

async function apiError(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return { status: e.status, message: e.message };
    throw e;
  }
  throw new Error("expected an ApiError");
}

// --- API rules (no network) ---------------------------------------------------

test.describe("Grafana feed rules", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("G1 from and to set the window, in epoch ms or ISO; the previous window is the same length", () => {
    const w = periodWindow(null, NOW, { from: FROM, to: TO });
    expect(w).toEqual({
      period: "custom",
      from: "2026-11-25T00:00:00.000Z",
      to: "2026-12-02T00:00:00.000Z",
      prevFrom: "2026-11-18T00:00:00.000Z",
      prevTo: "2026-11-25T00:00:00.000Z",
    });
    expect(periodWindow(null, NOW, { from: "2026-11-25T00:00:00Z", to: "2026-12-02T00:00:00Z" })).toEqual(w);
    expect(periodWindow("24h", NOW).period).toBe("24h"); // period still works
    const bad: [string | null, string | null, string | null, RegExp][] = [
      ["7d", FROM, TO, /not both/],
      [null, FROM, null, /both from and to/],
      [null, TO, FROM, /before/],
      [null, "yesterday", TO, /from must be epoch milliseconds or an ISO date/],
      [null, String(NOW - 367 * DAY), String(NOW), /366 days/],
    ];
    for (const [period, from, to, message] of bad) {
      expect(() => periodWindow(period, NOW, { from, to }), `${period} ${from} ${to}`).toThrow(message);
    }
  });

  test("G2 grafana/report is a flat array, one row per site of the key's owner, shares add up to 100", async () => {
    const { body } = await v1("grafana/report", `from=${FROM}&to=${TO}`);
    expect(body).toEqual([
      {
        site: "one.test",
        visitors: 120,
        page_views: 300,
        previous_page_views: 200,
        change_percent: 50,
        uptime_percent: 99.75,
        js_errors: 2,
        lcp_p75_ms: 1840,
        share_percent: 75,
      },
      {
        site: "quiet.test",
        visitors: 40,
        page_views: 100,
        previous_page_views: 0,
        change_percent: null,
        uptime_percent: null,
        js_errors: 0,
        lcp_p75_ms: null,
        share_percent: 25,
      },
    ]);
    for (const row of body as Row[]) for (const v of Object.values(row)) expect(v === null || typeof v !== "object").toBe(true);
  });

  test("G3 grafana/report needs a key, reads only the owner's sites, and has no share with no traffic", async () => {
    expect(await apiError(v1("grafana/report", "", null))).toMatchObject({ status: 401 });
    expect(await apiError(v1("grafana/report", "", "nope"))).toMatchObject({ status: 401 });
    const { db, calls } = fakeDb(TABLES, RPCS);
    const { body } = await v1("grafana/report", "", "key-two", db);
    expect((body as Row[]).map((r) => r.site)).toEqual(["two.test"]);
    expect(calls.every((c) => c.args.p_domain === "two.test")).toBe(true);
    const silent = fakeDb(TABLES, { ...RPCS, report_period_summary: () => ({ views: 0, prev_views: 0, visitors: 0 }) }).db;
    const empty = await v1("grafana/report", "", "key-one", silent);
    expect((empty.body as Row[]).map((r) => r.share_percent)).toEqual([null, null]);
    expect(await apiError(v1("grafana/report", "period=7d&from=1&to=2"))).toMatchObject({ status: 400 });
  });

  test("G4 timeseries picks hours up to 3 days, days above, and refuses too many points", async () => {
    const w = (days: number) => periodWindow(null, NOW, { from: String(NOW - days * DAY), to: String(NOW) });
    expect(pickBucket(null, w(3))).toBe("hour");
    expect(pickBucket("auto", w(3.5))).toBe("day");
    expect(pickBucket("day", w(1))).toBe("day");
    expect(pickBucket(null, periodWindow("24h", NOW))).toBe("hour");
    expect(pickBucket(null, periodWindow("7d", NOW))).toBe("day");
    expect(() => pickBucket("hour", w(90))).toThrow(/Too many points/);
    expect(() => pickBucket("week", w(1))).toThrow(/interval must be one of auto, hour, day/);

    const { db, calls } = fakeDb(TABLES, RPCS);
    const { body } = await v1("sites/one.test/timeseries", `from=${FROM}&to=${TO}`, "key-one", db);
    expect(calls).toEqual([
      { rpc: "views_timeseries", args: { p_domain: "one.test", p_from: "2026-11-25T00:00:00.000Z", p_to: "2026-12-02T00:00:00.000Z", p_bucket: "day" } },
    ]);
    expect(body).toEqual([
      { time: "2026-11-22T00:00:00.000Z", page_views: 3, visitors: 2 },
      { time: "2026-11-23T00:00:00.000Z", page_views: 0, visitors: 0 },
    ]);
    const other = fakeDb(TABLES, RPCS);
    expect(await apiError(v1("sites/two.test/timeseries", "", "key-one", other.db))).toMatchObject({ status: 404 });
    expect(other.calls).toEqual([]);
  });

  test("G5 the dashboard asks for the Infinity data source, uses this site's URLs and holds no key", () => {
    const origin = "https://analytics.example";
    const text = JSON.stringify(grafanaDashboard(origin));
    const dash = JSON.parse(text);
    expect(dash.__inputs).toEqual([expect.objectContaining({ name: "DS_ANALYTICA", type: "datasource", pluginId: INFINITY_PLUGIN })]);
    const urls: string[] = [...text.matchAll(/"url":"([^"]+)"/g)].map((m) => m[1]);
    expect(urls.sort()).toEqual([grafanaUrls(origin).report, grafanaUrls(origin).sites, grafanaUrls(origin).timeseries].sort());
    expect(grafanaUrls(origin).report).toBe("https://analytics.example/api/v1/grafana/report?from=${__from}&to=${__to}");
    expect(grafanaUrls(origin).timeseries).toBe("https://analytics.example/api/v1/sites/${site}/timeseries?from=${__from}&to=${__to}");
    expect(dash.templating.list[0]).toMatchObject({ name: "site", type: "query" });
    expect(dash.panels.map((p: { type: string }) => p.type).sort()).toEqual(["stat", "stat", "stat", "stat", "table", "timeseries"]);
  });
});

// --- Server and Settings (live site) ------------------------------------------

test("G6 the new endpoints ask for a key and never cache", async ({ request }, testInfo) => {
  test.skip(testInfo.project.use.isMobile === true, "API checks: desktop project only");
  for (const path of ["/api/v1/grafana/report", "/api/v1/sites/example.com/timeseries"]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(401);
    expect(res.headers()["cache-control"]).toContain("no-store");
  }
});

const DEMO_EMAIL = "demo@example.com";
const DEMO_PASSWORD = "AnalyticaDemo2026!";
const DEMO_SITE = "analytica-phi.vercel.app";

async function openSettings(page: Page) {
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill(DEMO_EMAIL);
  await page.locator('input[type="password"]').fill(DEMO_PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await page.goto("/settings");
  await expect(page.getByText("Show in Grafana")).toBeVisible({ timeout: 15_000 });
}

test("G7 settings shows the Grafana setup for this site and downloads a working dashboard", async ({ page, baseURL }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openSettings(page);
  const origin = new URL(baseURL!).origin;

  await expect(page.getByTestId("grafana-host")).toHaveText(origin);
  await expect(page.getByTestId("grafana-urls")).toContainText(grafanaUrls(origin).report);
  const key = page.locator("#api-key");
  if ((await key.count()) > 0) await expect(page.getByTestId("grafana-key")).toHaveText(await key.inputValue());
  else await expect(page.getByTestId("connect-grafana-no-key")).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("grafana-download").click()]);
  expect(download.suggestedFilename()).toBe(DASHBOARD_FILE);
  const file = readFileSync((await download.path())!, "utf8");
  expect(JSON.parse(file)).toEqual(JSON.parse(JSON.stringify(grafanaDashboard(origin))));
  if ((await key.count()) > 0) expect(file).not.toContain(await key.inputValue());

  // nothing in the section is wider than the page (390 px phones included)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("G8 the demo account's key reads the Grafana feed", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.use.isMobile === true, "API checks: desktop project only");
  await openSettings(page);
  const key = page.locator("#api-key");
  test.skip((await key.count()) === 0, "the demo account has no API key");
  const auth = { Authorization: `Bearer ${await key.inputValue()}` };
  const range = `from=${Date.now() - 7 * DAY}&to=${Date.now()}`;

  const report = await request.get(`/api/v1/grafana/report?${range}`, { headers: auth });
  expect(report.status()).toBe(200);
  const rows = await report.json();
  expect(Array.isArray(rows)).toBe(true);
  expect(rows.map((r: Row) => r.site)).toContain(DEMO_SITE);

  const series = await request.get(`/api/v1/sites/${DEMO_SITE}/timeseries?${range}`, { headers: auth });
  expect(series.status()).toBe(200);
  const points = await series.json();
  expect(points.length).toBeGreaterThanOrEqual(7);
  expect(points[0]).toEqual({ time: expect.any(String), page_views: expect.any(Number), visitors: expect.any(Number) });
});
