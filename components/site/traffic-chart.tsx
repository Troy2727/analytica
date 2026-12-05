"use client";

import { Eye } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChangeBadge } from "@/components/site/change-badge";
import { MarkerCard, MarkerPinShape, type OpenPin, pinColor } from "@/components/site/chart-markers";
import { Panel } from "@/components/site/panel";
import { Skeleton } from "@/components/site/skeleton";
import { Switch } from "@/components/site/switch";
import useElementSize from "@/hooks/useElementSize";
import { METRICS, type Metric } from "@/lib/analytics";
import {
  type Bucket,
  bucketStart,
  buildBuckets,
  type ComparedBucket,
  mergeBuckets,
  previousBucketMoment,
  shiftRows,
} from "@/lib/buckets";
import { changeOf } from "@/lib/compare";
import { formatDuration } from "@/lib/format";
import { addImportedDays, type ImportedDay } from "@/lib/imported";
import { crowdPins, type MarkerPin, pinsOf, type SharedMarker } from "@/lib/markers";
import type { PeriodData } from "@/lib/queries";
import { isHourly, withinTimeframe } from "@/lib/timeframe";
import { cn } from "@/lib/utils";
import type { PageView, Visit } from "@/types";

// Tab order; the first two keep their original colors.
const SERIES = {
  pageViews: { label: METRICS.pageViews.label, color: "#34d399" },
  visits: { label: METRICS.visits.label, color: "#60a5fa" },
  bounceRate: { label: METRICS.bounceRate.label, color: "#a78bfa" },
  visitDuration: { label: METRICS.visitDuration.label, color: "#2dd4bf" },
} satisfies ChartConfig & Record<Metric, unknown>;

export type Series = Metric;

/** The previous period, ready to draw: its rows and how far to shift them onto the current window. */
export interface ChartComparison {
  previous: PeriodData;
  windowMs: number;
  asOf: number;
}

/** Per-series Y axis: bounce is a fixed 0-100% scale, duration is formatted as time. */
const Y_AXIS: Partial<Record<Series, { width: number; domain?: [number, number]; ticks?: number[]; format: (v: number) => string }>> = {
  bounceRate: { width: 48, domain: [0, 100], ticks: [0, 20, 40, 60, 80, 100], format: (v) => `${v}%` },
  visitDuration: { width: 76, format: (v) => formatDuration(v) },
};

const hourLabel = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric" });
const shortDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const longDay = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

// A bucket with no traffic, added where a marker falls between data points so its line has an x position.
const EMPTY_BUCKET = { pageViews: 0, visits: 0, bounceRate: null, visitDuration: null };
const EMPTY_PREVIOUS = { prev_pageViews: 0, prev_visits: 0, prev_bounceRate: null, prev_visitDuration: null };
const CLOSE_DELAY_MS = 150;
const MIN_PIN_GAP_PX = 26; // a little less than a pin's 28 px tap target

export default function TrafficChart({
  pageViews,
  visits,
  timeframe,
  series,
  onSeriesChange,
  comparison,
  imported,
  markers = [],
  highlightAt = null,
  domain,
  loading = false,
}: {
  pageViews: PageView[];
  visits: Visit[];
  timeframe: string;
  series: Series;
  onSeriesChange: (series: Series) => void;
  comparison?: ChartComparison | null;
  /** Imported daily totals to add (day charts only: imports never reach the last 24 hours). */
  imported?: ImportedDay[];
  /** Deploys and other moments, drawn as dashed lines with a pin on the time axis. */
  markers?: SharedMarker[];
  /** A marker's time: its pin pulses (picked from the Markers list). */
  highlightAt?: string | null;
  /** Remembers the Markers switch per site. */
  domain?: string;
  /** The period is changing: a placeholder covers the plot and the Markers switch is hidden. */
  loading?: boolean;
}) {
  const hourly = isHourly(timeframe);
  const fillId = `fill-${useId().replace(/:/g, "")}`;
  const [showMarkers, setShowMarkers] = useState(true);
  const storageKey = domain ? `analytica:markers:${domain}` : null;
  useEffect(() => {
    if (storageKey) setShowMarkers(localStorage.getItem(storageKey) !== "off");
  }, [storageKey]);
  const toggleMarkers = () => {
    const next = !showMarkers;
    setShowMarkers(next);
    setOpenPin(null);
    if (storageKey) localStorage.setItem(storageKey, next ? "on" : "off");
  };

  const pins = useMemo(() => pinsOf(markers, (iso) => bucketStart(iso, hourly)), [markers, hourly]);
  const shownPins = useMemo(() => (showMarkers ? pins : []), [showMarkers, pins]);

  const data: (Bucket | ComparedBucket)[] = useMemo(() => {
    const asOf = comparison?.asOf;
    const native = buildBuckets(withinTimeframe(pageViews, timeframe, asOf), withinTimeframe(visits, timeframe, asOf), hourly);
    const current = hourly ? native : addImportedDays(native, imported ?? []);
    if (!comparison) return current;
    const { previous, windowMs } = comparison;
    const previousNative = buildBuckets(shiftRows(previous.pageViews, windowMs), shiftRows(previous.visits, windowMs), hourly);
    return mergeBuckets(current, hourly ? previousNative : addImportedDays(previousNative, previous.imported?.daily ?? [], windowMs));
  }, [pageViews, visits, timeframe, hourly, comparison, imported]);

  const chartData = useMemo(() => {
    const have = new Set(data.map((b) => b.start));
    const extra = shownPins
      .filter((pin) => !have.has(pin.start))
      .map((pin) => ({ start: pin.start, ...EMPTY_BUCKET, ...(comparison ? EMPTY_PREVIOUS : {}) }) as Bucket | ComparedBucket);
    return extra.length ? [...data, ...extra].sort((a, b) => a.start - b.start) : data;
  }, [data, shownPins, comparison]);

  const containerRef = useRef<HTMLDivElement>(null);
  const bounds = useElementSize(containerRef);
  // Points are evenly spaced across the plot (a category axis), so nearby pins can crowd on a phone.
  const yAxisWidth = Y_AXIS[series]?.width ?? 60;
  const groups = useMemo(() => {
    const index = new Map(chartData.map((b, i) => [b.start, i]));
    const plot = bounds.width - yAxisWidth - 24;
    const step = bounds.width > 0 && chartData.length > 1 ? plot / (chartData.length - 1) : Infinity;
    return crowdPins(shownPins, (start) => index.get(start) ?? 0, step, MIN_PIN_GAP_PX);
  }, [chartData, shownPins, bounds.width, yAxisWidth]);
  const highlightStart = highlightAt ? bucketStart(highlightAt, hourly) : null;
  const isHighlighted = (group: MarkerPin) =>
    highlightStart !== null && group.markers.some((m) => bucketStart(m.at, hourly) === highlightStart);
  const [openPin, setOpenPin] = useState<OpenPin | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const closeSoon = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setOpenPin((open) => (open?.pinned ? open : null)), CLOSE_DELAY_MS);
  };
  useEffect(() => cancelClose, []);
  const closeCard = useCallback(() => setOpenPin(null), []);
  const openCard = (pin: MarkerPin, target: Element, pinned: boolean) => {
    cancelClose();
    const box = containerRef.current?.getBoundingClientRect();
    const dot = target.getBoundingClientRect();
    if (!box) return;
    setOpenPin((open) => {
      // A second click on the pin that is already pinned closes it.
      if (pinned && open?.pinned && open.pin.start === pin.start) return null;
      if (!pinned && open?.pinned) return open;
      return { pin, pinned, x: dot.left + dot.width / 2 - box.left, y: dot.top + dot.height / 2 - box.top };
    });
  };

  const yAxis = Y_AXIS[series];
  const previousKey = `prev_${series}` as const;
  const noSessionData =
    Boolean(yAxis) && data.every((b) => b[series] === null && (!comparison || (b as ComparedBucket)[previousKey] === null));
  const label = hourly ? hourLabel : longDay;
  const metric = METRICS[series];
  const previousLabel = (start: number) => label(previousBucketMoment(start, comparison!.windowMs, hourly));

  return (
    <Panel>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-3 text-base text-neutral-300 md:text-lg lg:text-xl">
          Analytics Graph
          <span className="flex items-center gap-4">
            {pins.length > 0 && !loading && (
              <span className="flex items-center gap-2 text-xs font-normal text-neutral-400 md:text-sm">
                Markers
                <Switch checked={showMarkers} disabled={false} label="Show markers" onChange={toggleMarkers} />
              </span>
            )}
            <Eye className="h-7 w-7" />
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent ref={containerRef} className="relative -ml-12 -mr-2 flex pb-0">
        {openPin && <MarkerCard open={openPin} bounds={bounds} onClose={closeCard} onHover={(inside) => (inside ? cancelClose() : closeSoon())} />}
        {loading && <Skeleton className="absolute bottom-6 left-[72px] right-8 top-0 rounded-md" />}
        {noSessionData && !loading && (
          <p className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center pl-12 text-sm text-neutral-400">
            No session data yet for this range
          </p>
        )}
        <ChartContainer config={SERIES} className={cn("max-h-[500px] min-h-[200px] w-full", loading && "invisible")}>
          <AreaChart accessibilityLayer data={chartData} margin={{ left: 12, right: 12, top: 4 }}>
            <defs>
              <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={SERIES[series].color} stopOpacity={0.45} />
                <stop offset="100%" stopColor={SERIES[series].color} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="#1e293b" strokeDasharray="3 3" />
            <XAxis
              dataKey="start"
              tickLine={false}
              axisLine={false}
              tickMargin={10}
              tick={{ fill: "#9CA3AF" }}
              tickFormatter={hourly ? hourLabel : shortDay}
            />
            <YAxis
              key={`y-${series}`}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              tick={{ fill: "#9CA3AF", fontSize: 12 }}
              width={yAxis?.width ?? 60}
              domain={yAxis?.domain ?? [0, "auto"]}
              ticks={yAxis?.ticks}
              tickFormatter={yAxis?.format}
            />
            <ChartTooltip
              cursor={{ stroke: "#525252", strokeWidth: 1 }}
              content={({ active, payload, label: start }) => {
                if (!active || !payload?.length) return null;
                const bucket = payload[0].payload as ComparedBucket;
                const color = SERIES[series].color;
                if (!comparison) {
                  return (
                    <div className="rounded-xl border border-blue-400/20 bg-slate-950/90 px-3 py-2 shadow-xl shadow-black/40 backdrop-blur-md">
                      <p className="mb-1 text-sm text-neutral-300">{label(Number(start))}</p>
                      <p className="text-xs font-semibold uppercase text-neutral-400">{metric.label}</p>
                      <p className="flex items-center gap-2 text-sm font-bold text-white">
                        <span className="h-3 w-3 rounded-full" style={{ backgroundColor: color }} />
                        {metric.format(bucket[series])}
                      </p>
                    </div>
                  );
                }
                const now = bucket[series];
                const before = bucket[previousKey];
                return (
                  <div
                    data-testid="chart-tooltip"
                    className="min-w-[200px] max-w-[220px] space-y-2 rounded-xl border border-blue-400/20 bg-slate-950/90 px-3 py-2 shadow-xl shadow-black/40 backdrop-blur-md sm:max-w-[300px]"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-semibold uppercase text-neutral-300">{metric.label}</span>
                      <ChangeBadge
                        change={changeOf(metric.changeKind, now, before)}
                        kind={metric.changeKind}
                        lowerIsBetter={metric.lowerIsBetter}
                      />
                    </div>
                    {[
                      { key: "current", when: label(bucket.start), value: now, opacity: 1 },
                      { key: "previous", when: previousLabel(bucket.start), value: before, opacity: 0.45 },
                    ].map((row) => (
                      <p key={row.key} className="flex items-center justify-between gap-3 text-sm text-neutral-300">
                        <span className="flex items-center">
                          <span className="mr-2 size-2 rounded-full" style={{ backgroundColor: color, opacity: row.opacity }} />
                          {row.when}
                        </span>
                        <span className="font-bold text-white">{metric.format(row.value)}</span>
                      </p>
                    ))}
                  </div>
                );
              }}
            />
            {comparison && (
              <Area
                key={`prev-${series}`}
                dataKey={previousKey}
                name={`Previous ${SERIES[series].label}`}
                type="monotone"
                stroke={SERIES[series].color}
                strokeOpacity={0.45}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill={SERIES[series].color}
                fillOpacity={0.12}
                activeDot={{ r: 2.5, fill: SERIES[series].color, fillOpacity: 0.45 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            )}
            <Area
              key={series}
              dataKey={series}
              name={SERIES[series].label}
              type="monotone"
              stroke={SERIES[series].color}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill={`url(#${fillId})`}
              activeDot={{ r: 4, fill: SERIES[series].color, stroke: "#020617", strokeWidth: 2 }}
              connectNulls={false}
            />
            {shownPins.map((pin) => (
              <ReferenceLine
                key={`line-${pin.start}`}
                x={pin.start}
                stroke={pinColor(pin)}
                strokeOpacity={0.85}
                strokeWidth={highlightStart === pin.start ? 2 : 1}
                strokeDasharray="4 4"
              />
            ))}
            {groups.map((group) => (
              <ReferenceLine
                key={`pin-${group.start}`}
                x={group.start}
                strokeOpacity={0}
                label={(props: { viewBox?: { x?: number; y?: number; height?: number } }) => (
                  <MarkerPinShape
                    viewBox={props.viewBox}
                    pin={group}
                    highlighted={isHighlighted(group)}
                    onOpen={openCard}
                    onLeave={closeSoon}
                  />
                )}
              />
            ))}
          </AreaChart>
        </ChartContainer>
      </CardContent>
      <Tabs value={series} onValueChange={(value) => onSeriesChange(value as Series)} className="w-full px-6 pb-6 pt-4">
        <TabsList className="grid h-auto w-full grid-cols-2 border border-navy-900 bg-navy-900/30 p-1 backdrop-blur-sm sm:grid-cols-4">
          {(Object.keys(SERIES) as Series[]).map((key) => (
            <TabsTrigger
              key={key}
              value={key}
              className="data-[state=active]:bg-navy-800 data-[state=active]:text-white"
            >
              {SERIES[key].label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </Panel>
  );
}
