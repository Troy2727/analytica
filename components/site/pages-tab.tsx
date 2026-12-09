"use client";

import { BarChart2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Panel } from "@/components/site/panel";
import PathsView from "@/components/site/paths-view";
import ReportChart from "@/components/site/report-chart";
import ReportTable, { type Column } from "@/components/site/report-table";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { BrowserEvent } from "@/lib/browser-events";
import { parseFilters, setFilter, withFilters } from "@/lib/filters";
import { compactNumber, formatDuration, formatRate } from "@/lib/format";
import { listDefinitions } from "@/lib/goal-definitions";
import {
  allPagesReport,
  entriesAndExits,
  type EntryRow,
  entryPagesReport,
  exitPagesReport,
  PAGE_SHOWS,
  type PageRow,
  type PageShow,
  pageKey,
  unlinkedViews,
} from "@/lib/pages-report";
import { countSeries } from "@/lib/report-series";
import { isHourly } from "@/lib/timeframe";
import type { Engagement, PageView } from "@/types";

const glass =
  "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";
const DEFAULT_PLOTTED = 5;

const count = (v: number | null) => (v === null ? "—" : compactNumber(v));
const perVisit = (v: number | null) =>
  v === null ? "—" : (Math.round(v * 100) / 100).toFixed(2);

const ALL_COLUMNS: Column<PageRow>[] = [
  { label: "Views", value: (r) => r.views, format: count, share: true },
  { label: "Visits", value: (r) => r.visits, format: count, share: true },
  {
    label: "Avg time on page",
    value: (r) => r.avgTimeS,
    format: formatDuration,
  },
  { label: "Entries", value: (r) => r.entries, format: count, share: true },
  { label: "Exits", value: (r) => r.exits, format: count, share: true },
  { label: "Exit rate", value: (r) => r.exitRate, format: formatRate },
];
const ENTRY_COLUMNS: Column<EntryRow>[] = [
  { label: "Visits", value: (r) => r.visits, format: count, share: true },
  {
    label: "Engaged visits",
    value: (r) => r.engaged,
    format: count,
    share: true,
  },
  { label: "Engaged rate", value: (r) => r.engagedRate, format: formatRate },
  { label: "Avg time", value: (r) => r.avgTimeS, format: formatDuration },
  { label: "Pages per visit", value: (r) => r.viewsPerVisit, format: perVisit },
];
const GOAL_COLUMNS: Column<EntryRow>[] = [
  {
    label: "Goal visits",
    value: (r) => r.goalVisits,
    format: count,
    share: true,
  },
  { label: "Goal rate", value: (r) => r.goalRate, format: formatRate },
];
const EXIT_COLUMNS: Column<PageRow>[] = [
  { label: "Exits", value: (r) => r.exits, format: count, share: true },
  { label: "Views", value: (r) => r.views, format: count, share: true },
  { label: "Exit rate", value: (r) => r.exitRate, format: formatRate },
];

const UNITS: Record<PageShow, string> = {
  all: "Views",
  entry: "Entries",
  exit: "Exits",
};
const KEY_LABELS: Record<PageShow, string> = {
  all: "Page",
  entry: "Entry page",
  exit: "Exit page",
};

interface Props {
  pageViews: PageView[];
  engagement: Engagement[];
  browserEvents: BrowserEvent[];
  timeframe: string;
  asOf: number;
  websiteId?: string | null;
  /** Show the General tab after a row click has set its filter. */
  onShowGeneral?: () => void;
}

/** Every page, the pages visits start on and end on, and the paths between pages. */
export default function PagesTab({
  pageViews,
  engagement,
  browserEvents,
  timeframe,
  asOf,
  websiteId,
  onShowGeneral,
}: Props) {
  const [view, setView] = useState<PageShow | "paths">("all");
  const show: PageShow = view === "paths" ? "all" : view;
  const [chosen, setChosen] = useState<string[] | null>(null); // null: the top rows
  const [highlight, setHighlight] = useState<string | null>(null);
  const [goalPatterns, setGoalPatterns] = useState<string[]>([]);

  useEffect(() => {
    if (!websiteId) return;
    let live = true;
    listDefinitions(websiteId)
      .then(({ goals }) => live && setGoalPatterns(goals.map((g) => g.pattern)))
      .catch(() => live && setGoalPatterns([]));
    return () => {
      live = false;
    };
  }, [websiteId]);

  const all = useMemo(
    () => allPagesReport(pageViews, engagement),
    [pageViews, engagement],
  );
  const entry = useMemo(
    () => entryPagesReport(pageViews, engagement, browserEvents, goalPatterns),
    [pageViews, engagement, browserEvents, goalPatterns],
  );
  const exit = useMemo(() => exitPagesReport(pageViews), [pageViews]);
  const split = useMemo(() => entriesAndExits(pageViews), [pageViews]);
  const unlinked = unlinkedViews(pageViews);

  const keys = (
    show === "all" ? all.rows : show === "entry" ? entry.rows : exit.rows
  ).map((r) => r.key);
  const plotted = chosen ?? keys.slice(0, DEFAULT_PLOTTED);
  const charted =
    show === "all" ? pageViews : show === "entry" ? split.entries : split.exits;
  const points = useMemo(
    () => countSeries(charted, pageKey, plotted, timeframe, asOf),
    [charted, plotted, timeframe, asOf],
  );
  const keyLabel = KEY_LABELS[show];

  const filterBy = onShowGeneral
    ? (row: { key: string }) => {
        const { pathname, search, hash } = window.location;
        const next = setFilter(parseFilters(search), {
          dimension: "page",
          value: row.key.slice(1),
        });
        window.history.pushState(
          null,
          "",
          `${pathname}${withFilters(search, next)}${hash}`,
        );
        onShowGeneral();
      }
    : undefined;
  const openLabel = (key: string) => `Filter the dashboard by page ${key}`;
  const shared = {
    keyOf: (r: { key: string }) => r.key,
    keyLabel,
    plotted,
    onPlotted: setChosen,
    onOpen: filterBy,
    openLabel,
    noun: "pages",
  };

  if (pageViews.length === 0) {
    return (
      <Panel>
        <CardContent className="p-12 text-center">
          <p className="text-lg font-semibold text-neutral-100">
            No page views in this period yet
          </p>
          <p className="mt-2 text-neutral-400">
            Pages appear once visitors arrive.
          </p>
        </CardContent>
      </Panel>
    );
  }

  return (
    <Panel>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-xl font-bold text-neutral-100">
            <BarChart2 aria-hidden className="size-5 text-blue-300" />
            Pages
          </CardTitle>
          <p className="mt-1 text-sm text-neutral-400">
            Which pages people view, where their visits start and where they
            leave.
          </p>
        </div>
        <Select
          value={view}
          onValueChange={(v) => {
            setView(v as PageShow | "paths");
            setChosen(null);
          }}
        >
          <SelectTrigger
            aria-label="Show"
            className={`w-full sm:w-[200px] ${glass}`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-navy-800 bg-navy-900 text-neutral-100">
            {PAGE_SHOWS.map((s) => (
              <SelectItem
                key={s.value}
                value={s.value}
                className="focus:bg-navy-800"
              >
                {s.label}
              </SelectItem>
            ))}
            <SelectItem value="paths" className="focus:bg-navy-800">
              Paths
            </SelectItem>
          </SelectContent>
        </Select>
      </CardHeader>
      {view === "paths" ? (
        <CardContent>
          <PathsView pageViews={pageViews} glass={glass} />
        </CardContent>
      ) : (
        <CardContent className="space-y-6">
          <ReportChart
            points={points}
            keys={plotted}
            hourly={isHourly(timeframe)}
            unit={UNITS[show]}
            highlight={highlight}
            onHighlight={setHighlight}
          />
          {show === "all" && (
            <ReportTable
              rows={all.rows}
              total={all.total}
              columns={ALL_COLUMNS}
              {...shared}
            />
          )}
          {show === "entry" && (
            <ReportTable
              rows={entry.rows}
              total={entry.total}
              columns={
                goalPatterns.length
                  ? [...ENTRY_COLUMNS, ...GOAL_COLUMNS]
                  : ENTRY_COLUMNS
              }
              {...shared}
            />
          )}
          {show === "exit" && (
            <ReportTable
              rows={exit.rows}
              total={exit.total}
              columns={EXIT_COLUMNS}
              {...shared}
            />
          )}
          {show !== "all" && unlinked > 0 && (
            <p className="text-xs text-neutral-500">
              {compactNumber(unlinked)} older page{" "}
              {unlinked === 1 ? "view isn't" : "views aren't"} linked to a
              visit, so {unlinked === 1 ? "it counts" : "they count"} in All
              pages only.
            </p>
          )}
        </CardContent>
      )}
    </Panel>
  );
}
