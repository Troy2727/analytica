// The @Analytica agent's live card: which window it covers and the numbers it
// shows. Pure, so the tests can check it; the card fetches its rows itself.

import type { CardWindow } from "@/lib/discussions";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** The card's window in ms. A "last N hours" card moves with `now`, so it stays current. */
export function cardRange(card: CardWindow, now = Date.now()): { from: number; to: number } {
  if ("hours" in card) return { from: now - card.hours * HOUR, to: now };
  return { from: Date.parse(card.from), to: Date.parse(card.to) };
}

/** The same window one day earlier, to compare against. */
export const dayBefore = ({ from, to }: { from: number; to: number }) => ({ from: from - DAY, to: to - DAY });

export interface CardInput {
  /** Page view times inside the window. */
  views: string[];
  /** Exact page views in the window, when `views` may be a capped sample. */
  viewCount?: number;
  previousViews: number;
  /** Visit sources inside the window (null = direct). */
  sources: (string | null)[];
  errors: number;
  /** Uptime check results inside the window. */
  checks: boolean[];
}

export interface CardStats {
  views: number;
  /** Percent change against the day before; null when the day before had none. */
  change: number | null;
  topSource: { name: string; visits: number } | null;
  errors: number;
  /** Percent of uptime checks that passed; null with no checks in the window. */
  uptime: number | null;
  /** Page views per hour across the window, for the sparkline. */
  hourly: number[];
}

export function summarizeCard(input: CardInput, range: { from: number; to: number }): CardStats {
  const views = input.viewCount ?? input.views.length;
  const change = input.previousViews > 0 ? Math.round(((views - input.previousViews) / input.previousViews) * 100) : null;

  const tally = new Map<string, number>();
  for (const s of input.sources) {
    const name = s?.trim() || "Direct";
    tally.set(name, (tally.get(name) ?? 0) + 1);
  }
  let topSource: CardStats["topSource"] = null;
  for (const [name, visits] of tally) if (!topSource || visits > topSource.visits) topSource = { name, visits };

  const uptime = input.checks.length > 0 ? Math.round((input.checks.filter(Boolean).length / input.checks.length) * 1000) / 10 : null;

  const buckets = Math.max(1, Math.ceil((range.to - range.from) / HOUR));
  const hourly = new Array<number>(buckets).fill(0);
  for (const at of input.views) {
    const i = Math.floor((Date.parse(at) - range.from) / HOUR);
    if (i >= 0 && i < buckets) hourly[i]++;
  }

  return { views, change, topSource, errors: input.errors, uptime, hourly };
}

/** The agent's words above the card. */
export function agentIntro(card: CardWindow): string {
  return "hours" in card
    ? `Here's how your site did in the last ${card.hours} hours. The card stays live: refresh it any time.`
    : "Here's how your site did in the 12 hours either side of this moment, compared with the day before.";
}
