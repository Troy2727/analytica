import { expect, type Page } from "@playwright/test";

// The database as the demo account sees it, for tests that compare a database
// function with the dashboard's own math on the same rows.

export interface Api {
  rest: string;
  headers: Record<string, string>;
}

/** Signs in as the demo account and takes the database address and keys from the app's own requests. */
export async function demoApi(page: Page): Promise<Api> {
  await page.route(/\/api\/track|tracking-script|_vercel\/insights/, (route) => route.abort());
  const rest = page.waitForRequest((r) => r.url().includes("/rest/v1/") && !!r.headers()["apikey"]);
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill("demo@example.com");
  await page.locator('input[type="password"]').fill("AnalyticaDemo2026!");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
  const request = await rest;
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.endsWith("-auth-token"))!;
    return JSON.parse(localStorage.getItem(key)!).access_token as string;
  });
  return {
    rest: request.url().split("/rest/v1/")[0] + "/rest/v1",
    headers: { apikey: request.headers()["apikey"], authorization: `Bearer ${token}`, "content-type": "application/json" },
  };
}

/** Every row of a table read, 1000 at a time, in the order the dashboard reads them. */
export async function rows<T>(api: Api, table: string, query: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${api.rest}/${table}?${query}`, { headers: { ...api.headers, range: `${from}-${from + 999}` } });
    expect(res.ok, await res.clone().text()).toBe(true);
    const page = (await res.json()) as T[];
    out.push(...page);
    if (page.length < 1000) return out;
  }
}
