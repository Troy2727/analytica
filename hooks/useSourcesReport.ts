"use client";

// The Sources tab's table and chart. The database adds them up (sources_report,
// migration 041); before that migration the tab reads the period's rows and adds
// them up itself, as it always did.

import { useEffect, useMemo, useState } from "react";
import { likePattern } from "@/lib/goals";
import { getSiteRows, getSourcesReport, type RowTable, type SiteRows, type SourcesData } from "@/lib/queries";
import { countSeries, seriesFromBuckets, type SeriesPoint } from "@/lib/report-series";
import { dimensionValue, type SourceDimension, type SourceRow, sourcesFromSums, sourcesReport } from "@/lib/sources-report";
import { isHourly, timeframeStart, timeframeUntil } from "@/lib/timeframe";

const PLOTTED = 5;
const SOURCE_TABLES: RowTable[] = ["visits", "pageViews", "engagement", "browserEvents"];

interface Args {
  domain: string;
  timeframe: string;
  asOf: number;
  dimension: SourceDimension;
  /** The site's goal patterns; null until they have loaded. */
  goalPatterns: string[] | null;
  /** Keys picked for the chart; null for the top ones. */
  chosen: string[] | null;
}

export interface SourcesReportState {
  report: { rows: SourceRow[]; total: SourceRow } | null;
  plotted: string[];
  points: SeriesPoint[];
  error: boolean;
  retry: () => void;
}

const sameKeys = (a: string[], b: string[]) => a.length === b.length && a.every((key) => b.includes(key));

export function useSourcesReport({ domain, timeframe, asOf, dimension, goalPatterns, chosen }: Args): SourcesReportState {
  const goals = useMemo(() => goalPatterns ?? [], [goalPatterns]);
  // What the table depends on; the chart's keys can change without it.
  const base = JSON.stringify([domain, timeframe, asOf, dimension, goals]);
  const [sql, setSql] = useState<{ base: string; keys: string[] | null; data: SourcesData } | null>(null);
  const [rows, setRows] = useState<{ period: string; rows: SiteRows } | null>(null);
  const [missing, setMissing] = useState(false);
  const [topKeys, setTopKeys] = useState<{ base: string; keys: string[] } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // The keys the database counts per bucket: the picked ones, else the top ones once the table says which they are.
  const keys = chosen ?? (topKeys?.base === base ? topKeys.keys : null);
  const keysKey = JSON.stringify(keys);

  useEffect(() => {
    if (goalPatterns === null || missing) return;
    let live = true;
    setError(false);
    const start = timeframeStart(timeframe, asOf)?.getTime() ?? null;
    const asked: string[] | null = JSON.parse(keysKey);
    getSourcesReport(domain, start, timeframeUntil(timeframe), dimension, goals.map(likePattern), isHourly(timeframe), asked).then(
      (data) => {
        if (!live) return;
        if (data === null) setMissing(true);
        else setSql({ base, keys: asked, data });
      },
      (e) => {
        if (!live) return;
        console.error("Loading the Sources report failed:", e);
        setError(true);
      }
    );
    return () => {
      live = false;
    };
  }, [domain, timeframe, asOf, dimension, goals, goalPatterns, missing, base, keysKey, attempt]);

  // Before migration 041: the period's rows, added up here.
  const period = `${timeframe}|${asOf}`;
  useEffect(() => {
    if (!missing || rows?.period === period) return;
    let live = true;
    getSiteRows(domain, timeframe, asOf, SOURCE_TABLES).then(
      (loaded) => live && setRows({ period, rows: loaded }),
      (e) => {
        if (!live) return;
        console.error("Loading the period's rows failed:", e);
        setError(true);
      }
    );
    return () => {
      live = false;
    };
  }, [missing, rows?.period, period, domain, timeframe, asOf, attempt]);

  const fromSql = sql?.base === base ? sql : null;
  const fromRows = missing && rows?.period === period && goalPatterns !== null ? rows.rows : null;

  const report = useMemo(() => {
    if (fromSql) return sourcesFromSums(fromSql.data.sums);
    if (fromRows) return sourcesReport(fromRows, dimension, goals);
    return null;
  }, [fromSql, fromRows, dimension, goals]);
  const top = useMemo(() => report?.rows.slice(0, PLOTTED).map((r) => r.key) ?? [], [report]);
  const plotted = chosen ?? top;

  // The database picked its own top keys; if a tie put different ones in the table's top, count those.
  useEffect(() => {
    if (fromSql && !chosen && fromSql.keys === null && !sameKeys(top, fromSql.data.keys)) setTopKeys({ base, keys: top });
  }, [fromSql, chosen, top, base]);

  const points = useMemo(() => {
    if (fromSql) return seriesFromBuckets(fromSql.data.buckets, fromSql.data.first, plotted, timeframe, asOf);
    if (fromRows) return countSeries(fromRows.visits, (v) => dimensionValue(v, dimension), plotted, timeframe, asOf);
    return [];
  }, [fromSql, fromRows, plotted, dimension, timeframe, asOf]);

  return { report, plotted, points, error, retry: () => setAttempt((n) => n + 1) };
}
