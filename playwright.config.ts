import { defineConfig, devices } from "@playwright/test";

// Smoke tests run against a deployed site (production by default).
// The tracking script posts to the production API with data-domain
// "analytica-phi.vercel.app", so tracking assertions only hold there.
const baseURL = process.env.BASE_URL ?? "https://analytica-phi.vercel.app";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    // Test browsers are not visitors: the tracking script's ignore flag (what
    // ?analytica=ignore sets) keeps every run out of the demo site's analytics.
    // A test that checks the app's own tracking clears it with test.use.
    storageState: { cookies: [], origins: [{ origin: new URL(baseURL).origin, localStorage: [{ name: "analytica_ignore", value: "1" }] }] },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testIgnore: /api\.spec\.ts/ },
  ],
});
