"use client";

import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { burnSeries, burndown, formatBurn, formatSli, sliSeries, type SeriesPoint } from "@/lib/health-targets";

const GOOD = "#34d399";
const LINE = "#60a5fa";
const AXIS = { fill: "#9CA3AF", fontSize: 12 };
const GRID = "#1f2a44";

const config = { value: { label: "Value", color: LINE } } satisfies ChartConfig;

const shortDay = (ms: number) => new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
const dateTime = (ms: number) => new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

type Point = { t: number; value: number | null };

function Tip({ active, payload, format }: { active?: boolean; payload?: { payload: Point }[]; format: (v: number | null) => string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-md border border-navy-800 bg-navy-900 px-3 py-2 shadow-lg">
      <p className="text-xs text-neutral-400">{dateTime(p.t)}</p>
      <p className="text-sm font-semibold text-white">{format(p.value)}</p>
    </div>
  );
}

const xAxis = (
  <XAxis
    dataKey="t"
    type="number"
    scale="time"
    domain={["dataMin", "dataMax"]}
    tickLine={false}
    axisLine={false}
    tickMargin={8}
    minTickGap={40}
    tick={AXIS}
    tickFormatter={shortDay}
  />
);

/** The small burndown line in a list row. */
export function BurndownSparkline({ series, target }: { series: SeriesPoint[]; target: number }) {
  const data = burndown(series, target).map((p) => ({ t: Date.parse(p.bucket), value: p.remaining * 100 }));
  if (!data.length) return <span className="text-xs text-neutral-500">No data</span>;
  const low = Math.min(0, ...data.map((d) => d.value));
  return (
    <ChartContainer config={config} className="aspect-auto h-7 w-20" aria-hidden>
      <LineChart data={data} margin={{ top: 2, bottom: 2, left: 0, right: 0 }}>
        <YAxis hide domain={[low, 100]} />
        <Line dataKey="value" type="linear" stroke={GOOD} strokeWidth={1.5} dot={false} isAnimationActive={false} />
      </LineChart>
    </ChartContainer>
  );
}

/** Share of good events per hour, with the target as a dashed line. */
export function SliChart({ series, target, className = "h-[220px]" }: { series: SeriesPoint[]; target: number; className?: string }) {
  const data: Point[] = sliSeries(series).map((p) => ({ t: Date.parse(p.bucket), value: p.sli === null ? null : p.sli * 100 }));
  // Zoom to the band around the target; one bad hour dips to the bottom edge instead of flattening the chart.
  const floor = Math.max(0, Math.floor(target - Math.max(5, (100 - target) * 2)));
  return (
    <ChartContainer config={config} className={`aspect-auto w-full ${className}`}>
      <AreaChart data={data} margin={{ left: 0, right: 8, top: 8 }}>
        <defs>
          <linearGradient id="sli-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={GOOD} stopOpacity={0.35} />
            <stop offset="100%" stopColor={GOOD} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke={GRID} />
        {xAxis}
        <YAxis domain={[floor, 100]} allowDataOverflow tickLine={false} axisLine={false} width={44} tick={AXIS} tickFormatter={(v: number) => `${v}%`} />
        <ReferenceLine y={target} stroke="#fbbf24" strokeDasharray="5 5" label={{ value: "Target", fill: "#fbbf24", fontSize: 11, position: "insideBottomRight" }} />
        <ChartTooltip cursor={{ stroke: "#525252" }} content={<Tip format={(v) => (v === null ? "No events" : formatSli(v / 100))} />} />
        <Area dataKey="value" type="monotone" stroke={GOOD} strokeWidth={1.5} fill="url(#sli-fill)" connectNulls={false} isAnimationActive={false} />
      </AreaChart>
    </ChartContainer>
  );
}

/** Remaining budget from the start of the window to now. */
export function BurndownChart({ series, target }: { series: SeriesPoint[]; target: number }) {
  const data: Point[] = burndown(series, target).map((p) => ({ t: Date.parse(p.bucket), value: p.remaining * 100 }));
  const low = Math.min(0, ...data.map((d) => d.value ?? 0));
  return (
    <ChartContainer config={config} className="aspect-auto h-[220px] w-full">
      <LineChart data={data} margin={{ left: 0, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        {xAxis}
        <YAxis domain={[Math.floor(low), 100]} tickLine={false} axisLine={false} width={44} tick={AXIS} tickFormatter={(v: number) => `${v}%`} />
        <ReferenceLine y={0} stroke="#f87171" strokeDasharray="5 5" />
        <ChartTooltip cursor={{ stroke: "#525252" }} content={<Tip format={(v) => (v === null ? "—" : `${v.toFixed(1)}% left`)} />} />
        <Line dataKey="value" type="linear" stroke={GOOD} strokeWidth={2} dot={false} isAnimationActive={false} />
      </LineChart>
    </ChartContainer>
  );
}

/** How fast the budget burns each hour; 1× is exactly on pace. */
export function BurnRateChart({ series, target }: { series: SeriesPoint[]; target: number }) {
  const data: Point[] = burnSeries(series, target).map((p) => ({ t: Date.parse(p.bucket), value: p.burn }));
  return (
    <ChartContainer config={config} className="aspect-auto h-[220px] w-full">
      <LineChart data={data} margin={{ left: 0, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        {xAxis}
        <YAxis domain={[0, (max: number) => Math.max(2, Math.ceil(max))]} tickLine={false} axisLine={false} width={44} tick={AXIS} tickFormatter={(v: number) => `${v}×`} />
        <ReferenceLine y={1} stroke="#fbbf24" strokeDasharray="5 5" label={{ value: "On pace", fill: "#fbbf24", fontSize: 11, position: "insideTopRight" }} />
        <ChartTooltip cursor={{ stroke: "#525252" }} content={<Tip format={(v) => (v === null ? "No events" : formatBurn(v))} />} />
        <Line dataKey="value" type="linear" stroke={LINE} strokeWidth={1.5} dot={false} connectNulls={false} isAnimationActive={false} />
      </LineChart>
    </ChartContainer>
  );
}
