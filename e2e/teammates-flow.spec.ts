import { test, expect, type Browser, type Page } from "@playwright/test";

// Invite → accept → view → remove, end to end. It needs two extra accounts and a
// site of the first one's own, so it runs only against a local stack prepared for
// it (TEAM_E2E=1): owner2@example.test owns team.test (with page views), and
// mate@example.test exists; both use the password below. Never against production.

const PASSWORD = "TeamTest2026!";
const SITE = "team.test";

test.skip(!process.env.TEAM_E2E, "needs a local stack with the teammate accounts (TEAM_E2E=1)");
test.describe.configure({ mode: "serial", timeout: 120_000 });

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.route(/\/api\/track|tracking-script|_vercel\/insights/, (route) => route.abort());
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('form button[type="submit"]').click();
}

async function asUser(browser: Browser, email: string, password?: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email, password);
  return page;
}

let link = "";

test("the owner invites a teammate from Settings", async ({ browser }) => {
  const owner = await asUser(browser, "owner2@example.test");
  await expect(owner).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await owner.goto(`/site/${SITE}`);
  await owner.getByRole("tab", { name: "Settings" }).click();
  await owner.getByLabel("Teammate's email address").fill("Mate@Example.test");
  await owner.getByRole("button", { name: "Send invite" }).click();
  await expect(owner.getByRole("status").filter({ hasText: "Invite created for Mate@Example.test" })).toBeVisible();
  link = (await owner.locator("code", { hasText: "/invite/" }).textContent())!.trim();
  expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);
  await expect(owner.getByRole("list", { name: "People with access" })).toContainText("mate@example.test");
  await expect(owner.getByRole("list", { name: "People with access" })).toContainText("Invited · until");
  await owner.context().close();
});

test("another account can't accept it", async ({ browser }) => {
  const other = await asUser(browser, "demo@example.com", "AnalyticaDemo2026!");
  await expect(other).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await other.goto(new URL(link).pathname);
  await expect(other.getByText(`You've been invited to see every report for ${SITE}`)).toBeVisible();
  await other.getByRole("button", { name: "Accept invite" }).click();
  await expect(other.getByRole("alert").filter({ hasText: "sent to a different email address" })).toBeVisible();
  await other.context().close();
});

test("the teammate signs in from the link, accepts and can view the reports only", async ({ browser }) => {
  const context = await browser.newContext();
  const mate = await context.newPage();
  await mate.route(/\/api\/track|tracking-script|_vercel\/insights/, (route) => route.abort());
  await mate.goto(new URL(link).pathname);
  await expect(mate.getByText("The invite is for m•••@example.test")).toBeVisible();
  await mate.getByRole("button", { name: "Sign in to accept" }).click();
  await mate.locator('input[type="email"]').fill("mate@example.test");
  await mate.locator('input[type="password"]').fill(PASSWORD);
  await mate.locator('form button[type="submit"]').click();
  // Sign-in lands on the dashboard, which sends them back to the invite.
  await mate.getByRole("button", { name: "Accept invite" }).click();
  await expect(mate).toHaveURL(new RegExp(`/site/${SITE}$`), { timeout: 15_000 });
  await expect(mate.getByRole("tab", { name: "Pages" })).toBeVisible();
  for (const tab of ["Settings", "Discuss", "Health"]) await expect(mate.getByRole("tab", { name: tab })).toHaveCount(0);

  await mate.goto("/dashboard");
  const shared = mate.getByRole("region", { name: "Shared with you" });
  await expect(shared).toContainText(SITE);
  await expect(shared).toContainText("Can view");

  // The link works once.
  await mate.goto(new URL(link).pathname);
  await expect(mate.getByText("This invite has already been used.")).toBeVisible();
  await context.close();
});

test("the owner removes the teammate, and their access ends", async ({ browser }) => {
  const owner = await asUser(browser, "owner2@example.test");
  await expect(owner).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await owner.goto(`/site/${SITE}`);
  await owner.getByRole("tab", { name: "Settings" }).click();
  await owner.getByRole("button", { name: "Remove mate@example.test" }).click();
  await expect(owner.getByRole("status").filter({ hasText: `mate@example.test can no longer view ${SITE}` })).toBeVisible();
  await owner.context().close();

  const mate = await asUser(browser, "mate@example.test");
  await expect(mate).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await expect(mate.getByRole("region", { name: "Shared with you" })).toHaveCount(0);
  await mate.goto(`/site/${SITE}`);
  await expect(mate).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await mate.context().close();
});
