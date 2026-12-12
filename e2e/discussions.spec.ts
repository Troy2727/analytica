import { test, expect, type Page, type Route } from "@playwright/test";
import { agentIntro, cardRange, focusAnswer, summarizeCard } from "@/lib/agent-card";
import {
  agentCardFor,
  agentFocus,
  agentQuestion,
  agentShouldReply,
  filterThreads,
  groupMessages,
  mentionParts,
  mentionsAgent,
  parseBody,
  parseTitle,
  shortAgo,
  type Thread,
  type ThreadMessage,
} from "@/lib/discussions";

const NOW = Date.parse("2026-12-05T12:00:00Z");
const HOUR = 3_600_000;

// --- Pure rules (no page) ---

test.describe("discussion rules", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("D1 titles and messages are required, trimmed and capped", () => {
    expect(parseTitle("  Why the dip?  ")).toEqual({ ok: true, value: "Why the dip?" });
    expect(parseTitle("   ").ok).toBe(false);
    expect(parseTitle("a".repeat(121)).ok).toBe(false);
    expect(parseTitle(42).ok).toBe(false);
    expect(parseBody(" hi ")).toEqual({ ok: true, value: "hi" });
    expect(parseBody("").ok).toBe(false);
    expect(parseBody("a".repeat(4001)).ok).toBe(false);
  });

  test("D2 @Analytica is a mention only as a whole word", () => {
    for (const body of ["@Analytica why?", "hey @analytica", "(@ANALYTICA)", "ok\n@Analytica"]) expect(mentionsAgent(body), body).toBe(true);
    for (const body of ["Analytica why?", "me@analytica.dev", "@analyticas", "@@analytica"]) expect(mentionsAgent(body), body).toBe(false);
    expect(mentionParts("hey @Analytica, look")).toEqual([
      { text: "hey ", mention: false },
      { text: "@Analytica", mention: true },
      { text: ", look", mention: false },
    ]);
    expect(mentionParts("@analytica")).toEqual([{ text: "@analytica", mention: true }]);
  });

  test("D3 the agent answers the newest mention once", () => {
    const user = (body: string) => ({ author_kind: "user" as const, body });
    const agent = { author_kind: "agent" as const, body: "Here's how" };
    expect(agentShouldReply([user("@Analytica numbers?")])).toBe(true);
    expect(agentShouldReply([user("@Analytica numbers?"), agent])).toBe(false);
    expect(agentShouldReply([user("@Analytica numbers?"), agent, user("thanks")])).toBe(false);
    expect(agentShouldReply([user("@Analytica"), agent, user("and @Analytica again")])).toBe(true);
    expect(agentShouldReply([user("@Analytica?"), user("also this")])).toBe(true);
    expect(agentShouldReply([])).toBe(false);
  });

  test("D4 the card covers 12 hours either side of the moment, or the last 24 hours live", () => {
    expect(agentCardFor({ anchor_at: "2026-12-03T14:00:00Z" })).toEqual({ from: "2026-12-03T02:00:00.000Z", to: "2026-12-04T02:00:00.000Z" });
    expect(agentCardFor({ anchor_at: null })).toEqual({ hours: 24 });
    expect(cardRange({ hours: 24 }, NOW)).toEqual({ from: NOW - 24 * HOUR, to: NOW });
    expect(agentIntro({ hours: 24 })).toContain("last 24 hours");
  });

  test("D5 the card's numbers: change, top source, uptime and hourly bars", () => {
    const range = { from: NOW - 3 * HOUR, to: NOW };
    const at = (h: number) => new Date(range.from + h * HOUR + 60_000).toISOString();
    const stats = summarizeCard(
      { views: [at(0), at(0), at(2), at(5)], previousViews: 2, sources: ["google", null, "google", " "], errors: 3, checks: [true, true, false, true] },
      range
    );
    expect(stats).toEqual({
      views: 4,
      previousViews: 2,
      change: 100,
      topSource: { name: "google", visits: 2 },
      sources: [
        { name: "google", visits: 2 },
        { name: "Direct", visits: 2 },
      ],
      errors: 3,
      uptime: 75,
      hourly: [2, 0, 1],
    });
    const empty = summarizeCard({ views: [], previousViews: 0, sources: [], errors: 0, checks: [] }, range);
    expect(empty).toMatchObject({ change: null, topSource: null, uptime: null });
  });

  test("D8 follow-up questions: what each asks, the agent's intro and the card's answer", () => {
    expect(agentFocus("@Analytica Where did visitors come from?")).toBe("sources");
    expect(agentFocus("@Analytica which referrers?")).toBe("sources");
    expect(agentFocus("@Analytica Any errors?")).toBe("errors");
    expect(agentFocus("@Analytica was it down? check uptime")).toBe("errors");
    expect(agentFocus("@Analytica Compare with the day before")).toBe("compare");
    expect(agentFocus("@Analytica what changed?")).toBeUndefined();
    expect(agentQuestion([{ author_kind: "user", body: "@Analytica Any errors?" }, { author_kind: "user", body: "ok" }])).toBe("@Analytica Any errors?");
    expect(agentQuestion([{ author_kind: "user", body: "@Analytica Any errors?" }, { author_kind: "agent", body: "Here" }])).toBeNull();
    expect(agentIntro({ hours: 24, focus: "sources" })).toBe("Here's where your visitors came from in the last 24 hours.");
    expect(agentIntro({ from: "a", to: "b", focus: "compare" })).toContain("compared with the day before");

    const base = summarizeCard({ views: [], viewCount: 165, previousViews: 122, sources: ["direct", "direct", "x.com", null, "google"], errors: 0, checks: [true] }, { from: 0, to: HOUR });
    expect(focusAnswer("sources", base)).toBe("Most visits came from direct (2 visits), then x.com (1 visit) and Direct (1 visit).");
    expect(focusAnswer("errors", base)).toBe("No JavaScript errors, and no downtime.");
    expect(focusAnswer("compare", base)).toBe("165 page views, up 35% on the day before (122).");
    expect(focusAnswer("errors", { ...base, errors: 3, uptime: 99.5 })).toBe("3 JavaScript errors, and uptime was 99.5%. The Errors tab has the details.");
    expect(focusAnswer("errors", { ...base, uptime: null })).toBe("No JavaScript errors, and no uptime checks ran.");
    expect(focusAnswer("compare", { ...base, change: null })).toBe("165 page views. The day before had none to compare with.");
    expect(focusAnswer("sources", { ...base, sources: [] })).toBe("No visits in this window yet.");
    expect(focusAnswer("sources", { ...base, sources: [{ name: "direct", visits: 1 }] })).toBe("Every visit came from direct (1 visit).");
  });

  test("D6 messages group by author within five minutes; a card ends a group", () => {
    const m = (id: string, kind: "user" | "agent", min: number, card: ThreadMessage["card"] = null): ThreadMessage => ({
      id,
      thread_id: "t",
      author_kind: kind,
      author_id: kind === "user" ? "u1" : null,
      body: id,
      card,
      created_at: new Date(NOW + min * 60_000).toISOString(),
    });
    const groups = groupMessages([m("a", "user", 0), m("b", "user", 4), m("c", "user", 10), m("d", "agent", 11, { hours: 24 }), m("e", "agent", 12)]);
    expect(groups.map((g) => g.messages.map((x) => x.id).join(""))).toEqual(["ab", "c", "d", "e"]);
  });

  test("D7 filters: newest first, unread keeps only threads with unread messages", () => {
    const t = (id: string, h: number) => ({ id, last_message_at: new Date(NOW - h * HOUR).toISOString() }) as Thread;
    const threads = [t("old", 5), t("new", 1), t("mid", 3)];
    expect(filterThreads(threads, {}, "recent").map((x) => x.id)).toEqual(["new", "mid", "old"]);
    expect(filterThreads(threads, { old: 2, mid: 0 }, "unread").map((x) => x.id)).toEqual(["old"]);
    expect(shortAgo(new Date(NOW - 30_000).toISOString(), NOW)).toBe("now");
    expect(shortAgo(new Date(NOW - 2 * HOUR).toISOString(), NOW)).toBe("2h");
  });
});

// --- The agent route (refuses without a session) ---

test.describe("agent API", () => {
  test.skip(({ isMobile }) => isMobile, "API: desktop project only");

  test("A1 refuses a missing or bad session", async ({ request }) => {
    const url = "/api/threads/00000000-0000-0000-0000-000000000000/agent";
    expect((await request.post(url)).status()).toBe(401);
    expect((await request.post(url, { headers: { Authorization: "Bearer not-a-real-token" } })).status()).toBe(401);
  });
});

// --- The page (signed in as the demo account; every discussion row is scripted) ---

const DEMO_EMAIL = "demo@example.com";
const DEMO_PASSWORD = "AnalyticaDemo2026!";
const SITE = "shop.test";
const USER_ID = "00000000-0000-4000-8000-000000000001";

const json = (route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) =>
  route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(body) });

/** A `count: "exact"` answer; the browser only lets the client read the header when it is exposed. */
const count = (n: number) => ({
  "content-range": `*/${n}`,
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "content-range",
});

function seedThreads(): Thread[] {
  const iso = (h: number) => new Date(Date.now() - h * HOUR).toISOString();
  return [
    { id: "11111111-1111-4111-8111-111111111111", domain: SITE, title: "Checkout outage", anchor_at: iso(30), marker_id: "m2", created_by: USER_ID, created_at: iso(29), last_message_at: iso(1) },
    { id: "22222222-2222-4222-8222-222222222222", domain: SITE, title: "Launch week plan", anchor_at: null, marker_id: null, created_by: USER_ID, created_at: iso(50), last_message_at: iso(20) },
  ];
}

/** Scripted rows for every table the page reads; writes are recorded and answered here. */
async function script(page: Page, threads = seedThreads()) {
  const writes: { table: string; method: string; body: unknown }[] = [];
  const messages: ThreadMessage[] = [
    { id: "m-1", thread_id: threads[0].id, author_kind: "user", author_id: "me", body: "Sales stopped at noon. @Analytica what happened?", card: null, created_at: new Date(Date.now() - 2 * HOUR).toISOString() },
    { id: "m-2", thread_id: threads[0].id, author_kind: "agent", author_id: null, body: "Here's how your site did in the 12 hours either side of this moment.", card: { from: new Date(Date.now() - 42 * HOUR).toISOString(), to: new Date(Date.now() - 18 * HOUR).toISOString() }, created_at: new Date(Date.now() - HOUR).toISOString() },
  ];
  // The signed-in user's id, from the sign-in response: "me" rows become theirs.
  let me = "me";
  await page.route("**/auth/v1/token*", async (route) => {
    const res = await route.fetch();
    me = (await res.json()).user?.id ?? me;
    for (const m of messages) if (m.author_id === "me") m.author_id = me;
    for (const t of threads) if (t.created_by === USER_ID) t.created_by = me;
    return route.fulfill({ response: res });
  });
  await page.route("**/rest/v1/websites*", (route) => json(route, [{ name: SITE }, { name: "analytica-phi.vercel.app" }]));
  await page.route("**/rest/v1/threads*", async (route) => {
    const req = route.request();
    if (req.method() === "GET") {
      const marker = new URL(req.url()).searchParams.get("marker_id")?.replace("eq.", "");
      if (!marker) return json(route, threads);
      return json(route, threads.filter((t) => t.marker_id === marker));
    }
    const body = req.postDataJSON();
    writes.push({ table: "threads", method: req.method(), body });
    if (req.method() === "POST") {
      const row = { id: "33333333-3333-4333-8333-333333333333", anchor_at: null, marker_id: null, created_by: me, created_at: new Date().toISOString(), last_message_at: new Date().toISOString(), ...body };
      threads.unshift(row);
      return json(route, row, 201);
    }
    return route.fulfill({ status: 204, body: "" });
  });
  await page.route("**/rest/v1/thread_messages*", async (route) => {
    const req = route.request();
    if (req.method() === "GET") {
      const id = new URL(req.url()).searchParams.get("thread_id")?.replace("eq.", "");
      return json(route, messages.filter((m) => m.thread_id === id));
    }
    const body = req.postDataJSON();
    writes.push({ table: "thread_messages", method: req.method(), body });
    const row = { id: `m-${messages.length + 1}`, card: null, created_at: new Date().toISOString(), ...body };
    messages.push(row);
    return json(route, row, 201);
  });
  await page.route("**/rest/v1/thread_reads*", (route) => json(route, [], 201));
  await page.route("**/rest/v1/rpc/thread_unread_counts*", (route) => json(route, [{ thread_id: threads[1].id, unread: 2 }]));
  await page.route("**/api/threads/*/agent", (route) => {
    const id = route.request().url().split("/api/threads/")[1].split("/")[0];
    // Like the real route: a follow-up question gets a card that answers it.
    const focus = agentFocus(agentQuestion(messages.filter((m) => m.thread_id === id)) ?? "");
    const card = { hours: 24, ...(focus && { focus }) };
    const row: ThreadMessage = { id: `m-${messages.length + 1}`, thread_id: id, author_kind: "agent", author_id: null, body: agentIntro(card), card, created_at: new Date().toISOString() };
    messages.push(row);
    return json(route, row, 201);
  });
  // The live card's numbers.
  const views = Array.from({ length: 7 }, (_, i) => ({ created_at: new Date(Date.now() - (i + 1) * HOUR).toISOString() }));
  await page.route("**/rest/v1/page_views*", (route) =>
    route.request().method() === "HEAD" ? route.fulfill({ status: 200, headers: count(5), body: "" }) : json(route, views)
  );
  await page.route("**/rest/v1/visits*", (route) => json(route, [{ source: "news.ycombinator.com" }, { source: "news.ycombinator.com" }, { source: null }]));
  await page.route("**/rest/v1/js_errors*", (route) => route.fulfill({ status: 200, headers: count(2), body: "" }));
  await page.route("**/rest/v1/uptime_checks*", (route) => json(route, [{ ok: true }, { ok: true }, { ok: true }, { ok: false }]));
  return writes;
}

async function signIn(page: Page) {
  await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
  await page.locator('input[type="email"]').fill(DEMO_EMAIL);
  await page.locator('input[type="password"]').fill(DEMO_PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
}

test.describe("discuss page", () => {
  test.describe.configure({ timeout: 90_000 });

  test("P1 rooms, filters and the thread with the agent's live card", async ({ page, isMobile }) => {
    await script(page);
    await signIn(page);
    await page.goto("/discuss", { waitUntil: "domcontentloaded" });
    // Phones open on the newest thread: back to the list first.
    if (isMobile) await page.getByTestId("thread-view").getByRole("button", { name: "Back to threads" }).click({ timeout: 20_000 });

    const workspace = page.getByTestId("discuss-workspace");
    await expect(workspace.getByTestId("room").first()).toContainText(SITE, { timeout: 20_000 });
    await expect(workspace.getByTestId("thread-row")).toHaveCount(2);
    await expect(workspace.getByRole("tab", { name: /Unread/ })).toContainText("2");

    await workspace.getByRole("tab", { name: /Unread/ }).click();
    await expect(workspace.getByTestId("thread-row")).toHaveCount(1);
    await expect(workspace.getByTestId("thread-row")).toContainText("Launch week plan");
    await workspace.getByRole("tab", { name: "Home" }).click();

    await workspace.getByTestId("thread-row").filter({ hasText: "Checkout outage" }).click();
    const thread = page.getByTestId("thread-view");
    await expect(thread.getByTestId("agent-badge")).toBeVisible({ timeout: 20_000 });
    await expect(thread.getByTestId("thread-started")).toContainText(/shop\.test\s*·\s*Started by You on \w+ \d+/); // started yesterday: the date shows
    await expect(thread.getByTestId("thread-started")).toContainText("about");
    await expect(thread.getByTestId("agent-badge")).toContainText("Built-in agent");
    const card = thread.getByTestId("live-card");
    await expect(card).toContainText("7"); // page views in the window
    await expect(card).toContainText("+40% vs day before");
    await expect(card).toContainText("news.ycombinator.com");
    await expect(card).toContainText("75%");
    // 2 errors and 75% uptime: both status labels are red.
    await expect(card.locator('[data-status="bad"]')).toHaveText(["check Errors tab", "had downtime"]);
    await expect(thread.locator("span", { hasText: /^@Analytica$/ })).toHaveCount(1);
    await expect(page).toHaveURL(/thread=11111111/);

    if (isMobile) {
      await expect(workspace.getByTestId("room")).toBeHidden();
      await thread.getByRole("button", { name: "Back to threads" }).click();
      await expect(workspace.getByTestId("room").first()).toBeVisible();
    }
  });

  test("P2 start a thread, ask @Analytica, get a reply with a card", async ({ page, isMobile }) => {
    const writes = await script(page);
    await signIn(page);
    await page.goto("/discuss", { waitUntil: "domcontentloaded" });
    // Phones open on the newest thread: back to the list first.
    if (isMobile) await page.getByTestId("thread-view").getByRole("button", { name: "Back to threads" }).click({ timeout: 20_000 });

    await expect(page.getByTestId("discuss-workspace")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "New thread" }).first().click();
    const dialog = page.getByRole("dialog", { name: "New thread" });
    await dialog.getByRole("button", { name: "Start thread" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Title is required.");
    await dialog.getByLabel("What's it about").fill("Why did signups drop?");
    await dialog.getByRole("button", { name: "Start thread" }).click();
    await expect(dialog).toBeHidden();
    expect(writes.find((w) => w.table === "threads")?.body).toMatchObject({ domain: SITE, title: "Why did signups drop?" });

    const thread = page.getByTestId("thread-view");
    await expect(thread.getByRole("heading", { name: "Why did signups drop?" })).toBeVisible();
    await thread.getByRole("button", { name: "Mention @Analytica" }).click();
    await expect(thread.getByRole("textbox", { name: "Message" })).toHaveValue("@Analytica ");
    await thread.getByRole("textbox", { name: "Message" }).pressSequentially("what changed?");
    await thread.getByRole("textbox", { name: "Message" }).press("Enter");

    await expect(thread.getByTestId("message").first()).toContainText("@Analytica what changed?");
    await expect(thread.getByTestId("agent-badge")).toBeVisible();
    await expect(thread.getByTestId("live-card")).toContainText("Last 24 hours");
    expect(writes.find((w) => w.table === "thread_messages")?.body).toMatchObject({ author_kind: "user", body: "@Analytica what changed?" });
  });

  test("P10 a follow-up chip asks @Analytica, whose card answers it first", async ({ page }) => {
    const writes = await script(page);
    await signIn(page);
    await page.goto("/discuss?thread=11111111-1111-4111-8111-111111111111", { waitUntil: "domcontentloaded" });
    const thread = page.getByTestId("thread-view");
    await expect(thread.getByTestId("live-card")).toContainText("news.ycombinator.com", { timeout: 20_000 });
    const chips = thread.getByTestId("follow-ups");
    await expect(chips.getByRole("button")).toHaveText(["Where did visitors come from?", "Any errors?", "Compare with the day before"]);

    await chips.getByRole("button", { name: "Where did visitors come from?" }).click();
    await expect(thread.getByTestId("live-card")).toHaveCount(2);
    expect(writes.filter((w) => w.table === "thread_messages").map((w) => w.body)).toEqual([
      expect.objectContaining({ author_kind: "user", body: "@Analytica Where did visitors come from?" }),
    ]);
    await expect(thread.getByTestId("message").filter({ hasText: "Here's where your visitors came from in the last 24 hours." })).toBeVisible();
    const answer = thread.getByTestId("live-card").last();
    await expect(answer.getByTestId("card-answer")).toHaveText("Most visits came from news.ycombinator.com (2 visits), then Direct (1 visit).");
    await expect(answer.locator("[data-answers]")).toHaveCount(1);
    await expect(answer.locator("[data-answers]")).toContainText("Top source");
    // The chips move to the newest card; the first card still has no answer line.
    await expect(thread.getByTestId("follow-ups")).toHaveCount(1);
    await expect(thread.getByTestId("live-card").first().getByTestId("card-answer")).toHaveCount(0);
  });

  test("P4 Discuss on a marker starts its thread and opens it", async ({ page }) => {
    const writes = await script(page);
    await page.route("**/rest/v1/markers*", (route) =>
      json(route, { id: "mk-9", domain: SITE, label: "Deployed v3", at: new Date(Date.now() - 5 * HOUR).toISOString() })
    );
    await signIn(page);
    await page.goto("/discuss?marker=mk-9", { waitUntil: "domcontentloaded" });
    const thread = page.getByTestId("thread-view");
    await expect(thread.getByRole("heading", { name: "Deployed v3" })).toBeVisible({ timeout: 20_000 });
    expect(writes.find((w) => w.table === "threads")?.body).toMatchObject({ domain: SITE, title: "Deployed v3", marker_id: "mk-9" });
    await expect(page).toHaveURL(/thread=33333333/);
  });

  test("P5 every screen opens the newest thread with its message box; on phones Back shows the list", async ({ page, isMobile }) => {
    await script(page);
    await signIn(page);
    await page.goto("/discuss", { waitUntil: "domcontentloaded" });
    const workspace = page.getByTestId("discuss-workspace");
    const thread = page.getByTestId("thread-view");
    await expect(thread.getByRole("heading", { name: "Checkout outage" })).toBeVisible({ timeout: 20_000 });
    await expect(thread.getByRole("textbox", { name: "Message" })).toBeVisible();
    await expect(page).toHaveURL(/thread=11111111/);
    // Phones say just "Message…", so the empty box stays one line; wider screens name the thread.
    const box = thread.getByRole("textbox", { name: "Message" });
    await expect(box).toHaveAttribute("placeholder", isMobile ? "Message…" : "Message Checkout outage");
    expect((await box.boundingBox())!.height).toBeLessThan(44);
    if (isMobile) {
      // Back shows the list, and it stays there (the newest thread doesn't open again on its own).
      await thread.getByRole("button", { name: "Back to threads" }).click();
      await expect(workspace.getByTestId("thread-row")).toHaveCount(2);
      await page.waitForTimeout(500);
      await expect(page.getByTestId("thread-view")).toHaveCount(0);
      await expect(page).not.toHaveURL(/thread=/);
    } else {
      await expect(workspace.getByTestId("thread-row").first()).toHaveAttribute("aria-current", "true");
    }
  });

  test("P8 a thread's row shows the same face as the thread it opens", async ({ page, isMobile }) => {
    test.skip(isMobile, "phones show one screen at a time: the list or the thread");
    await script(page);
    await signIn(page);
    await page.goto("/discuss", { waitUntil: "domcontentloaded" });
    const rows = page.getByTestId("thread-row");
    await expect(rows).toHaveCount(2, { timeout: 20_000 });
    for (const title of ["Checkout outage", "Launch week plan"]) {
      await rows.filter({ hasText: title }).click();
      await expect(page.getByTestId("thread-view").getByRole("heading", { name: title })).toBeVisible();
      const rowPhoto = rows.filter({ hasText: title }).getByTestId("person-avatar").locator("img");
      const headerPhoto = page.getByTestId("thread-view").locator("header").getByTestId("person-avatar").first().locator("img");
      await expect(rowPhoto).toBeVisible();
      await expect(headerPhoto).toHaveAttribute("src", (await rowPhoto.getAttribute("src")) ?? "missing");
    }
    // Each thread has its own face.
    const faces = await rows.getByTestId("person-avatar").locator("img").evaluateAll((imgs) => imgs.map((i) => i.getAttribute("src")));
    expect(new Set(faces).size).toBe(2);
  });

  test("P9 two teammates talking have different bubble colors", async ({ page }) => {
    await script(page);
    const id = seedThreads()[0].id;
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const say = (n: number, who: string): ThreadMessage => ({ id: `t-${n}`, thread_id: id, author_kind: "user", author_id: who, body: `${who} says ${n}`, card: null, created_at: at(60 - n * 10) });
    const rows = [say(1, "maya"), say(2, "lucia"), say(3, "maya"), say(4, "lucia")];
    await page.route("**/rest/v1/thread_messages*", (route) => (route.request().method() === "GET" ? json(route, rows) : route.fallback()));
    await signIn(page);
    await page.goto(`/discuss?thread=${id}`, { waitUntil: "domcontentloaded" });

    const thread = page.getByTestId("thread-view");
    await expect(thread.getByTestId("message")).toHaveCount(4, { timeout: 20_000 });
    const look = (text: string) => thread.getByTestId("message").filter({ hasText: text }).evaluate((el) => `${getComputedStyle(el).backgroundColor} ${getComputedStyle(el).backgroundImage}`);
    expect(await look("maya says 1")).toBe(await look("maya says 3")); // one person keeps one color
    expect(await look("lucia says 2")).toBe(await look("lucia says 4"));
    expect(await look("maya says 1")).not.toBe(await look("lucia says 2")); // two people, two colors
    // The first teammate's bubbles are the "Get Started" button's blue → emerald.
    expect(await look("maya says 1")).toContain("linear-gradient");
    expect(await look("maya says 1")).toMatch(/96, 165, 250.*52, 211, 153/); // blue-400 → emerald-400
    expect(await look("lucia says 2")).toBe("rgb(196, 181, 253) none"); // the second: soft violet (violet-300), unlike the first's blue-green
  });

  test("P6 reading back isn't interrupted by new messages; the arrow brings you to the latest", async ({ page }) => {
    await script(page);
    const id = seedThreads()[0].id;
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const say = (n: number, min: number): ThreadMessage => ({ id: `long-${n}`, thread_id: id, author_kind: "user", author_id: "teammate", body: `Message ${n}`, card: null, created_at: at(min) });
    const rows = Array.from({ length: 30 }, (_, i) => say(i + 1, 300 - i * 6));
    // Registered after script(), so it answers first: a long thread that a teammate keeps adding to.
    await page.route("**/rest/v1/thread_messages*", (route) => (route.request().method() === "GET" ? json(route, rows) : route.fallback()));
    await signIn(page);
    await page.goto(`/discuss?thread=${id}`, { waitUntil: "domcontentloaded" });

    const thread = page.getByTestId("thread-view");
    const viewport = thread.getByRole("region", { name: "Messages" });
    const latest = thread.getByRole("button", { name: "Scroll to latest" });
    await expect(thread.getByText("Message 30", { exact: true })).toBeInViewport({ timeout: 20_000 });

    // Reading back (a real scroll key; code-driven scrolls don't count as the reader leaving the bottom):
    // the next poll brings a new message and the view stays where the reader is.
    await viewport.focus();
    await page.keyboard.press("Home");
    await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeLessThan(50);
    rows.push(say(31, 1));
    await expect(thread.getByText("Message 31", { exact: true })).toBeAttached({ timeout: 15_000 });
    await page.waitForTimeout(500);
    expect(await viewport.evaluate((el) => el.scrollTop)).toBeLessThan(50);

    // The arrow takes the reader to the latest message, and from there new ones are followed.
    await latest.click();
    await expect(thread.getByText("Message 31", { exact: true })).toBeInViewport();
    rows.push(say(32, 0));
    await expect(thread.getByText("Message 32", { exact: true })).toBeInViewport({ timeout: 15_000 });
  });

  test("P3 the demo account can post on the demo site but not delete its threads", async ({ page }) => {
    const threads = seedThreads().map((t) => ({ ...t, domain: "analytica-phi.vercel.app" }));
    const writes = await script(page, threads);
    await signIn(page); // the demo account
    await page.goto(`/discuss?thread=${threads[1].id}`, { waitUntil: "domcontentloaded" });
    const thread = page.getByTestId("thread-view");
    const box = thread.getByRole("textbox", { name: "Message" });
    await expect(box).toBeEnabled({ timeout: 20_000 });
    await box.fill("Hello from the demo");
    await box.press("Enter");
    await expect.poll(() => writes.find((w) => w.table === "thread_messages")?.body).toMatchObject({ body: "Hello from the demo" });
    await expect(thread.getByRole("button", { name: "Thread options" })).toHaveCount(0);
  });

  test("P7 hovering a photo in the thread header says who it is", async ({ page, isMobile }) => {
    test.skip(isMobile, "the people in the header show on wide screens only");
    await script(page);
    await signIn(page);
    await page.goto("/discuss?thread=11111111-1111-4111-8111-111111111111", { waitUntil: "domcontentloaded" });
    const people = page.getByTestId("thread-people");
    await expect(people).toContainText("1 person + agent", { timeout: 20_000 });
    await people.getByRole("button", { name: "You, started this thread" }).hover();
    await expect(page.getByRole("tooltip")).toContainText("Started this thread");
  });

  test("P11 on a phone the thread header shows the faces; a tap says who it is, until another tap there or elsewhere", async ({ page, isMobile }) => {
    test.skip(!isMobile, "needs a touch screen");
    await script(page);
    await signIn(page);
    await page.goto("/discuss?thread=11111111-1111-4111-8111-111111111111", { waitUntil: "domcontentloaded" });
    const faces = page.getByTestId("thread-faces");
    const you = faces.getByRole("button", { name: "You, started this thread" });
    const agent = faces.getByRole("button", { name: "Analytica, built-in agent" });
    const label = page.getByRole("tooltip");
    await expect(agent).toBeVisible({ timeout: 20_000 });

    await you.tap();
    await expect(label).toContainText("Started this thread");
    await agent.tap();
    await expect(label).toContainText("Built-in agent");
    await agent.tap();
    await expect(label).toHaveCount(0);

    await you.tap();
    await expect(label).toBeVisible();
    await page.getByTestId("thread-view").getByTestId("message").first().tap();
    await expect(label).toHaveCount(0);
  });

  test("P12 on a phone three people and the agent all show, and each can be tapped", async ({ page, isMobile }) => {
    test.skip(!isMobile, "needs a touch screen");
    await script(page);
    const id = seedThreads()[0].id;
    const say = (n: number, who: string | null): ThreadMessage => ({ id: `q-${n}`, thread_id: id, author_kind: who ? "user" : "agent", author_id: who, body: `Message ${n}`, card: null, created_at: new Date(Date.now() - (60 - n) * 60_000).toISOString() });
    const rows = [say(1, "maya"), say(2, "lucia"), say(3, null)];
    await page.route("**/rest/v1/thread_messages*", (route) => (route.request().method() === "GET" ? json(route, rows) : route.fallback()));
    await signIn(page);
    await page.goto(`/discuss?thread=${id}`, { waitUntil: "domcontentloaded" });
    const faces = page.getByTestId("thread-faces").getByRole("button");
    await expect(faces).toHaveCount(4, { timeout: 20_000 });
    for (const [i, role] of ["Started this thread", "Replied", "Replied", "Built-in agent"].entries()) {
      // The left edge: the next face covers the right side.
      await faces.nth(i).tap({ position: { x: 8, y: 16 } });
      await expect(page.getByRole("tooltip")).toContainText(role);
      await expect(faces.nth(i)).toHaveAttribute("aria-describedby", /.+/);
    }
  });
});
