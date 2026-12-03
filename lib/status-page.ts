// Public status pages: outages from uptime_events, downtime per UTC day, and
// what each day bar shows. Pure: used by lib/status-access.ts on the server
// and by the page in the browser. All days and times are UTC.

import { formatUptime } from "@/lib/uptime";

export const DAYS_SHOWN = 90;
/** Days shown on phones (the strip keeps only the newest ones). */
export const DAYS_SHOWN_PHONE = 30;
export const OUTAGE_HISTORY_DAYS = 180;
const DAY_MS = 86_400_000;

/** none: no checks that day. short: under 5 min down. outage: 5 to 60 min. long: over 60 min. */
export type DayState = "none" | "up" | "short" | "outage" | "long";

/** A down period; `end` is null while it is still going on. */
export interface Outage {
  start: string;
  end: string | null;
}

export interface StatusDay {
  day: string; // YYYY-MM-DD
  state: DayState;
  downS: number;
  outages: Outage[];
}

/** Everything a status page may show: no ids, no status codes, no error texts. */
export interface StatusPayload {
  domain: string;
  state: "up" | "down" | "unknown";
  since: string | null;
  days: StatusDay[];
  /** Uptime over the days shown, and over the phone's shorter window. */
  uptime: string | null;
  uptimePhone: string | null;
  avgMs: number | null;
  /** Newest first, last OUTAGE_HISTORY_DAYS days. */
  outages: (Outage & { durationS: number })[];
}

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayStart = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** The last `count` UTC days, oldest first, ending today. */
export function dayKeys(now: number, count: number): string[] {
  const today = dayStart(ymd(now));
  return Array.from({ length: count }, (_, i) => ymd(today - (count - 1 - i) * DAY_MS));
}

/**
 * Down periods from state changes, oldest first. A "down" opens one, the next
 * "up" closes it; a "down" with no "up" after it is ongoing. An "up" with no
 * "down" before it (its "down" is older than the events kept) is skipped.
 */
export function outagesFrom(events: { status: "up" | "down"; created_at: string }[]): Outage[] {
  const sorted = [...events].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const outages: Outage[] = [];
  let open: string | null = null;
  for (const e of sorted) {
    if (e.status === "down" && open === null) open = e.created_at;
    else if (e.status === "up" && open !== null) {
      outages.push({ start: open, end: e.created_at });
      open = null;
    }
  }
  if (open !== null) outages.push({ start: open, end: null });
  return outages;
}

const span = (o: Outage, now: number): [number, number] => [Date.parse(o.start), o.end ? Date.parse(o.end) : now];

/** Seconds of `o` that fall inside the UTC day `day`. */
export function downSecondsOn(o: Outage, day: string, now: number): number {
  const [s, e] = span(o, now);
  const from = Math.max(s, dayStart(day));
  const to = Math.min(e, dayStart(day) + DAY_MS);
  return to > from ? Math.round((to - from) / 1000) : 0;
}

export function dayState(monitored: boolean, downS: number): DayState {
  if (downS === 0) return monitored ? "up" : "none";
  if (downS < 300) return "short";
  if (downS <= 3600) return "outage";
  return "long";
}

/** One entry per day in `days`; a day with downtime always counts as monitored. */
export function buildDays(days: string[], monitored: Set<string>, outages: Outage[], now: number): StatusDay[] {
  return days.map((day) => {
    const touching = outages.filter((o) => downSecondsOn(o, day, now) > 0);
    const downS = touching.reduce((sum, o) => sum + downSecondsOn(o, day, now), 0);
    return { day, state: dayState(monitored.has(day), downS), downS, outages: touching };
  });
}

/** "99.98%" over the monitored days (today counts only the hours so far); null with no data. */
export function uptimeOf(days: StatusDay[], now: number): string | null {
  let total = 0;
  let down = 0;
  for (const d of days) {
    if (d.state === "none") continue;
    total += Math.min(DAY_MS, now - dayStart(d.day)) / 1000;
    down += d.downS;
  }
  return formatUptime(Math.max(0, total - down), total);
}

/** "6 min", "1 h 12 min", "under 1 min". */
export function formatDowntime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "under 1 min";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
}

const UTC = { timeZone: "UTC" } as const;
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { ...UTC, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const shortDate = (ms: number) => new Date(ms).toLocaleDateString("en-US", { ...UTC, month: "short", day: "numeric" });

/** "Tue, Dec 2, 2026" for a YYYY-MM-DD day. */
export const longDay = (day: string) =>
  new Date(dayStart(day)).toLocaleDateString("en-US", { ...UTC, weekday: "short", month: "short", day: "numeric", year: "numeric" });

/** "December 2026": the month an outage started in. */
export const monthOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { ...UTC, month: "long", year: "numeric" });

/** "Dec 2, 22:24 – 22:30 UTC"; the end gets its own date when it's another day; "– now" while ongoing. */
export function outageRange(o: Outage): string {
  const s = Date.parse(o.start);
  const from = `${shortDate(s)}, ${clock(s)}`;
  if (!o.end) return `${from} UTC – now`;
  const e = Date.parse(o.end);
  return `${from} – ${ymd(e) === ymd(s) ? "" : `${shortDate(e)}, `}${clock(e)} UTC`;
}

/** "Dec 2, 14:05 UTC". */
export const sinceText = (iso: string) => `${shortDate(Date.parse(iso))}, ${clock(Date.parse(iso))} UTC`;

/** The payload from raw rows (the server does the queries). */
export function statusPayload(input: {
  domain: string;
  now: number;
  monitoredDays: string[];
  events: { status: "up" | "down"; created_at: string }[];
  state: { status: "up" | "down"; since: string } | null;
  avgMs: number | null;
}): StatusPayload {
  const { now } = input;
  const keys = dayKeys(now, DAYS_SHOWN);
  const monitored = new Set(input.monitoredDays);
  if (input.state) monitored.add(keys[keys.length - 1]); // checked today
  const outages = outagesFrom(input.events);
  const days = buildDays(keys, monitored, outages, now);
  const historyFrom = now - OUTAGE_HISTORY_DAYS * DAY_MS;
  return {
    domain: input.domain,
    state: input.state?.status ?? "unknown",
    since: input.state?.since ?? null,
    days,
    uptime: uptimeOf(days, now),
    uptimePhone: uptimeOf(days.slice(-DAYS_SHOWN_PHONE), now),
    avgMs: input.avgMs,
    outages: outages
      .filter((o) => span(o, now)[1] >= historyFrom)
      .map((o) => ({ ...o, durationS: Math.round((span(o, now)[1] - span(o, now)[0]) / 1000) }))
      .reverse(),
  };
}
