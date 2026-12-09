import { test, expect } from "@playwright/test";
import { pathPages, pathSteps, shownStep, visitPaths } from "@/lib/paths-report";
import type { PageView } from "@/types";

// Pure tests: no browser, no server.

const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 12, minutes)).toISOString();
let n = 0;
const view = (session: string | null, page: string, minute: number): PageView => ({
  id: String(++n),
  domain: "site.test",
  page: `https://site.test/${page}`,
  created_at: at(minute),
  client_session_id: session,
});

// A: / → pricing → pricing → signup. B: / → blog. C: pricing → /. D: / → pricing → docs.
const pageViews = [
  view("A", "pricing", 2),
  view("A", "", 1),
  view("A", "pricing", 3),
  view("A", "signup", 4),
  view("B", "", 1),
  view("B", "blog", 2),
  view("C", "pricing", 1),
  view("C", "", 2),
  view("D", "", 1),
  view("D", "pricing", 2),
  view("D", "docs", 3),
];

test.describe("Page paths", () => {
  test("visit paths are in time order, repeats skipped on request", () => {
    const skip = visitPaths(pageViews, true);
    expect(skip).toContainEqual(["/", "/pricing", "/signup"]);
    const keep = visitPaths(pageViews, false);
    expect(keep).toContainEqual(["/", "/pricing", "/pricing", "/signup"]);
  });

  test("from a start page, step 1 counts where visits went next", () => {
    const steps = pathSteps(visitPaths(pageViews, true), "/", "start", []);
    expect(steps[0].nodes).toEqual([{ key: "/", count: 4 }]);
    expect(steps[1].nodes).toEqual([
      { key: "/pricing", count: 2 },
      { key: "/blog", count: 1 },
    ]);
    expect(steps).toHaveLength(2); // nothing opened yet
  });

  test("opening a page adds the step after it, counting only visits through it", () => {
    const steps = pathSteps(visitPaths(pageViews, true), "/", "start", ["/pricing"]);
    expect(steps[2].from).toBe("/pricing");
    expect(steps[2].nodes).toEqual([
      { key: "/docs", count: 1 },
      { key: "/signup", count: 1 },
    ]);
  });

  test("an end page walks backwards from the visit's last view of it", () => {
    const steps = pathSteps(visitPaths(pageViews, true), "/pricing", "end", []);
    expect(steps[0].nodes).toEqual([{ key: "/pricing", count: 3 }]);
    expect(steps[1].nodes).toEqual([{ key: "/", count: 2 }]);
  });

  test("without skipping repeats a page can follow itself", () => {
    const steps = pathSteps(visitPaths(pageViews, false), "/pricing", "start", []);
    expect(steps[1].nodes).toContainEqual({ key: "/pricing", count: 1 });
  });

  test("a step shows its top pages and gathers the rest as +N more", () => {
    const step = { from: "/", nodes: ["/a", "/b", "/c", "/d", "/e", "/f", "/g"].map((key, i) => ({ key, count: 10 - i })) };
    const view = shownStep(step, 5);
    expect(view.nodes.map((x) => x.key)).toEqual(["/a", "/b", "/c", "/d", "/e"]);
    expect(view.more).toEqual({ pages: 2, count: 5 + 4 });
    expect(shownStep(step, 9).more).toBeNull();
  });

  test("the page picker lists the most viewed page first", () => {
    expect(pathPages(pageViews).slice(0, 2)).toEqual(["/", "/pricing"]);
  });
});
