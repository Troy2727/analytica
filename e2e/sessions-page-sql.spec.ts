import { test, expect } from "@playwright/test";
import { demoApi, rows, type Api } from "./demo-api";
import type { SessionsPageData } from "@/lib/queries";
import { matchPage, sessionSummaries, type SessionRows, withoutSession } from "@/lib/sessions";
import type { Engagement, JsError, LinkEvent, PageView, Visit, WebVital } from "@/types";

// sessions_page (migration 045) must pick the Sessions tab's pages exactly as
// sessionSummaries, matchPage and withoutSession do over the period's rows (the
// tab's path before that migration), and the rows of one page's sessions alone
// must give those sessions the same summaries. They read the demo site as the
// demo account, so they run against a database that has the function (the
// local one in e2e-local.yml).

const DOMAIN = "analytica-phi.vercel.app";
const HOUR = 3_600_000;
const SAMPLE = 50;

async function pageSql(api: Api, from: Date, to: Date, query: string, limit: number, offset: number) {
  const res = await fetch(`${api.rest}/rpc/sessions_page`, {
    method: "POST",
    headers: api.headers,
    body: JSON.stringify({ p_domain: DOMAIN, p_from: from.toISOString(), p_to: to.toISOString(), p_query: query, p_limit: limit, p_offset: offset }),
  });
  return { status: res.status, body: (await res.json()) as SessionsPageData };
}

/** The tab's six tables over [from, to), optionally only for `ids` (as getSiteRows reads them). */
async function sessionRows(api: Api, from: Date, to: Date, ids?: string[]): Promise<SessionRows> {
  const range = `created_at=gte.${encodeURIComponent(from.toISOString())}&created_at=lt.${encodeURIComponent(to.toISOString())}`;
  const only = ids ? `&client_session_id=in.(${ids.map((id) => encodeURIComponent(`"${id}"`)).join(",")})` : "";
  const read = <T,>(table: string, filter: string, order: string) => rows<T>(api, table, `select=*&${filter}&${range}${only}&order=${order}`);
  const [pageViews, visits, engagement, linkEvents, webVitals, jsErrors] = await Promise.all([
    read<PageView>("page_views", `domain=eq.${DOMAIN}`, "id"),
    read<Visit>("visits", `website_id=eq.${DOMAIN}`, "session_id"),
    read<Engagement>("page_engagement", `domain=eq.${DOMAIN}`, "id"),
    read<LinkEvent>("link_events", `domain=eq.${DOMAIN}`, "created_at.desc,id"),
    read<WebVital>("web_vitals", `domain=eq.${DOMAIN}`, "id"),
    read<JsError>("js_errors", `domain=eq.${DOMAIN}`, "created_at.desc,id"),
  ]);
  return { pageViews, visits, engagement, linkEvents, webVitals, jsErrors };
}

test.describe("sessions_page matches the Sessions tab's own list", () => {
  test.skip(({ isMobile }) => isMobile, "Same data on every viewport");
  test.describe.configure({ timeout: 180_000 });

  // Ends two hours ago, so the example-traffic job (every 5 minutes) can't add rows mid-test.
  const asOf = Math.floor(Date.now() / HOUR) * HOUR - 2 * HOUR;

  for (const c of [
    { timeframe: "last 30 days", hours: 30 * 24 },
    { timeframe: "last 1 day", hours: 24 },
  ]) {
    test(c.timeframe, async ({ page }) => {
      const api = await demoApi(page);
      const to = new Date(asOf);
      const from = new Date(asOf - c.hours * HOUR);
      const probe = await pageSql(api, from, to, "", 1, 0);
      test.skip(probe.status === 404, "this database has no sessions_page (migration 045)");

      const all = await sessionRows(api, from, to);
      const summaries = sessionSummaries(all);
      expect(summaries.length).toBeGreaterThan(0);

      // A piece of a visited path in other case, a query nothing matches, and none.
      const visited = summaries.flatMap((s) => s.paths).find((p) => p.length > 4)!;
      for (const query of ["", visited.slice(1, 4).toUpperCase(), "zz-no-such-page"]) {
        const matching = matchPage(summaries, query);
        const whole = await pageSql(api, from, to, query, 1_000_000, 0);
        expect(whole.status).toBe(200);
        expect(whole.body.total, query).toBe(summaries.length);
        expect(whole.body.matching, query).toBe(matching.length);
        expect(whole.body.without, query).toBe(withoutSession(all.pageViews));
        expect(whole.body.ids, query).toEqual(matching.map((s) => s.id));
      }

      // One page's sessions, read on their own, get the summaries the whole period gives them.
      const offset = summaries.length > 2 * SAMPLE ? SAMPLE : 0;
      const second = await pageSql(api, from, to, "", SAMPLE, offset);
      expect(second.body.ids).toEqual(summaries.slice(offset, offset + SAMPLE).map((s) => s.id));
      const own = sessionSummaries(await sessionRows(api, from, to, second.body.ids));
      expect(own).toEqual(summaries.slice(offset, offset + SAMPLE));
    });
  }
});

test("the Sessions tab reads a page of sessions, not the period's rows", async ({ page, isMobile }) => {
  test.skip(isMobile, "Same requests on every viewport");
  test.describe.configure({ timeout: 90_000 });
  const api = await demoApi(page);
  const now = new Date();
  const probe = await pageSql(api, new Date(now.getTime() - 24 * HOUR), now, "", 1, 0);
  test.skip(probe.status === 404, "this database has no sessions_page (migration 045)");

  const viewReads: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && r.url().includes("/rest/v1/page_views?")) viewReads.push(r.url());
  });
  await page.goto(`/site/${DOMAIN}`);
  await expect(page.getByText("Top Pages")).toBeVisible({ timeout: 30_000 });
  const call = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/sessions_page"));
  await page.getByRole("tab", { name: "Sessions", exact: true }).click();
  await call;
  await expect(page.getByTestId("session-count")).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  expect(viewReads.length).toBeGreaterThan(0);
  for (const url of viewReads) expect(url).toContain("client_session_id=in.");
});
