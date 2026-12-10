// The @Analytica agent's live card: which window it covers and the numbers it
// shows. Pure, so the tests can check it; the card fetches its rows itself.

import type { CardFocus, CardWindow } from "@/lib/discussions";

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
  previousViews: number;
  /** Percent change against the day before; null when the day before had none. */
  change: number | null;
  topSource: { name: string; visits: number } | null;
  /** The top 3 sources, most visits first. */
  sources: { name: string; visits: number }[];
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
  const sources = [...tally].map(([name, visits]) => ({ name, visits })).sort((a, b) => b.visits - a.visits).slice(0, 3);
  const topSource = sources[0] ?? null;

  const uptime = input.checks.length > 0 ? Math.round((input.checks.filter(Boolean).length / input.checks.length) * 1000) / 10 : null;

  const buckets = Math.max(1, Math.ceil((range.to - range.from) / HOUR));
  const hourly = new Array<number>(buckets).fill(0);
  for (const at of input.views) {
    const i = Math.floor((Date.parse(at) - range.from) / HOUR);
    if (i >= 0 && i < buckets) hourly[i]++;
  }

  return { views, previousViews: input.previousViews, change, topSource, sources, errors: input.errors, uptime, hourly };
}

/** The agent's words above the card. */
export function agentIntro(card: CardWindow): string {
  if (card.focus) {
    const when = "hours" in card ? `in the last ${card.hours} hours` : "in the 12 hours either side of this moment";
    if (card.focus === "sources") return `Here's where your visitors came from ${when}.`;
    if (card.focus === "errors") return `Here are the errors and uptime ${when}.`;
    return `Here's your traffic ${when}, compared with the day before.`;
  }
  return "hours" in card
    ? `Here's how your site did in the last ${card.hours} hours. The card stays live: refresh it any time.`
    : "Here's how your site did in the 12 hours either side of this moment, compared with the day before.";
}

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

/** The card's answer to a follow-up question, in one sentence from its own numbers. */
export function focusAnswer(focus: CardFocus, stats: CardStats): string {
  if (focus === "sources") {
    if (stats.sources.length === 0) return "No visits in this window yet.";
    const [first, ...rest] = stats.sources.map((s) => `${s.name} (${plural(s.visits, "visit")})`);
    if (rest.length === 0) return `Every visit came from ${first}.`;
    return `Most visits came from ${first}, then ${rest.join(" and ")}.`;
  }
  if (focus === "errors") {
    const uptime = stats.uptime === null ? "no uptime checks ran" : stats.uptime >= 100 ? "no downtime" : `uptime was ${stats.uptime}%`;
    return stats.errors === 0
      ? `No JavaScript errors, and ${uptime}.`
      : `${plural(stats.errors, "JavaScript error")}, and ${uptime}. The Errors tab has the details.`;
  }
  const views = plural(stats.views, "page view");
  if (stats.change === null) return `${views}. The day before had none to compare with.`;
  if (stats.change === 0) return `${views}, the same as the day before.`;
  return `${views}, ${stats.change > 0 ? "up" : "down"} ${Math.abs(stats.change)}% on the day before (${stats.previousViews.toLocaleString()}).`;
}
