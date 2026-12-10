import { test, expect } from "@playwright/test";
import { applyFilters, filterValueLabel } from "@/lib/filters";
import { allPagesReport, entriesAndExits, entryPagesReport, exitPagesReport, unlinkedViews } from "@/lib/pages-report";
import { languageName, parseLanguage, parseScreenSize, screenLabel } from "@/lib/screen-language";
import type { Engagement, PageView } from "@/types";

// Pure tests: no browser, no server.

const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 12, minutes)).toISOString();
let n = 0;
const view = (session: string | null, page: string, minute: number, extra: Partial<PageView> = {}): PageView => ({
  id: String(++n),
  domain: "site.test",
  page: `https://site.test/${page}`,
  created_at: at(minute),
  client_session_id: session,
  ...extra,
});
const engaged = (session: string, page: string, ms: number): Engagement => ({
  id: `${session}-${page}`,
  domain: "site.test",
  page: `https://site.test/${page}`,
  client_session_id: session,
  engaged_ms: ms,
  created_at: at(0),
});

// A: / → pricing → signup (rows out of order). B: / only. C: pricing → /. D: no session id.
const pageViews = [
  view("A", "pricing", 2),
  view("A", "signup", 3),
  view("A", "", 1),
  view("B", "", 5),
  view("C", "pricing", 7),
  view("C", "", 8),
  view(null, "pricing", 9),
];
const engagement = [engaged("A", "", 4000), engaged("A", "pricing", 20000), engaged("B", "", 2000), engaged("C", "pricing", 6000)];

test("entry and exit pages follow each visit's views in time order", () => {
  const { entries, exits } = entriesAndExits(pageViews);
  expect(entries.map((v) => `${v.client_session_id}:${v.page.slice(18)}`).sort()).toEqual(["A:", "B:", "C:pricing"]);
  expect(exits.map((v) => `${v.client_session_id}:${v.page.slice(18)}`).sort()).toEqual(["A:signup", "B:", "C:"]);
  expect(unlinkedViews(pageViews)).toBe(1);
});

test("all pages: views, visits, time on page, entries, exits and exit rate", () => {
  const { rows, total } = allPagesReport(pageViews, engagement);
  expect(rows.map((r) => r.key)).toEqual(["/", "/pricing", "/signup"]);
  const home = rows[0];
  expect(home).toMatchObject({ views: 3, visits: 3, entries: 2, exits: 2 });
  expect(home.exitRate).toBeCloseTo((2 / 3) * 100);
  expect(home.avgTimeS).toBeCloseTo(2); // 6 s over 3 views
  const pricing = rows[1];
  expect(pricing).toMatchObject({ views: 3, visits: 2, entries: 1, exits: 0, exitRate: 0 }); // the unlinked view counts as a view only
  expect(pricing.avgTimeS).toBeCloseTo(26 / 3);
  expect(total).toMatchObject({ views: 7, visits: 3, entries: 3, exits: 3 });
});

test("entry pages group visits by their first page, with engagement and goals", () => {
  const { rows, total } = entryPagesReport(pageViews, engagement, [], ["/signup"]);
  expect(rows.map((r) => [r.key, r.visits])).toEqual([
    ["/", 2],
    ["/pricing", 1],
  ]);
  expect(rows[0]).toMatchObject({ engaged: 1, goalVisits: 1, viewsPerVisit: 2 }); // A: 3 pages + goal; B: 1 page, 2 s
  expect(total.visits).toBe(3);
});

test("exit pages list only pages a visit ended on, most exits first", () => {
  const { rows } = exitPagesReport(pageViews);
  expect(rows.map((r) => [r.key, r.exits, r.views])).toEqual([
    ["/", 2, 3],
    ["/signup", 1, 1],
  ]);
});

test("screen sizes and languages are checked and named", () => {
  expect(parseScreenSize("1920x1080")).toBe("1920x1080");
  for (const bad of ["1920×1080", "x", "1x1", "123456x1", 1920, null, "<b>"]) expect(parseScreenSize(bad)).toBeNull();
  expect(parseLanguage("en-us")).toBe("en-US");
  expect(parseLanguage("zh-Hant-TW")).toBe("zh-Hant-TW");
  for (const bad of ["english", "e", "en_US", "a".repeat(40), 5, "<script>"]) expect(parseLanguage(bad)).toBeNull();
  expect(screenLabel("1920x1080")).toBe("1920 × 1080");
  expect(screenLabel("Unknown")).toBe("Unknown");
  expect(languageName("en-US")).toBe("English (United States)");
  expect(languageName("Unknown")).toBe("Unknown");
});

test("screen size and language filters keep the matching visits", () => {
  const rows = [view("A", "", 1, { screen_size: "390x844", language: "es-MX" }), view("A", "x", 2), view("B", "", 3, { screen_size: "1920x1080", language: "en-US" })];
  expect(applyFilters(rows, [], [{ dimension: "screen", value: "390x844" }]).pageViews.map((v) => v.client_session_id)).toEqual(["A", "A"]);
  expect(applyFilters(rows, [], [{ dimension: "language", value: "en-US" }]).pageViews.map((v) => v.client_session_id)).toEqual(["B"]);
  expect(filterValueLabel({ dimension: "screen", value: "390x844" })).toBe("390 × 844");
  expect(filterValueLabel({ dimension: "language", value: "es-MX" })).toBe("Spanish (Mexico)");
});
