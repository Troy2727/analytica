import { test, expect } from "@playwright/test";
import { buildSessions } from "@/lib/analytics";
import { THRESHOLDS } from "@/lib/alerts";
import { sessionPaths } from "@/lib/goals";
import { detectTrafficSpike, goalConversions, SIGNAL_WINDOW_MS, type GoalRow } from "@/lib/webhook-signals";
import { AVAILABLE_EVENT_TYPES } from "@/lib/webhooks";
import type { PageView } from "@/types";

// Pure functions only: no page, no database, no network. The two detectors here
// are the only server-side detection the webhook events did not already have.

// --- traffic_spike ---

test("a spike needs enough views in the earlier window to compare against", () => {
  // 150 views against 40 is nearly 4x, but 40 is under the floor of 50, so a
  // site going from almost nothing to a little is not a spike.
  expect(THRESHOLDS.traffic.minPrevious).toBe(50);
  expect(detectTrafficSpike(150, 40).fire).toBe(false);
  expect(detectTrafficSpike(1_000, 49).fire).toBe(false);
});

test("a spike fires at exactly the factor and not just below it", () => {
  expect(THRESHOLDS.traffic.spikeFactor).toBe(3);

  const atThreshold = detectTrafficSpike(150, 50);
  expect(atThreshold.fire).toBe(true);
  expect(atThreshold.factor).toBe(3);

  expect(detectTrafficSpike(149, 50).fire).toBe(false);
  expect(detectTrafficSpike(600, 50).fire).toBe(true);
});

test("the factor is reported to one decimal", () => {
  expect(detectTrafficSpike(175, 50).factor).toBe(3.5);
  expect(detectTrafficSpike(260, 50).factor).toBe(5.2);
  // 333/100 is 3.33, which must not be reported as 3.33.
  expect(detectTrafficSpike(333, 100).factor).toBe(3.3);
});

test("no previous views cannot divide by zero or fire", () => {
  const none = detectTrafficSpike(500, 0);
  expect(none.fire).toBe(false);
  expect(Number.isFinite(none.factor)).toBe(true);
  expect(none.factor).toBe(0);
});

test("a drop is never a spike", () => {
  expect(detectTrafficSpike(10, 500).fire).toBe(false);
  expect(detectTrafficSpike(0, 500).fire).toBe(false);
});

// --- goal_completed ---

const view = (sessionId: string | null, page: string, minute: number): PageView =>
  ({
    page,
    client_session_id: sessionId,
    created_at: `2026-12-01T00:${String(minute).padStart(2, "0")}:00.000Z`,
  }) as PageView;

const pathsOf = (views: PageView[]) => sessionPaths(buildSessions(views));

const GOAL: GoalRow = { id: "g1", name: "Signup", pattern: "/signup" };

test("a conversion is a session, not a page view", () => {
  // One session hitting /signup three times is one conversion, not three.
  const paths = pathsOf([
    view("session-aaaaaaaaaaaaaaaa", "https://example.com/signup", 1),
    view("session-aaaaaaaaaaaaaaaa", "https://example.com/signup", 2),
    view("session-aaaaaaaaaaaaaaaa", "https://example.com/signup", 3),
  ]);
  expect(goalConversions(paths, [GOAL])).toEqual([{ goal: GOAL, conversions: 1 }]);
});

test("each converting session counts once", () => {
  const paths = pathsOf([
    view("session-aaaaaaaaaaaaaaaa", "https://example.com/signup", 1),
    view("session-bbbbbbbbbbbbbbbb", "https://example.com/signup", 2),
    view("session-cccccccccccccccc", "https://example.com/pricing", 3),
  ]);
  expect(goalConversions(paths, [GOAL])).toEqual([{ goal: GOAL, conversions: 2 }]);
});

test("a goal with no conversions produces no event", () => {
  const paths = pathsOf([view("session-aaaaaaaaaaaaaaaa", "https://example.com/pricing", 1)]);
  expect(goalConversions(paths, [GOAL])).toEqual([]);
  expect(goalConversions([], [GOAL])).toEqual([]);
});

test("only the goals that converted are returned, one entry each", () => {
  const goals: GoalRow[] = [
    GOAL,
    { id: "g2", name: "Pricing", pattern: "/pricing" },
    { id: "g3", name: "Checkout", pattern: "/checkout/*" },
  ];
  const paths = pathsOf([
    view("session-aaaaaaaaaaaaaaaa", "https://example.com/signup", 1),
    view("session-aaaaaaaaaaaaaaaa", "https://example.com/checkout/step-2", 2),
    view("session-bbbbbbbbbbbbbbbb", "https://example.com/checkout/done", 3),
  ]);
  const result = goalConversions(paths, goals);
  expect(result.map((entry) => [entry.goal.id, entry.conversions])).toEqual([
    ["g1", 1],
    ["g3", 2],
  ]);
});

test("page views with no session id never convert a goal", () => {
  // buildSessions drops them, so a goal can't be converted by an anonymous row.
  const paths = pathsOf([view(null, "https://example.com/signup", 1)]);
  expect(paths).toEqual([]);
  expect(goalConversions(paths, [GOAL])).toEqual([]);
});

test("goal matching ignores the query string and the host", () => {
  const paths = pathsOf([view("session-aaaaaaaaaaaaaaaa", "https://example.com/signup?utm_source=x#top", 1)]);
  expect(goalConversions(paths, [GOAL])).toEqual([{ goal: GOAL, conversions: 1 }]);
});

// --- windows and subscriptions ---

test("the dedupe window is stable inside one evaluation window and moves between them", () => {
  const windowOf = (now: number) => Math.floor(now / SIGNAL_WINDOW_MS);
  const base = Date.parse("2026-12-01T00:00:00.000Z");

  // Every tick inside the same 15 minutes keys the same, so a tick that runs
  // twice cannot produce two events for one goal.
  expect(windowOf(base)).toBe(windowOf(base + 60_000));
  expect(windowOf(base)).toBe(windowOf(base + SIGNAL_WINDOW_MS - 1));
  expect(windowOf(base)).not.toBe(windowOf(base + SIGNAL_WINDOW_MS));
  expect(SIGNAL_WINDOW_MS).toBe(15 * 60_000);
});

test("both new types are now offered to owners", () => {
  // They were deliberately withheld while nothing detected them; a switch that
  // never fires is the thing this guards against.
  expect(AVAILABLE_EVENT_TYPES).toContain("traffic_spike");
  expect(AVAILABLE_EVENT_TYPES).toContain("goal_completed");
  expect(AVAILABLE_EVENT_TYPES).toHaveLength(6);
});
