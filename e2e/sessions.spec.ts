import { test, expect, type Page, type Route } from "@playwright/test";
import {
  filterJourney,
  JOURNEY_TYPES,
  journeyCounts,
  journeyOf,
  matchPage,
  offsetLabel,
  sessionSummaries,
  type SessionRows,
  withoutSession,
  worstVitals,
} from "@/lib/sessions";

const SITE = "analytica-phi.vercel.app";
const T0 = Date.parse("2026-12-02T10:00:00Z");
const at = (seconds: number, base = T0) => new Date(base + seconds * 1000).toISOString();

/**
 * Two sessions and one page view without a session:
 * "alpha" lands on / from google, reads /pricing, clicks out, has a slow load and an error;
 * "beta" is a single view of /blog an hour later.
 */
function rows(base = T0): SessionRows {
  const pv = (id: string, s: string | null, page: string, sec: number) => ({
    id,
    domain: SITE,
    page: `https://${SITE}${page}`,
    created_at: at(sec, base),
    city: "Berlin",
    region: "Berlin",
    country: "Germany",
    country_code: "DE",
    operating_system: "Windows",
    device_type: "desktop",
    browser_name: "Chrome",
    client_session_id: s,
  });
  return {
    pageViews: [
      pv("p2", "alpha", "/pricing?plan=pro", 65),
      pv("p1", "alpha", "/", 0),
      pv("p3", "beta", "/blog", 3600),
      pv("p0", null, "/old", -100),
    ],
    visits: [
      { session_id: "v1", event: "session_start", created_at: at(0, base), source: "google.com", client_session_id: "alpha" },
      { session_id: "v2", event: "session_start", created_at: at(3600, base), source: null, client_session_id: "beta" },
    ],
    engagement: [
      { id: "e1", domain: SITE, page: `https://${SITE}/`, client_session_id: "alpha", engaged_ms: 42_000, created_at: at(64, base) },
      { id: "e2", domain: SITE, page: `https://${SITE}/pricing`, client_session_id: "alpha", engaged_ms: 30_000, created_at: at(120, base) },
    ],
    linkEvents: [
      { id: "l1", domain: SITE, kind: "outbound", url: "https://github.com/Troy2727/analytica", page: `https://${SITE}/pricing`, client_session_id: "alpha", created_at: at(110, base) },
    ],
    webVitals: [
      {
        id: "w1", domain: SITE, page: `https://${SITE}/`, lcp_ms: 4600, inp_ms: 120, cls: "0.05", fcp_ms: 1500, ttfb_ms: 300,
        country: "Germany", device_type: "desktop", browser_name: "Chrome", client_session_id: "alpha", created_at: at(5, base),
      },
      {
        id: "w2", domain: SITE, page: `https://${SITE}/pricing`, lcp_ms: 1200, inp_ms: null, cls: 0.3, fcp_ms: 900, ttfb_ms: 200,
        country: "Germany", device_type: "desktop", browser_name: "Chrome", client_session_id: "alpha", created_at: at(70, base),
      },
    ],
    jsErrors: [
      {
        id: "x1", domain: SITE, page: `https://${SITE}/pricing`, name: "TypeError", message: "price is undefined",
        stack: null, file: `https://${SITE}/app.js`, line: 12, col: 4, country: "Germany", operating_system: "Windows",
        device_type: "desktop", browser_name: "Chrome", client_session_id: "alpha", created_at: at(80, base),
      },
    ],
  };
}

// --- Pure rules (no page) ---

test.describe("session rules", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("S1 one summary per session, newest first, with entry path, source and issue counts", () => {
    const [beta, alpha] = sessionSummaries(rows());
    expect(beta).toMatchObject({ id: "beta", pages: 1, duration: 0, paths: ["/blog"], source: "Direct Traffic", errors: 0, poorVitals: 0 });
    expect(alpha).toMatchObject({
      id: "alpha",
      pages: 2,
      duration: 120, // last activity: time on /pricing reported at +2:00 (page views alone span 65 s)
      endedAt: at(120),
      paths: ["/", "/pricing"],
      source: "google.com",
      city: "Berlin",
      country: "Germany",
      device: "desktop",
      browser: "Chrome",
      errors: 1,
      poorVitals: 2, // LCP 4.6 s on one load, CLS 0.3 on the other
    });
    expect(withoutSession(rows().pageViews)).toBe(1);
  });

  test("S2 the journey is in time order and folds time on page into the page view", () => {
    const events = journeyOf("alpha", rows());
    expect(events.map((e) => `${e.type}:${e.id}`)).toEqual(["page:p1", "vitals:w1", "page:p2", "vitals:w2", "error:x1", "click:l1"]);
    const [home, , pricing] = events;
    expect(home).toMatchObject({ path: "/", engagedMs: 42_000 });
    expect(pricing).toMatchObject({ path: "/pricing", engagedMs: 30_000 });
    expect(events[4]).toMatchObject({ name: "TypeError", location: expect.stringContaining("app.js:12:4") });
    expect(journeyCounts(events)).toEqual({ page: 2, click: 1, vitals: 2, error: 1 });
  });

  test("S3 chips and search narrow the journey", () => {
    const events = journeyOf("alpha", rows());
    expect(filterJourney(events, new Set(["error", "click"]), "")).toHaveLength(2);
    expect(filterJourney(events, new Set(JOURNEY_TYPES), "github").map((e) => e.id)).toEqual(["l1"]);
    expect(filterJourney(events, new Set(JOURNEY_TYPES), "PRICE IS").map((e) => e.id)).toEqual(["x1"]);
    expect(filterJourney(events, new Set(), "")).toEqual([]);
  });

  test("S4 worst vitals, offsets and the page filter", () => {
    expect(worstVitals(journeyOf("alpha", rows()))).toEqual({ lcp: 4600, inp: 120, cls: 0.3, fcp: 1500, ttfb: 300 });
    expect(offsetLabel(at(0), at(4))).toBe("+0:04");
    expect(offsetLabel(at(0), at(750))).toBe("+12:30");
    expect(offsetLabel(at(0), at(3723))).toBe("+1:02:03");
    expect(offsetLabel(at(10), at(0))).toBe("+0:00");
    const all = sessionSummaries(rows());
    expect(matchPage(all, "PRIC").map((s) => s.id)).toEqual(["alpha"]);
    expect(matchPage(all, "  ")).toHaveLength(2);
  });
});

// --- The tab (signed in as the demo account, scripted rows) ---

const DEMO_EMAIL = "demo@example.com";
const DEMO_PASSWORD = "AnalyticaDemo2026!";

const TABLES: Record<string, keyof SessionRows> = {
  page_views: "pageViews",
  visits: "visits",
  page_engagement: "engagement",
  link_events: "linkEvents",
  web_vitals: "webVitals",
  js_errors: "jsErrors",
};

async function scriptRows(page: Page) {
  const data = rows(Date.now() - 2 * 3600_000);
  for (const [table, key] of Object.entries(TABLES)) {
    await page.route(`**/rest/v1/${table}?*`, (route: Route) =>
      route.request().method() === "GET" && !route.request().url().includes("select=id")
        ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data[key]) })
        : route.fallback()
    );
  }
  await page.route("**/rest/v1/markers?*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  // The list and the Errors tab then come from the scripted rows, as before migrations 045 and 046
  // (e2e/sessions-page-sql.spec.ts and e2e/vitals-errors-sql.spec.ts cover the database's side).
  await page.route(/\/rest\/v1\/rpc\/(sessions_page|errors_report)/, (route) =>
    route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: "PGRST202", message: "not found" }) })
  );
}

async function signIn(page: Page) {
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill(DEMO_EMAIL);
  await page.locator('input[type="password"]').fill(DEMO_PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
}

test.describe("sessions tab", () => {
  test.describe.configure({ timeout: 90_000 });

  test("T1 lists visits, opens one with its cards and journey, and filters it", async ({ page, isMobile }) => {
    await scriptRows(page);
    await signIn(page);
    await page.goto(`/site/${SITE}`);
    await page.getByRole("tab", { name: "Sessions" }).click();

    await expect(page.getByTestId("session-count")).toHaveText("2 visits");
    await expect(page.getByText("1 older page view has no session and isn't listed.")).toBeVisible();
    const items = page.getByTestId(isMobile ? "session-card" : "session-row");
    await expect(items).toHaveCount(2);
    await expect(items.last()).toContainText("1 error");
    await expect(items.last()).toContainText("2 slow loads");

    await items.last().click();
    const detail = page.getByTestId("session-detail");
    await expect(detail).toBeVisible();
    await expect(page).toHaveURL(/[?&]session=alpha/);
    await expect(detail).toContainText("Came from");
    await expect(detail).toContainText("google.com");
    await expect(detail).toContainText("Berlin, Germany");
    await expect(detail).toContainText("Slowest LCP");
    await expect(detail).toContainText("Poor");

    const journey = detail.getByTestId("journey-event");
    await expect(journey).toHaveCount(6);
    await expect(journey.first()).toContainText("+0:00");
    await expect(journey.first()).toContainText("Active on the page for 42s");
    await detail.getByRole("button", { name: /^Pages/ }).click();
    await detail.getByRole("button", { name: /^Speed/ }).click();
    await expect(journey).toHaveCount(2);
    await detail.getByPlaceholder("Find in this visit (page, link, error)").fill("github");
    await expect(journey).toHaveCount(1);
    await expect(journey.first()).toContainText("Left for github.com");

    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
    await expect(page).not.toHaveURL(/session=/);
  });

  test("T2 the page filter narrows the list", async ({ page }) => {
    await scriptRows(page);
    await signIn(page);
    await page.goto(`/site/${SITE}`);
    await page.getByRole("tab", { name: "Sessions" }).click();
    await page.getByPlaceholder("Visited a page, e.g. /pricing").fill("/blog");
    await expect(page.getByTestId("session-count")).toHaveText("1 visit of 2");
  });

  test("T3 a ?session= link opens the visit, and an error links to its visit", async ({ page }) => {
    await scriptRows(page);
    await signIn(page);
    await page.goto(`/site/${SITE}?session=alpha`);
    const detail = page.getByTestId("session-detail");
    await expect(detail).toBeVisible({ timeout: 20_000 });
    await expect(detail).toContainText("price is undefined");
    await page.keyboard.press("Escape");

    await page.getByRole("tab", { name: "Errors" }).click();
    await page.getByRole("button", { name: /TypeError/ }).click();
    await page.getByRole("button", { name: "View the visit" }).click();
    await expect(detail).toBeVisible();
    await expect(page).toHaveURL(/[?&]session=alpha/);
    // The open sheet hides the page behind it from assistive tech; close it to see the tab.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tab", { name: "Sessions" })).toHaveAttribute("data-state", "active");
  });
});
