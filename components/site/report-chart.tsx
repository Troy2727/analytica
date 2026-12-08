"use client";

import { Area, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { lineKey, type SeriesPoint } from "@/lib/report-series";
import { cn } from "@/lib/utils";

/** Line colors in plotting order; Total is drawn apart, dashed with a soft fill. */
export const LINE_COLORS = ["#60a5fa", "#34d399", "#a78bfa", "#f472b6", "#fbbf24", "#2dd4bf", "#fb923c", "#94a3b8"];
const TOTAL_COLOR = "#93c5fd";
const TOTAL = "Total";

const hourLabel = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric" });
const shortDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });

interface Props {
  points: SeriesPoint[];
  keys: string[]; // plotted lines' labels, in color order
  hourly: boolean;
  unit: string; // "Visits", "Events"
  highlight: string | null; // a label, or "Total"
  onHighlight: (label: string | null) => void;
}

/** A line per plotted row plus a dashed Total, with a legend that highlights a line on hover or focus. */
export default function ReportChart({ points, keys, hourly, unit, highlight, onHighlight }: Props) {
  const legend = [
    { field: "total", label: TOTAL, color: TOTAL_COLOR },
    ...keys.map((label, i) => ({ field: lineKey(i), label, color: LINE_COLORS[i % LINE_COLORS.length] })),
  ];
  const config: ChartConfig = Object.fromEntries(legend.map((l) => [l.field, { label: l.label, color: l.color }]));
  const dim = (label: string) => highlight !== null && highlight !== label;

  return (
    <div className="space-y-3">
      <ChartContainer config={config} className="h-[240px] w-full md:h-[280px]">
        <ComposedChart accessibilityLayer data={points} margin={{ left: 0, right: 12, top: 8 }}>
          <defs>
            <linearGradient id="report-total-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={TOTAL_COLOR} stopOpacity={0.25} />
              <stop offset="100%" stopColor={TOTAL_COLOR} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="#1e293b" strokeDasharray="3 3" />
          <XAxis dataKey="at" tickLine={false} axisLine={false} tickMargin={10} minTickGap={24} tick={{ fill: "#9CA3AF", fontSize: 12 }} tickFormatter={hourly ? hourLabel : shortDay} />
          <YAxis tickLine={false} axisLine={false} allowDecimals={false} width={40} tick={{ fill: "#9CA3AF", fontSize: 12 }} />
          <ChartTooltip
            cursor={{ stroke: "#525252", strokeWidth: 1 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0].payload as SeriesPoint;
              return (
                <div className="min-w-[180px] space-y-1.5 rounded-xl border border-blue-400/20 bg-slate-950/90 px-3 py-2 shadow-xl shadow-black/40 backdrop-blur-md">
                  <p className="text-sm text-neutral-300">{hourly ? `${shortDay(point.at)}, ${hourLabel(point.at)}` : shortDay(point.at)}</p>
                  <p className="text-xs font-semibold uppercase text-neutral-400">{unit}</p>
                  {legend.map((l) => (
                    <p key={l.field} className="flex items-center justify-between gap-3 text-sm text-neutral-300">
                      <span className="flex min-w-0 items-center">
                        <span className="mr-2 size-2 shrink-0 rounded-full" style={{ backgroundColor: l.color }} />
                        <span className="max-w-[180px] truncate">{l.label}</span>
                      </span>
                      <span className="font-bold text-white">{point[l.field] ?? 0}</span>
                    </p>
                  ))}
                </div>
              );
            }}
          />
          <Area
            dataKey="total"
            type="monotone"
            stroke={TOTAL_COLOR}
            strokeDasharray="4 4"
            strokeWidth={1.5}
            fill="url(#report-total-fill)"
            strokeOpacity={dim(TOTAL) ? 0.2 : 1}
            fillOpacity={dim(TOTAL) ? 0.2 : 1}
            isAnimationActive={false}
          />
          {legend.slice(1).map((l) => (
            <Line
              key={l.field}
              dataKey={l.field}
              name={l.label}
              type="monotone"
              stroke={l.color}
              strokeWidth={highlight === l.label ? 3 : 2}
              strokeOpacity={dim(l.label) ? 0.2 : 1}
              dot={false}
              isAnimationActive={false}
            />
          ))}
        </ComposedChart>
      </ChartContainer>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 px-1" aria-label="Chart legend">
        {legend.map((l) => (
          <li key={l.field}>
            <button
              type="button"
              aria-label={`Highlight ${l.label} line`}
              onMouseEnter={() => onHighlight(l.label)}
              onMouseLeave={() => onHighlight(null)}
              onFocus={() => onHighlight(l.label)}
              onBlur={() => onHighlight(null)}
              className={cn(
                "flex items-center gap-1.5 rounded-sm text-xs text-neutral-300 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                dim(l.label) && "opacity-40"
              )}
            >
              <span
                className={cn("size-2.5 rounded-full", l.field === "total" && "border border-dashed border-blue-200 bg-transparent")}
                style={l.field === "total" ? undefined : { backgroundColor: l.color }}
              />
              <span className="max-w-[160px] truncate">{l.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
