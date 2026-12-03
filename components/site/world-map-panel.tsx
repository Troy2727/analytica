"use client";

import { Globe2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ChartPopover, { type PopoverAt } from "@/components/site/chart-popover";
import ColorLegend from "@/components/site/color-legend";
import CountriesTable from "@/components/site/countries-table";
import { Panel } from "@/components/site/panel";
import { Button } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import useElementSize from "@/hooks/useElementSize";
import { METRIC_LABEL, mergeCountryRows, metricText, periodLabel, shareLabel, type CountryRow, type Metric } from "@/lib/audience";
import { bucketOf, legendSteps, quantileScale } from "@/lib/color-scale";
import { compactNumber } from "@/lib/format";
import { canDrawGlobe, loadCentroids, type Centroids } from "@/lib/geo/world";
import { LIVE_WINDOW_SECONDS } from "@/lib/live-visitors";

const WorldMap = dynamic(() => import("@/components/site/world-map"), { ssr: false });

const frame = "relative aspect-[5/4] overflow-hidden rounded-lg bg-[#050a24] sm:aspect-[2/1]";

interface Props {
  rows: CountryRow[];
  metric: Metric;
  timeframe: string;
  /** "live": rows are the Live now countries of the last few minutes. */
  mode?: "period" | "live";
  /** Live mode: countries that just got a page view. */
  rings?: { codes: string[]; at: number };
  /** Live mode: live data is unavailable, so no dots are shown. */
  liveOffline?: boolean;
}

const LIVE_PERIOD = `Last ${LIVE_WINDOW_SECONDS / 60} minutes`;

/** Visitors by country: a filled world map, its legend and a ranked table that is also the accessible path. */
export default function WorldMapPanel({ rows, metric, timeframe, mode = "period", rings, liveOffline = false }: Props) {
  const isLive = mode === "live";
  const [world, setWorld] = useState<Centroids | null>(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<{ a2: string; at: { x: number; y: number } } | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(frameRef);

  const mounted = useRef(true);
  const fetchWorld = useCallback(() => {
    setMapFailed(false);
    if (!canDrawGlobe()) {
      setMapFailed(true);
      return;
    }
    loadCentroids()
      .then((w) => mounted.current && setWorld(w))
      .catch((error) => {
        if (!mounted.current) return;
        console.error("Loading the map failed:", error);
        setMapFailed(true);
      });
  }, []);

  useEffect(() => {
    mounted.current = true;
    fetchWorld();
    return () => {
      mounted.current = false;
    };
  }, [fetchWorld]);

  const drawn = useMemo(() => (world ? new Set(world.keys()) : undefined), [world]);
  const summary = useMemo(() => mergeCountryRows(rows, metric, drawn), [rows, metric, drawn]);
  const located = summary.countries.filter((c) => c[metric] > 0);
  const scale = useMemo(() => quantileScale(located.map((c) => c[metric])), [located, metric]);
  const steps = useMemo(() => new Map(located.map((c) => [c.code, bucketOf(scale, c[metric])])), [located, scale, metric]);
  const byCode = useMemo(() => new Map(summary.countries.map((c) => [c.code, c])), [summary]);
  const unit = METRIC_LABEL[metric].many;

  const labelFor = (a2: string) => {
    const c = byCode.get(a2);
    return c
      ? `${c.name}, ${metricText(c[metric], metric)}, ${shareLabel(c.share)} of all traffic, rank ${c.rank} of ${summary.countries.length}`
      : a2;
  };

  const header = (
    <CardHeader className="border-b border-navy-800">
      <CardTitle className="flex items-center gap-2 text-xl font-bold text-white">
        <Globe2 aria-hidden className="size-5 text-blue-400" />
        {isLive ? "Live now" : "Visitor map"}
      </CardTitle>
      <CardDescription className="text-neutral-400">
        {summary.countries.length} {summary.countries.length === 1 ? "country" : "countries"} - {compactNumber(summary.total)} {unit}
        {isLive && ` in the last ${LIVE_WINDOW_SECONDS / 60} minutes`}
      </CardDescription>
    </CardHeader>
  );

  if (isLive && liveOffline) {
    return (
      <Panel>
        {header}
        <CardContent className="py-10 text-center">
          <p className="text-neutral-300">Live data is unavailable. The feed above keeps its last rows.</p>
        </CardContent>
      </Panel>
    );
  }

  if (summary.total === 0) {
    return (
      <Panel>
        {header}
        <CardContent className="py-10 text-center">
          <p className="text-neutral-300">{isLive ? "No one is on your site right now." : "No visitor locations in this period"}</p>
          <p className="mt-1 text-sm text-neutral-500">{isLive ? "Dots appear here as visitors arrive." : "Try a longer timeframe."}</p>
        </CardContent>
      </Panel>
    );
  }

  const details = (a2: string) => {
    const c = byCode.get(a2);
    const name = c?.name ?? new Intl.DisplayNames(["en"], { type: "region" }).of(a2) ?? a2;
    return {
      name,
      value: c && c[metric] > 0 ? metricText(c[metric], metric) : "No visits in this period",
      share: c ? `${shareLabel(c.share)} of all traffic - rank ${c.rank} of ${summary.countries.length}` : "",
    };
  };

  const popover: PopoverAt | null = hover
    ? (() => {
        const d = details(hover.a2);
        return {
          ...hover.at,
          lines: (
            <>
              <p className="text-sm font-semibold text-neutral-100">{d.name}</p>
              <p className="text-sm font-bold text-white">{d.value}</p>
              {d.share && <p className="text-xs text-neutral-400">{d.share}</p>}
              <p className="text-xs text-neutral-500">{isLive ? LIVE_PERIOD : periodLabel(timeframe)}</p>
            </>
          ),
        };
      })()
    : null;

  const notDrawn = summary.countries.filter((c) => !c.drawn);
  const readout = selected ? details(selected) : null;

  return (
    <Panel>
      {header}
      <CardContent className="grid gap-6 p-4 sm:p-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <div ref={frameRef} className={frame}>
            {mapFailed ? (
              <div className="grid size-full place-items-center p-4 text-center">
                <div>
                  <p className="text-sm text-neutral-300">The map couldn&apos;t load. The table has the same data.</p>
                  <Button variant="outline" size="sm" className="mt-3 border-navy-800 bg-navy-900/40" onClick={() => fetchWorld()}>
                    Try again
                  </Button>
                </div>
              </div>
            ) : world ? (
              <WorldMap
                centroids={world}
                countries={located.map((c) => ({ code: c.code, value: c[metric], step: steps.get(c.code) ?? 1 }))}
                valueText={labelFor}
                selected={selected}
                onSelect={setSelected}
                onHover={(a2, at) => setHover(a2 && at ? { a2, at } : null)}
                highlight={highlight}
                rings={isLive ? rings : undefined}
              />
            ) : (
              <div aria-busy="true" className="size-full animate-pulse bg-navy-800/40" />
            )}
            <ChartPopover at={popover} bounds={size} />
          </div>

          <ColorLegend
            steps={legendSteps(scale)}
            activeStep={hover ? steps.get(hover.a2) ?? null : selected ? steps.get(selected) ?? null : null}
            highlight={highlight}
            onHighlight={setHighlight}
          />

          <div aria-live="polite" className="flex min-h-5 items-center justify-between gap-2 text-sm text-neutral-300">
            {readout ? (
              <>
                <span>{[readout.name, readout.value, readout.share].filter(Boolean).join(" - ")}</span>
                <button type="button" onClick={() => setSelected(null)} className="text-blue-400 hover:text-blue-300">
                  Clear
                </button>
              </>
            ) : (
              <>
                <span className="[@media(hover:hover)]:hidden">Tap a country for details</span>
                <span className="hidden [@media(hover:hover)]:inline">Hover or select a country for details</span>
              </>
            )}
          </div>

          {(notDrawn.length > 0 || summary.unlocated[metric] > 0) && (
            <p className="text-xs text-neutral-500">
              {notDrawn.length > 0 &&
                `Not on the map: ${notDrawn
                  .slice(0, 2)
                  .map((c) => `${c.name} ${c[metric].toLocaleString("en-US")}`)
                  .join(", ")}${notDrawn.length > 2 ? `, +${notDrawn.length - 2} more` : ""}. `}
              {summary.unlocated[metric] > 0 && `Unlocated: ${summary.unlocated[metric].toLocaleString("en-US")}.`}
            </p>
          )}
        </div>

        <CountriesTable summary={summary} metric={metric} selected={selected} onSelect={setSelected} />
      </CardContent>
    </Panel>
  );
}
