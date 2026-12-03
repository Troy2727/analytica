// Imported history (migration 023) merged into the General tab's numbers.
// Imported rows are daily totals, so they add to day buckets, totals and lists;
// rates are re-weighted by visits. Pure, safe in the browser.

import { buildSessions, type Session } from "@/lib/analytics";
import { type Bucket, bucketStart } from "@/lib/buckets";
import type { Dimension } from "@/lib/ga-import";
import type { LocationTally, PageView, Tally, Visit } from "@/types";

export interface ImportedDay {
  day: string; // YYYY-MM-DD
  visitors: number;
  visits: number;
  page_views: number;
  bounces: number;
  duration_s: number;
}

export interface ImportedItem {
  value: string;
  count: number;
}

/** What imported_summary returns for a range. */
export interface ImportedSummary {
  daily: ImportedDay[];
  lists: Partial<Record<Dimension, ImportedItem[]>>;
}

export const hasImported = (summary: ImportedSummary | null | undefined): summary is ImportedSummary =>
  Boolean(summary && summary.daily.length);

/** The day before which history is imported: the last imported day, as a date label source. */
export const lastImportedDay = (summary: ImportedSummary) => summary.daily[summary.daily.length - 1].day;

export interface Totals {
  visits: number;
  pageViews: number;
  bounceRate: number | null;
  visitDuration: number | null;
  pagesPerSession: number | null;
}

const secondsOf = (session: Session) =>
  (new Date(session[session.length - 1].created_at).getTime() - new Date(session[0].created_at).getTime()) / 1000;

/**
 * The headline numbers with imported days added. Without history this matches
 * the native definitions exactly: bounce and duration over sessions built from
 * page views, pages per session over the visits table.
 */
export function totalsOf(views: PageView[], visits: Visit[], imported: ImportedSummary | null): Totals {
  const sessions = buildSessions(views);
  let sessionCount = sessions.length;
  let bounces = sessions.filter((s) => s.length === 1).length;
  let seconds = sessions.reduce((sum, s) => sum + secondsOf(s), 0);
  let visitCount = visits.length;
  let pageViews = views.length;
  for (const day of imported?.daily ?? []) {
    sessionCount += day.visits;
    bounces += day.bounces;
    seconds += day.duration_s;
    visitCount += day.visits;
    pageViews += day.page_views;
  }
  return {
    visits: visitCount,
    pageViews,
    bounceRate: sessionCount ? Math.round((bounces / sessionCount) * 100) : null,
    visitDuration: sessionCount ? Math.round(seconds / sessionCount) : null,
    pagesPerSession: visitCount ? pageViews / visitCount : null,
  };
}

/** A native tally plus imported counts for the same labels, most frequent first. */
export function mergeTally(native: Tally[], imported: ImportedItem[] | undefined, labelOf: (value: string) => string = (v) => v): Tally[] {
  if (!imported?.length) return native;
  const counts = new Map(native.map((t) => [t.label, t.count]));
  for (const item of imported) {
    const label = labelOf(item.value);
    counts.set(label, (counts.get(label) ?? 0) + item.count);
  }
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

/** Cities: imported values are "City|Region|Country", the same key the native list uses. */
export function mergeCities(native: LocationTally[], imported: ImportedItem[] | undefined): LocationTally[] {
  if (!imported?.length) return native;
  const places = new Map(native.map((p) => [[p.city, p.region, p.country].join("|"), { ...p }]));
  for (const item of imported) {
    const place = places.get(item.value);
    if (place) {
      place.count += item.count;
    } else {
      const [city = "Unknown", region = "Unknown", country = "Unknown"] = item.value.split("|");
      places.set(item.value, { label: city, count: item.count, city, region, country });
    }
  }
  return [...places.values()].sort((a, b) => b.count - a.count);
}

/** Local midnight of an imported day, moved `shiftMs` later (for a previous period), as a day bucket start. */
export const importedDayStart = (day: string, shiftMs = 0) =>
  bucketStart(new Date(new Date(`${day}T12:00:00`).getTime() + shiftMs).toISOString(), false);

/** Day buckets with imported days added; a day holding only imported traffic takes its rates from it. */
export function addImportedDays(buckets: Bucket[], days: ImportedDay[], shiftMs = 0): Bucket[] {
  if (!days.length) return buckets;
  const byStart = new Map(buckets.map((b) => [b.start, { ...b }]));
  for (const day of days) {
    const start = importedDayStart(day.day, shiftMs);
    const bucket = byStart.get(start);
    const rates = {
      bounceRate: day.visits ? Math.round((day.bounces / day.visits) * 100) : null,
      visitDuration: day.visits ? Math.round(day.duration_s / day.visits) : null,
    };
    if (!bucket) {
      byStart.set(start, { start, pageViews: day.page_views, visits: day.visits, ...rates });
    } else {
      bucket.pageViews += day.page_views;
      bucket.visits += day.visits;
      if (bucket.bounceRate === null) Object.assign(bucket, rates);
    }
  }
  return [...byStart.values()].sort((a, b) => a.start - b.start);
}

/** Pages per session as the tile shows it ("0" with no visits, like the native tile). */
export const pagesPerSessionText = (totals: Totals) => (totals.pagesPerSession === null ? "0" : totals.pagesPerSession.toFixed(1));
