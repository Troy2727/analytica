// When scheduled reports are due, and which period each one covers. Pure, and
// independent of the server's own timezone: every local date and time is worked
// out through Intl in the report's IANA zone.
//
// Clock changes: a local hour that doesn't exist (spring forward) sends at the
// moment the clock jumps; a local hour that happens twice (fall back) sends on
// the first one. Months shorter than the chosen day send on their last day.

export type Frequency = "daily" | "weekly" | "monthly";

export interface Schedule {
  frequency: Frequency;
  hour: number; // 0-23, local
  weekday?: number | null; // ISO 1 = Monday .. 7 = Sunday (weekly)
  monthDay?: number | null; // 1-31 (monthly), clamped to the month's length
  timezone: string;
}

export interface LocalDate {
  y: number;
  m: number; // 1-12
  d: number;
}

const HOUR = 3_600_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(zone, f);
  }
  return f;
}

/** The wall-clock fields of an instant in a zone. */
function wallOf(zone: string, at: number) {
  const p = Object.fromEntries(partsFormatter(zone).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, s: +p.second };
}

/** The zone's offset from UTC at an instant, in ms (positive east of Greenwich). */
function offsetAt(zone: string, at: number): number {
  const w = wallOf(zone, at);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s) - Math.floor(at / 1000) * 1000;
}

export function isValidZone(zone: string): boolean {
  try {
    partsFormatter(zone);
    return true;
  } catch {
    return false;
  }
}

/** The local calendar date of an instant. */
export function localDateOf(zone: string, at: number): LocalDate {
  const w = wallOf(zone, at);
  return { y: w.y, m: w.m, d: w.d };
}

/** The instant of local `date` at `hour`:00, with the clock-change rules above. */
export function instantOf(zone: string, date: LocalDate, hour: number): number {
  const naive = Date.UTC(date.y, date.m - 1, date.d, hour);
  const before = offsetAt(zone, naive - 12 * HOUR); // offsets either side of that wall time
  const after = offsetAt(zone, naive + 12 * HOUR);
  const valid = [naive - before, naive - after].filter((t) => {
    const w = wallOf(zone, t);
    return w.y === date.y && w.m === date.m && w.d === date.d && w.h === hour && w.min === 0;
  });
  if (valid.length) return Math.min(...valid); // fall back: the first of the two
  return naive - before; // spring forward: the moment the clock jumps past the missing hour
}

const addDays = (date: LocalDate, n: number): LocalDate => {
  const t = new Date(Date.UTC(date.y, date.m - 1, date.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** ISO weekday, 1 = Monday. */
const isoWeekday = (date: LocalDate) => ((new Date(Date.UTC(date.y, date.m - 1, date.d)).getUTCDay() + 6) % 7) + 1;

function matches(s: Schedule, date: LocalDate): boolean {
  if (s.frequency === "daily") return true;
  if (s.frequency === "weekly") return isoWeekday(date) === s.weekday;
  return date.d === Math.min(s.monthDay ?? 1, daysInMonth(date.y, date.m));
}

/** The first scheduled send strictly after `after`, and the local date it belongs to. */
export function nextSlot(s: Schedule, after: number): { at: number; date: LocalDate } {
  let date = addDays(localDateOf(s.timezone, after), -1);
  for (let i = 0; i < 400; i++, date = addDays(date, 1)) {
    if (!matches(s, date)) continue;
    const at = instantOf(s.timezone, date, s.hour);
    if (at > after) return { at, date };
  }
  throw new Error("No scheduled time found within a year");
}

export const nextRunAfter = (s: Schedule, after: number): number => nextSlot(s, after).at;

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: LocalDate) => `${d.y}-${pad(d.m)}-${pad(d.d)}`;

/**
 * Idempotency key for the slot at `at`: the local date plus the requested hour,
 * so a clock change can never turn one slot into two keys.
 */
export function runKeyFor(s: Schedule, at: number): string {
  return `${isoDate(localDateOf(s.timezone, at))}T${pad(s.hour)}`;
}

export interface Window {
  from: number;
  to: number;
  prevFrom: number;
  prevTo: number;
}

/**
 * The period a send at `at` reports on, as instants of local midnights:
 * daily = the day before, weekly = the 7 days before, monthly = the last whole
 * calendar month. The comparison period is the one just before it.
 */
export function reportWindow(s: Schedule, at: number): Window {
  const day = localDateOf(s.timezone, at);
  const midnight = (d: LocalDate) => instantOf(s.timezone, d, 0);
  if (s.frequency === "monthly") {
    const thisMonth = { y: day.y, m: day.m, d: 1 };
    const lastMonth = day.m === 1 ? { y: day.y - 1, m: 12, d: 1 } : { y: day.y, m: day.m - 1, d: 1 };
    const monthBefore = lastMonth.m === 1 ? { y: lastMonth.y - 1, m: 12, d: 1 } : { y: lastMonth.y, m: lastMonth.m - 1, d: 1 };
    return { from: midnight(lastMonth), to: midnight(thisMonth), prevFrom: midnight(monthBefore), prevTo: midnight(lastMonth) };
  }
  const n = s.frequency === "daily" ? 1 : 7;
  return {
    from: midnight(addDays(day, -n)),
    to: midnight(day),
    prevFrom: midnight(addDays(day, -2 * n)),
    prevTo: midnight(addDays(day, -n)),
  };
}

export const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function hourText(hour: number): string {
  return `${hour % 12 || 12}:00 ${hour < 12 ? "AM" : "PM"}`;
}

/** "Berlin" from "Europe/Berlin", "New York" from "America/New_York". */
export function zoneCity(zone: string): string {
  return zone === "UTC" ? "UTC" : (zone.split("/").pop() ?? zone).replace(/_/g, " ");
}

/**
 * The helper sentence under the schedule controls, e.g. "Sent every Monday at
 * 8:00 AM, Berlin time. Next send: Mon 7 Dec, 8:00 AM CET."
 */
export function describeSchedule(s: Schedule, now: number): string {
  const when =
    s.frequency === "daily"
      ? "every day"
      : s.frequency === "weekly"
        ? `every ${WEEKDAY_NAMES[(s.weekday ?? 1) - 1]}`
        : `on day ${s.monthDay} of every month`;
  const zone = s.timezone === "UTC" ? "UTC" : `${zoneCity(s.timezone)} time`;
  const next = nextSlot(s, now);
  const nextText = new Intl.DateTimeFormat("en-GB", {
    timeZone: s.timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  })
    .format(new Date(next.at))
    .replace(/,(?= \d+:)/, ",")
    .replace(/\bam\b/, "AM")
    .replace(/\bpm\b/, "PM");
  let text = `Sent ${when} at ${hourText(s.hour)}, ${zone}. Next send: ${nextText}.`;
  if (s.frequency === "monthly" && (s.monthDay ?? 1) > 28) text += " On shorter months it's sent on the last day.";
  const actualHour = wallOf(s.timezone, next.at).h;
  if (actualHour !== s.hour) text += ` Clocks change that day, so this send happens at ${hourText(actualHour)}.`;
  return text;
}
