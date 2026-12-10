"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowBigUpDash,
  BarChart2,
  Clock,
  CornerUpLeft,
  Download,
  ExternalLink,
  Globe,
  History,
  Languages,
  MapPin,
  Monitor,
  MonitorSmartphone,
  MousePointerClick,
  Smartphone,
  Timer,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Panel } from "@/components/site/panel";
import { browserIcon, deviceIcon, osIcon } from "@/components/site/platform-icons";
import { RankedList, type RankedRow } from "@/components/site/ranked-list";
import { StatTile, TileNumber } from "@/components/site/stat-tile";
import { ChangeBadge } from "@/components/site/change-badge";
import { CompareToggle } from "@/components/site/compare-toggle";
import { Sparkline } from "@/components/site/sparkline";
import { FilterBar } from "@/components/site/filter-bar";
import { Switch } from "@/components/site/switch";
import MarkersPanel from "@/components/site/markers-panel";
import TrafficChart, { type ChartComparison, type Series } from "@/components/site/traffic-chart";
import type { Comparison } from "@/hooks/useComparison";
import useFilteredOverview from "@/hooks/useFilteredOverview";
import useUrlFilters from "@/hooks/useUrlFilters";
import { METRICS, sourceLabel, UNKNOWN } from "@/lib/analytics";
import { flagUrl } from "@/lib/countries";
import { type ChangeKind, changeOf } from "@/lib/compare";
import { DIMENSION_LABELS, type Dimension, filterValueLabel, removeFilter, setFilter } from "@/lib/filters";
import { capitalize, compactNumber, formatDuration, formatPercent, formatRange } from "@/lib/format";
import {
  hasImported,
  type ImportedSummary,
  lastImportedDay,
  mergeCities,
  mergeTally,
  pagesPerSessionText,
  type Totals,
  totalsOf,
} from "@/lib/imported";
import type { Marker, SharedMarker } from "@/lib/markers";
import { type Overview, overviewFromRows } from "@/lib/overview";
import { getActiveUsers } from "@/lib/queries";
import { languageName, screenLabel } from "@/lib/screen-language";
import { NOT_SET } from "@/lib/sources-report";
import { type SparkMetric, sparkBuckets, sparkHeights, sparkSummary, sparkValue } from "@/lib/sparkline";
import { isHourly, timeframeStart, timeframeUntil, withinTimeframe } from "@/lib/timeframe";
import type { Engagement, LinkEvent, LocationTally, PageView, Tally, Visit } from "@/types";

const ACTIVE_USERS_REFRESH_MS = 60_000;
const HIGHLIGHT_MS = 1_200;

function Flag({ country }: { country: string }) {
  return (
    <Image src={flagUrl(country)} alt={`${country} flag`} width={20} height={15} className="shadow-sm" loading="lazy" />
  );
}

/** Rows with an icon in front of the label. */
const withIcon = (tallies: Tally[], icon: (label: string) => React.ReactNode, show = (l: string) => l): RankedRow[] =>
  tallies.map(({ label, count }) => ({
    key: label,
    count,
    content: (
      <span className="flex items-center gap-2">
        {icon(label)}
        {show(label)}
      </span>
    ),
  }));

const isWebUrl = (url: string) => {
  try {
    return ["http:", "https:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
};

/** A clicked link's URL, shown without its protocol; only http(s) URLs become links. */
function LinkLabel({ url }: { url: string }) {
  const text = (
    <>
      <ExternalLink aria-hidden className="h-3 w-3 shrink-0" />
      <span className="truncate">{url.replace(/^https?:\/\//i, "")}</span>
    </>
  );
  return isWebUrl(url) ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={url}
      className="flex min-w-0 items-center gap-1.5 rounded-md text-blue-400 transition-colors duration-150 hover:text-blue-300 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {text}
    </a>
  ) : (
    <span title={url} className="flex min-w-0 items-center gap-1.5">
      {text}
    </span>
  );
}

const linkRows = (links: Tally[]): RankedRow[] => links.map(({ label, count }) => ({ key: label, count, content: <LinkLabel url={label} /> }));

/** City tallies ("city|region|country" labels) with their parts for display. */
const places = (cities: Tally[]): LocationTally[] =>
  cities.map(({ label, count }) => {
    const [city, region, country] = label.split("|");
    return { label: city, count, city, region, country };
  });

function NoLinks({ what }: { what: string }) {
  return (
    <>
      <p>No {what} recorded yet</p>
      <p className="mt-1 text-xs text-neutral-500">These are tracked automatically by the tracking script.</p>
    </>
  );
}

const PAGES_PER_SESSION = {
  changeKind: "relative" as ChangeKind,
  lowerIsBetter: false,
  format: (n: number | null) => (n === null ? "—" : n.toFixed(1)),
};

type TileMetric = { key: keyof Totals & SparkMetric; changeKind: ChangeKind; lowerIsBetter: boolean; format: (n: number | null) => string };

/** "Mar 5, 2024": the first day after the imported history. */
const nativeFrom = (summary: ImportedSummary) => {
  const date = new Date(`${lastImportedDay(summary)}T12:00:00`);
  date.setDate(date.getDate() + 1);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

/**
 * Traffic overview: headline numbers, the traffic chart, and the top-N breakdowns.
 * With `comparison` (owner view only) it also offers comparing with the previous period.
 */
export default function GeneralTab({
  domain,
  overview,
  pageViews: allPageViews,
  visits: allVisits,
  engagement: allEngagement,
  timeframe,
  comparison,
  activeUsers: fixedActiveUsers,
  linkEvents: allLinkEvents,
  imported,
  markers: allMarkers = [],
  onMarkersChange,
  belowChart,
  asOf,
  loading = false,
  onOpenSources,
  onOpenPages,
}: {
  domain: string;
  /** The period's numbers without filters, from the database (owner view); without it they are computed from the rows. */
  overview?: Overview | null;
  pageViews: PageView[];
  visits: Visit[];
  engagement: Engagement[];
  /** Outbound link clicks and downloads; the cards are shown only when given (owner view). */
  linkEvents?: LinkEvent[];
  timeframe: string;
  comparison?: Comparison;
  /** A known count (shared view); without it the owner view polls for one. */
  activeUsers?: number;
  /** History imported from Google Analytics for the timeframe (owner view only). */
  imported?: ImportedSummary | null;
  /** Deploys and other moments on the chart. */
  markers?: (Marker | SharedMarker)[];
  /** Owner view: lets the Markers panel add and delete. */
  onMarkersChange?: (markers: Marker[]) => void;
  /** Owner-only panels shown under the traffic chart (the shared view passes none). */
  belowChart?: React.ReactNode;
  /** The moment the timeframe was measured back from (default: now). */
  asOf?: number;
  /** A new period is loading: placeholders cover the period's numbers, chart and lists. */
  loading?: boolean;
  /** Owner view: the sources card links to the Sources tab. */
  onOpenSources?: () => void;
  /** Owner view: the pages card links to the Pages tab. */
  onOpenPages?: () => void;
}) {
  const [filters, setFilters] = useUrlFilters();
  const hourly = isHourly(timeframe);
  const windows = comparison?.windows;
  // Filters narrow every number, chart and card to the matching sessions, in both periods:
  // the database reads them again (owner view), or they are applied to the rows.
  const period = useMemo(() => ({ start: timeframeStart(timeframe, asOf)?.getTime() ?? null, end: timeframeUntil(timeframe) }), [timeframe, asOf]);
  const previousPeriod = useMemo(() => (windows ? { start: windows.previousStart, end: windows.previousEnd } : null), [windows]);
  const filtered = useFilteredOverview(domain, overview ? filters : null, period, previousPeriod, hourly);
  const fromRows = useMemo(
    () => (overview ? null : overviewFromRows({ pageViews: allPageViews, visits: allVisits, engagement: allEngagement, linkEvents: allLinkEvents }, filters, hourly)),
    [overview, allPageViews, allVisits, allEngagement, allLinkEvents, filters, hourly]
  );
  // While filtered numbers load, the unfiltered ones stay under the placeholders.
  const shown: Overview = fromRows ?? filtered.current ?? overview!;
  const busy = loading || filtered.loading || filtered.error;
  const unfilteredPrevious = comparison?.previous ?? null;
  const previous = useMemo(() => {
    if (!unfilteredPrevious) return null;
    if (!unfilteredPrevious.overview) return overviewFromRows(unfilteredPrevious, filters, hourly);
    return filters.length ? filtered.previous : unfilteredPrevious.overview;
  }, [unfilteredPrevious, filters, filtered.previous, hourly]);
  // Imported history is daily totals: it can't be split by a filter, so a filter leaves it out.
  const importedPref = `analytica:imported:${domain}`;
  const [includeImported, setIncludeImported] = useState(() => typeof window === "undefined" || localStorage.getItem(importedPref) !== "off");
  const toggleImported = () => {
    localStorage.setItem(importedPref, includeImported ? "off" : "on");
    setIncludeImported(!includeImported);
  };
  const useImported = includeImported && filters.length === 0;
  const currentImported = useImported && hasImported(imported) ? imported : null;
  const previousImported = useImported && hasImported(unfilteredPrevious?.imported) ? unfilteredPrevious.imported : null;
  const chartComparison: ChartComparison | null = useMemo(
    () =>
      previous && windows && comparison?.enabled
        ? { previous: { buckets: previous.buckets, imported: previousImported }, windowMs: windows.windowMs }
        : null,
    [previous, previousImported, windows, comparison?.enabled]
  );
  const trend = useMemo(
    () => sparkBuckets({ buckets: shown.buckets, timeframe, asOf, imported: currentImported?.daily }),
    [shown, timeframe, asOf, currentImported]
  );
  const [activeUsers, setActiveUsers] = useState(0);
  const [countriesOnly, setCountriesOnly] = useState(false);
  const [sourcesBy, setSourcesBy] = useState<"type" | "source">("type");
  const [series, setSeries] = useState<Series>("pageViews");
  const [highlightAt, setHighlightAt] = useState<string | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const since = timeframeStart(timeframe, comparison?.windows?.currentEnd)?.getTime() ?? null;
  const markers = useMemo(
    () => (since === null ? allMarkers : allMarkers.filter((m) => Date.parse(m.at) >= since)),
    [allMarkers, since]
  );
  const pickMarker = (marker: SharedMarker) => {
    setHighlightAt(marker.at);
    chartRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  useEffect(() => {
    if (!highlightAt) return;
    const timer = setTimeout(() => setHighlightAt(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlightAt]);

  useEffect(() => {
    if (fixedActiveUsers !== undefined) return;
    const refresh = () => getActiveUsers(domain).then(setActiveUsers);
    refresh();
    const timer = setInterval(refresh, ACTIVE_USERS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [domain, fixedActiveUsers]);

  const empty = overview
    ? !overview.pageViews && !overview.visits
    : withinTimeframe(allPageViews, timeframe).length === 0 && withinTimeframe(allVisits, timeframe).length === 0;
  if (!loading && empty && !hasImported(imported)) {
    return (
      <>
        {comparison && <CompareToggle comparison={comparison} />}
        <Panel>
          <CardContent className="p-6 text-center text-neutral-100">
            No analytics available for the given time range.
          </CardContent>
        </Panel>
      </>
    );
  }

  const current = totalsOf(shown, currentImported);
  const before =
    previous && (previous.pageViews || previous.visits || previousImported?.daily.length) ? totalsOf(previous, previousImported) : null;
  const lists = currentImported?.lists ?? {};
  const perPage = shown.pageStats;
  const pageRows: RankedRow[] = mergeTally(shown.lists.page, lists.page).map(({ label, count }) => ({
    key: label,
    count,
    content: <span className="block max-w-[80%] truncate">/{label}</span>,
    details: [
      { label: "Bounce rate", value: formatPercent(perPage.get(label)?.bounceRate ?? null), suffix: "bounce" },
      { label: "Time on page", value: formatDuration(perPage.get(label)?.timeOnPage ?? null) },
    ],
  }));
  /** Rows that filter the dashboard by `dimension` when clicked. */
  const filterable = (dimension: Dimension, rows: RankedRow[]): RankedRow[] =>
    rows.map((row) => ({
      ...row,
      select: {
        label: `Filter by ${DIMENSION_LABELS[dimension]}: ${filterValueLabel({ dimension, value: row.key })}`,
        onSelect: () => setFilters(setFilter(filters, { dimension, value: row.key })),
      },
    }));
  // A source filter needs visits linked to page views by session id (shared links leave those out).
  const sourcesFilterable = Boolean(overview) || allVisits.some((visit) => visit.client_session_id);
  const selectable = (key: Series) => ({ selected: series === key, onSelect: () => setSeries(key) });

  /** A comparable tile's change badge, trend bars and (Compare on) previous value. */
  const tileProps = ({ key, changeKind, lowerIsBetter, format }: TileMetric) => {
    const change = before ? changeOf(changeKind, current[key], before[key]) : null;
    const bars = sparkHeights(trend.map((bucket) => sparkValue(bucket, key)), key);
    return {
      loading: busy,
      change: !comparison
        ? undefined
        : change !== null
          ? <ChangeBadge change={change} kind={changeKind} lowerIsBetter={lowerIsBetter} />
          : !before && (comparison.status === "loading" || filtered.loading)
            ? ("loading" as const)
            : null,
      changeTitle: windows ? `vs. ${formatRange(windows.previousStart, windows.previousEnd)}` : undefined,
      // With Compare on the "vs" line keeps its place while the previous period loads or has nothing.
      previous: comparison?.enabled && windows ? (before ? format(before[key]) : "") : undefined,
      spark: (
        <Sparkline
          bars={bars}
          label={sparkSummary(trend, key, (n) => format(n), hourly)}
          partialLast={timeframe !== "0"}
          selected={series === key}
        />
      ),
    };
  };

  const sourceRows: RankedRow[] = mergeTally(shown.lists.source, lists.source, sourceLabel).map(({ label, count }) => ({ key: label, count, content: label }));
  // Traffic types need visits recorded with one, or imported history that has them (shared links have neither).
  const recordsTypes = overview ? overview.lists.type.some((t) => t.label !== NOT_SET) : allVisits.some((visit) => visit.traffic_type);
  const hasTypes = recordsTypes || !!lists.type?.length;
  const byType = sourcesBy === "type" && hasTypes;
  const typeRows: RankedRow[] = mergeTally(shown.lists.type, lists.type).map(({ label, count }) => ({ key: label, count, content: label }));

  const locationRows: RankedRow[] = countriesOnly
    ? mergeTally(shown.lists.country, lists.country).map(({ label, count }) => ({
        key: label,
        count,
        content: (
          <span className="flex items-center gap-4">
            <Flag country={label} />
            <span className="font-medium">{label}</span>
          </span>
        ),
      }))
    : mergeCities(places(shown.lists.city), lists.city).map((place) => ({
        key: `${place.city}|${place.region}|${place.country}`,
        count: place.count,
        content: (
          <span className="flex items-center gap-4">
            <Flag country={place.country} />
            <span className="flex items-baseline gap-1.5">
              <span className="font-medium">{place.city}</span>
              <span className="truncate text-[11px] text-neutral-400">
                {place.region}, {place.country}
              </span>
            </span>
          </span>
        ),
      }));

  return (
    <>
      {comparison && <CompareToggle comparison={comparison} loading={busy} />}
      <FilterBar
        filters={filters}
        onRemove={(dimension) => setFilters(removeFilter(filters, dimension))}
        onClear={() => setFilters([])}
      />
      {filtered.error && (
        <Panel role="alert" className="mb-4">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-red-300">
            Could not load the numbers for these filters.
            <Button variant="outline" size="sm" onClick={filtered.onRetry}>
              Retry
            </Button>
          </CardContent>
        </Panel>
      )}

      {hasImported(imported) && (
        <div
          data-testid="imported-bar"
          className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-navy-800 bg-navy-900/30 px-4 py-3 text-sm text-neutral-300 backdrop-blur-sm"
        >
          <span className="flex items-center gap-2">
            <History aria-hidden className="h-4 w-4 shrink-0 text-emerald-400" />
            {filters.length
              ? "Imported history is left out while a filter is on."
              : includeImported
                ? `Before ${nativeFrom(imported)}: imported from Google Analytics.`
                : "Imported Google Analytics history is hidden."}
          </span>
          <span className="flex items-center gap-3 text-neutral-400">
            Include imported history
            <Switch checked={includeImported} disabled={false} label="Include imported history" onChange={toggleImported} />
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-6 lg:grid-cols-3 xl:grid-cols-6">
        <StatTile
          icon={Users}
          label="Total Visits"
          value={<TileNumber value={current.visits} text={compactNumber(current.visits)} />}
          {...selectable("visits")}
          {...tileProps({ key: "visits", ...METRICS.visits })}
        />
        <StatTile
          icon={MousePointerClick}
          label="Page Views"
          value={<TileNumber value={current.pageViews} text={compactNumber(current.pageViews)} />}
          {...selectable("pageViews")}
          {...tileProps({ key: "pageViews", ...METRICS.pageViews })}
        />
        <StatTile
          icon={CornerUpLeft}
          label="Bounce Rate"
          value={
            current.bounceRate === null ? "—" : <TileNumber value={current.bounceRate} text={formatPercent(current.bounceRate)} suffix="%" />
          }
          {...selectable("bounceRate")}
          {...tileProps({ key: "bounceRate", ...METRICS.bounceRate })}
        />
        <StatTile
          icon={Timer}
          label="Visit Duration"
          value={formatDuration(current.visitDuration)}
          {...selectable("visitDuration")}
          {...tileProps({ key: "visitDuration", ...METRICS.visitDuration })}
        />
        <StatTile
          icon={Activity}
          label="Pages/Session"
          value={pagesPerSessionText(current)}
          {...tileProps({ key: "pagesPerSession", ...PAGES_PER_SESSION })}
        />
        <StatTile icon={Clock} label="Active Users (~10 mins)" value={<TileNumber value={fixedActiveUsers ?? activeUsers} text={String(fixedActiveUsers ?? activeUsers)} />} />
      </div>

      <div className="my-6 space-y-6">
        <div ref={chartRef}>
          <TrafficChart
            buckets={shown.buckets}
            timeframe={timeframe}
            series={series}
            onSeriesChange={setSeries}
            comparison={chartComparison}
            imported={currentImported?.daily}
            markers={markers}
            highlightAt={highlightAt}
            domain={domain}
            loading={busy}
          />
        </div>
        <MarkersPanel domain={domain} markers={markers} onChange={onMarkersChange} onPick={pickMarker} loading={loading} />
      </div>

      {belowChart && <div className="my-6">{belowChart}</div>}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <RankedList
          loading={busy}
          title="Top Pages"
          icon={BarChart2}
          rows={filterable("page", pageRows)}
          action={
            onOpenPages && (
              <Button variant="secondary" size="sm" className="h-6 text-xs" onClick={onOpenPages}>
                Full report
              </Button>
            )
          }
        />
        <RankedList
          loading={busy}
          title="Top Visit Sources"
          icon={ArrowBigUpDash}
          rows={byType ? (sourcesFilterable ? filterable("type", typeRows) : typeRows) : sourcesFilterable ? filterable("source", sourceRows) : sourceRows}
          action={
            hasTypes || onOpenSources ? (
              <span className="flex items-center gap-1.5">
                {hasTypes && (
                  <Button variant="secondary" size="sm" className="h-6 text-xs" onClick={() => setSourcesBy(byType ? "source" : "type")}>
                    {byType ? "Show Sources" : "Show Traffic Types"}
                  </Button>
                )}
                {onOpenSources && (
                  <Button variant="secondary" size="sm" className="h-6 text-xs" onClick={onOpenSources}>
                    Full report
                  </Button>
                )}
              </span>
            ) : undefined
          }
        />
        <RankedList
          loading={busy}
          title="Visitor Locations"
          icon={MapPin}
          rows={filterable(countriesOnly ? "country" : "city", locationRows)}
          action={
            <Button variant="secondary" size="sm" className="h-6 text-xs" onClick={() => setCountriesOnly(!countriesOnly)}>
              {countriesOnly ? "Show All Info" : "Show Countries Only"}
            </Button>
          }
        />
        <RankedList loading={busy} title="Operating Systems" icon={Monitor} rows={filterable("os", withIcon(mergeTally(shown.lists.os, lists.os), osIcon))} />
        <RankedList loading={busy} title="Device Types" icon={Smartphone} donut rows={filterable("device", withIcon(mergeTally(shown.lists.device, lists.device), deviceIcon, capitalize))} />
        <RankedList loading={busy} title="Browsers" icon={Globe} donut rows={filterable("browser", withIcon(mergeTally(shown.lists.browser, lists.browser), browserIcon))} />
        <RankedList
          loading={busy}
          title="Screen Sizes"
          icon={MonitorSmartphone}
          rows={filterable("screen", shown.lists.screen.map(({ label, count }) => ({ key: label, count, content: screenLabel(label) })))}
        />
        <RankedList
          loading={busy}
          title="Languages"
          icon={Languages}
          rows={filterable(
            "language",
            shown.lists.language.map(({ label, count }) => ({
              key: label,
              count,
              content: <span title={label === UNKNOWN ? undefined : label}>{languageName(label)}</span>,
            }))
          )}
        />
        {allLinkEvents && (
          <>
            <RankedList
              loading={busy}
              title="Top Outbound Links"
              icon={ExternalLink}
              rows={linkRows(shown.links.outbound)}
              header={{ label: "URL", count: "Clicks" }}
              empty={<NoLinks what="outbound link clicks" />}
            />
            <RankedList
              loading={busy}
              title="Top File Downloads"
              icon={Download}
              rows={linkRows(shown.links.download)}
              header={{ label: "URL", count: "Downloads" }}
              empty={<NoLinks what="file downloads" />}
            />
          </>
        )}
      </div>
    </>
  );
}
