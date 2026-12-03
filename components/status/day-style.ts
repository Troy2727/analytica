import type { DayState } from "@/lib/status-page";

/** Bar colour and legend text for each day state (shared by the server page and the client bars). */
export const DAY_STYLE: Record<DayState, { bar: string; label: string }> = {
  up: { bar: "bg-emerald-400/80", label: "Up" },
  short: { bar: "bg-amber-300", label: "Down under 5 min" },
  outage: { bar: "bg-orange-400", label: "Down 5 to 60 min" },
  long: { bar: "bg-red-500", label: "Down over 1 hour" },
  none: { bar: "bg-navy-800", label: "No data" },
};
