import { test, expect, type Page, type Route } from "@playwright/test";
import {
  FEED_LIMIT,
  NEW_MS,
  POLL_MS,
  ageLabel,
  backoffMs,
  clockOffset,
  freshCountries,
  initialConnection,
  isNew,
  mergeFeed,
  nextConnection,
  pagePath,
  rowMeta,
  shownStatus,
  type FeedEntry,
  type LiveFeedRow,
  type LiveSnapshot,
} from "@/lib/live-visitors";

const iso = (ms: number) => new Date(ms).toISOString();
const row = (id: string, createdAt: number, extra: Partial<LiveFeedRow> = {}): LiveFeedRow => ({
  id,
  created_at: iso(createdAt),
  page: `https://example.test/${id}`,
  city: null,
  country: null,
  country_code: null,
  device_type: null,
  browser_name: null,
  ...extra,
});

// --- Pure rules (no page) ---

test.describe("live visitors rules", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("U1 merge adds unknown ids, keeps known ones, and a repeated snapshot changes nothing", () => {
    const now = Date.parse("2026-12-02T12:00:00Z");
    const first = mergeFeed([], [row("a", now - 1000), row("b", now - 2000)], now, now, true);
    const again = mergeFeed(first, [row("a", now - 1000), row("b", now - 2000)], now + 5000, now + 5000, false);
    expect(again).toEqual(first);
    const more = mergeFeed(first, [row("c", now), row("a", now - 1000)], now, now, false);
    expect(more.map((r) => r.id)).toEqual(["c", "a", "b"]);
  });

  test("U2 merging 40 rows keeps the newest 25, newest first, ties by id desc", () => {
    const now = Date.parse("2026-12-02T12:00:00Z");
    const rows = Array.from({ length: 40 }, (_, i) => row(`r${String(i).padStart(2, "0")}`, now - i * 1000));
    rows.push(row("r99", now)); // same time as r00: larger id first
    const merged = mergeFeed([], rows, now, now, true);
    expect(merged).toHaveLength(FEED_LIMIT);
    expect(merged[0].id).toBe("r99");
    expect(merged[1].id).toBe("r00");
    expect(merged.at(-1)!.id).toBe("r23");
  });

  test("U3 new marks: none on the first snapshot, only fresh unknown rows later, never twice", () => {
    const now = Date.parse("2026-12-02T12:00:00Z");
    const first = mergeFeed([], [row("a", now - 1000)], now, now, true);
    expect(first[0].newSince).toBeNull();
    const later = mergeFeed(first, [row("b", now - 3000), row("c", now - 20_000), row("a", now - 1000)], now, now, false);
    const by = new Map(later.map((r) => [r.id, r]));
    expect(by.get("b")!.newSince).toBe(now);
    expect(by.get("c")!.newSince).toBeNull();
    expect(by.get("a")!.newSince).toBeNull();
    expect(isNew(by.get("b")!, now + NEW_MS - 1)).toBe(true);
    expect(isNew(by.get("b")!, now + NEW_MS)).toBe(false);
    const third = mergeFeed(later, [row("b", now - 3000)], now + 5000, now + 5000, false);
    expect(third.find((r) => r.id === "b")!.newSince).toBe(now);
  });

  test("U4 backoff is 2, 5, 10, 10 s within half a second; 0 failures waits the poll interval", () => {
    expect(backoffMs(0)).toBe(POLL_MS);
    const mid = () => 0.5;
    expect([1, 2, 3, 4, 5, 6].map((f) => backoffMs(f, mid))).toEqual([2000, 5000, 10000, 10000, 10000, 10000]);
    expect(backoffMs(1, () => 0)).toBe(1500);
    expect(backoffMs(1, () => 1)).toBe(2500);
  });

  test("U5 connection: reconnecting after 1-2 failures, offline at 3 or when the browser says so", () => {
    let c = initialConnection;
    expect(c.status).toBe("connecting");
    c = nextConnection(c, { type: "success" });
    expect(c.status).toBe("connected");
    c = nextConnection(c, { type: "failure" });
    expect(c.status).toBe("reconnecting");
    c = nextConnection(c, { type: "failure" });
    expect(c.status).toBe("reconnecting");
    c = nextConnection(c, { type: "failure" });
    expect(c.status).toBe("offline");
    c = nextConnection(c, { type: "success" });
    expect(c).toEqual({ status: "connected", failures: 0 });
    expect(nextConnection(c, { type: "browserOffline" }).status).toBe("offline");
    const gone = nextConnection(c, { type: "missing" });
    expect(nextConnection(gone, { type: "success" }).status).toBe("notSetUp");
    expect(shownStatus("connected", 0, 20_001)).toBe("reconnecting");
    expect(shownStatus("connected", 0, 20_000)).toBe("connected");
  });

  test("U6 age labels at their boundaries", () => {
    const now = Date.parse("2026-12-02T12:00:00Z");
    const at = (s: number) => ageLabel(iso(now - s * 1000), now);
    expect([at(9), at(10), at(59), at(60), at(59 * 60), at(3600)]).toEqual(["just now", "10 s ago", "59 s ago", "1 min ago", "59 min ago", "1 h ago"]);
  });

  test("U7 page paths drop the query string and hash", () => {
    expect(pagePath("https://x.test/pricing?utm=1#top")).toBe("/pricing");
    expect(pagePath("https://x.test")).toBe("/");
    expect(pagePath(null)).toBe("/");
    expect(pagePath("/docs?x=1")).toBe("/docs");
  });

  test("U8 the clock offset corrects a browser clock that is 5 minutes off", () => {
    const server = Date.parse("2026-12-02T12:00:00Z");
    const client = server - 5 * 60_000;
    const offset = clockOffset(iso(server), client);
    expect(ageLabel(iso(server - 30_000), client + offset)).toBe("30 s ago");
  });

  test("fresh countries and row details", () => {
    const now = 1_000;
    const rows: FeedEntry[] = [
      { ...row("a", 0, { country_code: "DE" }), newSince: now },
      { ...row("b", 0, { country_code: "DE" }), newSince: now },
      { ...row("c", 0, { country_code: "FR" }), newSince: null },
    ];
    expect(freshCountries(rows, now)).toEqual(["DE"]);
    expect(rowMeta(row("x", 0, { city: "Berlin", country: "Germany", device_type: "mobile", browser_name: "Unknown" }))).toBe("Berlin, Germany - mobile");
  });
});

// --- The panel, with scripted snapshots (signed in as the demo account) ---

const DEMO_EMAIL = "demo@example.com";
const DEMO_PASSWORD = "AnalyticaDemo2026!";
const DEMO_SITE = "analytica-phi.vercel.app";

type Reply = { status: number; body: unknown } | "hang";

/** Answer live_snapshot calls from a queue; the last reply repeats. Counts calls. */
async function scriptLive(page: Page, replies: Array<() => Reply>) {
  const calls: number[] = [];
  let i = 0;
  await page.route("**/rest/v1/rpc/live_snapshot*", async (route: Route) => {
    calls.push(Date.now());
    const reply = replies[Math.min(i++, replies.length - 1)]();
    if (reply === "hang") return; // never answered: the client's timeout aborts it
    await route.fulfill({ status: reply.status, contentType: "application/json", body: JSON.stringify(reply.body) });
  });
  return calls;
}

const snap = (visitors: number, feed: LiveFeedRow[], countries: LiveSnapshot["countries"] = []): Reply => ({
  status: 200,
  body: { now: iso(Date.now()), window_seconds: 300, visitors, views: feed.length, countries, feed } satisfies LiveSnapshot,
});
const fail: Reply = { status: 500, body: { code: "XX000", message: "boom" } };

async function openAudience(page: Page) {
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill(DEMO_EMAIL);
  await page.locator('input[type="password"]').fill(DEMO_PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await page.goto(`/site/${DEMO_SITE}`);
  await page.getByRole("tab", { name: "Audience" }).click();
  // The panel, or the setup message that replaces it when the function is missing.
  await expect(page.getByTestId("live-now").or(page.getByText("Live visitors isn't set up on this server yet."))).toBeVisible({ timeout: 15_000 });
}

const seed = () => [
  row("r1", Date.now() - 60_000, { page: "https://x.test/pricing?ref=1", city: "Berlin", country: "Germany", country_code: "DE", device_type: "desktop", browser_name: "Chrome" }),
  row("r2", Date.now() - 90_000, { country: "United States", country_code: "US" }),
  row("r3", Date.now() - 120_000),
  row("r4", Date.now() - 150_000),
];

test.describe("live now panel", () => {
  test.describe.configure({ timeout: 90_000 });

  test("E1-E3 shows the count and feed, marks a new row for 8 s, and never duplicates rows", async ({ page }) => {
    const rows = seed();
    const fresh = () => row("new1", Date.now(), { page: "https://x.test/blog/hello", country: "Germany", country_code: "DE" });
    let added: LiveFeedRow | null = null;
    await scriptLive(page, [
      () => snap(3, rows),
      () => snap(4, [(added = fresh()), ...rows]),
      () => snap(4, [added!, ...rows]),
    ]);
    await openAudience(page);

    await expect(page.getByTestId("live-status")).toHaveText("Live");
    await expect(page.getByTestId("live-count")).toHaveAttribute("data-value", "3");
    const feed = page.getByTestId("live-feed");
    await expect(feed.locator("li")).toHaveCount(4);
    await expect(feed.locator("li[data-new]")).toHaveCount(0);
    await expect(feed).toContainText("/pricing");
    await expect(feed).not.toContainText("ref=1");
    await expect(feed).toContainText("Berlin, Germany - desktop - Chrome");

    await expect(feed.locator("li[data-new]")).toHaveCount(1, { timeout: 8_000 });
    await expect(feed.locator("li").first()).toContainText("New");
    await expect(feed.locator("li").first()).toContainText("/blog/hello");
    await expect(page.getByTestId("live-count")).toHaveAttribute("data-value", "4");

    await page.waitForTimeout(6_000); // the repeated snapshot arrives
    await expect(feed.locator("li")).toHaveCount(5);
    await expect(feed.locator("li[data-new]")).toHaveCount(0, { timeout: 5_000 });
  });

  test("E6-E8 reconnecting after one failure, offline after three, then recovers without duplicates", async ({ page }) => {
    const rows = seed();
    const calls = await scriptLive(page, [() => snap(2, rows), () => fail, () => fail, () => fail, () => snap(2, rows)]);
    await openAudience(page);
    await expect(page.getByTestId("live-count")).toHaveAttribute("data-value", "2");

    await expect(page.getByTestId("live-status")).toHaveText("Reconnecting", { timeout: 8_000 });
    await expect(page.getByText(/Showing data from \d+ s ago/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry now" })).toBeVisible();
    await expect(page.getByTestId("live-count")).toHaveAttribute("data-value", "2");

    await expect(page.getByTestId("live-status")).toHaveText("Offline", { timeout: 15_000 });
    await expect(page.getByText("Live data is unavailable. Retrying every 10 seconds.")).toBeVisible();
    await expect(page.getByTestId("live-count")).toHaveAttribute("data-value", "");
    await expect(page.getByTestId("live-feed")).toHaveAttribute("data-dimmed", "true");
    // backoff between the failures: about 2 s then 5 s
    expect(calls[2] - calls[1]).toBeGreaterThan(1_400);
    expect(calls[3] - calls[2]).toBeGreaterThan(4_400);

    await page.getByRole("button", { name: "Retry now" }).click();
    await expect(page.getByTestId("live-status")).toHaveText("Live");
    await expect(page.getByText("Live data is unavailable")).toHaveCount(0);
    await expect(page.getByTestId("live-feed").locator("li")).toHaveCount(4);
  });

  test("E5 a slow response is never overlapped by a second request", async ({ page }) => {
    const calls = await scriptLive(page, [() => snap(1, seed()), () => "hang", () => snap(1, seed())]);
    await openAudience(page);
    await page.waitForTimeout(POLL_MS + 6_000); // second call hangs until the 8 s abort
    expect(calls.length).toBe(2);
    await expect(page.getByTestId("live-status")).toHaveText("Reconnecting", { timeout: 6_000 });
  });

  test("E12 a quiet site says so", async ({ page }) => {
    await scriptLive(page, [() => snap(0, [])]);
    await openAudience(page);
    await expect(page.getByTestId("live-count")).toHaveAttribute("data-value", "0");
    await expect(page.getByText("No one is on your site right now.")).toBeVisible();
    await expect(page.getByText("Waiting for the next page view.")).toBeVisible();
    await expect(page.getByTestId("live-status")).toHaveText("Live");
  });

  test("E13 a missing function shows the setup message and stops polling", async ({ page }) => {
    const calls = await scriptLive(page, [() => ({ status: 404, body: { code: "PGRST202", message: "not found" } })]);
    await openAudience(page);
    await expect(page.getByText("Live visitors isn't set up on this server yet.")).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(POLL_MS + 1_000);
    expect(calls.length).toBe(1);
  });

  test("E14 Live now switches the globe to the live countries and back", async ({ page }) => {
    await scriptLive(page, [() => snap(3, seed(), [
      { country_code: "DE", country: null, views: 2, sessions: 2 },
      { country_code: "US", country: null, views: 1, sessions: 1 },
    ])]);
    await openAudience(page);
    await page.getByRole("button", { name: "Live now", exact: true }).click();
    await expect(page.getByText("2 countries - 3 visitors in the last 5 minutes")).toBeVisible();
    await expect(page.locator("table").first()).toContainText("Germany");
    await page.getByRole("button", { name: "Overall", exact: true }).click();
    await expect(page.getByText("Visitor map")).toBeVisible();
  });

  test("E15 a new page view rings its country once, and toggling back does not replay it", async ({ page }) => {
    const rows = seed();
    const de = [{ country_code: "DE", country: null, views: 1, sessions: 1 }];
    await scriptLive(page, [
      () => snap(1, rows, de),
      () => snap(2, [row("ring1", Date.now(), { country: "Germany", country_code: "DE" }), ...rows], de),
      () => snap(2, rows, de),
    ]);
    await openAudience(page);
    await page.getByRole("button", { name: "Live now", exact: true }).click();
    await expect(page.getByTestId("live-ring")).toHaveCount(1, { timeout: 8_000 });
    await expect(page.getByTestId("live-ring")).toHaveCount(0, { timeout: 3_000 });
    await page.getByRole("button", { name: "Overall", exact: true }).click();
    await page.getByRole("button", { name: "Live now", exact: true }).click();
    await page.waitForTimeout(500);
    await expect(page.getByTestId("live-ring")).toHaveCount(0);
  });

  test("E16-E17 no sideways scroll on a phone in any state, and no motion when reduced", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const many = Array.from({ length: 25 }, (_, i) => row(`m${i}`, Date.now() - i * 5000, { page: `https://x.test/a/very/long/path/that/keeps/going/${i}`, city: "Rio de Janeiro", country: "Brazil", device_type: "mobile", browser_name: "Safari" }));
    await scriptLive(page, [() => snap(12, many), () => fail]);
    await openAudience(page);
    const noSideways = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    await expect(page.getByTestId("live-feed").locator("li:visible")).toHaveCount(8);
    await noSideways();
    const dot = page.getByTestId("live-status").locator("span span").last();
    expect(await dot.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");

    await page.getByRole("button", { name: "Show all 25" }).click();
    await expect(page.getByTestId("live-feed").locator("li:visible")).toHaveCount(25);
    await noSideways();
    const show = page.getByRole("button", { name: "Show fewer" });
    expect((await show.boundingBox())!.height).toBeGreaterThanOrEqual(40);

    await expect(page.getByTestId("live-status")).toHaveText("Reconnecting", { timeout: 8_000 });
    await noSideways();
  });
});
