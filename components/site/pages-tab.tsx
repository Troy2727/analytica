"use client";

import { BarChart2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Panel } from "@/components/site/panel";
import PathsView from "@/components/site/paths-view";
import ReportChart from "@/components/site/report-chart";
import ReportTable, { type Column } from "@/components/site/report-table";
import { TabLoading } from "@/components/site/skeleton";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePagesReport } from "@/hooks/usePagesReport";
import { parseFilters, setFilter, withFilters } from "@/lib/filters";
import { compactNumber, formatDuration, formatRate } from "@/lib/format";
import { listDefinitions } from "@/lib/goal-definitions";
import {
  type EntryRow,
  PAGE_SHOWS,
  type PageRow,
  type PageShow,
} from "@/lib/pages-report";
import { isHourly } from "@/lib/timeframe";

const glass =
  "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";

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
  domain: string;
  timeframe: string;
  asOf: number;
  websiteId?: string | null;
  /** Show the General tab after a row click has set its filter. */
  onShowGeneral?: () => void;
}

/** Every page, the pages visits start on and end on, and the paths between pages. */
export default function PagesTab({
  domain,
  timeframe,
  asOf,
  websiteId,
  onShowGeneral,
}: Props) {
  const [view, setView] = useState<PageShow | "paths">("all");
  const show: PageShow = view === "paths" ? "all" : view;
  const [chosen, setChosen] = useState<string[] | null>(null); // null: the top rows
  const [highlight, setHighlight] = useState<string | null>(null);
  // null until the site's goals have loaded, so the report is asked for once.
  const [goalPatterns, setGoalPatterns] = useState<string[] | null>(websiteId ? null : []);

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

  const { tables, plotted, points, pageViews, error, retry } = usePagesReport({
    domain,
    timeframe,
    asOf,
    show,
    paths: view === "paths",
    goalPatterns,
    chosen,
  });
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

  if (error) {
    return (
      <Panel>
        <CardContent role="alert" className="p-12 text-center">
          <p className="text-lg font-semibold text-neutral-100">Pages didn&apos;t load</p>
          <button type="button" onClick={retry} className="mt-4 rounded-md border border-navy-700 px-4 py-2 text-sm text-neutral-100 hover:bg-navy-800">
            Retry
          </button>
        </CardContent>
      </Panel>
    );
  }
  if (!tables) return <TabLoading />;
  const { all, entry, exit, unlinked } = tables;

  if (all.total.views === 0) {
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
          {pageViews ? <PathsView pageViews={pageViews} glass={glass} /> : <TabLoading />}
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
                goalPatterns?.length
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
