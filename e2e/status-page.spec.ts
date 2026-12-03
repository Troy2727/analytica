import { test, expect, type Page } from "@playwright/test";
import {
  buildDays,
  DAYS_SHOWN,
  dayKeys,
  dayState,
  downSecondsOn,
  formatDowntime,
  outageRange,
  outagesFrom,
  statusPayload,
  uptimeOf,
} from "@/lib/status-page";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const ev = (status: "up" | "down", created_at: string) => ({ status, created_at });

// --- Pure rules (no page) ---

test.describe("status page rules", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("U1 outages pair each down with the next up; a trailing down is ongoing", () => {
    expect(
      outagesFrom([
        ev("up", "2026-11-01T00:00:00Z"), // its down is older than the events kept
        ev("down", "2026-11-02T10:00:00Z"),
        ev("down", "2026-11-02T10:05:00Z"), // repeated down keeps the first start
        ev("up", "2026-11-02T10:20:00Z"),
        ev("down", "2026-12-02T11:00:00Z"),
      ])
    ).toEqual([
      { start: "2026-11-02T10:00:00Z", end: "2026-11-02T10:20:00Z" },
      { start: "2026-12-02T11:00:00Z", end: null },
    ]);
  });

  test("U2 an outage across midnight is split between its two UTC days", () => {
    const o = { start: "2026-11-30T23:50:00Z", end: "2026-12-01T00:30:00Z" };
    expect(downSecondsOn(o, "2026-11-30", NOW)).toBe(600);
    expect(downSecondsOn(o, "2026-12-01", NOW)).toBe(1800);
    expect(downSecondsOn(o, "2026-12-02", NOW)).toBe(0);
    expect(downSecondsOn({ start: "2026-12-02T11:00:00Z", end: null }, "2026-12-02", NOW)).toBe(3600); // ongoing ends now
  });

  test("U3 day states at their boundaries", () => {
    expect(dayState(false, 0)).toBe("none");
    expect(dayState(true, 0)).toBe("up");
    expect(dayState(true, 299)).toBe("short");
    expect(dayState(true, 300)).toBe("outage");
    expect(dayState(true, 3600)).toBe("outage");
    expect(dayState(true, 3601)).toBe("long");
    expect(dayState(false, 60)).toBe("short"); // downtime proves the day was checked
  });

  test("U4 days, uptime and the payload", () => {
    const keys = dayKeys(NOW, 3);
    expect(keys).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
    const days = buildDays(keys, new Set(["2026-12-01"]), [{ start: "2026-12-01T06:00:00Z", end: "2026-12-01T06:14:24Z" }], NOW);
    expect(days.map((d) => [d.state, d.downS])).toEqual([["none", 0], ["outage", 864], ["none", 0]]);
    expect(uptimeOf(days, NOW)).toBe("99%"); // 864 s of one day; the no-data days don't count

    const payload = statusPayload({
      domain: "x.test",
      now: NOW,
      monitoredDays: ["2026-12-01"],
      events: [ev("down", "2026-12-01T06:00:00Z"), ev("up", "2026-12-01T06:14:24Z")],
      state: { status: "up", since: "2026-12-01T06:14:24Z" },
      avgMs: 312.4,
    });
    expect(payload.days).toHaveLength(DAYS_SHOWN);
    expect(payload.days.at(-1)!.state).toBe("up"); // checked today
    expect(payload.outages).toEqual([{ start: "2026-12-01T06:00:00Z", end: "2026-12-01T06:14:24Z", durationS: 864 }]);
    expect(Object.keys(payload).sort()).toEqual(["avgMs", "days", "domain", "outages", "since", "state", "uptime", "uptimePhone"]);
  });

  test("U5 times read in UTC", () => {
    expect(formatDowntime(59)).toBe("under 1 min");
    expect(formatDowntime(4200)).toBe("1 h 10 min");
    expect(formatDowntime(3600)).toBe("1 h");
    expect(outageRange({ start: "2026-12-02T22:24:00Z", end: "2026-12-02T22:32:00Z" })).toBe("Dec 2, 22:24 – 22:32 UTC");
    expect(outageRange({ start: "2026-11-30T23:10:00Z", end: "2026-12-01T01:10:00Z" })).toBe("Nov 30, 23:10 – Dec 1, 01:10 UTC");
    expect(outageRange({ start: "2026-12-02T11:13:00Z", end: null })).toBe("Dec 2, 11:13 UTC – now");
  });
});

// --- Bad links (no database row needed) ---

test.describe("status links", () => {
  test.skip(({ isMobile }) => isMobile, "route checks: desktop project only");

  test("R1 malformed links are not found and the URL family is noindex / no-store", async ({ request }) => {
    for (const token of ["short", "A".repeat(64), `${"a".repeat(63)}g`]) {
      const res = await request.get(`/status/example.com/${token}`);
      expect(res.status()).toBe(404);
      expect(res.headers()["x-robots-tag"]).toBe("noindex, nofollow");
      expect(res.headers()["cache-control"]).toContain("no-store");
      expect(res.headers()["referrer-policy"]).toBe("no-referrer");
    }
  });
});

// --- End to end on a local stack seeded by scratchpad sb-status/seed.sql (migration 027 applied) ---
// Run with STATUS_QA=1; skipped elsewhere because it needs the seeded owner and sites.

const OWNER = { email: "owner@status.test", password: "StatusTest2026!" };

async function signIn(page: Page) {
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill(OWNER.email);
  await page.locator('input[type="password"]').fill(OWNER.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
}

async function publish(page: Page, domain: string): Promise<string> {
  await page.goto(`/site/${domain}`);
  await page.getByRole("tab", { name: "Settings" }).click();
  const panel = page.getByTestId("status-page-panel");
  await panel.scrollIntoViewIfNeeded();
  const link = panel.getByRole("textbox", { name: "Status page link" });
  if (!(await link.isVisible().catch(() => false))) await panel.getByRole("button", { name: "Create status page" }).click();
  await expect(link).toHaveValue(new RegExp(`/status/${domain}/[0-9a-f]{64}$`));
  return new URL(await link.inputValue()).pathname;
}

async function turnOff(page: Page, domain: string) {
  await page.goto(`/site/${domain}`);
  await page.getByRole("tab", { name: "Settings" }).click();
  const panel = page.getByTestId("status-page-panel");
  await panel.getByRole("button", { name: "Turn off" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Turn off" }).click();
  await expect(panel.getByRole("button", { name: "Create status page" })).toBeVisible();
}

const bars = (page: Page, state?: string) => page.locator(`[data-testid=day-bar]${state ? `[data-state=${state}]` : ""}:visible`);

test.describe("status page end to end", () => {
  test.skip(!process.env.STATUS_QA, "needs the local sb-status stack (STATUS_QA=1)");
  test.describe.configure({ mode: "serial", timeout: 90_000 });

  test("E1 publish from Settings: up banner, 90 day bars, outages; turning off breaks the link", async ({ page, request, isMobile }) => {
    test.skip(isMobile, "phone layout is E3");
    await signIn(page);
    const path = await publish(page, "shop-status.test");

    const tracking: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("tracking-script.js") || r.url().includes("/_vercel/insights")) tracking.push(r.url());
    });
    await page.goto(path);
    await expect(page.getByTestId("status-banner")).toHaveAttribute("data-state", "up");
    await expect(page.getByTestId("status-banner")).toContainText("shop-status.test is up");
    await expect(bars(page)).toHaveCount(90);
    await expect(bars(page, "none")).toHaveCount(4); // days 86-89 before the first check
    await expect(bars(page, "short")).toHaveCount(1); // 3 min
    await expect(bars(page, "outage")).toHaveCount(3); // 25 min, 50 min before midnight, 8 min
    await expect(bars(page, "long")).toHaveCount(1); // 70 min after midnight
    await expect(page.locator("[data-testid=uptime]:visible")).toHaveText(/^99\.\d+% uptime$/);
    await expect(page.getByTestId("avg-response")).toHaveText(/^Average response \d+ ms \(24 h\)$/);
    await expect(page.getByTestId("outage")).toHaveCount(4);
    await expect(page.getByTestId("outage").filter({ hasText: "Down for 2 h" })).toHaveCount(1); // the midnight one, whole

    await bars(page, "long").hover();
    await expect(page.getByTestId("day-details")).toContainText("Down 1 h 10 min");
    await bars(page, "none").first().hover();
    await expect(page.getByTestId("day-details")).toContainText("No data");
    expect(tracking).toEqual([]); // the secret URL never reaches analytics

    await turnOff(page, "shop-status.test");
    expect((await request.get(path)).status()).toBe(404);
  });

  test("E2 a site that is down right now", async ({ page, isMobile }) => {
    test.skip(isMobile, "phone layout is E3");
    await signIn(page);
    const path = await publish(page, "down-status.test");
    await page.goto(path);
    await expect(page.getByTestId("status-banner")).toHaveAttribute("data-state", "down");
    await expect(page.getByTestId("status-banner")).toContainText("down-status.test is down");
    const ongoing = page.getByTestId("outage").first();
    await expect(ongoing).toContainText("Ongoing");
    await expect(ongoing).toContainText(/Down for (\d+ h ?)?(\d+ min)? so far/); // grows while the seed ages
    await expect(ongoing).toContainText("UTC – now");
    await turnOff(page, "down-status.test");
  });

  test("E3 phone: 30 bars, tap a bar for its details", async ({ page, isMobile }) => {
    test.skip(!isMobile, "desktop layout is E1");
    await signIn(page);
    const path = await publish(page, "shop-status.test");
    await page.goto(path);
    await expect(bars(page)).toHaveCount(30);
    await expect(page.getByText("30 days ago")).toBeVisible();
    await expect(page.locator("[data-testid=uptime]:visible")).toHaveText(/^99\.\d+% uptime$/);
    await bars(page, "long").tap();
    await expect(page.getByTestId("day-details")).toContainText("Down 1 h 10 min");
    await expect(page.getByTestId("day-details")).toBeInViewport();
    await bars(page, "long").tap();
    await expect(page.getByTestId("day-details")).toHaveCount(0);
    await turnOff(page, "shop-status.test");
  });
});
