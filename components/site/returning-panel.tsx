"use client";

import { Repeat, UserPlus, Users } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Panel } from "@/components/site/panel";
import { StatTile, TileNumber } from "@/components/site/stat-tile";
import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
} from "@/components/ui/chart";
import { compactNumber, formatDuration } from "@/lib/format";
import { getReturningData, type ReturningData } from "@/lib/queries";
import {
  cameBack,
  dayKey,
  dayRange,
  newVsReturning,
  stillComingBack,
  timeByCohort,
} from "@/lib/returning";
import { timeframeEnd, timeframeStart } from "@/lib/timeframe";

const BLUE = "#3B82F6";
const EMERALD = "#10B981";
const AXIS = { fill: "#9CA3AF", fontSize: 12 };
const GRID = "#1f2a44";
const CURVE_DAYS = 42;
const LIFETIME_DAYS = 90; // Lifetime shows the last 90 days of first visits
const DAY_MS = 86_400_000;

const config = {
  a: { label: "a", color: BLUE },
  b: { label: "b", color: EMERALD },
} satisfies ChartConfig;

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "notSetUp" }
  | { kind: "ready"; data: ReturningData };

const NOT_SET_UP = ["PGRST202", "42883", "42703"]; // visitor_id or visitor_first_seen missing: migration 038 not applied

const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
const tickLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
const pct = (v: number | null) =>
  v === null ? "—" : `${v < 10 ? v.toFixed(1) : Math.round(v)}%`;

interface Props {
  domain: string;
  timeframe: string;
  asOf: number;
  timezone: string;
}

/** New and returning visitors, and how many come back: Audience tab. */
export default function ReturningPanel({
  domain,
  timeframe,
  asOf,
  timezone,
}: Props) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [series, setSeries] = useState<"new" | "returning">("new");

  const end = timeframeEnd(timeframe, asOf);
  const periodStart =
    timeframeStart(timeframe, asOf)?.getTime() ?? end - LIFETIME_DAYS * DAY_MS;
  // Visits go back far enough for the 42-day curve, and up to now for the next-day and week-later returns.
  const fetchStart = Math.min(periodStart, asOf - (CURVE_DAYS + 1) * DAY_MS);

  useEffect(() => {
    let live = true;
    setState({ kind: "loading" });
    getReturningData(domain, fetchStart, Math.max(end, asOf))
      .then((data) => live && setState({ kind: "ready", data }))
      .catch((error) => {
        if (!live) return;
        if (
          NOT_SET_UP.includes((error as { code?: string } | null)?.code ?? "")
        )
          setState({ kind: "notSetUp" });
        else {
          console.error("Loading returning visitors failed:", error);
          setState({ kind: "error" });
        }
      });
    return () => {
      live = false;
    };
  }, [domain, fetchStart, end, asOf]);

  const today = dayKey(asOf, timezone);
  const days = useMemo(
    () => dayRange(dayKey(periodStart, timezone), dayKey(end - 1, timezone)),
    [periodStart, end, timezone],
  );

  const computed = useMemo(() => {
    if (state.kind !== "ready") return null;
    const { visits, engagement, firstSeen } = state.data;
    const inPeriod = visits.filter((v) => {
      const t = Date.parse(v.created_at);
      return t >= periodStart && t < end;
    });
    return {
      split: newVsReturning(inPeriod, firstSeen, timezone, days),
      back: cameBack(visits, firstSeen, timezone, days, today),
      time: timeByCohort(visits, engagement, firstSeen, timezone, days, today),
      curve: stillComingBack(visits, firstSeen, timezone, today, CURVE_DAYS),
      any: visits.length > 0,
    };
  }, [state, periodStart, end, timezone, days, today]);

  const header = (
    <CardHeader className="border-b border-navy-800">
      <CardTitle className="flex items-center gap-2 text-xl font-bold text-white">
        <Repeat aria-hidden className="size-5 text-blue-400" />
        Returning visitors
      </CardTitle>
      <CardDescription className="text-neutral-400">
        Who visits for the first time, who comes back, and how many keep coming
        back.
      </CardDescription>
    </CardHeader>
  );

  if (state.kind === "loading") {
    return (
      <Panel aria-busy="true">
        {header}
        <CardContent className="p-4 sm:p-6">
          <div className="h-72 animate-pulse rounded-lg bg-navy-800/40" />
        </CardContent>
      </Panel>
    );
  }
  if (state.kind !== "ready" || !computed || !computed.any) {
    const text =
      state.kind === "error"
        ? "Returning visitors couldn't be loaded. Try again in a moment."
        : state.kind === "notSetUp"
          ? "Returning visitors aren't set up on this server yet."
          : "No visits with a visitor id yet. Visits count once the updated tracking script runs on your site.";
    return (
      <Panel>
        {header}
        <CardContent className="py-10 text-center">
          <p className="text-neutral-300">{text}</p>
        </CardContent>
      </Panel>
    );
  }

  const { split, back, time, curve } = computed;
  const tickEvery = Math.max(1, Math.ceil(days.length / 7));
  const ticks = days.filter((_, i) => i % tickEvery === 0);
  const xDays = {
    dataKey: "day",
    ticks,
    tickFormatter: tickLabel,
    tickLine: false,
    axisLine: false,
    tickMargin: 8,
    tick: AXIS,
  } as const;

  return (
    <Panel>
      {header}
      <CardContent className="space-y-8 p-4 sm:p-6">
        <section aria-label="New and returning visitors">
          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <StatTile
              icon={UserPlus}
              label="New visitors"
              value={
                <TileNumber
                  value={split.newVisitors}
                  text={compactNumber(split.newVisitors)}
                />
              }
              selected={series === "new"}
              onSelect={() => setSeries("new")}
            />
            <StatTile
              icon={Users}
              label="Returning visitors"
              value={
                <TileNumber
                  value={split.returningVisitors}
                  text={compactNumber(split.returningVisitors)}
                />
              }
              selected={series === "returning"}
              onSelect={() => setSeries("returning")}
            />
          </div>
          <ChartContainer
            config={config}
            className="mt-4 aspect-auto h-[240px] w-full"
          >
            <LineChart data={split.days} margin={{ left: 0, right: 8, top: 8 }}>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis {...xDays} />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={40}
                allowDecimals={false}
                tick={AXIS}
              />
              <ChartTooltip
                cursor={{ stroke: "#525252" }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as (typeof split.days)[number];
                  return (
                    <Tip title={dayLabel(p.day)}>
                      <TipRow
                        color={BLUE}
                        label={
                          series === "new"
                            ? "New visitors"
                            : "Returning visitors"
                        }
                        value={compactNumber(
                          series === "new" ? p.new : p.returning,
                        )}
                      />
                    </Tip>
                  );
                }}
              />
              <Line
                dataKey={series}
                stroke={BLUE}
                strokeWidth={1.75}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ChartContainer>
        </section>

        <div className="grid gap-8 lg:grid-cols-2">
          <Card
            title="Came back, by first-visit day"
            note="Share of each day's new visitors who visited again the next day, and seven days later."
          >
            <ChartContainer
              config={config}
              className="aspect-auto h-[220px] w-full"
            >
              <LineChart data={back} margin={{ left: 0, right: 8, top: 8 }}>
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis {...xDays} />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={44}
                  tick={AXIS}
                  tickFormatter={(v: number) => `${v}%`}
                />
                <ChartTooltip
                  cursor={{ stroke: "#525252" }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as (typeof back)[number];
                    return (
                      <Tip title={dayLabel(p.day)}>
                        <TipRow
                          color={BLUE}
                          label="Next day"
                          value={pct(p.day1)}
                        />
                        <TipRow
                          color={EMERALD}
                          label="After a week"
                          value={pct(p.day7)}
                        />
                      </Tip>
                    );
                  }}
                />
                <Line
                  dataKey="day1"
                  stroke={BLUE}
                  strokeWidth={1.75}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls={false}
                />
                <Line
                  dataKey="day7"
                  stroke={EMERALD}
                  strokeWidth={1.75}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              </LineChart>
            </ChartContainer>
            <Legend />
          </Card>

          <Card
            title="Time on site, by first-visit day"
            note="Average engaged time of the visitors who came back the next day, and seven days later."
          >
            <ChartContainer
              config={config}
              className="aspect-auto h-[220px] w-full"
            >
              <LineChart data={time} margin={{ left: 0, right: 8, top: 8 }}>
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis {...xDays} />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={68}
                  tick={AXIS}
                  tickFormatter={(v: number) => formatDuration(v)}
                />
                <ChartTooltip
                  cursor={{ stroke: "#525252" }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as (typeof time)[number];
                    return (
                      <Tip title={dayLabel(p.day)}>
                        <TipRow
                          color={BLUE}
                          label="Next day"
                          value={formatDuration(p.day1)}
                        />
                        <TipRow
                          color={EMERALD}
                          label="After a week"
                          value={formatDuration(p.day7)}
                        />
                      </Tip>
                    );
                  }}
                />
                <Line
                  dataKey="day1"
                  stroke={BLUE}
                  strokeWidth={1.75}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls={false}
                />
                <Line
                  dataKey="day7"
                  stroke={EMERALD}
                  strokeWidth={1.75}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              </LineChart>
            </ChartContainer>
            <Legend />
          </Card>
        </div>

        <Card
          title="Still coming back"
          note={`Visitors whose first visit was in the last ${CURVE_DAYS} days: the share active on each day since that first visit.`}
        >
          <ChartContainer
            config={config}
            className="aspect-auto h-[220px] w-full"
          >
            <LineChart data={curve} margin={{ left: 0, right: 8, top: 8 }}>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis
                dataKey="day"
                ticks={[0, 7, 14, 21, 28, 35, 42]}
                tickFormatter={(d: number) => `Day ${d}`}
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                tick={AXIS}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={44}
                domain={[0, 100]}
                tick={AXIS}
                tickFormatter={(v: number) => `${v}%`}
              />
              <ChartTooltip
                cursor={{ stroke: "#525252" }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as (typeof curve)[number];
                  return (
                    <Tip title={`Day ${p.day}`}>
                      <TipRow
                        color={BLUE}
                        label="Active visitors"
                        value={pct(p.active)}
                      />
                    </Tip>
                  );
                }}
              />
              <Line
                dataKey="active"
                stroke={BLUE}
                strokeWidth={1.75}
                dot={false}
                isAnimationActive={false}
                connectNulls={false}
              />
            </LineChart>
          </ChartContainer>
          <p className="mt-2 text-xs text-neutral-500">
            Last {CURVE_DAYS} days ending {tickLabel(today)}
          </p>
        </Card>
      </CardContent>
    </Panel>
  );
}

function Card({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={title}>
      <h3 className="text-sm font-semibold text-neutral-100">{title}</h3>
      <p className="mb-3 mt-0.5 text-xs text-neutral-500">{note}</p>
      {children}
    </section>
  );
}

function Legend() {
  return (
    <div className="mt-2 flex gap-4 text-xs text-neutral-400">
      <span className="flex items-center gap-1.5">
        <span className="h-0.5 w-4 rounded" style={{ backgroundColor: BLUE }} />
        Next day
      </span>
      <span className="flex items-center gap-1.5">
        <span
          className="h-0.5 w-4 rounded"
          style={{ backgroundColor: EMERALD }}
        />
        After a week
      </span>
    </div>
  );
}

function Tip({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-md border border-navy-800 bg-navy-900 px-3 py-2 text-sm shadow-lg">
      <p className="mb-1 text-xs text-neutral-400">{title}</p>
      {children}
    </div>
  );
}

function TipRow({
  color,
  label,
  value,
}: {
  color: string;
  label: string;
  value: string;
}) {
  return (
    <p className="flex items-center gap-2 text-neutral-200">
      <span className="h-0.5 w-3 rounded" style={{ backgroundColor: color }} />
      <span className="flex-1">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </p>
  );
}
