"use client";

import { ArrowBigUpDash } from "lucide-react";
import { useEffect, useState } from "react";
import { DocsLink, Panel } from "@/components/site/panel";
import ReportChart from "@/components/site/report-chart";
import ReportTable, { type Column } from "@/components/site/report-table";
import { TabLoading } from "@/components/site/skeleton";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSourcesReport } from "@/hooks/useSourcesReport";
import { sourceLabel } from "@/lib/analytics";
import { type Dimension, parseFilters, setFilter, withFilters } from "@/lib/filters";
import { compactNumber, formatDuration, formatRate } from "@/lib/format";
import { listDefinitions } from "@/lib/goal-definitions";
import { SOURCE_DIMENSIONS, type SourceDimension, type SourceRow } from "@/lib/sources-report";
import { isHourly } from "@/lib/timeframe";

const glass = "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";

const count = (v: number | null) => (v === null ? "—" : compactNumber(v));
const perVisit = (v: number | null) => (v === null ? "—" : (Math.round(v * 100) / 100).toFixed(2));

const BASE_COLUMNS: Column<SourceRow>[] = [
  { label: "Visits", value: (r) => r.visits, format: count, share: true },
  { label: "Engaged visits", value: (r) => r.engaged, format: count, share: true },
  { label: "Engaged rate", value: (r) => r.engagedRate, format: formatRate },
  { label: "Avg time", value: (r) => r.avgTimeS, format: formatDuration },
  { label: "Pages per visit", value: (r) => r.viewsPerVisit, format: perVisit },
  { label: "Events per visit", value: (r) => r.eventsPerVisit, format: perVisit },
];
const GOAL_COLUMNS: Column<SourceRow>[] = [
  { label: "Goal visits", value: (r) => r.goalVisits, format: count, share: true },
  { label: "Goal rate", value: (r) => r.goalRate, format: formatRate },
];

interface Props {
  domain: string;
  timeframe: string;
  asOf: number;
  websiteId?: string | null;
  /** Show the General tab after a row click has set its filter. */
  onShowGeneral?: () => void;
}

/** Where visits came from: a chart and a table grouped by traffic type, source, medium, campaign or referring site. */
export default function SourcesTab({ domain, timeframe, asOf, websiteId, onShowGeneral }: Props) {
  const [dimension, setDimension] = useState<SourceDimension>("type");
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

  const { report, plotted, points, error, retry } = useSourcesReport({ domain, timeframe, asOf, dimension, goalPatterns, chosen });
  const columns = goalPatterns?.length ? [...BASE_COLUMNS, ...GOAL_COLUMNS] : BASE_COLUMNS;
  const label = SOURCE_DIMENSIONS.find((d) => d.value === dimension)!.label;

  // "Source / medium" pairs aren't a single filter; every other grouping is.
  const filterBy = dimension === "source_medium" || !onShowGeneral ? undefined : (row: SourceRow) => {
    const value = dimension === "source" ? sourceLabel(row.key) : row.key;
    const { pathname, search, hash } = window.location;
    const next = setFilter(parseFilters(search), { dimension: dimension as Dimension, value });
    window.history.pushState(null, "", `${pathname}${withFilters(search, next)}${hash}`);
    onShowGeneral();
  };

  if (error) {
    return (
      <Panel>
        <CardContent role="alert" className="p-12 text-center">
          <p className="text-lg font-semibold text-neutral-100">Sources didn&apos;t load</p>
          <button type="button" onClick={retry} className="mt-4 rounded-md border border-navy-700 px-4 py-2 text-sm text-neutral-100 hover:bg-navy-800">
            Retry
          </button>
        </CardContent>
      </Panel>
    );
  }
  if (!report) return <TabLoading />;
  if (report.total.visits === 0) {
    return (
      <Panel>
        <CardContent className="p-12 text-center">
          <p className="text-lg font-semibold text-neutral-100">No visits in this period yet</p>
          <p className="mt-2 text-neutral-400">
            Sources appear once visitors arrive. Tag your links with utm_source, utm_medium and utm_campaign to name them — see the <DocsLink />.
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
            <ArrowBigUpDash aria-hidden className="size-5 text-blue-300" />
            Sources
          </CardTitle>
          <p className="mt-1 text-sm text-neutral-400">Where your visits came from and how engaged each group was.</p>
        </div>
        <Select
          value={dimension}
          onValueChange={(v) => {
            setDimension(v as SourceDimension);
            setChosen(null);
          }}
        >
          <SelectTrigger aria-label="Group visits by" className={`w-full sm:w-[200px] ${glass}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-navy-800 bg-navy-900 text-neutral-100">
            {SOURCE_DIMENSIONS.map((d) => (
              <SelectItem key={d.value} value={d.value} className="focus:bg-navy-800">
                {d.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </CardHeader>
      <CardContent className="space-y-6">
        <ReportChart points={points} keys={plotted} hourly={isHourly(timeframe)} unit="Visits" highlight={highlight} onHighlight={setHighlight} />
        <ReportTable
          rows={report.rows}
          total={report.total}
          keyOf={(r) => r.key}
          keyLabel={label}
          columns={columns}
          plotted={plotted}
          onPlotted={setChosen}
          onOpen={filterBy}
          openLabel={(key) => `Filter the dashboard by ${label.toLowerCase()} ${key}`}
          noun="sources"
        />
      </CardContent>
    </Panel>
  );
}
