// Page paths (Pages tab → Show: Paths), as in Google Analytics' path
// exploration: pick a start page (or an end page), and each step shows the
// pages visits went to next (or came from). Every step lists its top pages and
// gathers the rest into "+N more"; opening a page shows the step after it.

import { pageKey, viewsByVisit } from "@/lib/pages-report";
import type { PageView } from "@/types";

export type PathDirection = "start" | "end";

/** Pages a step shows before "+N more", and how many more each click on it adds. */
export const FIRST_SHOWN = 5;
export const MORE_STEP = 4;
export const MAX_STEPS = 5;

/** Each visit's pages in time order; with skipRepeats, a page viewed twice in a row counts once. */
export function visitPaths(
  pageViews: PageView[],
  skipRepeats: boolean,
): string[][] {
  const paths: string[][] = [];
  for (const views of viewsByVisit(pageViews).values()) {
    const path: string[] = [];
    for (const v of views) {
      const key = pageKey(v);
      if (skipRepeats && path[path.length - 1] === key) continue;
      path.push(key);
    }
    paths.push(path);
  }
  return paths;
}

export interface PathNode {
  key: string;
  count: number;
}

export interface PathStep {
  /** Pages at this step, most visits first. Step 0 is the chosen page. */
  nodes: PathNode[];
  /** The page this step grew from (the one opened in the step before); null for step 0 and 1. */
  from: string | null;
}

/**
 * The steps from (or to) `page`. A visit joins at its first view of the page
 * (its last, for an end page). `opened[i]` is the page opened at step i + 1;
 * each opened page adds the step after it, counting only visits through it.
 */
export function pathSteps(
  paths: string[][],
  page: string,
  direction: PathDirection,
  opened: string[],
): PathStep[] {
  // Each joined visit, walked away from the chosen page: [page, next, next…].
  const walks: string[][] = [];
  for (const path of paths) {
    const at =
      direction === "start" ? path.indexOf(page) : path.lastIndexOf(page);
    if (at < 0) continue;
    walks.push(
      direction === "start" ? path.slice(at) : path.slice(0, at + 1).reverse(),
    );
  }
  const steps: PathStep[] = [
    { nodes: [{ key: page, count: walks.length }], from: null },
  ];
  let through = walks;
  for (let i = 1; i <= Math.min(opened.length + 1, MAX_STEPS); i++) {
    if (i >= 2) through = through.filter((w) => w[i - 1] === opened[i - 2]);
    const counts = new Map<string, number>();
    for (const w of through)
      if (w.length > i) counts.set(w[i], (counts.get(w[i]) ?? 0) + 1);
    if (counts.size === 0) break;
    const nodes = [...counts]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    steps.push({ nodes, from: i === 1 ? page : opened[i - 2] });
    if (i - 1 < opened.length && !counts.has(opened[i - 1])) break; // the opened page isn't in this step any more
  }
  return steps;
}

export interface ShownStep {
  nodes: PathNode[];
  /** Pages past the shown ones, gathered as "+N more"; null when every page is shown. */
  more: { pages: number; count: number } | null;
}

/** The top `shown` pages of a step and the rest gathered together. */
export function shownStep(step: PathStep, shown: number): ShownStep {
  const nodes = step.nodes.slice(0, shown);
  const rest = step.nodes.slice(shown);
  return {
    nodes,
    more: rest.length
      ? { pages: rest.length, count: rest.reduce((sum, n) => sum + n.count, 0) }
      : null,
  };
}

/** The pages to pick from: every page, most viewed first. */
export function pathPages(pageViews: PageView[]): string[] {
  const counts = new Map<string, number>();
  for (const v of pageViews)
    counts.set(pageKey(v), (counts.get(pageKey(v)) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key]) => key);
}
