import { test, expect, type Page } from "@playwright/test";

// The Pages tab and the Screen Sizes / Languages cards on the demo site.

const SITE = "analytica-phi.vercel.app";

async function openSite(page: Page) {
  await page.route(/\/api\/track|tracking-script|_vercel\/insights/, (route) => route.abort());
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill("demo@example.com");
  await page.locator('input[type="password"]').fill("AnalyticaDemo2026!");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await page.goto(`/site/${SITE}`);
  await expect(page.getByText(`Analytics for ${SITE}`)).toBeVisible({ timeout: 15_000 });
}

const panel = (page: Page) => page.locator('[role="tabpanel"][data-state="active"]');

test.describe("pages tab", () => {
  test.describe.configure({ timeout: 90_000 });

  test("All, Entry and Exit pages; a row filters the dashboard by its page", async ({ page }) => {
    await openSite(page);
    // Top Pages comes before Top Visit Sources, so its Full report is the first one; it opens the Pages tab.
    await panel(page).getByRole("button", { name: "Full report" }).first().click();
    await expect(page.getByRole("tab", { name: "Pages" })).toHaveAttribute("aria-selected", "true");
    await expect(panel(page).getByText("Which pages people view, where their visits start and where they leave.")).toBeVisible();
    await expect(panel(page).getByText("Exit rate").first()).toBeAttached() // phones show columns only in an opened card;

    const show = panel(page).getByRole("combobox", { name: "Show", exact: true });
    await show.click();
    await page.getByRole("option", { name: "Entry pages" }).click();
    await expect(panel(page).getByText("Engaged rate").first()).toBeAttached() // phones show columns only in an opened card;
    await expect(panel(page).getByText("Exit rate")).toHaveCount(0);

    await show.click();
    await page.getByRole("option", { name: "Exit pages" }).click();
    await expect(panel(page).getByText("Exit rate").first()).toBeAttached() // phones show columns only in an opened card;
    await expect(panel(page).getByText("Engaged rate")).toHaveCount(0);

    await panel(page).getByRole("button", { name: "Filter the dashboard by page /", exact: true }).first().click();
    await expect(page.getByRole("tab", { name: "General" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("button", { name: "Remove filter Page is /" })).toBeVisible();
    await expect(page).toHaveURL(/[?&]page=(&|$)/);
  });

  test("Screen Sizes and Languages cards", async ({ page }) => {
    await openSite(page);
    await expect(panel(page).getByText("Screen Sizes", { exact: true })).toBeVisible();
    await expect(panel(page).getByText("Languages", { exact: true })).toBeVisible();
  });
});
