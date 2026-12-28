import { test, expect, type Page } from "@playwright/test";

// A site page whose first load fails must say so, not look like a site that never had data.

const SITE = "analytica-phi.vercel.app";

/** Signs in and opens the demo site; its first `failures` overview requests answer 500. */
async function openWithFailures(page: Page, failures: number) {
  let left = failures;
  await page.route("**/rest/v1/rpc/site_overview*", (route) =>
    route.request().method() === "POST" && left-- > 0
      ? route.fulfill({
          status: 500,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ code: "57014", message: "scripted: statement timeout" }),
        })
      : route.continue()
  );
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill("demo@example.com");
  await page.locator('input[type="password"]').fill("AnalyticaDemo2026!");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await page.goto(`/site/${SITE}`);
}

test("one failed request is tried again without an error", async ({ page }) => {
  await openWithFailures(page, 1);
  await expect(page.getByText("Total Visits")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/Could not load analytics/)).toHaveCount(0);
});

test("a failed first load says so instead of showing the install screen, and Retry loads the data", async ({ page }) => {
  await openWithFailures(page, 2);
  await expect(page.getByText(/Could not load analytics/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Waiting for the first page view...")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete Website" })).toHaveCount(0);

  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("Total Visits")).toBeVisible({ timeout: 15_000 });
});
