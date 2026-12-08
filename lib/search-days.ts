// The days the Keywords tab asks Search Console for.

import { timeframeEnd, timeframeStart } from "@/lib/timeframe";

const DAY_MS = 86_400_000;
const MAX_DAYS = 16 * 30; // Search Console keeps about 16 months

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The dashboard's range as Search Console days, at most its 16 months. */
export function searchDays(timeframe: string, asOf: number): { start: string; end: string } {
  const end = timeframeEnd(timeframe, asOf);
  const from = timeframeStart(timeframe, asOf)?.getTime() ?? 0;
  return { start: day(Math.max(from, end - MAX_DAYS * DAY_MS)), end: day(end) };
}
