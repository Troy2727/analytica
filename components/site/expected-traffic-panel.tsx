"use client";

import { Info, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from "recharts";
import { DocsLink, Panel } from "@/components/site/panel";
import { Button } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { isMissingTable, supabase } from "@/lib/supabase";
import { FORECAST, forecast, panelSpan, readiness, toHourly, type ForecastPoint, type HourRow, type Readiness } from "@/lib/traffic-forecast";
import { cn } from "@/lib/utils";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SHOWN_DAYS = 7;
const PHONE = { past: 2, future: 1 };
const DESKTOP = { past: SHOWN_DAYS, future: FORECAST.horizonHours / 24 };

const COLORS = { actual: "#34d399", expected: "#93c5fd", band: "#60a5fa", below: "#f87171" };
const config = {
  actual: { label: "Actual", color: COLORS.actual },
  expected: { label: "Expected", color: COLORS.expected },
  band: { label: "Normal range", color: COLORS.band },
} satisfies ChartConfig;

const RPC_MISSING = ["PGRST202", "42883"];
const notSetUp = (error: unknown) => isMissingTable(error) || RPC_MISSING.includes((error as { code?: string } | null)?.code ?? "");

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "notSetUp" }
  | { kind: "ready"; points: ForecastPoint[]; ready: Readiness; now: number; lastAlert: string | null };

const READY_CHIP: Record<Readiness["state"], (r: Readiness) => { label: string; className: string }> = {
  ready: () => ({ label: "Ready", className: "bg-emerald-500/15 text-emerald-400" }),
  learning: (r) => ({ label: `Learning · ${r.state === "learning" ? r.days : 0} of ${FORECAST.readyDays} days`, className: "bg-amber-500/15 text-amber-400" }),
  low_traffic: () => ({ label: "Not enough traffic for alerts yet", className: "bg-navy-800/60 text-neutral-400" }),
};

const dayTick = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: "short", day: "numeric" });
const hourLabel = (ms: number) => new Date(ms).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const dateTime = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const round = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);

/** Local midnights inside [from, to], for day ticks. */
function midnights(from: number, to: number): number[] {
  const d = new Date(from);
  d.setHours(24, 0, 0, 0);
  const ticks: number[] = [];
  for (let t = d.getTime(); t <= to; t += DAY) ticks.push(t);
  return ticks;
}

function usePhone(): boolean {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 639px)");
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

/**
 * Page views per hour over the last week, drawn on the range we expect for each
 * hour (the same hour of the same weekday in the last 4 weeks), carried on 2 days
 * ahead. Hours below the range are marked; the Traffic alert uses the same rule.
 */
export default function ExpectedTrafficPanel({ domain }: { domain: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [howOpen, setHowOpen] = useState(false);
  const phone = usePhone();

  const load = useCallback(async () => {
    const now = Date.now();
    const { from, to } = panelSpan(now, SHOWN_DAYS);
    const [hours, alert] = await Promise.all([
      supabase.rpc("hourly_page_views", { p_domain: domain, p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString() }),
      supabase.from("alert_events").select("created_at").eq("domain", domain).eq("kind", "traffic_drop").order("created_at", { ascending: false }).limit(1),
    ]);
    if (hours.error) {
      if (notSetUp(hours.error)) setState({ kind: "notSetUp" });
      else {
        console.error("Loading expected traffic failed:", hours.error);
        setState({ kind: "error" });
      }
      return;
    }
    const data = toHourly((hours.data ?? []) as HourRow[], from, to);
    const start = Math.floor(now / HOUR) * HOUR - SHOWN_DAYS * DAY;
    setState({
      kind: "ready",
      points: forecast(data, start, now + FORECAST.horizonHours * HOUR, now),
      ready: readiness(data, now),
      now,
      lastAlert: (alert.data?.[0]?.created_at as string | undefined) ?? null,
    });
  }, [domain]);

  useEffect(() => {
    load();
  }, [load]);

  const shown = useMemo(() => {
    if (state.kind !== "ready") return [];
    const span = phone ? PHONE : DESKTOP;
    const from = state.now - span.past * DAY;
    const to = state.now + span.future * DAY;
    return state.points
      .filter((p) => p.t >= from - HOUR && p.t <= to)
      .map((p) => ({
        t: p.t,
        actual: p.actual,
        expected: round(p.expected),
        base: p.lower === null ? null : round(p.lower),
        band: p.lower === null || p.upper === null ? null : round(p.upper - p.lower),
        upper: round(p.upper),
        below: p.below ? p.actual : null,
      }));
  }, [state, phone]);

  const belowCount = shown.filter((p) => p.below !== null).length;
  const hasBand = shown.some((p) => p.band !== null);
  const chip = state.kind === "ready" ? READY_CHIP[state.ready.state](state.ready) : null;

  return (
    <Panel data-testid="expected-traffic">
      <CardHeader className="flex flex-col gap-3 border-b border-navy-800 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2 text-xl font-bold text-white">
            <TrendingUp aria-hidden className="size-5 text-blue-400" />
            Expected traffic
          </CardTitle>
          <CardDescription className="text-neutral-400">Page views per hour against the range we expect for that hour of the week</CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {chip && (
            <span data-testid="forecast-readiness" className={cn("rounded-full px-3 py-1 text-xs font-semibold", chip.className)}>
              {chip.label}
            </span>
          )}
          <Button size="sm" variant="outline" className="border-navy-800 bg-navy-900/20 text-neutral-100 hover:bg-navy-900/80" onClick={() => setHowOpen(true)}>
            <Info aria-hidden className="mr-1 size-4" /> How it works
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-2 pt-4 sm:p-6">
        {state.kind === "notSetUp" ? (
          <p className="py-8 text-center text-sm text-neutral-400">
            Expected traffic isn&apos;t set up on this server yet. See the <DocsLink />.
          </p>
        ) : state.kind === "error" ? (
          <p className="py-8 text-center text-sm text-red-400">
            Couldn&apos;t load expected traffic.{" "}
            <button type="button" className="underline hover:text-red-300" onClick={load}>
              Try again
            </button>
          </p>
        ) : state.kind === "loading" ? (
          <div className="h-[280px] animate-pulse rounded-lg bg-navy-800/40 motion-reduce:animate-none" aria-busy="true" />
        ) : (
          <>
            {state.ready.state === "learning" && (
              <p className="mb-3 px-2 text-sm text-amber-300">
                {state.ready.days === 0
                  ? "No page views yet. The range appears once there are 2 weeks of traffic to learn from."
                  : `Learning your traffic pattern: ${state.ready.days} of ${FORECAST.readyDays} days so far. The range fills in as earlier weeks become available.`}
              </p>
            )}
            {state.ready.state === "low_traffic" && (
              <p className="mb-3 px-2 text-sm text-neutral-400">
                Alerts start at about {Math.ceil(FORECAST.minExpected / FORECAST.alertHours)} page views an hour; this site averages{" "}
                {state.ready.perHour.toFixed(1)}.
              </p>
            )}
            <ChartContainer config={config} className="aspect-auto h-[280px] w-full">
              <ComposedChart data={shown} margin={{ left: 0, right: 8, top: 8 }}>
                <CartesianGrid vertical={false} stroke="#1f2a44" />
                <XAxis
                  dataKey="t"
                  type="number"
                  scale="time"
                  domain={["dataMin", "dataMax"]}
                  ticks={shown.length ? midnights(shown[0].t, shown[shown.length - 1].t) : []}
                  tickFormatter={dayTick}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  tick={{ fill: "#9CA3AF", fontSize: 12 }}
                />
                <YAxis tickLine={false} axisLine={false} width={40} allowDecimals={false} tick={{ fill: "#9CA3AF", fontSize: 12 }} />
                <ReferenceLine x={state.now} stroke="#9CA3AF" strokeDasharray="3 3" label={{ value: "Now", fill: "#9CA3AF", fontSize: 11, position: "insideTopLeft" }} />
                <ChartTooltip
                  cursor={{ stroke: "#525252" }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as (typeof shown)[number];
                    return (
                      <div className="rounded-md border border-navy-800 bg-navy-900 px-3 py-2 text-sm shadow-lg">
                        <p className="mb-1 text-xs text-neutral-400">{hourLabel(p.t)}</p>
                        {p.actual !== null && (
                          <p className={cn("font-semibold", p.below !== null ? "text-red-400" : "text-emerald-400")}>
                            {p.actual} page views{p.below !== null ? " · below normal" : ""}
                          </p>
                        )}
                        {p.expected !== null ? (
                          <p className="text-neutral-300">
                            Expected {Math.round(p.expected)} (normal {Math.round(p.base ?? 0)}–{Math.round(p.upper ?? 0)})
                          </p>
                        ) : (
                          <p className="text-neutral-500">Not enough history for this hour yet</p>
                        )}
                      </div>
                    );
                  }}
                />
                <Area dataKey="base" stackId="band" stroke="none" fill="transparent" activeDot={false} isAnimationActive={false} connectNulls={false} />
                <Area dataKey="band" stackId="band" stroke="none" fill={COLORS.band} fillOpacity={0.18} activeDot={false} isAnimationActive={false} connectNulls={false} />
                <Line dataKey="expected" type="monotone" stroke={COLORS.expected} strokeWidth={1.25} strokeDasharray="4 3" dot={false} isAnimationActive={false} connectNulls={false} />
                <Line dataKey="actual" type="linear" stroke={COLORS.actual} strokeWidth={1.75} dot={false} isAnimationActive={false} connectNulls={false} />
                <Line dataKey="below" stroke="none" dot={{ r: 3.5, fill: COLORS.below, stroke: COLORS.below }} activeDot={false} isAnimationActive={false} />
              </ComposedChart>
            </ChartContainer>
            <ul className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 px-2 text-xs text-neutral-400" aria-label="Legend">
              <li className="flex items-center gap-1.5">
                <span aria-hidden className="h-0.5 w-4 rounded" style={{ background: COLORS.actual }} /> Actual
              </li>
              <li className="flex items-center gap-1.5">
                <span aria-hidden className="h-0 w-4 border-t border-dashed" style={{ borderColor: COLORS.expected }} /> Expected
              </li>
              <li className="flex items-center gap-1.5">
                <span aria-hidden className="h-3 w-4 rounded-sm" style={{ background: COLORS.band, opacity: 0.35 }} /> Normal range
              </li>
              <li className="flex items-center gap-1.5">
                <span aria-hidden className="size-2 rounded-full" style={{ background: COLORS.below }} /> Below range
                {belowCount > 0 && <span className="text-red-400">({belowCount} h)</span>}
              </li>
            </ul>
            {!hasBand && state.ready.state !== "learning" && <p className="mt-2 px-2 text-xs text-neutral-500">No range for this period yet.</p>}
          </>
        )}
      </CardContent>

      <Dialog open={howOpen} onOpenChange={setHowOpen}>
        <DialogContent className="max-h-[90vh] w-[calc(100%-16px)] max-w-md overflow-y-auto border-navy-800 bg-navy-900 text-neutral-100">
          <DialogHeader>
            <DialogTitle>How expected traffic works</DialogTitle>
            <DialogDescription className="text-neutral-400">A range per hour, learned from your own traffic. No setup needed.</DialogDescription>
          </DialogHeader>
          <dl className="divide-y divide-navy-800 rounded-lg border border-navy-800 text-sm">
            {[
              ["History used", `The same hour of the same weekday in the last ${FORECAST.weeks} weeks`],
              ["Expected", "The middle (median) of those weeks"],
              ["Normal range", "Expected ± twice the usual spread, never narrower than normal count noise"],
              ["Interval", "1 hour, in UTC (around daylight-saving changes the pattern is an hour off for a week)"],
              ["Looks ahead", `${FORECAST.horizonHours / 24} days`],
              ["Ready after", `${FORECAST.readyDays} days of traffic`],
              [
                "Traffic alert",
                `The last ${FORECAST.alertHours} finished hours together are below the range and at most ${Math.round(FORECAST.maxShare * 100)}% of expected, with at least ${FORECAST.minExpected} views expected. Turn it on or off in Settings → Alerts.`,
              ],
              ["Last alert", state.kind === "ready" && state.lastAlert ? dateTime(state.lastAlert) : "None yet"],
            ].map(([term, detail]) => (
              <div key={term} className="grid grid-cols-[7.5rem_1fr] gap-3 p-3">
                <dt className="text-neutral-400">{term}</dt>
                <dd className="text-neutral-100">{detail}</dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
