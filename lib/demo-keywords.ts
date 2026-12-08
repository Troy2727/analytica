// Sample Keywords data for the public demo account, which can't connect Google.
// Numbers are per day and scale with the chosen range, so every timeframe looks filled.

import type { KeywordRow, KeywordShow } from "@/lib/search-console";

type Sample = [key: string, clicksPerDay: number, impressionsPerDay: number, position: number];

const QUERIES: Sample[] = [
  ["analytica analytics", 9.4, 31, 1.2],
  ["privacy friendly website analytics", 4.1, 96, 6.8],
  ["open source google analytics alternative", 3.2, 118, 8.4],
  ["cookieless analytics", 2.6, 64, 7.1],
  ["next.js analytics dashboard", 2.2, 41, 5.3],
  ["real time visitor map", 1.7, 52, 9.6],
  ["self hosted web analytics", 1.4, 73, 11.2],
  ["web vitals dashboard free", 1.1, 38, 8.9],
  ["supabase analytics", 0.9, 27, 6.2],
  ["website traffic sources report", 0.6, 44, 14.5],
];

const PAGES: [path: string, share: number][] = [
  ["/", 0.58],
  ["/signup", 0.21],
  ["/login", 0.13],
  ["/dashboard", 0.08],
];

const days = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;

const row = (key: string, clicks: number, impressions: number, position: number): KeywordRow => ({
  key,
  clicks,
  impressions,
  ctr: impressions ? clicks / impressions : null,
  position,
});

/** Totals and rows shaped like a real Search Console report for `start`..`end`. */
export function demoKeywords(domain: string, start: string, end: string, show: KeywordShow) {
  const n = days(start, end);
  const queries = QUERIES.map(([key, c, i, p]) => row(key, Math.round(c * n), Math.round(i * n), p));
  const clicks = queries.reduce((sum, r) => sum + r.clicks, 0);
  const impressions = queries.reduce((sum, r) => sum + r.impressions, 0);
  const position = queries.reduce((sum, r) => sum + (r.position ?? 0) * r.impressions, 0) / (impressions || 1);
  const totals = row("Total", clicks, impressions, Math.round(position * 10) / 10);
  const rows =
    show === "query"
      ? queries
      : PAGES.map(([path, share]) => row(`https://${domain}${path}`, Math.round(clicks * share), Math.round(impressions * share), totals.position ?? 0));
  return { totals, rows: rows.filter((r) => r.impressions > 0) };
}
