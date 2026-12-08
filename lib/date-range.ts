// The date range picker's choices, and how each becomes a timeframe in the site's timezone.
// Rolling presets keep the old timeframe values, so saved links and the command menu still work.
import { instantOf, localDateOf, type LocalDate } from "@/lib/report-schedule";
import { comparisonWindows, rangeTimeframe, TIMEFRAMES, timeframeEnd, timeframeStart, type CompareWith } from "@/lib/timeframe";

export interface Preset {
  id: string;
  label: string;
  /** Rolling presets: the timeframe they stand for. Calendar presets have none. */
  timeframe?: string;
}

export const PRESETS: Preset[] = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "last-hour", label: "Last 1 hour", timeframe: "last 1 hour" },
  { id: "last-24-hours", label: "Last 24 hours", timeframe: "last 1 day" },
  { id: "this-week", label: "This week (Sun – today)" },
  { id: "last-week", label: "Last week (Sun – Sat)" },
  { id: "last-7-days", label: "Last 7 days", timeframe: "last 7 days" },
  { id: "last-28-days", label: "Last 28 days", timeframe: "last 28 days" },
  { id: "last-30-days", label: "Last 30 days", timeframe: "last 30 days" },
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "last-90-days", label: "Last 90 days", timeframe: "last 90 days" },
  { id: "this-year", label: "This year (Jan – today)" },
  { id: "last-12-months", label: "Last 12 months", timeframe: "last 365 days" },
  { id: "lifetime", label: "Lifetime", timeframe: "0" },
];

/** A preset id, or "custom" with its first and last day (YYYY-MM-DD, both included). */
export interface DateChoice {
  preset: string;
  from?: string;
  to?: string;
}

export type CompareMode = "previous" | "weekday" | "year" | "custom";

export const COMPARE_MODES: { id: CompareMode; label: string }[] = [
  { id: "previous", label: "Previous period" },
  { id: "weekday", label: "Previous period (same weekdays)" },
  { id: "year", label: "Same period last year" },
  { id: "custom", label: "Custom" },
];

export interface CompareChoice {
  mode: CompareMode;
  from?: string;
  to?: string;
}

const addDays = (date: LocalDate, n: number): LocalDate => {
  const t = new Date(Date.UTC(date.y, date.m - 1, date.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
const weekday = (date: LocalDate) => new Date(Date.UTC(date.y, date.m - 1, date.d)).getUTCDay(); // 0 = Sunday

export const isoDate = (date: LocalDate) => `${date.y}-${String(date.m).padStart(2, "0")}-${String(date.d).padStart(2, "0")}`;

export function parseIsoDate(text: string | null | undefined): LocalDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? "");
  if (!m) return null;
  const date = { y: +m[1], m: +m[2], d: +m[3] };
  return isoDate(addDays(date, 0)) === text ? date : null; // rejects Feb 30 and the like
}

/** First and last day as one range, earlier first; null unless both are real dates. */
function dayRange(zone: string, from?: string, to?: string): string | null {
  let a = parseIsoDate(from);
  let b = parseIsoDate(to);
  if (!a || !b) return null;
  if (isoDate(a) > isoDate(b)) [a, b] = [b, a];
  return rangeTimeframe(instantOf(zone, a, 0), instantOf(zone, addDays(b, 1), 0));
}

/** The timeframe a choice stands for, in the site's timezone. Unknown choices fall back to Lifetime. */
export function resolveTimeframe(choice: DateChoice, zone: string, now = Date.now()): string {
  const rolling = PRESETS.find((p) => p.id === choice.preset)?.timeframe;
  if (rolling) return rolling;
  const today = localDateOf(zone, now);
  const at = (date: LocalDate) => instantOf(zone, date, 0);
  const sunday = addDays(today, -weekday(today));
  switch (choice.preset) {
    case "today":
      return rangeTimeframe(at(today), null);
    case "yesterday":
      return rangeTimeframe(at(addDays(today, -1)), at(today));
    case "this-week":
      return rangeTimeframe(at(sunday), null);
    case "last-week":
      return rangeTimeframe(at(addDays(sunday, -7)), at(sunday));
    case "this-month":
      return rangeTimeframe(at({ ...today, d: 1 }), null);
    case "last-month": {
      const first = { ...today, d: 1 };
      return rangeTimeframe(at({ ...addDays(first, -1), d: 1 }), at(first));
    }
    case "this-year":
      return rangeTimeframe(at({ y: today.y, m: 1, d: 1 }), null);
    case "custom":
      return dayRange(zone, choice.from, choice.to) ?? "0";
  }
  return "0";
}

/** What `comparisonWindows` compares with for a compare choice; null when a custom range is incomplete. */
export function resolveCompare(compare: CompareChoice, zone: string): CompareWith | null {
  return compare.mode === "custom" ? dayRange(zone, compare.from, compare.to) : compare.mode;
}

export function choiceLabel(choice: DateChoice): string {
  if (choice.preset === "custom") return "Custom range";
  return PRESETS.find((p) => p.id === choice.preset)?.label ?? "Lifetime";
}

/** The picker preset for a rolling timeframe (the command menu's choices). */
export function presetFor(timeframe: string): string {
  return PRESETS.find((p) => p.timeframe === timeframe)?.id ?? "lifetime";
}

/** The first and last day a timeframe covers, as YYYY-MM-DD in the zone; null for Lifetime. */
export function daysOf(timeframe: string, zone: string, now = Date.now()): { from: string; to: string } | null {
  const start = timeframeStart(timeframe, now);
  if (!start) return null;
  const end = Math.max(start.getTime(), timeframeEnd(timeframe, now) - 1);
  return { from: isoDate(localDateOf(zone, start.getTime())), to: isoDate(localDateOf(zone, end)) };
}

/** The days the compared period covers, for the picker's calendar and fields. */
export function compareDaysOf(timeframe: string, compareWith: CompareWith, zone: string, now = Date.now()) {
  const w = comparisonWindows(timeframe, now, compareWith);
  if (!w) return null;
  return { from: isoDate(localDateOf(zone, w.previousStart)), to: isoDate(localDateOf(zone, Math.max(w.previousStart, w.previousEnd - 1))) };
}

/** Reads the picker's choice from the address (?range=, ?from=, ?to=, ?compare=, ?cfrom=, ?cto=). */
export function choiceFromUrl(params: URLSearchParams): { choice: DateChoice; compare: CompareChoice | null } {
  const preset = params.get("range") ?? "lifetime";
  const choice: DateChoice = PRESETS.some((p) => p.id === preset)
    ? { preset }
    : preset === "custom" && parseIsoDate(params.get("from")) && parseIsoDate(params.get("to"))
      ? { preset, from: params.get("from")!, to: params.get("to")! }
      : { preset: "lifetime" };
  const mode = params.get("compare") as CompareMode | null;
  const compare = mode && COMPARE_MODES.some((m) => m.id === mode)
    ? { mode, ...(mode === "custom" ? { from: params.get("cfrom") ?? undefined, to: params.get("cto") ?? undefined } : {}) }
    : null;
  return { choice, compare };
}

/** Writes the choice into a URL; Lifetime and Compare off leave no trace. */
export function writeChoiceToUrl(url: URL, choice: DateChoice, compare: CompareChoice | null): URL {
  for (const key of ["range", "from", "to", "compare", "cfrom", "cto"]) url.searchParams.delete(key);
  if (choice.preset !== "lifetime") url.searchParams.set("range", choice.preset);
  if (choice.preset === "custom" && choice.from && choice.to) {
    url.searchParams.set("from", choice.from);
    url.searchParams.set("to", choice.to);
  }
  if (compare) {
    url.searchParams.set("compare", compare.mode);
    if (compare.mode === "custom" && compare.from && compare.to) {
      url.searchParams.set("cfrom", compare.from);
      url.searchParams.set("cto", compare.to);
    }
  }
  return url;
}

/** The label of a rolling timeframe, else the picked choice's. */
export function timeframeLabel(timeframe: string, choice: DateChoice): string {
  return TIMEFRAMES.find((t) => t.value === timeframe)?.label ?? choiceLabel(choice);
}
