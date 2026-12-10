import { test, expect, type Page, type Route } from "@playwright/test";
import { crowdPins, curlSnippet, githubActionsSnippet, LABEL_MAX, type Marker, parseMarker, pinsOf } from "@/lib/markers";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

// --- Pure rules (no page) ---

test.describe("marker rules", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("M1 a label is required, trimmed and at most 120 characters", () => {
    expect(parseMarker({}, NOW)).toEqual({ ok: false, error: "label is required." });
    expect(parseMarker({ label: "   " }, NOW).ok).toBe(false);
    expect(parseMarker({ label: "a".repeat(LABEL_MAX + 1) }, NOW).ok).toBe(false);
    const ok = parseMarker({ label: "  v1.2 deployed  " }, NOW);
    expect(ok).toEqual({ ok: true, value: { label: "v1.2 deployed", kind: "deploy", at: new Date(NOW).toISOString(), link: null } });
  });

  test("M2 kind defaults to deploy and must be a known kind", () => {
    expect(parseMarker({ label: "x", kind: "campaign" }, NOW).ok).toBe(true);
    const bad = parseMarker({ label: "x", kind: "party" }, NOW);
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error).toContain("deploy, incident, campaign, note");
  });

  test("M3 at: ISO, up to 7 days back, at most 5 minutes ahead", () => {
    const at = (iso: string) => parseMarker({ label: "x", at: iso }, NOW);
    expect(at("2026-12-01T08:30:00Z")).toMatchObject({ ok: true, value: { at: "2026-12-01T08:30:00.000Z" } });
    expect(at("2026-11-25T12:00:01Z").ok).toBe(true);
    expect(at("2026-11-25T11:59:59Z").ok).toBe(false);
    expect(at("2026-12-02T12:04:59Z").ok).toBe(true);
    expect(at("2026-12-02T12:05:01Z").ok).toBe(false);
    expect(at("yesterday").ok).toBe(false);
    expect(parseMarker({ label: "x", at: "" }, NOW).ok).toBe(true); // empty means now
  });

  test("M4 link must be an http(s) URL of at most 500 characters", () => {
    expect(parseMarker({ label: "x", link: "https://github.com/a/b/commit/1" }, NOW)).toMatchObject({ ok: true });
    for (const link of ["javascript:alert(1)", "ftp://x.test", "https://", `https://x.test/${"a".repeat(500)}`, 42]) {
      expect(parseMarker({ label: "x", link }, NOW).ok, String(link)).toBe(false);
    }
  });

  test("M5 pins group markers in the same bucket, oldest first", () => {
    const m = (at: string, label: string) => ({ at, label, kind: "deploy" as const });
    const hour = (iso: string) => Math.floor(Date.parse(iso) / 3_600_000) * 3_600_000;
    const pins = pinsOf([m("2026-12-02T10:40:00Z", "c"), m("2026-12-02T09:10:00Z", "a"), m("2026-12-02T10:05:00Z", "b")], hour);
    expect(pins.map((p) => p.markers.map((x) => x.label))).toEqual([["a"], ["b", "c"]]);
    expect(pins[1].start).toBe(Date.parse("2026-12-02T10:00:00Z"));
  });

  test("M7 pins closer than the gap merge into the first one; far ones stay apart", () => {
    const pin = (start: number, label: string) => ({ start, markers: [{ at: "", label, kind: "deploy" as const }] });
    const pins = [pin(0, "a"), pin(1, "b"), pin(2, "c"), pin(3, "d"), pin(9, "e")];
    const labels = (step: number) => crowdPins(pins, (s) => s, step, 26).map((p) => p.markers.map((m) => m.label).join(""));
    expect(labels(100)).toEqual(["a", "b", "c", "d", "e"]);
    expect(labels(10)).toEqual(["abc", "d", "e"]); // 0..2 within 26 px of a; d is 30 px from a
    expect(labels(Infinity)).toEqual(["a", "b", "c", "d", "e"]);
    expect(crowdPins(pins, (s) => s, 10, 26)[1].start).toBe(3);
    expect(pins[0].markers).toHaveLength(1); // inputs are not mutated
  });

  test("M6 the CI snippets post to this server with the site's domain", () => {
    expect(curlSnippet("https://a.test", "shop.test")).toContain("https://a.test/api/markers");
    expect(curlSnippet("https://a.test", "shop.test")).toContain('"domain": "shop.test"');
    const yaml = githubActionsSnippet("https://a.test", "shop.test");
    expect(yaml).toContain("secrets.ANALYTICA_API_KEY");
    expect(yaml).toContain('\\"domain\\": \\"shop.test\\"');
  });
});

// --- The API (no key needed to see it refuse) ---

test.describe("markers API", () => {
  test.skip(({ isMobile }) => isMobile, "API: desktop project only");

  test("A1 refuses a missing or wrong key and a bad body", async ({ request }) => {
    const body = { domain: "example.com", label: "v1 deployed" };
    expect((await request.post("/api/markers", { data: body })).status()).toBe(401);
    expect((await request.post("/api/markers", { data: body, headers: { Authorization: "Bearer not-a-real-key" } })).status()).toBe(403);
    const noLabel = await request.post("/api/markers", { data: { domain: "example.com" }, headers: { Authorization: "Bearer x" } });
    expect(noLabel.status()).toBe(400);
    expect(await noLabel.json()).toEqual({ error: "label is required." });
    const notJson = await request.post("/api/markers", { data: "nope", headers: { Authorization: "Bearer x", "Content-Type": "application/json" } });
    expect(notJson.status()).toBe(400);
  });
});

// --- The chart and the panel (signed in as the demo account, scripted rows) ---

const DEMO_EMAIL = "demo@example.com";
const DEMO_PASSWORD = "AnalyticaDemo2026!";
const DEMO_SITE = "analytica-phi.vercel.app";

const noon = (daysAgo: number) => {
  const d = new Date(Date.now() - daysAgo * DAY);
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
};

function seedViews(days = [3, 2, 1, 0]) {
  return days.flatMap((daysAgo, i) =>
    Array.from({ length: 3 + i }, (_, j) => ({
      id: `pv-${daysAgo}-${j}`,
      domain: DEMO_SITE,
      page: `https://${DEMO_SITE}/p${j}`,
      created_at: new Date(Date.parse(noon(daysAgo)) - j * 60_000 - (daysAgo === 0 ? 3 * 3_600_000 : 0)).toISOString(),
      country: "Germany",
      city: "Berlin",
      client_session_id: `s-${daysAgo}-${j}`,
    }))
  );
}

function seedMarkers(): Marker[] {
  return [
    { id: "m1", at: noon(2), label: "Deployed v2.4 (new checkout)", kind: "deploy", source: "api", link: "https://github.com/x/y/commit/abc" },
    { id: "m2", at: noon(1), label: "Checkout outage", kind: "incident", source: "manual", link: null },
    { id: "m3", at: new Date(Date.parse(noon(1)) + 3_600_000).toISOString(), label: "Hotfix", kind: "deploy", source: "api", link: null },
    { id: "m4", at: noon(5), label: "Spring sale", kind: "campaign", source: "manual", link: null },
  ];
}

/** Scripted page views, no visits, no imported history, and markers; inserts and deletes are answered here, nothing reaches the database. */
async function scriptRows(page: Page, markers: Marker[], views = seedViews()) {
  const writes: { method: string; body: unknown; url: string }[] = [];
  await page.route("**/rest/v1/page_views*", (route: Route) =>
    route.request().method() === "GET" && !route.request().url().includes("select=id")
      ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(views) })
      : route.fallback()
  );
  await page.route("**/rest/v1/visits*", (route: Route) =>
    route.request().method() === "GET" ? route.fulfill({ status: 200, contentType: "application/json", body: "[]" }) : route.fallback()
  );
  await page.route("**/rest/v1/rpc/imported_summary*", (route: Route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "null" })
  );
  // The row path, as before migration 040: the dashboard's numbers come from the rows scripted here.
  await page.route("**/rest/v1/rpc/site_overview*", (route: Route) =>
    route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: "PGRST202", message: "scripted: no site_overview" }) })
  );
  await page.route("**/rest/v1/markers*", async (route: Route) => {
    const req = route.request();
    if (req.method() === "GET") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(markers) });
    }
    writes.push({ method: req.method(), body: req.postDataJSON?.() ?? null, url: req.url() });
    if (req.method() === "POST") {
      const sent = req.postDataJSON() as Partial<Marker>;
      const row = { id: "new-1", source: "manual", link: null, ...sent };
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(row) });
    }
    return route.fulfill({ status: 204, body: "" });
  });
  return writes;
}

async function openSite(page: Page) {
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill(DEMO_EMAIL);
  await page.locator('input[type="password"]').fill(DEMO_PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await page.goto(`/site/${DEMO_SITE}`);
  await expect(page.getByTestId("markers-panel")).toBeVisible({ timeout: 20_000 });
}

test.describe("markers on the chart", () => {
  test.describe.configure({ timeout: 90_000 });

  test("C1 pins on the chart, a card on hover or tap, and the list newest first", async ({ page, isMobile }) => {
    await scriptRows(page, seedMarkers());
    await openSite(page);

    // m2 and m3 fall on the same day: one pin with a count.
    const pins = page.getByTestId("marker-pin");
    await expect(pins).toHaveCount(3);
    await expect(page.getByRole("button", { name: "2 markers: Checkout outage, Hotfix" })).toBeVisible();

    const pin = page.getByRole("button", { name: "Marker: Deployed v2.4 (new checkout)" });
    if (isMobile) await pin.tap();
    else await pin.hover();
    const card = page.getByTestId("marker-card");
    await expect(card).toBeVisible();
    await expect(card).toContainText("Deploy");
    await expect(card).toContainText("Deployed v2.4 (new checkout)");
    await expect(card.getByRole("link", { name: "Open link" })).toHaveAttribute("href", "https://github.com/x/y/commit/abc");

    const rows = page.getByTestId("marker-row");
    await expect(rows).toHaveCount(4);
    await expect(rows.first()).toContainText("Hotfix");
    await expect(rows.last()).toContainText("Spring sale");
  });

  test("C2 the switch hides the markers and is remembered", async ({ page }) => {
    await scriptRows(page, seedMarkers());
    await openSite(page);
    const toggle = page.getByRole("switch", { name: "Show markers" });
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(page.getByTestId("marker-pin")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("markers-panel")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("switch", { name: "Show markers" })).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("marker-pin")).toHaveCount(0);
  });

  test("C3 add a marker by hand, then delete one", async ({ page }) => {
    const writes = await scriptRows(page, seedMarkers());
    await openSite(page);

    await page.getByRole("button", { name: "Add marker" }).click();
    const dialog = page.getByRole("dialog", { name: "Add marker" });
    await dialog.getByRole("button", { name: "Add marker" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Label is required.");
    await dialog.getByLabel("What happened").fill("Launched on Product Hunt");
    await dialog.getByLabel("Kind").selectOption("campaign");
    await dialog.getByLabel(/Link/).fill("https://producthunt.com/posts/x");
    await dialog.getByRole("button", { name: "Add marker" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("marker-row").first()).toContainText("Launched on Product Hunt");
    const insert = writes.find((w) => w.method === "POST")!;
    expect(insert.body).toMatchObject({ domain: DEMO_SITE, label: "Launched on Product Hunt", kind: "campaign", link: "https://producthunt.com/posts/x" });

    await page.getByRole("button", { name: 'Delete "Spring sale"' }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByTestId("marker-row").filter({ hasText: "Spring sale" })).toHaveCount(0);
    expect(writes.some((w) => w.method === "DELETE" && w.url.includes("id=eq.m4"))).toBe(true);
  });

  test("C4 picking a marker in the list points it out on the chart", async ({ page }) => {
    await scriptRows(page, seedMarkers());
    await openSite(page);
    await page.getByRole("button", { name: 'Show "Checkout outage" on the chart' }).click();
    await expect(page.locator("[data-testid='marker-pin'] circle.animate-ping")).toHaveCount(1);
    await expect(page.locator("[data-testid='marker-pin'] circle.animate-ping")).toHaveCount(0, { timeout: 3_000 });
  });

  test("C6 on a long range, nearby pins merge so no two tap targets overlap", async ({ page, isMobile }) => {
    const days = Array.from({ length: 60 }, (_, i) => 59 - i);
    const markers: Marker[] = [1, 2, 3, 20].map((d, i) => ({
      id: `c${i}`,
      at: noon(d),
      label: `Deploy ${i + 1}`,
      kind: "deploy",
      source: "api",
      link: null,
    }));
    await scriptRows(page, markers, seedViews(days).filter((_, i) => i % 3 === 0));
    await openSite(page);
    const boxes = await page.getByTestId("marker-pin").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
    expect(boxes.length).toBeGreaterThan(1);
    if (isMobile) expect(boxes.length).toBeLessThan(4); // neighbours on a phone share a pin
    const sorted = boxes.map((b: DOMRect) => [b.left, b.right]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i][0]).toBeGreaterThanOrEqual(sorted[i - 1][1] - 2);

    const pin = page.locator('[data-testid="marker-pin"][aria-label*="Deploy 2"]');
    if (isMobile) await pin.tap();
    else await pin.click();
    await expect(page.getByTestId("marker-card")).toContainText("Deploy 2");
  });

  test("C5 Settings shows the deploy step for this site", async ({ page }) => {
    await scriptRows(page, []);
    await openSite(page);
    await expect(page.getByTestId("markers-panel")).toContainText("No markers in this range");
    await page.getByRole("tab", { name: "Settings" }).click();
    const panel = page.getByTestId("deploy-markers-panel");
    await expect(panel).toContainText("secrets.ANALYTICA_API_KEY");
    await expect(panel).toContainText(`\\"domain\\": \\"${DEMO_SITE}\\"`);
    await panel.getByRole("tab", { name: "Any CI (curl)" }).click();
    await expect(panel).toContainText("/api/markers");
  });
});
