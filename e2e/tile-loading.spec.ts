import { test, expect, type Page, type Route } from "@playwright/test";

// Change badges by default and loading a new period in place. Signed in as the demo
// account with scripted page views and visits: each request gets the rows inside the
// created_at bounds it asks for, so the current and the previous period differ.

const SITE = "analytica-phi.vercel.app";
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const LABELS = ["Total Visits", "Page Views", "Bounce Rate", "Visit Duration", "Pages/Session"];

/**
 * Last 7 days: every day one bounce and one 2-page session 60 s long (14 visits, 21 views,
 * bounce 50%, 30 s, 1.5 pages). The 7 days before: one 2-page session 30 s long a day
 * (7 visits, 14 views, bounce 0%, 30 s, 2 pages).
 */
function seed() {
  const views: object[] = [];
  const visits: object[] = [];
  const view = (session: string, ms: number) =>
    views.push({
      id: `${session}-${views.length}`, domain: SITE, page: `https://${SITE}/`, created_at: new Date(ms).toISOString(), client_session_id: session,
      country: "Germany", city: "Berlin", region: "Berlin", device_type: "desktop", browser_name: "Chrome", operating_system: "Windows",
    });
  const visit = (session: string, ms: number) =>
    visits.push({ session_id: `v-${session}`, event: "session_start", created_at: new Date(ms).toISOString(), source: null, client_session_id: session });
  for (let k = 0; k < 14; k++) {
    const t = NOW - k * DAY - 3 * 60 * 60 * 1000;
    if (k < 7) {
      view(`a${k}`, t);
      visit(`a${k}`, t);
      view(`b${k}`, t + 1000);
      view(`b${k}`, t + 61_000);
      visit(`b${k}`, t + 1000);
    } else {
      view(`c${k}`, t);
      view(`c${k}`, t + 30_000);
      visit(`c${k}`, t);
    }
  }
  return { views, visits };
}

interface Script {
  previous?: "rows" | "empty" | "fail";
  /** What the previous period's row count reports (size guard). */
  count?: number;
  /** Runs before a current-period page_views response; `since` is its lower bound (none for Lifetime). */
  beforeCurrent?: (since: string | undefined) => Promise<void>;
  failCurrent?: (since: string | undefined) => boolean;
  calls: { previous: number; count: number };
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

async function scriptDashboard(page: Page, script: Script) {
  const { views, visits } = seed();
  const handle = (table: "views" | "visits") => async (route: Route) => {
    const request = route.request();
    const bounds = new URL(request.url()).searchParams.getAll("created_at");
    const since = bounds.find((b) => b.startsWith("gte."))?.slice(4);
    const until = bounds.find((b) => b.startsWith("lt."))?.slice(3);
    if (request.method() === "HEAD") {
      if (!until) return route.fallback(); // active users
      if (table === "views") script.calls.count++;
      return route.fulfill({
        status: 200,
        headers: { "content-range": `*/${script.count ?? 10}`, "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" },
        body: "",
      });
    }
    if (request.method() !== "GET") return route.fallback();
    if (until) {
      if (table === "views") script.calls.previous++;
      if (script.previous === "fail") return json(route, { message: "scripted failure" }, 500);
      if (script.previous === "empty") return json(route, []);
    } else if (table === "views") {
      await script.beforeCurrent?.(since);
      if (script.failCurrent?.(since)) return json(route, { message: "scripted failure" }, 500);
    }
    const rows = table === "views" ? views : visits;
    return json(route, rows.filter((r) => {
      const at = (r as { created_at: string }).created_at;
      return (!since || at >= since) && (!until || at < until);
    }));
  };
  await page.route("**/rest/v1/page_views?*", handle("views"));
  await page.route("**/rest/v1/visits?*", handle("visits"));
  await page.route("**/rest/v1/rpc/imported_summary*", (route) => json(route, { daily: [], lists: {} }));
  // The row path, as before migration 040: the dashboard's numbers come from the rows scripted here.
  await page.route("**/rest/v1/rpc/site_overview*", (route) => json(route, { code: "PGRST202", message: "scripted: no site_overview" }, 404));
}

async function open(page: Page, script: Script) {
  await page.route(/\/api\/track|tracking-script|_vercel\/insights/, (route) => route.abort());
  await scriptDashboard(page, script);
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill("demo@example.com");
  await page.locator('input[type="password"]').fill("AnalyticaDemo2026!");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await page.evaluate((site) => localStorage.removeItem(`compare-period:${site}`), SITE);
  await page.goto(`/site/${SITE}`);
  // Lifetime: both weeks. The first load still pages through the live demo's other tables, which can take a while.
  await expect(value(page, "Total Visits")).toHaveText("21", { timeout: 30_000 });
}

const picker = (page: Page) => page.getByRole("combobox").first();
async function pick(page: Page, label: string) {
  await picker(page).click();
  await page.getByRole("option", { name: label, exact: true }).click();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
}

/** A stat tile's card. */
const card = (page: Page, label: string) =>
  page.locator(`xpath=//span[normalize-space()='${label}']/ancestor::div[contains(@class,'overflow-hidden')][1]`);
/** A tile's number as text (the plain copy when the number animates). */
const value = (page: Page, label: string) => {
  const row = `//span[normalize-space()='${label}']/parent::span/following-sibling::span[1]/span[1]`;
  return page.locator(`xpath=${row}/span[@class='sr-only'] | ${row}[not(span[@class='sr-only'])]`);
};
const calls = () => ({ previous: 0, count: 0 });
const status = (page: Page) => page.locator("p.sr-only[role=status]");
const loadError = (page: Page) => page.getByRole("alert").filter({ hasText: "Could not load analytics" });
/** The previous-period overlay is a second area in the traffic chart. */
const chartAreas = (page: Page) => page.locator("div.rounded-lg", { has: page.getByText("Analytics Graph") }).locator(".recharts-area");
const compareButton = (page: Page) => page.getByRole("button", { name: "Compare", exact: true });

test.describe("change badges by default", () => {
  test.describe.configure({ timeout: 90_000 });

  test("badges show without Compare; Compare adds the earlier values and the overlay", async ({ page }) => {
    const script: Script = { calls: calls() };
    await open(page, script);
    await expect(page.getByTestId("stat-change")).toHaveCount(0); // Lifetime has nothing to compare
    await expect(page.getByText("Not available for Lifetime")).toBeVisible();

    await pick(page, "Last 7 days");
    await expect(value(page, "Total Visits")).toHaveText("14");
    await expect(page.getByTestId("stat-change")).toHaveCount(5);
    await expect(card(page, "Total Visits").getByTestId("stat-change")).toContainText("100%");
    await expect(card(page, "Total Visits").locator(".text-emerald-400")).toHaveCount(1);
    const bounce = card(page, "Bounce Rate").getByTestId("stat-change");
    await expect(bounce).toContainText("50 pp");
    await expect(bounce.locator(".text-red-400")).toHaveCount(1); // up is worse for bounce
    const duration = card(page, "Visit Duration").getByTestId("stat-change");
    await expect(duration).toContainText("0%");
    await expect(duration.locator(".text-neutral-400")).toHaveCount(1);
    await expect(card(page, "Pages/Session").getByTestId("stat-change")).toContainText("25%");
    await expect(page.getByTestId("stat-previous")).toHaveCount(0);
    await expect(chartAreas(page)).toHaveCount(1);
    await expect(page.getByTestId("stat-change").first()).toHaveAttribute("title", /^vs\. /);
    expect(script.calls.previous).toBe(1); // fetched once, alongside the current period

    const compare = compareButton(page);
    await compare.click();
    await expect(page.getByTestId("stat-previous")).toHaveCount(5);
    await expect(card(page, "Total Visits").getByTestId("stat-previous")).toHaveText("vs 7");
    await expect(chartAreas(page)).toHaveCount(2);
    await compare.click();
    await expect(page.getByTestId("stat-previous")).toHaveCount(0);
    await expect(chartAreas(page)).toHaveCount(1);
    await expect(page.getByTestId("stat-change")).toHaveCount(5);
  });

  test("an empty previous period shows no badges", async ({ page }) => {
    await open(page, { previous: "empty", calls: calls() });
    await pick(page, "Last 7 days");
    await expect(value(page, "Total Visits")).toHaveText("14");
    await expect(page.getByText("vs.", { exact: true })).toBeVisible(); // the legend
    await expect(page.getByTestId("stat-change")).toHaveCount(0);
    await compareButton(page).click();
    await expect(page.getByText("No traffic in the previous period")).toBeVisible();
  });

  test("a failed previous period shows Retry, and badges after it works", async ({ page }) => {
    const script: Script = { previous: "fail", calls: calls() };
    await open(page, script);
    await pick(page, "Last 7 days");
    await expect(page.getByText("Could not load the previous period.")).toBeVisible();
    await expect(page.getByTestId("stat-change")).toHaveCount(0);
    script.previous = "rows";
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByTestId("stat-change")).toHaveCount(5);
    await expect(page.getByText("Could not load the previous period.")).toHaveCount(0);
  });

  test("a very large previous period loads only when Compare is turned on", async ({ page }) => {
    const script: Script = { count: 30_001, calls: calls() };
    await open(page, script);
    await pick(page, "Last 7 days");
    await expect(page.getByText("Change badges are off for this large range. Turn on Compare to load them.")).toBeVisible();
    expect(script.calls.count).toBeGreaterThan(0);
    expect(script.calls.previous).toBe(0);
    await expect(page.getByTestId("stat-change")).toHaveCount(0);
    await compareButton(page).click();
    await expect(page.getByTestId("stat-change")).toHaveCount(5);
    expect(script.calls.previous).toBeGreaterThan(0);
    await expect(page.getByText(/Change badges are off/)).toHaveCount(0);
  });
});

test.describe("loading a new period in place", () => {
  test.describe.configure({ timeout: 90_000 });

  test("the page stays up with placeholders, then shows the new numbers", async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await open(page, { beforeCurrent: (since) => (since ? gate : Promise.resolve()), calls: calls() });
    const before = await card(page, "Total Visits").boundingBox();

    await pick(page, "Last 7 days");
    await expect(picker(page)).toContainText("Last 7 days");
    await expect(page.locator('[data-loading="true"]')).toHaveCount(5);
    await expect(status(page)).toHaveText("Loading analytics for Last 7 days");
    await expect(page.getByRole("heading", { name: `Analytics for ${SITE}` })).toBeVisible();
    await expect(page.getByRole("tab", { name: "General" })).toBeVisible();
    for (const label of [...LABELS, "Active Users (~10 mins)"]) await expect(card(page, label)).toBeVisible();
    await expect(value(page, "Total Visits")).toBeHidden(); // covered by its placeholder
    await expect(card(page, "Active Users (~10 mins)")).not.toHaveAttribute("data-loading");
    await expect(page.getByText("Getting your data")).toHaveCount(0);
    // The old period's markers are covered too.
    await expect(page.getByTestId("markers-loading")).toBeVisible();
    await expect(page.getByTestId("markers-panel").getByTestId("marker-row").first()).toBeHidden();
    const during = await card(page, "Total Visits").boundingBox();

    release();
    await expect(value(page, "Total Visits")).toHaveText("14");
    await expect(page.locator("[data-loading]")).toHaveCount(0);
    await expect(page.getByTestId("markers-loading")).toHaveCount(0);
    await expect(status(page)).toHaveText("");
    const after = await card(page, "Total Visits").boundingBox();
    for (const box of [during, after]) {
      expect(Math.abs(box!.height - before!.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(box!.y - before!.y)).toBeLessThanOrEqual(1);
    }
  });

  test("the latest choice wins when an earlier one answers last", async ({ page }) => {
    let releaseFirst!: () => void;
    const first = new Promise<void>((resolve) => (releaseFirst = resolve));
    const week = new Date(NOW - 8 * DAY).toISOString();
    // The 7-day request (lower bound within the last 8 days) is held; the 30-day one isn't.
    await open(page, { beforeCurrent: (since) => (since && since > week ? first : Promise.resolve()), calls: calls() });
    await pick(page, "Last 7 days");
    await pick(page, "Last 30 days");
    await expect(value(page, "Total Visits")).toHaveText("21");
    releaseFirst();
    await page.waitForTimeout(500);
    await expect(value(page, "Total Visits")).toHaveText("21");
    await expect(picker(page)).toContainText("Last 30 days");
  });

  test("refresh keeps the numbers and disables the button while it runs", async ({ page }) => {
    let release: () => void = () => {};
    let hold = false;
    await open(page, {
      beforeCurrent: () => (hold ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve()),
      calls: calls(),
    });
    hold = true;
    const refresh = page.getByRole("button", { name: "Refresh analytics" });
    await refresh.click();
    await expect(refresh).toBeDisabled();
    await page.waitForTimeout(400); // past the placeholder delay
    await expect(page.locator("[data-loading]")).toHaveCount(0);
    await expect(value(page, "Total Visits")).toHaveText("21");
    hold = false;
    release();
    await expect(refresh).toBeEnabled();
  });

  test("a failed load keeps the old numbers and offers Retry", async ({ page }) => {
    let fail = true;
    await open(page, { failCurrent: (since) => Boolean(since) && fail, calls: calls() });
    await pick(page, "Last 7 days");
    await expect(loadError(page)).toContainText("Could not load analytics for Last 7 days.");
    await expect(value(page, "Total Visits")).toHaveText("21");
    await expect(picker(page)).toContainText("Lifetime");
    fail = false;
    await loadError(page).getByRole("button", { name: "Retry" }).click();
    await expect(value(page, "Total Visits")).toHaveText("14");
    await expect(loadError(page)).toHaveCount(0);
    await expect(picker(page)).toContainText("Last 7 days");
  });

  test("period tabs show a placeholder; Settings stays as it is", async ({ page }) => {
    let release: () => void = () => {};
    await open(page, {
      beforeCurrent: (since) => (since ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve()),
      calls: calls(),
    });
    await page.getByRole("tab", { name: "Performance" }).click();
    await pick(page, "Last 7 days");
    await expect(page.getByTestId("tab-loading")).toBeVisible();
    release();
    await expect(page.getByTestId("tab-loading")).toHaveCount(0);

    await page.getByRole("tab", { name: "Settings" }).click();
    // Mark the panel's content: if the period change remounted it, the mark would be gone.
    const content = page.getByRole("tabpanel").locator(":scope > *").first();
    await content.evaluate((el) => el.setAttribute("data-mark", "kept"));
    await pick(page, "Last 30 days");
    await page.waitForTimeout(400); // past the placeholder delay
    await expect(page.getByTestId("tab-loading")).toHaveCount(0);
    await expect(content).toHaveAttribute("data-mark", "kept");
    release();
    await expect(picker(page)).toContainText("Last 30 days");
    await expect(content).toHaveAttribute("data-mark", "kept");
  });

  test("placeholders and the refresh icon hold still under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    let release: () => void = () => {};
    await open(page, { beforeCurrent: (since) => (since ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve()), calls: calls() });
    await pick(page, "Last 7 days");
    const pulse = page.locator(".animate-pulse").first();
    await expect(pulse).toBeVisible();
    expect(await pulse.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    release();
    await expect(value(page, "Total Visits")).toHaveText("14");
  });
});

test.describe("tiles on a phone and for screen readers", () => {
  test.describe.configure({ timeout: 90_000 });

  test("two columns, nothing spills out of a tile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, { calls: calls() });
    await pick(page, "Last 7 days");
    await expect(page.getByTestId("stat-change")).toHaveCount(5);
    await compareButton(page).click();
    await expect(page.getByTestId("stat-previous")).toHaveCount(5);
    const visits = await card(page, "Total Visits").boundingBox();
    const views = await card(page, "Page Views").boundingBox();
    expect(Math.abs(visits!.y - views!.y)).toBeLessThanOrEqual(1); // side by side
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    for (const label of LABELS) {
      const tile = (await card(page, label).boundingBox())!;
      await expect(card(page, label).getByTestId("spark")).toHaveCount(1);
      for (const part of [card(page, label).getByTestId("stat-change"), card(page, label).getByTestId("stat-previous")]) {
        const box = (await part.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(tile.x);
        expect(box.x + box.width).toBeLessThanOrEqual(tile.x + tile.width);
      }
    }
  });

  test("badges and trend bars read out without repeating tile labels", async ({ page }) => {
    await open(page, { calls: calls() });
    await pick(page, "Last 7 days");
    await expect(card(page, "Total Visits").getByTestId("stat-change")).toContainText(
      "Up 100 percent versus the previous period, better"
    );
    const spark = card(page, "Total Visits").getByTestId("spark");
    await expect(spark).toHaveAttribute("role", "img");
    const label = (await spark.getAttribute("aria-label"))!;
    expect(label).toMatch(/^Trend: peak 2 on .+, low /);
    for (const tile of LABELS) expect(label).not.toContain(tile);
  });
});

test.describe("date range picker", () => {
  test.describe.configure({ timeout: 90_000 });

  /** The created_at bounds of every page_views request, in order. */
  const viewBounds = (page: Page) => {
    const seen: { since?: string; until?: string }[] = [];
    page.on("request", (r) => {
      if (!r.url().includes("/rest/v1/page_views?") || r.method() !== "GET") return;
      const bounds = new URL(r.url()).searchParams.getAll("created_at");
      seen.push({ since: bounds.find((b) => b.startsWith("gte."))?.slice(4), until: bounds.find((b) => b.startsWith("lt."))?.slice(3) });
    });
    return seen;
  };

  test("Yesterday and a custom range load whole days, and the address keeps them", async ({ page }) => {
    const seen = viewBounds(page);
    await open(page, { calls: calls() });

    await pick(page, "Yesterday");
    await expect(picker(page)).toContainText("Yesterday");
    await expect(page).toHaveURL(/[?&]range=yesterday/);
    const yesterday = seen.find((b) => b.since && b.until);
    expect(Date.parse(yesterday!.until!) - Date.parse(yesterday!.since!)).toBe(DAY); // the test site is on UTC

    // Custom: type the days; both are included.
    await picker(page).click();
    const dialog = page.getByRole("dialog", { name: "Choose a date range" });
    await dialog.getByLabel("Start date").fill("2026-11-02");
    await dialog.getByLabel("End date").fill("2026-11-04");
    await expect(dialog.getByRole("option", { name: "Custom range" })).toHaveAttribute("aria-selected", "true");
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(picker(page)).toContainText("Custom range");
    await expect(picker(page)).toContainText("Nov 2 – Nov 4, 2026");
    // The label changes on Apply, before the range's request goes out: wait for the request.
    await expect.poll(() => seen).toContainEqual({ since: "2026-11-02T00:00:00.000Z", until: "2026-11-05T00:00:00.000Z" });
    await expect(page).toHaveURL(/range=custom&from=2026-11-02&to=2026-11-04/);

    // Opening the link again shows the same range.
    await page.reload();
    await expect(picker(page)).toContainText("Custom range");
    await expect(picker(page)).toContainText("Nov 2 – Nov 4, 2026");
  });

  test("Compare with the same period last year", async ({ page }) => {
    const seen = viewBounds(page);
    await open(page, { calls: calls() });
    // Slow loads, as on the live site: the picker is reopened while Last week still loads,
    // and must show Last week (not the old Lifetime, where Compare is off).
    await page.route("**/rest/v1/page_views?*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fallback();
    });
    await pick(page, "Last week (Sun – Sat)");
    await picker(page).click();
    await expect(page.getByRole("dialog", { name: "Choose a date range" }).getByRole("option", { name: "Last week (Sun – Sat)" })).toHaveAttribute("aria-selected", "true");
    const dialog = page.getByRole("dialog", { name: "Choose a date range" });
    await dialog.getByRole("switch", { name: "Compare" }).click();
    await dialog.getByRole("radio", { name: "Same period last year" }).click();
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();

    await expect(picker(page)).toContainText("vs.");
    await expect(page).toHaveURL(/range=last-week&compare=year/);
    await expect(compareButton(page)).toHaveAttribute("aria-pressed", "true");
    const current = seen.find((b) => b.since && b.until)!;
    const lastYear = (iso: string) => {
      const d = new Date(iso);
      d.setUTCFullYear(d.getUTCFullYear() - 1);
      return d.toISOString();
    };
    await expect.poll(() => seen.some((b) => b.since === lastYear(current.since!) && b.until === lastYear(current.until!))).toBe(true);
  });

  test("Cancel keeps the period; on phones the picker is a sheet at the bottom", async ({ page }, info) => {
    await open(page, { calls: calls() });
    await picker(page).click();
    const dialog = page.getByRole("dialog", { name: "Choose a date range" });
    await dialog.getByRole("option", { name: "Today", exact: true }).click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(picker(page)).toContainText("Lifetime");

    await picker(page).click();
    const box = (await dialog.boundingBox())!;
    const viewport = page.viewportSize()!;
    if (info.project.name === "mobile") {
      expect(Math.round(box.y + box.height)).toBe(viewport.height);
      expect(Math.round(box.width)).toBe(viewport.width);
    } else expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
});
