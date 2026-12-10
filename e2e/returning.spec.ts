import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { cameBack, dayRange, newVsReturning, stillComingBack, timeByCohort, type VisitorVisit } from "@/lib/returning";

// Pure tests: no browser, no server. Days are in UTC unless a test says otherwise.

const TZ = "UTC";
const visit = (visitor: string | null, day: string, hour = 12, session = `${visitor}-${day}-${hour}`): VisitorVisit => ({
  visitor_id: visitor,
  client_session_id: session,
  created_at: `${day}T${String(hour).padStart(2, "0")}:00:00Z`,
});

const days = dayRange("2026-03-01", "2026-03-10");

test.describe("Returning visitors", () => {
  test("a visitor is new on their first day and returning after", () => {
    const visits = [visit("a", "2026-03-01"), visit("a", "2026-03-01", 15), visit("a", "2026-03-02"), visit("b", "2026-03-02"), visit(null, "2026-03-02")];
    const r = newVsReturning(visits, new Map(), TZ, days);
    expect(r.days[0]).toEqual({ day: "2026-03-01", new: 1, returning: 0 }); // two visits, one visitor
    expect(r.days[1]).toEqual({ day: "2026-03-02", new: 1, returning: 1 });
    expect(r.newVisitors).toBe(2);
    expect(r.returningVisitors).toBe(1);
  });

  test("a first visit before the period makes a visitor returning", () => {
    const r = newVsReturning([visit("a", "2026-03-03")], new Map([["a", "2026-02-10T09:00:00Z"]]), TZ, days);
    expect(r.newVisitors).toBe(0);
    expect(r.returningVisitors).toBe(1);
  });

  test("days follow the site's timezone", () => {
    // 03:00 UTC on Mar 2 is still Mar 1 in New York
    const r = newVsReturning([visit("a", "2026-03-02", 3)], new Map(), "America/New_York", days);
    expect(r.days[0].new).toBe(1);
  });

  test("came back: share of a day's new visitors back the next day and a week later", () => {
    const visits = [
      visit("a", "2026-03-01"),
      visit("b", "2026-03-01"),
      visit("c", "2026-03-01"),
      visit("d", "2026-03-01"),
      visit("a", "2026-03-02"),
      visit("b", "2026-03-08"),
      visit("c", "2026-03-08"),
    ];
    const back = cameBack(visits, new Map(), TZ, days, "2026-03-20");
    expect(back[0]).toEqual({ day: "2026-03-01", visitors: 4, day1: 25, day7: 50 });
    expect(back[1].day1).toBeNull(); // nobody first visited on Mar 2
  });

  test("came back is empty until that day is over", () => {
    const back = cameBack([visit("a", "2026-03-09")], new Map(), TZ, days, "2026-03-10");
    expect(back[8]).toEqual({ day: "2026-03-09", visitors: 1, day1: null, day7: null });
  });

  test("time on site averages the engaged time of returning visitors", () => {
    const visits = [visit("a", "2026-03-01", 12, "s1"), visit("b", "2026-03-01", 12, "s2"), visit("a", "2026-03-02", 12, "s3"), visit("b", "2026-03-02", 12, "s4")];
    const engagement = [
      { client_session_id: "s3", engaged_ms: 30_000, created_at: "2026-03-02T12:01:00Z" },
      { client_session_id: "s3", engaged_ms: 30_000, created_at: "2026-03-02T12:02:00Z" },
      { client_session_id: "s4", engaged_ms: 120_000, created_at: "2026-03-02T12:01:00Z" },
    ];
    const time = timeByCohort(visits, engagement, new Map(), TZ, days, "2026-03-20");
    expect(time[0].day1).toBe(90); // (60 s + 120 s) / 2
    expect(time[0].day7).toBeNull();
  });

  test("still coming back starts at 100% and only counts visitors old enough", () => {
    const visits = [visit("a", "2026-03-01"), visit("b", "2026-03-01"), visit("a", "2026-03-02"), visit("c", "2026-03-09")];
    const curve = stillComingBack(visits, new Map(), TZ, "2026-03-10", 42);
    expect(curve[0].active).toBe(100);
    expect(curve[1].active).toBeCloseTo((1 / 3) * 100); // a back; b not; c first visited Mar 9, one day before today
    expect(curve[2].active).toBe(0); // a and b only: neither on Mar 3
    expect(curve[10].active).toBeNull(); // the earliest first visit (Mar 1) is only 9 days before today
  });
});

// --- The tracking script's visitor id, in a real browser ---

const SCRIPT = readFileSync(path.join(__dirname, "../public/tracking-script.js"), "utf8");
const ENDPOINT = "https://analytica-phi.vercel.app/api/track";

/** Opens a page with the script; returns the session_start it sent and the stored visitor id. */
async function sessionStart(page: Page, attributes = "") {
  const sent: Record<string, unknown>[] = [];
  await page.route(ENDPOINT, async (route) => {
    sent.push(JSON.parse(route.request().postData() ?? "{}"));
    await route.fulfill({ status: 201, body: "{}", headers: { "access-control-allow-origin": "*" } });
  });
  const html = `<html><body><script defer data-domain="site.test" ${attributes} src="https://site.test/t.js"></script></body></html>`;
  await page.route("https://site.test/**", (route) =>
    route.request().url().endsWith("/t.js")
      ? route.fulfill({ contentType: "application/javascript", body: SCRIPT })
      : route.fulfill({ contentType: "text/html", body: html })
  );
  await page.goto("https://site.test/page");
  await expect.poll(() => sent.filter((s) => s.event === "session_start").length).toBe(1);
  const stored = await page.evaluate(() => localStorage.getItem("analytica_visitor"));
  return { start: sent.find((s) => s.event === "session_start")!, stored };
}

test.describe("tracking script: visitor id", () => {
  test.skip(({ isMobile }) => isMobile, "Same script on every viewport");

  test("by default a random visitor id is kept and sent with session_start", async ({ page }) => {
    const { start, stored } = await sessionStart(page);
    expect(stored).toMatch(/^visitor-[0-9a-f]+$/);
    expect(start.visitorId).toBe(stored);
  });

  test('data-returning="false" keeps no id, sends none, and deletes one saved earlier', async ({ page }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem("analytica_visitor", "visitor-old");
        localStorage.setItem("analytica_visitor_since", String(Date.now()));
        sessionStorage.setItem("seeded", "1");
      }
    });
    const { start, stored } = await sessionStart(page, 'data-returning="false"');
    expect(start.visitorId).toBeUndefined();
    expect(stored).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("analytica_visitor_since"))).toBeNull();
  });
});
