import { createHmac } from "node:crypto";
import { test, expect, type Browser, type Page } from "@playwright/test";

// 2-step login end to end: turn it on in Settings, sign in with the code, see
// that a password-only session reads nothing, turn it off. It changes an
// account's sign-in, so it runs only against a local stack prepared for it
// (TEAM_E2E=1, with owner2@example.test). Never against production.

const PASSWORD = "TeamTest2026!";
const EMAIL = "owner2@example.test";

test.skip(!process.env.TEAM_E2E, "needs a local stack with the test accounts (TEAM_E2E=1)");
test.describe.configure({ mode: "serial", timeout: 120_000 });

/** RFC 6238 code for a base32 secret, as an authenticator app shows it. */
function totp(secret: string, at = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const hmac = createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

// A code can be used once: wait for the next 30-second window before reusing the app.
let lastWindow = -1;
async function freshCode(secret: string): Promise<string> {
  while (Math.floor(Date.now() / 30_000) === lastWindow) await new Promise((r) => setTimeout(r, 1000));
  lastWindow = Math.floor(Date.now() / 30_000);
  return totp(secret);
}

async function signIn(browser: Browser, email = EMAIL, password = PASSWORD): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.route(/\/api\/track|tracking-script|_vercel\/insights/, (route) => route.abort());
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('form button[type="submit"]').click();
  return page;
}

/** The browser session's access token, to call the database and our API with it directly. */
const sessionToken = (page: Page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.endsWith("-auth-token"))!;
    return JSON.parse(localStorage.getItem(key)!).access_token as string;
  });

let secret = "";

test("turn on 2-step login in Settings", async ({ browser }) => {
  const page = await signIn(browser);
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await page.goto("/settings");
  await page.getByRole("button", { name: "Turn on 2-step login" }).click();
  await expect(page.getByRole("tab", { name: /Get an app/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByAltText("QR code to scan with your authenticator app")).toBeVisible();
  secret = (await page.locator("code").filter({ hasText: /^[A-Z2-7]{16,}$/ }).textContent())!.trim();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("6-digit code from your app").fill("000000");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("status").filter({ hasText: "That code didn't work" })).toBeVisible();
  await page.getByLabel("6-digit code from your app").fill(await freshCode(secret));
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2-step login is on" })).toBeVisible();
  await expect(page.getByText(/^On since/)).toBeVisible();
  await page.context().close();
});

test("signing in now asks for the code, and the password alone reads nothing", async ({ browser, request }) => {
  const page = await signIn(browser);
  await expect(page.getByText("Open your authenticator app and enter the code for Analytica.")).toBeVisible({ timeout: 15_000 });
  // The same session, straight against the database and our API: nothing until the code.
  const token = await sessionToken(page);
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const rows = await request.get(`${supabaseUrl}/rest/v1/websites?select=name`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
  expect(await rows.json()).toEqual([]);
  const api = await request.get(`/api/search-console/report?domain=team.test&start=2026-12-01&end=2026-12-07`, { headers: { Authorization: `Bearer ${token}` } });
  expect(api.status()).toBe(401);
  expect((await api.json()).error).toBe("code_required");
  // Pages that need an account send the half-signed-in visitor back to the code.
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/sign-in$/, { timeout: 15_000 });

  await page.getByLabel("6-digit code").fill("123456");
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "That code didn't work" })).toBeVisible();
  await page.getByLabel("6-digit code").fill(await freshCode(secret));
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await expect(page.getByText("team.test").first()).toBeVisible();
  await page.context().close();
});

test("turn it off again", async ({ browser }) => {
  const page = await signIn(browser);
  await page.getByLabel("6-digit code").fill(await freshCode(secret));
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await page.goto("/settings");
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2-step login is off." })).toBeVisible();
  await page.context().close();

  const again = await signIn(browser);
  await expect(again).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await again.context().close();
});

test("the demo account can't turn it on, even by calling Supabase directly", async ({ browser, request }) => {
  const page = await signIn(browser, "demo@example.com", "AnalyticaDemo2026!");
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await page.goto("/settings");
  await expect(page.getByText("The demo account can't turn on 2-step login.")).toBeVisible();
  const token = await sessionToken(page);
  const enroll = await request.post(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/factors`, {
    headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, Authorization: `Bearer ${token}` },
    data: { factor_type: "totp", friendly_name: "sneaky" },
  });
  expect(enroll.ok()).toBe(false);
  await page.context().close();
});
