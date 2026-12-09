"use client";

import { useCallback, useEffect, useState } from "react";
import LiveNowPanel from "@/components/site/live-now-panel";
import { DocsLink, Panel } from "@/components/site/panel";
import ReturningPanel from "@/components/site/returning-panel";
import TrafficHeatmapPanel from "@/components/site/traffic-heatmap-panel";
import WorldMapPanel from "@/components/site/world-map-panel";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import useLiveVisitors from "@/hooks/useLiveVisitors";
import useUrlFilters from "@/hooks/useUrlFilters";
import type { Metric } from "@/lib/audience";
import { getAudienceData, type AudienceData } from "@/lib/queries";
import { isMissingTable, supabase } from "@/lib/supabase";
import { saveTimezone } from "@/lib/timezone";
import { cn } from "@/lib/utils";

const NOT_SET_UP = ["PGRST202", "42883", "42703"]; // function or column missing: migration 019 not applied
const notSetUp = (error: unknown) =>
  isMissingTable(error) || NOT_SET_UP.includes((error as { code?: string } | null)?.code ?? "");

const segment = (active: boolean) =>
  cn(
    "h-7 rounded px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active ? "bg-navy-800 text-white" : "text-neutral-400 hover:text-white"
  );

type State = { kind: "loading" } | { kind: "error" } | { kind: "notSetUp" } | { kind: "ready"; data: AudienceData; timezone: string };

interface Props {
  domain: string;
  websiteId: string;
  timeframe: string;
  asOf: number;
}

/** Where visitors are and when they come: the world map, the busiest-times heatmap and returning visitors. Owner view only. */
export default function AudienceTab({ domain, websiteId, timeframe, asOf }: Props) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [metric, setMetric] = useState<Metric>("sessions");
  const [filters] = useUrlFilters();
  const [browserZone, setBrowserZone] = useState<string | null>(null);
  const [zoneError, setZoneError] = useState<string | null>(null);
  const [view, setView] = useState<"period" | "live">("period");
  const live = useLiveVisitors(domain);
  const livePanel = <LiveNowPanel live={live} />;

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const [data, site] = await Promise.all([
        getAudienceData(domain, timeframe, asOf),
        supabase.from("websites").select("timezone").eq("id", websiteId).single(),
      ]);
      if (site.error) throw site.error;
      setState({ kind: "ready", data, timezone: site.data?.timezone ?? "UTC" });
    } catch (error) {
      if (notSetUp(error)) setState({ kind: "notSetUp" });
      else {
        console.error("Loading audience data failed:", error);
        setState({ kind: "error" });
      }
    }
  }, [domain, websiteId, timeframe, asOf]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setBrowserZone(Intl.DateTimeFormat().resolvedOptions().timeZone ?? null);
  }, []);

  if (state.kind === "notSetUp") {
    return (
      <div className="space-y-4">
        {livePanel}
        <Panel>
          <CardContent className="py-8 text-center text-sm text-neutral-400">
            The Audience tab isn&apos;t set up on this server yet. See the <DocsLink />.
          </CardContent>
        </Panel>
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div className="space-y-4">
        {livePanel}
        <Panel>
          <CardContent className="space-y-3 py-8 text-center">
            <p className="text-sm text-red-400">Couldn&apos;t load visitor locations.</p>
            <Button variant="outline" size="sm" className="border-navy-800 bg-navy-900/40" onClick={load}>
              Try again
            </Button>
          </CardContent>
        </Panel>
      </div>
    );
  }

  const applyZone = async (zone: string) => {
    setZoneError(null);
    const message = await saveTimezone(domain, zone);
    if (message) setZoneError(message);
    else load();
  };

  const timezone = state.kind === "ready" ? state.timezone : "UTC";
  const prompt =
    state.kind === "ready" && timezone === "UTC" && browserZone && browserZone !== "UTC" ? (
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-navy-800 bg-navy-900/40 px-3 py-2 text-sm text-neutral-300">
        <span>Times are in UTC. Use {browserZone}?</span>
        <Button size="sm" variant="outline" className="h-7 border-navy-800 bg-navy-900/40" onClick={() => applyZone(browserZone)}>
          Use {browserZone}
        </Button>
        {zoneError && <span className="text-red-400">{zoneError}</span>}
      </div>
    ) : null;

  return (
    <div className="space-y-4">
      {livePanel}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Map data" className="flex w-fit gap-1 rounded-md border border-navy-800 bg-navy-900/40 p-1">
            <button type="button" aria-pressed={view === "period"} onClick={() => setView("period")} className={segment(view === "period")}>
              Overall
            </button>
            <button type="button" aria-pressed={view === "live"} onClick={() => setView("live")} className={segment(view === "live")}>
              Live now
            </button>
          </div>
          <div role="group" aria-label="Metric" className="flex w-fit gap-1 rounded-md border border-navy-800 bg-navy-900/40 p-1">
            <button type="button" aria-pressed={metric === "sessions"} onClick={() => setMetric("sessions")} className={segment(metric === "sessions")}>
              Visitors
            </button>
            <button type="button" aria-pressed={metric === "views"} onClick={() => setMetric("views")} className={segment(metric === "views")}>
              Page views
            </button>
          </div>
        </div>
        {filters.length > 0 && <p className="text-xs text-neutral-400">Filters from the General tab don&apos;t apply here.</p>}
      </div>

      {view === "live" &&
        (live.status === "connecting" ? (
          <MapSkeleton />
        ) : live.status !== "notSetUp" ? (
          <WorldMapPanel
            rows={live.snapshot?.countries ?? []}
            metric={metric}
            timeframe={timeframe}
            mode="live"
            rings={live.rings}
            liveOffline={live.status === "offline"}
          />
        ) : null)}
      {state.kind === "loading" ? (
        <Skeletons map={view === "period"} />
      ) : (
        <>
          {view === "period" && <WorldMapPanel rows={state.data.countries} metric={metric} timeframe={timeframe} />}
          <TrafficHeatmapPanel rows={state.data.heat} metric={metric} timezone={timezone} timeframe={timeframe} notice={prompt} />
          {view === "period" && <ReturningPanel domain={domain} timeframe={timeframe} asOf={asOf} timezone={timezone} />}
        </>
      )}
    </div>
  );
}

function MapSkeleton() {
  return (
    <Panel aria-busy="true">
      <CardContent className="grid gap-6 p-4 sm:p-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <div className="aspect-[5/3] animate-pulse rounded-lg bg-navy-800/40 md:aspect-[2/1]" />
          <div className="h-3 animate-pulse rounded-sm bg-navy-800/40" />
        </div>
        <div className="h-48 animate-pulse rounded-lg bg-navy-800/40" />
      </CardContent>
    </Panel>
  );
}

function Skeletons({ map }: { map: boolean }) {
  return (
    <>
      {map && <MapSkeleton />}
      <Panel aria-busy="true">
        <CardContent className="p-4 sm:p-6">
          <div className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-0.5">
            {Array.from({ length: 168 }, (_, i) => (
              <span key={i} className="h-6 animate-pulse rounded-sm bg-navy-800/40 sm:h-8 lg:h-9" />
            ))}
          </div>
        </CardContent>
      </Panel>
    </>
  );
}
