// Site health targets: the math behind the Health tab and the budget-burn
// alerts. A target says what share of events must be good (e.g. 99.5% of
// uptime checks over 28 days); the rest is the error budget, the room for
// failure. Pure: no database or network access here (see migration 024).

export type HealthKind = "uptime" | "fast_pages" | "error_free";
export type BurnLevel = "fast" | "slow";
export type HealthStatus = "on_target" | "at_risk" | "missed" | "no_data";

export interface HealthTarget {
  id: string;
  domain: string;
  kind: HealthKind;
  target: number; // percent, 50-99.99
  window_days: 7 | 28;
  alerts_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface Counts {
  good: number;
  total: number;
}

export interface SeriesPoint extends Counts {
  bucket: string; // ISO start of the bucket
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const KINDS: Record<
  HealthKind,
  { label: string; source: string; description: string; noun: string; badPhrase: string; defaultTarget: number; presets: number[] }
> = {
  uptime: {
    label: "Uptime",
    source: "Uptime checks",
    description: "Your site answers our check, every 5 minutes",
    noun: "checks",
    badPhrase: "to fail",
    defaultTarget: 99.5,
    presets: [99, 99.5, 99.9],
  },
  fast_pages: {
    label: "Fast pages",
    source: "Real-user LCP",
    description: "Page loads where the main content shows within 2.5 s",
    noun: "page loads",
    badPhrase: "to be slow",
    defaultTarget: 75,
    presets: [75, 90],
  },
  error_free: {
    label: "Error-free visits",
    source: "Visits",
    description: "Visits that don't hit a JavaScript error",
    noun: "visits",
    badPhrase: "to hit an error",
    defaultTarget: 99,
    presets: [98, 99, 99.5],
  },
};

export const HEALTH_KINDS = Object.keys(KINDS) as HealthKind[];

/** The demo site's targets are seeded and write-protected (migration 024). */
export const DEMO_DOMAIN = "analytica-phi.vercel.app";

/** Every number the status and alert rules use. */
export const HEALTH = {
  minEvents: 20, // fewer events in the window: "No data" rather than a shaky number
  atRiskRemaining: 0.25,
  minTarget: 50,
  maxTarget: 99.99,
  burn: {
    fast: { longMs: HOUR, shortMs: 15 * MINUTE, rate: 14.4, cooldownMs: 6 * HOUR },
    slow: { longMs: 6 * HOUR, shortMs: 30 * MINUTE, rate: 6, cooldownMs: 24 * HOUR },
  },
  minLongEvents: 10,
  minLongBad: 2, // one failed check must never page anyone
  minShortEvents: 1,
} as const;

export const budgetOf = (target: number) => 1 - target / 100;

export const sliOf = ({ good, total }: Counts): number | null => (total > 0 ? good / total : null);

/** How fast the budget is being spent: 1 means on pace to use exactly all of it by the end of the window. */
export function burnRate({ good, total }: Counts, target: number): number | null {
  if (total <= 0) return null;
  return (total - good) / total / budgetOf(target);
}

/** Share of the budget still unspent over the window; below 0 once it is used up. */
export function remainingBudget({ good, total }: Counts, target: number): number | null {
  if (total <= 0) return null;
  return 1 - (total - good) / (budgetOf(target) * total);
}

const byBucket = (series: SeriesPoint[]) => [...series].sort((a, b) => Date.parse(a.bucket) - Date.parse(b.bucket));

/** Remaining budget at each bucket from the window start: only ever falls, ends at remainingBudget(window). */
export function burndown(series: SeriesPoint[], target: number): { bucket: string; remaining: number }[] {
  const totalWindow = series.reduce((sum, p) => sum + p.total, 0);
  if (totalWindow <= 0) return [];
  const budget = budgetOf(target);
  let bad = 0;
  return byBucket(series).map((p) => {
    bad += p.total - p.good;
    return { bucket: p.bucket, remaining: 1 - bad / (budget * totalWindow) };
  });
}

/** SLI per bucket, null where the bucket had no events. */
export const sliSeries = (series: SeriesPoint[]) => byBucket(series).map((p) => ({ bucket: p.bucket, sli: sliOf(p) }));

/** Burn rate per bucket, null where the bucket had no events. */
export const burnSeries = (series: SeriesPoint[], target: number) =>
  byBucket(series).map((p) => ({ bucket: p.bucket, burn: burnRate(p, target) }));

export function statusOf(counts: Counts, target: number, fastFiring = false): HealthStatus {
  if (counts.total < HEALTH.minEvents) return "no_data";
  // Integer comparison: 199/200 against 99.5 is exactly on target, not a float rounding miss.
  if (counts.good * 100 < target * counts.total) return "missed";
  const remaining = remainingBudget(counts, target) ?? 0;
  if (fastFiring || remaining <= HEALTH.atRiskRemaining) return "at_risk";
  return "on_target";
}

/** Sum of the buckets that start at or after `now - spanMs`. */
export function windowCounts(series: SeriesPoint[], now: number, spanMs: number): Counts {
  const from = now - spanMs;
  return series.reduce(
    (acc, p) => (Date.parse(p.bucket) >= from && Date.parse(p.bucket) < now ? { good: acc.good + p.good, total: acc.total + p.total } : acc),
    { good: 0, total: 0 }
  );
}

export interface BurnCheck {
  level: BurnLevel;
  fire: boolean;
  burn: number | null; // over the long window
  shortBurn: number | null;
}

/**
 * The two alert levels. Each needs the budget burning at least `rate` times too
 * fast over a long window AND a short one, so it fires quickly on a real problem
 * and stops soon after it ends. `series` is 5-minute buckets covering the last 6 h.
 */
export function checkBurn(series: SeriesPoint[], target: number, now: number): BurnCheck[] {
  return (["fast", "slow"] as const).map((level) => {
    const rule = HEALTH.burn[level];
    const long = windowCounts(series, now, rule.longMs);
    const short = windowCounts(series, now, rule.shortMs);
    const burn = burnRate(long, target);
    const shortBurn = burnRate(short, target);
    const fire =
      long.total >= HEALTH.minLongEvents &&
      long.total - long.good >= HEALTH.minLongBad &&
      short.total >= HEALTH.minShortEvents &&
      burn !== null &&
      shortBurn !== null &&
      burn >= rule.rate &&
      shortBurn >= rule.rate;
    return { level, fire, burn, shortBurn };
  });
}

/** "3 h 21 min", "45 min", "2 d 1 h": rounded down, so it never promises more than the budget. */
export function formatMinutes(minutes: number): string {
  if (minutes < 1) return `${Math.floor(minutes * 60)} s`;
  const m = Math.floor(minutes);
  if (m < 60) return `${m} min`;
  if (m < 1440) return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
  const hours = Math.floor((m % 1440) / 60);
  return hours ? `${Math.floor(m / 1440)} d ${hours} h` : `${Math.floor(m / 1440)} d`;
}

/** The budget in plain words, for the form: downtime for uptime, a share for the others. */
export function allowedBad(kind: HealthKind, target: number, windowDays: number): string {
  const budget = budgetOf(target);
  if (kind === "uptime") return `That allows ${formatMinutes(windowDays * 1440 * budget)} of downtime in ${windowDays} days`;
  const oneIn = Math.round(1 / budget);
  return `That allows 1 in ${oneIn.toLocaleString("en-US")} ${KINDS[kind].noun} ${KINDS[kind].badPhrase}`;
}

/** 0.9 → "90.0%", 0.9975 → "99.75%": two decimals once it matters. */
export function formatSli(sli: number | null): string {
  if (sli === null) return "—";
  const pct = sli * 100;
  return `${pct >= 99 && pct < 100 ? (Math.floor(pct * 100) / 100).toFixed(2) : pct.toFixed(1)}%`;
}

export function formatBudget(remaining: number | null): string {
  if (remaining === null) return "—";
  if (remaining <= 0) return "Used up";
  return `${(remaining * 100).toFixed(1)}%`;
}

export const formatTarget = (target: number) => `${Number(target)}%`;

export function formatBurn(burn: number | null): string {
  if (burn === null) return "—";
  return burn >= 10 ? `${Math.round(burn)}×` : `${burn.toFixed(2)}×`;
}

/** Validates the form; returns a message or null. Mirrors the checks in migration 024. */
export function targetError(value: string): string | null {
  const text = value.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return "Enter a percentage, e.g. 99.5";
  const n = Number(text);
  if (n < HEALTH.minTarget || n > HEALTH.maxTarget) return `Choose between ${HEALTH.minTarget}% and ${HEALTH.maxTarget}%`;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return "Use at most two decimals";
  return null;
}

/** alert_events.key for one target and level. */
export const burnKey = (targetId: string, level: BurnLevel) => `${targetId}:${level}`;
