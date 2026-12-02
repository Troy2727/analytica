// Colour scale shared by the Audience map and heatmap. Pure, no React.
// Lightness strictly increases along RAMP, so the scale survives greyscale.

export const SURFACE = "#050a24"; // navy-950, the plot background
export const ZERO = "#0b1636"; // navy-900: occurred, no traffic
export const ZERO_OUTLINE = "#243364"; // navy-700
export const NO_DATA = "#1c2657"; // navy-800, always drawn with a hatch pattern
/** Steps 1..5: blue-600, cyan-600, teal-500, emerald-400, emerald-200. */
export const RAMP = ["#2563eb", "#0891b2", "#14b8a6", "#34d399", "#a7f3d0"] as const;

const WHITE = "#ffffff";

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG 2.x contrast ratio between two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Text colour for a cell filled with ramp step 1..5, or 0 for ZERO. */
export function textToneOn(step: number): string {
  return step <= 1 ? WHITE : SURFACE;
}

export interface Scale {
  /** Lower bound of each bucket, ascending. */
  bounds: number[];
  /** Ramp step 1..5 used by each bucket. */
  steps: number[];
}

/** Ramp step 1..5 for a value > 0, or 0 when the value is 0. */
export function bucketOf(scale: Scale, value: number): number {
  if (value <= 0) return 0;
  let i = -1;
  while (i + 1 < scale.bounds.length && scale.bounds[i + 1] <= value) i++;
  return i < 0 ? scale.steps[0] ?? 0 : scale.steps[i];
}

function spreadSteps(m: number): number[] {
  if (m === 1) return [5];
  return Array.from({ length: m }, (_, i) => Math.round(1 + (4 * i) / (m - 1)));
}

/** Quantile buckets on the non-zero values (the map: traffic is power-law). */
export function quantileScale(values: number[]): Scale {
  const s = values.filter((v) => v > 0).sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return { bounds: [], steps: [] };
  const k = Math.min(5, new Set(s).size);
  const bounds = [s[0]];
  for (let i = 1; i < k; i++) {
    let c = s[Math.floor((i * n) / k)];
    if (c <= bounds[i - 1]) {
      const next = s.find((v) => v > bounds[i - 1]);
      if (next === undefined) break;
      c = next;
    }
    bounds.push(c);
  }
  return { bounds, steps: spreadSteps(bounds.length) };
}

/** Equal-width buckets up to the peak (the heatmap: "how close to the busiest hour"). */
export function linearScale(max: number): Scale {
  if (max <= 0) return { bounds: [], steps: [] };
  const bounds: number[] = [];
  const steps: number[] = [];
  for (let j = 1; j <= 5; j++) {
    const lower = Math.floor((max * (j - 1)) / 5) + 1;
    const upper = Math.floor((max * j) / 5);
    if (upper >= lower) {
      bounds.push(lower);
      steps.push(j);
    }
  }
  return { bounds, steps };
}

export interface LegendStep {
  step: number;
  color: string;
  lower: number;
  /** Inclusive upper bound; null for the open-ended top bucket. */
  upper: number | null;
}

/** One entry per bucket that can hold a value, quiet to busy. */
export function legendSteps(scale: Scale, max: number | null = null): LegendStep[] {
  return scale.bounds.map((lower, i) => {
    const next = scale.bounds[i + 1];
    return {
      step: scale.steps[i],
      color: RAMP[scale.steps[i] - 1],
      lower,
      upper: next !== undefined ? next - 1 : max,
    };
  });
}
