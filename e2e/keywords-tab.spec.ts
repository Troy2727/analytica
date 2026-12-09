import { test, expect, type Page } from "@playwright/test";
import { demoKeywords } from "../lib/demo-keywords";

// The Keywords tab on the demo site, with Search Console's answers faked by
// routing /api/search-console/*: no Google account is needed or touched.

const SITE = "analytica-phi.vercel.app";

/** Leave `report` out when the test routes the report itself. */
async function openKeywords(page: Page, report?: object) {
  await page.route(/\/api\/track|tracking-script|_vercel\/insights/, (route) => route.abort());
  if (report) await page.route(/\/api\/search-console\/report/, (route) => route.fulfill({ json: report }));
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill("demo@example.com");
  await page.locator('input[type="password"]').fill("AnalyticaDemo2026!");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await page.goto(`/site/${SITE}`);
  await expect(page.getByText(`Analytics for ${SITE}`)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("tab", { name: "Keywords" }).click();
}

const panel = (page: Page) => page.locator('[role="tabpanel"][data-state="active"]');
const row = (key: string, clicks: number, impressions: number, ctr: number, position: number) => ({ key, clicks, impressions, ctr, position });

test.describe("keywords tab", () => {
  test.describe.configure({ timeout: 90_000 });

  test("a connected site shows totals, search terms and landing pages", async ({ page }) => {
    const shows: string[] = [];
    await page.route(/\/api\/search-console\/report/, (route) => {
      const show = new URL(route.request().url()).searchParams.get("show")!;
      shows.push(show);
      const rows = show === "page" ? [row("https://site.test/pricing", 40, 900, 0.044, 5.2)] : [row("web analytics", 30, 600, 0.05, 4.1), row("privacy analytics", 10, 300, 0.033, 7.8)];
      return route.fulfill({ json: { status: "ok", canConnect: false, siteUrl: "sc-domain:site.test", totals: row("Total", 40, 900, 0.044, 5.2), rows } });
    });
    await openKeywords(page);
    const totals = panel(page).getByRole("list", { name: "Search totals" });
    await expect(totals).toContainText("Clicks40");
    await expect(totals).toContainText("Click rate4.4%");
    await expect(totals).toContainText("Avg. position5.2");
    await expect(panel(page).getByText("web analytics").locator("visible=true").first()).toBeVisible();
    await expect(panel(page).getByText("From the Search Console property sc-domain:site.test.")).toBeVisible();
    await expect(panel(page).getByRole("button", { name: "Disconnect" })).toHaveCount(0); // demo account: not the connecting owner

    await panel(page).getByRole("combobox", { name: "Show", exact: true }).click();
    await page.getByRole("option", { name: "Landing pages" }).click();
    await expect(panel(page).getByText("https://site.test/pricing").locator("visible=true").first()).toBeVisible();
    await expect(panel(page).getByText("web analytics")).toHaveCount(0);
    expect(shows).toEqual(["query", "page"]);
  });

  test("not connected: the owner gets Connect, which opens Google's consent page", async ({ page }) => {
    await page.route(/\/api\/search-console\/start/, (route) => route.fulfill({ json: { url: "https://accounts.google.test/consent" } }));
    await page.route("https://accounts.google.test/**", (route) => route.fulfill({ body: "consent page", contentType: "text/plain" }));
    await openKeywords(page, { status: "not_connected", canConnect: true });
    await expect(panel(page).getByText(/Connect Google Search Console to see the search terms/)).toBeVisible();
    await panel(page).getByRole("button", { name: "Connect Search Console" }).click();
    await expect(page).toHaveURL("https://accounts.google.test/consent");
  });

  test("not connected, as a teammate: no Connect button", async ({ page }) => {
    await openKeywords(page, { status: "not_connected", canConnect: false });
    await expect(panel(page).getByText(`Search Console isn't connected for ${SITE} yet. Only the site owner can connect it.`)).toBeVisible();
    await expect(panel(page).getByRole("button", { name: /Connect/ })).toHaveCount(0);
  });

  test("no verified property for the site: explains and offers to connect again", async ({ page }) => {
    await openKeywords(page, { status: "no_site", canConnect: true });
    await expect(panel(page).getByText(/has no verified Search Console property for/)).toBeVisible();
    await expect(panel(page).getByRole("button", { name: "Connect again" })).toBeVisible();
  });

  test("the demo account sees sample search terms, labelled as samples", async ({ page }) => {
    await openKeywords(page, { status: "ok", canConnect: false, sample: true, siteUrl: "", ...demoKeywords(SITE, "2026-11-01", "2026-11-28", "query") });
    await expect(panel(page).getByText("analytica analytics").locator("visible=true").first()).toBeVisible();
    await expect(panel(page).getByText(/Sample search data for the demo account/)).toBeVisible();
    await expect(panel(page).getByText(/From the Search Console property/)).toHaveCount(0);
  });
});

test("demo keywords scale with the range and add up to their totals", () => {
  const week = demoKeywords("site.test", "2026-11-01", "2026-11-07", "query");
  const month = demoKeywords("site.test", "2026-11-01", "2026-11-28", "query");
  expect(month.totals.clicks).toBeGreaterThan(week.totals.clicks * 3.5);
  expect(week.rows.reduce((sum, r) => sum + r.clicks, 0)).toBe(week.totals.clicks);
  const pages = demoKeywords("site.test", "2026-11-01", "2026-11-07", "page");
  expect(pages.rows[0].key).toBe("https://site.test/");
  expect(pages.rows.every((r) => r.ctr !== null && r.ctr <= 1)).toBe(true);
});
