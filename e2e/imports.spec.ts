import { test, expect, type Page, type Route } from "@playwright/test";
import {
  type BreakdownRow,
  type Cursor,
  type DailyRow,
  dimensionValue,
  FAILURE_TEXT,
  FIRST_CURSOR,
  GA_REPORTS,
  gaDate,
  type GaRow,
  GoogleApiError,
  type GoogleClient,
  importRange,
  type ImportJob,
  type ImportStore,
  mapBreakdown,
  mapDaily,
  nextCursor,
  pageKey,
  runImports,
  stepsFor,
  yearChunks,
} from "@/lib/ga-import";
import { addImportedDays, importedDayStart, type ImportedSummary, mergeCities, mergeTally, totalsOf } from "@/lib/imported";
import { overviewFromRows } from "@/lib/overview";

const row = (dims: string[], metrics: number[]): GaRow => ({
  dimensionValues: dims.map((value) => ({ value })),
  metricValues: metrics.map((n) => ({ value: String(n) })),
});

// --- Pure rules (no page) ---

test.describe("import rules", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("I1 Google values become Analytica's keys", () => {
    expect(gaDate("20240105")).toBe("2024-01-05");
    expect(gaDate("2024-01-05")).toBeNull();
    expect(pageKey("/pricing?plan=pro#top")).toBe("pricing");
    expect(pageKey("/")).toBe("");
    expect(pageKey("(not set)")).toBe("Unknown");
    expect(dimensionValue("source", row(["20240101", "(direct)"], [1]))).toBe("direct");
    expect(dimensionValue("source", row(["20240101", "google"], [1]))).toBe("google");
    expect(dimensionValue("device", row(["20240101", "Desktop"], [1]))).toBe("desktop");
    expect(dimensionValue("os", row(["20240101", "Macintosh"], [1]))).toBe("MacOS");
    expect(dimensionValue("browser", row(["20240101", "(not set)"], [1]))).toBe("Unknown");
    expect(dimensionValue("city", row(["20240101", "Berlin", "Berlin", "Germany"], [1]))).toBe("Berlin|Berlin|Germany");
    expect(dimensionValue("city", row(["20240101", "(not set)", "", "Germany"], [1]))).toBe("Unknown|Unknown|Germany");
  });

  test("I2 daily rows: GA bounce is a session that wasn't engaged; duration is average x sessions", () => {
    // totalUsers, sessions, screenPageViews, engagedSessions, averageSessionDuration
    expect(mapDaily([row(["20240101"], [8, 10, 25, 6, 42.5]), row(["bad"], [1, 1, 1, 1, 1])])).toEqual([
      { day: "2024-01-01", visitors: 8, visits: 10, page_views: 25, bounces: 4, duration_s: 425 },
    ]);
  });

  test("I3 breakdown rows keep only this import's days and sum values that share a key", () => {
    const rows = [
      row(["20240101", "/pricing?a=1"], [3]),
      row(["20240101", "/pricing?b=2"], [2]),
      row(["20240102", "/"], [7]),
      row(["20240103", "/"], [9]), // a day another import holds
      row(["20240102", "/zero"], [0]),
    ];
    expect(mapBreakdown("page", rows, new Set(["2024-01-01", "2024-01-02"]))).toEqual([
      { day: "2024-01-01", dimension: "page", value: "pricing", count: 5 },
      { day: "2024-01-02", dimension: "page", value: "", count: 7 },
    ]);
  });

  test("I4 the range ends the day before Analytica's first visit, or yesterday", () => {
    const now = Date.parse("2026-12-02T15:00:00Z");
    expect(importRange("2021-03-04T10:00:00Z", "2026-11-03T08:00:00Z", now)).toEqual({ start: "2021-03-04", end: "2026-11-02" });
    expect(importRange("2021-03-04T10:00:00Z", null, now)).toEqual({ start: "2021-03-04", end: "2026-12-01" });
    expect(importRange("2026-11-03T10:00:00Z", "2026-11-03T08:00:00Z", now)).toBeNull();
    expect(importRange("not a date", null, now)).toBeNull();
  });

  test("I5 one request per report per calendar year, paging through big reports", () => {
    expect(yearChunks("2023-11-15", "2025-02-01")).toEqual([
      { startDate: "2023-11-15", endDate: "2023-12-31" },
      { startDate: "2024-01-01", endDate: "2024-12-31" },
      { startDate: "2025-01-01", endDate: "2025-02-01" },
    ]);
    expect(stepsFor("2023-11-15", "2025-02-01")).toBe(3 * GA_REPORTS.length);
    expect(nextCursor(FIRST_CURSOR, 100, 250)).toEqual({ cursor: { chunk: 0, report: 0, offset: 100 }, stepDone: false });
    expect(nextCursor({ chunk: 0, report: 0, offset: 200 }, 50, 250)).toEqual({ cursor: { chunk: 0, report: 1, offset: 0 }, stepDone: true });
    expect(nextCursor({ chunk: 0, report: GA_REPORTS.length - 1, offset: 0 }, 0, 0)).toEqual({ cursor: { chunk: 1, report: 0, offset: 0 }, stepDone: true });
  });

  test("I6 headline numbers, lists and day buckets with imported history", () => {
    const view = (id: string, session: string, at: string) =>
      ({ id, domain: "x.test", page: "https://x.test/", created_at: at, client_session_id: session }) as never;
    const views = [view("a", "s1", "2026-12-01T10:00:00Z"), view("b", "s1", "2026-12-01T10:02:00Z"), view("c", "s2", "2026-12-01T11:00:00Z")];
    const visits = [{}, {}] as never[];
    const imported: ImportedSummary = {
      daily: [
        { day: "2024-01-01", visitors: 9, visits: 10, page_views: 30, bounces: 4, duration_s: 600 },
        { day: "2024-01-02", visitors: 9, visits: 10, page_views: 20, bounces: 4, duration_s: 400 },
      ],
      lists: {},
    };
    const native = overviewFromRows({ pageViews: views, visits }, [], false);
    expect(totalsOf(native, null)).toEqual({ visits: 2, pageViews: 3, bounceRate: 50, visitDuration: 60, pagesPerSession: 1.5 });
    // sessions 2 + 20, bounces 1 + 8, seconds 120 + 1000
    expect(totalsOf(native, imported)).toEqual({ visits: 22, pageViews: 53, bounceRate: 41, visitDuration: 51, pagesPerSession: 53 / 22 });

    expect(mergeTally([{ label: "Direct Traffic", count: 3 }], [{ value: "direct", count: 5 }, { value: "google", count: 4 }], (v) => (v === "direct" ? "Direct Traffic" : v))).toEqual([
      { label: "Direct Traffic", count: 8 },
      { label: "google", count: 4 },
    ]);
    expect(mergeCities([{ label: "Berlin", count: 2, city: "Berlin", region: "Berlin", country: "Germany" }], [
      { value: "Berlin|Berlin|Germany", count: 3 },
      { value: "Lisbon|Lisbon|Portugal", count: 4 },
    ])).toEqual([
      { label: "Berlin", count: 5, city: "Berlin", region: "Berlin", country: "Germany" },
      { label: "Lisbon", count: 4, city: "Lisbon", region: "Lisbon", country: "Portugal" },
    ]);

    const buckets = addImportedDays([], imported.daily);
    expect(buckets.map((b) => [b.pageViews, b.visits, b.bounceRate, b.visitDuration])).toEqual([
      [30, 10, 40, 60],
      [20, 10, 40, 40],
    ]);
    expect(buckets[0].start).toBe(importedDayStart("2024-01-01"));
    expect(new Date(buckets[0].start).getHours()).toBe(0);
  });
});

// --- The worker against a fake Google and an in-memory store ---

class MemoryStore implements ImportStore {
  days = new Map<string, DailyRow & { import_id: string }>(); // by day (one domain)
  breakdown: (BreakdownRow & { import_id: string })[] = [];
  tokenRow: { refresh_token: string; access_token: string | null; expires_at: string | null } | null = {
    refresh_token: "r",
    access_token: null,
    expires_at: null,
  };
  status = "queued";
  error: string | null = null;
  held = false;
  constructor(public job: ImportJob) {}
  async claimNext() {
    if (this.held || !["queued", "running"].includes(this.status)) return null;
    this.held = true;
    this.status = "running";
    return { ...this.job };
  }
  async tokens() {
    return this.tokenRow;
  }
  async saveAccessToken(_id: string, access_token: string, expiresAt: number) {
    this.tokenRow = { ...this.tokenRow!, access_token, expires_at: new Date(expiresAt).toISOString() };
  }
  async insertDaily(job: ImportJob, rows: DailyRow[]) {
    const kept = rows.filter((r) => !this.days.has(r.day));
    for (const r of kept) this.days.set(r.day, { ...r, import_id: job.id });
    return kept;
  }
  async heldDays(id: string, from: string, to: string) {
    return new Set([...this.days.values()].filter((d) => d.import_id === id && d.day >= from && d.day <= to).map((d) => d.day));
  }
  async insertBreakdown(job: ImportJob, rows: BreakdownRow[]) {
    this.breakdown.push(...rows.map((r) => ({ ...r, import_id: job.id })));
  }
  async saveProgress(_id: string, p: { cursor: Cursor; step: number; page_views: number; last_progress_at: string }) {
    Object.assign(this.job, p);
  }
  async finish(_id: string, status: "done" | "failed", error: string | null) {
    this.status = status;
    this.error = error;
    this.held = false;
    this.tokenRow = null;
  }
  async release() {
    this.held = false;
  }
}

const job = (overrides: Partial<ImportJob> = {}): ImportJob => ({
  id: "imp-1",
  domain: "x.test",
  property_id: "123",
  range_start: "2023-12-30",
  range_end: "2024-01-02",
  cursor: FIRST_CURSOR,
  step: 0,
  page_views: 0,
  last_progress_at: "2026-12-02T00:00:00Z",
  created_at: "2026-12-02T00:00:00Z",
  ...overrides,
});

/** Two days a year; the daily report of 2024 comes in two pages. */
function fakeGoogle(calls: { report: string; offset: number; range: string }[], fail?: () => GoogleApiError | null): GoogleClient {
  return {
    async refresh() {
      return { accessToken: "fresh", expiresAt: Date.parse("2026-12-02T01:00:00Z") };
    },
    async runReport(token, _property, body) {
      const err = fail?.();
      if (err) throw err;
      expect(token).toBe("fresh");
      const dims = body.dimensions.map((d) => d.name);
      const range = `${body.dateRanges[0].startDate}..${body.dateRanges[0].endDate}`;
      calls.push({ report: dims.join(","), offset: body.offset, range });
      const year = body.dateRanges[0].startDate.slice(0, 4);
      const days = year === "2023" ? ["20231230", "20231231"] : ["20240101", "20240102"];
      if (dims.length === 1) {
        const all = days.map((d) => row([d], [3, 4, 10, 3, 30]));
        if (year === "2024") return { rows: all.slice(body.offset, body.offset + 1), rowCount: 2 };
        return { rows: all, rowCount: 2 };
      }
      const value = dims[1] === "city" ? ["Berlin", "Berlin", "Germany"] : dims[1] === "pagePath" ? ["/pricing"] : ["Chrome"];
      return { rows: days.map((d) => row([d, ...value], [6])), rowCount: 2 };
    },
  };
}

test.describe("import worker", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");
  const now = Date.parse("2026-12-02T00:30:00Z");

  test("W1 copies every report for every year, skips days another import holds, then drops the tokens", async () => {
    const store = new MemoryStore(job());
    store.days.set("2024-01-02", { day: "2024-01-02", visitors: 1, visits: 1, page_views: 99, bounces: 0, duration_s: 0, import_id: "older" });
    const calls: { report: string; offset: number; range: string }[] = [];
    const result = await runImports(store, fakeGoogle(calls), now + 60_000, () => now);

    expect(result).toEqual({ steps: 2 * GA_REPORTS.length + 1, finished: 1, failed: 0 });
    expect(store.status).toBe("done");
    expect(store.tokenRow).toBeNull();
    expect(calls.filter((c) => c.report === "date").map((c) => `${c.range}@${c.offset}`)).toEqual([
      "2023-12-30..2023-12-31@0",
      "2024-01-01..2024-01-02@0",
      "2024-01-01..2024-01-02@1",
    ]);
    expect(store.days.get("2024-01-02")!.page_views).toBe(99); // the older import keeps its day
    expect([...store.days.keys()].sort()).toEqual(["2023-12-30", "2023-12-31", "2024-01-01", "2024-01-02"]);
    expect(store.job.page_views).toBe(30); // three new days of 10
    expect(store.job.step).toBe(2 * GA_REPORTS.length);
    expect(store.breakdown.some((b) => b.day === "2024-01-02")).toBe(false);
    expect(store.breakdown.find((b) => b.dimension === "city")?.value).toBe("Berlin|Berlin|Germany");
    expect(store.breakdown.filter((b) => b.dimension === "page").map((b) => b.value)).toEqual(["pricing", "pricing", "pricing"]);
  });

  test("W2 stops at the deadline and resumes where it left off", async () => {
    const store = new MemoryStore(job());
    let t = now;
    const calls: { report: string; offset: number; range: string }[] = [];
    const first = await runImports(store, fakeGoogle(calls), now + 3, () => t++);
    expect(first.finished).toBe(0);
    expect(store.held).toBe(false); // released for the next tick
    const done = store.job.step;
    expect(done).toBeGreaterThan(0);
    await runImports(store, fakeGoogle(calls), Infinity, () => now);
    expect(store.status).toBe("done");
    expect(new Set(calls.map((c) => `${c.report}|${c.range}|${c.offset}`)).size).toBe(calls.length); // no request repeated
  });

  test("W3 revoked access fails the import; Google being busy waits; a day without progress gives up", async () => {
    const revoked = new MemoryStore(job());
    await runImports(revoked, fakeGoogle([], () => new GoogleApiError("revoked", "x")), now + 60_000, () => now);
    expect([revoked.status, revoked.error, revoked.tokenRow]).toEqual(["failed", FAILURE_TEXT.revoked, null]);

    const busy = new MemoryStore(job());
    const result = await runImports(busy, fakeGoogle([], () => new GoogleApiError("retry", "429")), now + 60_000, () => now);
    expect(result).toEqual({ steps: 0, finished: 0, failed: 0 });
    expect(busy.status).toBe("running");
    expect(busy.held).toBe(true); // held until its claim runs out, then retried

    const stalled = new MemoryStore(job({ last_progress_at: "2026-11-30T00:00:00Z" }));
    await runImports(stalled, fakeGoogle([], () => new GoogleApiError("retry", "503")), now + 60_000, () => now);
    expect([stalled.status, stalled.error]).toEqual(["failed", FAILURE_TEXT.stalled]);
  });
});

// --- Routes ---

test.describe("import routes", () => {
  test.skip(({ isMobile }) => isMobile, "API checks: desktop project only");

  test("R1 every route refuses callers it doesn't know", async ({ request }) => {
    expect((await request.get("/api/imports/config")).status()).toBe(401);
    expect([401, 503]).toContain((await request.post("/api/imports/google/start", { data: { domain: "x.test" } })).status());
    expect((await request.delete("/api/imports/not-an-id")).status()).toBe(404);
    expect((await request.delete("/api/imports/00000000-0000-0000-0000-000000000000")).status()).toBe(401);
    expect([401, 503]).toContain((await request.get("/api/imports/00000000-0000-0000-0000-000000000000/properties")).status());
    // 500 "not configured" where CRON_SECRET isn't set (local builds), as /api/reports/run does.
    expect([401, 500]).toContain((await request.post("/api/imports/run")).status());
    const callback = await request.get("/api/imports/google/callback?state=abc&code=xyz", { maxRedirects: 0 });
    expect(callback.status()).toBe(400);
    expect(await callback.text()).toContain("This link has expired");
  });
});

// --- The dashboard and the panel (signed in as the demo account, scripted rows) ---

const SITE = "analytica-phi.vercel.app";
const DAY = 24 * 60 * 60 * 1000;

function seedViews() {
  const t = Date.now() - 2 * DAY;
  const at = (min: number) => new Date(t + min * 60_000).toISOString();
  const v = (id: string, s: string, min: number, page = "/") => ({
    id, domain: SITE, page: `https://${SITE}${page}`, created_at: at(min), client_session_id: s,
    country: "Germany", city: "Berlin", region: "Berlin", device_type: "desktop", browser_name: "Chrome", operating_system: "Windows",
  });
  return {
    views: [v("p1", "s1", 0), v("p2", "s1", 1, "/pricing"), v("p3", "s1", 2), v("p4", "s2", 30)],
    visits: [
      { session_id: "v1", event: "session_start", created_at: at(0), source: null, client_session_id: "s1" },
      { session_id: "v2", event: "session_start", created_at: at(30), source: null, client_session_id: "s2" },
    ],
  };
}

const SUMMARY: ImportedSummary = {
  daily: [
    { day: "2024-03-01", visitors: 9, visits: 10, page_views: 30, bounces: 4, duration_s: 600 },
    { day: "2024-03-02", visitors: 9, visits: 10, page_views: 20, bounces: 4, duration_s: 400 },
  ],
  lists: {
    page: [{ value: "blog/launch", count: 40 }, { value: "", count: 10 }],
    source: [{ value: "google", count: 12 }, { value: "direct", count: 8 }],
    browser: [{ value: "Safari", count: 50 }],
  },
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: typeof body === "string" ? body : JSON.stringify(body) });

async function scriptDashboard(page: Page, summary: ImportedSummary | null = SUMMARY) {
  const { views, visits } = seedViews();
  await page.route("**/rest/v1/page_views?*", (r) => (r.request().method() === "GET" && !r.request().url().includes("select=id") ? json(r, views) : r.fallback()));
  await page.route("**/rest/v1/visits?*", (r) => (r.request().method() === "GET" ? json(r, visits) : r.fallback()));
  await page.route("**/rest/v1/rpc/imported_summary*", (r) => json(r, summary ?? { daily: [], lists: {} }));
  // The row path, as before migration 040: the dashboard's numbers come from the rows scripted here.
  await page.route("**/rest/v1/rpc/site_overview*", (r) => json(r, { code: "PGRST202", message: "scripted: no site_overview" }, 404));
}

async function signIn(page: Page) {
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill("demo@example.com");
  await page.locator('input[type="password"]').fill("AnalyticaDemo2026!");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
}

// A tile's number: its plain-text copy when the number animates (NumberFlow's digit wheels
// are in the element's text too), otherwise the value itself.
const tile = (page: Page, label: string) => {
  const value = `//span[normalize-space()='${label}']/parent::span/following-sibling::span[1]/span[1]`;
  return page.locator(`xpath=${value}/span[@class='sr-only'] | ${value}[not(span[@class='sr-only'])]`);
};

test.describe("imported history on the dashboard", () => {
  test.describe.configure({ timeout: 90_000 });

  test("D1 tiles, chart and lists include the history; the switch takes it out and is remembered", async ({ page }) => {
    await scriptDashboard(page);
    await signIn(page);
    await page.goto(`/site/${SITE}`);

    const bar = page.getByTestId("imported-bar");
    await expect(bar).toContainText("Before Mar 3, 2024: imported from Google Analytics.");
    await expect(tile(page, "Total Visits")).toHaveText("22");
    await expect(tile(page, "Page Views")).toHaveText("54");
    await expect(tile(page, "Bounce Rate")).toHaveText("41%"); // (1 + 8) / (2 + 20)
    await expect(tile(page, "Pages/Session")).toHaveText("2.5");
    await expect(page.getByText("/blog/launch")).toBeVisible();
    await expect(page.getByText("google", { exact: true })).toBeVisible();

    await bar.getByRole("switch", { name: "Include imported history" }).click();
    await expect(bar).toContainText("Imported Google Analytics history is hidden.");
    await expect(tile(page, "Total Visits")).toHaveText("2");
    await expect(tile(page, "Page Views")).toHaveText("4");
    await expect(tile(page, "Bounce Rate")).toHaveText("50%");
    await expect(page.getByText("/blog/launch")).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId("imported-bar").getByRole("switch")).toHaveAttribute("aria-checked", "false");
    await expect(tile(page, "Total Visits")).toHaveText("2");
  });

  test("D2 a filter leaves the history out and says so", async ({ page }) => {
    await scriptDashboard(page);
    await signIn(page);
    await page.goto(`/site/${SITE}?browser=Chrome`);
    await expect(page.getByTestId("imported-bar")).toContainText("Imported history is left out while a filter is on.");
    await expect(tile(page, "Page Views")).toHaveText("4");
  });

  test("D3 no history: no bar, numbers unchanged", async ({ page }) => {
    await scriptDashboard(page, null);
    await signIn(page);
    await page.goto(`/site/${SITE}`);
    await expect(tile(page, "Page Views")).toHaveText("4");
    await expect(page.getByTestId("imported-bar")).toHaveCount(0);
  });
});

const IMPORT_ID = "11111111-2222-3333-4444-555555555555";
const item = (status: string, extra: Record<string, unknown> = {}) => ({
  id: IMPORT_ID, status, property_id: "987654", property_name: "Old marketing site",
  range_start: "2021-03-04", range_end: "2026-11-02", step: 0, steps: null, page_views: 0, error: null, ...extra,
});

async function scriptPanel(page: Page, config: { configured: boolean; demo: boolean }, rows: () => unknown[]) {
  await scriptDashboard(page);
  await page.route("**/api/imports/config", (r) => json(r, config));
  await page.route("**/rest/v1/imports?*", (r) => (r.request().method() === "GET" ? json(r, rows()) : r.fallback()));
}

async function openSettings(page: Page, query = "") {
  await page.goto(`/site/${SITE}${query}`);
  if (!query) await page.getByRole("tab", { name: "Settings" }).click();
  const panel = page.getByTestId("import-panel");
  await panel.scrollIntoViewIfNeeded();
  return panel;
}

test.describe("import history panel", () => {
  test.describe.configure({ timeout: 90_000 });

  test("P1 not set up, or the demo account: an explanation and no button", async ({ page }) => {
    await scriptPanel(page, { configured: false, demo: false }, () => []);
    await signIn(page);
    let panel = await openSettings(page);
    await expect(panel).toContainText("Importing isn't set up on this server yet.");
    await expect(panel.getByRole("button")).toHaveCount(0);

    await page.unroute("**/api/imports/config");
    await page.route("**/api/imports/config", (r) => json(r, { configured: true, demo: true }));
    panel = await openSettings(page);
    await expect(panel).toContainText("Importing isn't available on the demo site.");
    await expect(panel.getByRole("button")).toHaveCount(0);
  });

  test("P2 connect sends the owner to Google's consent screen", async ({ page }) => {
    await scriptPanel(page, { configured: true, demo: false }, () => []);
    let body: unknown = null;
    await page.route("**/api/imports/google/start", (r) => {
      body = r.request().postDataJSON();
      return json(r, { url: `${new URL(page.url()).origin}/consent-stand-in` });
    });
    await page.route("**/consent-stand-in", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<h1>Google consent</h1>" }));
    await signIn(page);
    const panel = await openSettings(page);
    await panel.getByRole("button", { name: "Connect Google Analytics" }).click();
    await expect(page).toHaveURL(/consent-stand-in/);
    expect(body).toEqual({ domain: SITE });
  });

  test("P3 back from Google: pick a property, start, and watch it import", async ({ page, isMobile }) => {
    let rows: unknown[] = [item("connecting", { property_id: null, property_name: null, range_start: null, range_end: null })];
    await scriptPanel(page, { configured: true, demo: false }, () => rows);
    await page.route(`**/api/imports/${IMPORT_ID}/properties`, (r) =>
      json(r, { properties: [{ id: "123", name: "Shop", account: "Acme" }, { id: "987654", name: "Old marketing site", account: "Acme" }] })
    );
    let started: unknown = null;
    await page.route(`**/api/imports/${IMPORT_ID}/start`, (r) => {
      started = r.request().postDataJSON();
      rows = [item("running", { step: 12, steps: 48, page_views: 5321 })];
      return json(r, { range_start: "2021-03-04", range_end: "2026-11-02" });
    });
    await signIn(page);
    await page.goto(`/site/${SITE}?import=${IMPORT_ID}`);
    await expect(page.getByRole("tab", { name: "Settings" })).toHaveAttribute("data-state", "active");
    await expect(page).not.toHaveURL(/import=/);

    const picker = page.getByTestId("import-picker");
    await picker.getByRole("combobox").selectOption("987654");
    await picker.getByRole("button", { name: "Start import" }).click();
    expect(started).toEqual({ property_id: "987654" });

    const row = page.getByTestId("import-row");
    await expect(row).toContainText("Old marketing site");
    await expect(row).toContainText("Mar 4, 2021 – Nov 2, 2026");
    await expect(row).toContainText("5,321 page views");
    await expect(row).toContainText("Importing");
    await expect(row.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
    if (isMobile) await expect(row).toBeInViewport({ ratio: 0.5 });
  });

  test("P4 finished and failed imports, and deleting one", async ({ page }) => {
    let rows: unknown[] = [
      item("done", { page_views: 120000 }),
      item("failed", { id: "99999999-2222-3333-4444-555555555555", property_name: "Shop", error: "Google access was removed. Connect Google again and start a new import." }),
    ];
    await scriptPanel(page, { configured: true, demo: false }, () => rows);
    let deleted = "";
    await page.route("**/api/imports/*-*", (r) => {
      if (r.request().method() !== "DELETE") return r.fallback();
      deleted = new URL(r.request().url()).pathname;
      rows = rows.slice(1);
      return r.fulfill({ status: 204 });
    });
    await signIn(page);
    const panel = await openSettings(page);
    const list = panel.getByTestId("import-row");
    await expect(list).toHaveCount(2);
    await expect(list.first()).toContainText("Done");
    await expect(list.first()).toContainText("120,000 page views");
    await expect(list.last()).toContainText("Failed");
    await expect(list.last()).toContainText("Google access was removed.");
    await expect(panel.getByRole("button", { name: "Import another property" })).toBeVisible();

    await list.first().getByRole("button", { name: "Delete the import of Old marketing site" }).click();
    await expect(list.first()).toContainText("Deleting removes everything this import brought in.");
    await list.first().getByRole("button", { name: "Delete", exact: true }).click();
    await expect(list).toHaveCount(1);
    expect(deleted).toBe(`/api/imports/${IMPORT_ID}`);
  });
});
