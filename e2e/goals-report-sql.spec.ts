import { test, expect } from "@playwright/test";
import { demoApi, rows, type Api } from "./demo-api";
import { buildSessions, pathOf } from "@/lib/analytics";
import { funnelFromReached, funnelStats, goalFromCounts, goalStats, likePattern, sessionPaths } from "@/lib/goals";
import type { GoalsData } from "@/lib/queries";
import type { PageView } from "@/types";

// goals_report (migration 043) must give the Goals tab exactly what goalStats and
// funnelStats give over the raw page views (the tab's path before that
// migration). It reads the demo site as the demo account, so it runs against a
// database that has the function (the local one in e2e-local.yml).

const DOMAIN = "analytica-phi.vercel.app";
const HOUR = 3_600_000;

async function goalsSql(api: Api, from: Date, to: Date, goals: string[], funnel: string[]) {
  const res = await fetch(`${api.rest}/rpc/goals_report`, {
    method: "POST",
    headers: api.headers,
    body: JSON.stringify({
      p_domain: DOMAIN,
      p_from: from.toISOString(),
      p_to: to.toISOString(),
      p_goals: goals.map(likePattern),
      p_funnel: funnel.map(likePattern),
    }),
  });
  return { status: res.status, body: (await res.json()) as GoalsData };
}

test.describe("goals_report matches the Goals tab's own numbers", () => {
  test.skip(({ isMobile }) => isMobile, "Same data on every viewport");
  test.describe.configure({ timeout: 180_000 });

  // Ends two hours ago, so the example-traffic job (every 5 minutes) can't add rows mid-test.
  const asOf = Math.floor(Date.now() / HOUR) * HOUR - 2 * HOUR;

  for (const c of [
    { name: "30 days", hours: 30 * 24 },
    { name: "1 day", hours: 24 },
  ]) {
    test(c.name, async ({ page }) => {
      const api = await demoApi(page);
      const to = new Date(asOf);
      const from = new Date(asOf - c.hours * HOUR);
      const range = `created_at=gte.${encodeURIComponent(from.toISOString())}&created_at=lt.${encodeURIComponent(to.toISOString())}`;
      const pageViews = await rows<PageView>(api, "page_views", `select=*&domain=eq.${DOMAIN}&${range}&order=id`);
      const sessions = sessionPaths(buildSessions(pageViews));
      expect(sessions.length).toBeGreaterThan(0);

      // A page exactly, wildcards, and a page nobody visited.
      const goals = [`/${pathOf(pageViews[0].page)}`, "/*a*", "/*", "/no-such-page-zz"];
      // The longest session's pages in order, so some sessions get far; and one
      // page repeated, which a single view can't pass twice.
      const longest = buildSessions(pageViews).sort((a, b) => b.length - a.length)[0];
      const funnels = [longest.slice(0, 4).map((v) => `/${pathOf(v.page)}`), ["/*", "/*", "/*"], []];

      for (const funnel of funnels) {
        const { status, body: sql } = await goalsSql(api, from, to, goals, funnel);
        test.skip(status === 404, "this database has no goals_report (migration 043)");
        expect(status, JSON.stringify(sql)).toBe(200);

        expect(sql.sessions).toBe(sessions.length);
        expect(sql.goals.map((g) => goalFromCounts(g.uniques, g.total, sql.sessions))).toEqual(goals.map((goal) => goalStats(sessions, goal)));
        expect(sql.funnel).toHaveLength(funnel.length);
        if (funnel.length) {
          expect(funnelFromReached(funnel, sql.funnel, sql.sessions)).toEqual(funnelStats(sessions, funnel));
          expect(sql.funnel[0], "some sessions enter the funnel").toBeGreaterThan(0);
        }
      }
    });
  }
});

test("the Goals tab asks goals_report and reads no page views", async ({ page, isMobile }) => {
  test.skip(isMobile, "Same requests on every viewport");
  const api = await demoApi(page);
  const now = new Date();
  const probe = await goalsSql(api, new Date(now.getTime() - 24 * HOUR), now, [], []);
  test.skip(probe.status === 404, "this database has no goals_report (migration 043)");

  const rowReads: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && r.url().includes("/rest/v1/page_views?")) rowReads.push(r.url());
  });
  await page.goto(`/site/${DOMAIN}`);
  await expect(page.getByText("Top Pages")).toBeVisible({ timeout: 30_000 });
  const call = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/goals_report"));
  await page.getByRole("tab", { name: "Goals", exact: true }).click();
  await call;
  await expect(page.getByText("Goal conversions")).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  expect(rowReads).toEqual([]);
});
