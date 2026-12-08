// Pure data helpers for the Audience tab (visitor map + busiest-times heatmap).
import { countryCodeOf } from "@/lib/countries";
import { formatRange } from "@/lib/format";
import { TIMEFRAMES, timeframeEnd, timeframeStart } from "@/lib/timeframe";

export type Metric = "views" | "sessions";

export const METRIC_LABEL: Record<Metric, { one: string; many: string }> = {
  views: { one: "page view", many: "page views" },
  sessions: { one: "visitor", many: "visitors" },
};

export function metricText(n: number, metric: Metric): string {
  const label = METRIC_LABEL[metric];
  return `${n.toLocaleString("en-US")} ${n === 1 ? label.one : label.many}`;
}

// ---------------------------------------------------------------- countries

/** A row from the visitor_countries RPC. */
export interface CountryRow {
  country_code: string | null;
  country: string | null;
  views: number;
  sessions: number;
}

export interface RankedCountry {
  code: string;
  name: string;
  views: number;
  sessions: number;
  rank: number;
  /** Percent of all traffic, including Unlocated. */
  share: number;
  /** True when the map has a shape (or tiny marker) for it. */
  drawn: boolean;
}

export interface CountrySummary {
  countries: RankedCountry[];
  unlocated: { views: number; sessions: number };
  total: number;
}

// Older ICU builds wrote the old English names, and browsers' ICU differs from
// the server's (Chrome says "Hong Kong" where Node says "Hong Kong SAR China"),
// so the reverse index alone can miss a stored name.
const ALIASES: Record<string, string> = {
  "hong kong sar china": "HK",
  "macao sar china": "MO",
  turkey: "TR",
  "czech republic": "CZ",
  swaziland: "SZ",
  macedonia: "MK",
  "cabo verde": "CV",
  burma: "MM",
  myanmar: "MM",
};

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

export function countryName(code: string): string {
  return regionNames.of(code) ?? code;
}

function resolveName(name: string | null): string | null {
  if (!name || name === "Unknown") return null;
  return countryCodeOf(name) ?? ALIASES[name.toLowerCase()] ?? null;
}

/**
 * Merge coded and name-only rows by code, rank them by `metric` (ties by name),
 * and set aside rows that cannot be placed. `drawn` is the set of codes the map
 * can show; omit it to treat every code as drawn.
 */
export function mergeCountryRows(
  rows: CountryRow[],
  metric: Metric,
  drawn?: ReadonlySet<string>
): CountrySummary {
  const byCode = new Map<string, { views: number; sessions: number }>();
  const unlocated = { views: 0, sessions: 0 };
  for (const row of rows) {
    const code = row.country_code ?? resolveName(row.country);
    const target = code ? byCode.get(code) ?? { views: 0, sessions: 0 } : unlocated;
    target.views += row.views;
    target.sessions += row.sessions;
    if (code) byCode.set(code, target);
  }
  let total = unlocated[metric];
  for (const v of byCode.values()) total += v[metric];

  const countries = [...byCode.entries()]
    .map(([code, v]) => ({ code, name: countryName(code), ...v }))
    .sort((a, b) => b[metric] - a[metric] || a.name.localeCompare(b.name))
    .map((c, i) => ({
      ...c,
      rank: i + 1,
      share: total ? (100 * c[metric]) / total : 0,
      drawn: drawn ? drawn.has(c.code) : true,
    }));
  return { countries, unlocated, total };
}

// ---------------------------------------------------------------- heatmap

/** A row from the traffic_heatmap RPC; NULL views = the slot hasn't happened. */
export interface HeatRow {
  dow: number; // 1 = Monday .. 7 = Sunday
  hour: number; // 0..23
  views: number | null;
  sessions: number | null;
}

export type HeatKind = "nodata" | "zero" | "value";

export interface HeatCell {
  dow: number;
  hour: number;
  views: number | null;
  sessions: number | null;
}

/** 7 x 24 grid indexed [dow - 1][hour]; missing slots are no-data. */
export function buildHeatGrid(rows: HeatRow[]): HeatCell[][] {
  const grid = Array.from({ length: 7 }, (_, d) =>
    Array.from({ length: 24 }, (_, hour) => ({ dow: d + 1, hour, views: null, sessions: null }) as HeatCell)
  );
  for (const r of rows) {
    if (r.dow >= 1 && r.dow <= 7 && r.hour >= 0 && r.hour <= 23) {
      grid[r.dow - 1][r.hour] = {
        dow: r.dow,
        hour: r.hour,
        views: r.views === null ? null : Number(r.views),
        sessions: r.sessions === null ? null : Number(r.sessions),
      };
    }
  }
  return grid;
}

export function heatKind(cell: HeatCell, metric: Metric): HeatKind {
  const v = cell[metric];
  return v === null ? "nodata" : v === 0 ? "zero" : "value";
}

export interface HeatInsights {
  total: number;
  max: number;
  busiest: HeatCell | null;
  /** Lowest non-zero slot; null when fewer than two slots have traffic. */
  quietest: HeatCell | null;
}

export function heatInsights(grid: HeatCell[][], metric: Metric): HeatInsights {
  let total = 0;
  let busiest: HeatCell | null = null;
  let quietest: HeatCell | null = null;
  let withTraffic = 0;
  for (const row of grid) {
    for (const cell of row) {
      const v = cell[metric];
      if (!v) continue;
      total += v;
      withTraffic++;
      if (!busiest || v > (busiest[metric] ?? 0)) busiest = cell;
      if (!quietest || v < (quietest[metric] ?? 0)) quietest = cell;
    }
  }
  return {
    total,
    max: busiest?.[metric] ?? 0,
    busiest,
    quietest: withTraffic >= 2 ? quietest : null,
  };
}

// ---------------------------------------------------------------- labels

const LABEL_STEPS = [1, 2, 3, 6, 12];

/** Smallest label step whose spacing is at least `minGapPx`. */
export function thinLabels(count: number, pitchPx: number, minGapPx = 28): number[] {
  const step = LABEL_STEPS.find((s) => s * pitchPx >= minGapPx) ?? 12;
  return Array.from({ length: count }, (_, i) => i).filter((i) => i % step === 0);
}

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** 0 -> "12a", 15 -> "3p" (axis labels). */
export function hourLabel(hour: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}${hour < 12 ? "a" : "p"}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** (2, 14) -> "Tuesday, 14:00 - 15:00" */
export function slotLabel(dow: number, hour: number): string {
  return `${WEEKDAYS[dow - 1]}, ${pad(hour)}:00 - ${pad((hour + 1) % 24)}:00`;
}

/** (2, 14) -> "Tue 14:00" */
export function shortSlotLabel(dow: number, hour: number): string {
  return `${WEEKDAYS[dow - 1].slice(0, 3)} ${pad(hour)}:00`;
}

export function shareLabel(percent: number): string {
  if (percent > 0 && percent < 0.1) return "<0.1%";
  return `${percent.toFixed(1)}%`;
}

export function periodLabel(timeframe: string): string {
  const label = TIMEFRAMES.find((t) => t.value === timeframe)?.label;
  const start = timeframeStart(timeframe);
  return label ?? (start ? formatRange(start.getTime(), timeframeEnd(timeframe)) : timeframe);
}
