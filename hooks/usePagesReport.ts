"use client";

// The Pages tab's tables and chart. The database adds them up (pages_report,
// migration 042); before that migration the tab reads the period's rows and adds
// them up itself, as it always did. The Paths view lists page views, so it reads
// them either way.

import { useEffect, useMemo, useState } from "react";
import { likePattern } from "@/lib/goals";
import {
  allPagesReport,
  entriesAndExits,
  entryPagesReport,
  exitPagesReport,
  pageKey,
  pagesFromSums,
  type PageShow,
  unlinkedViews,
} from "@/lib/pages-report";
import { getPagesReport, getSiteRows, type PagesData, type RowTable, type SiteRows } from "@/lib/queries";
import { countSeries, seriesFromBuckets } from "@/lib/report-series";
import { isHourly, timeframeStart, timeframeUntil } from "@/lib/timeframe";

const PLOTTED = 5;
const PAGE_TABLES: RowTable[] = ["pageViews", "engagement", "browserEvents"];

interface Args {
  domain: string;
  timeframe: string;
  asOf: number;
  show: PageShow;
  /** The Paths view is open: it needs the page views themselves. */
  paths: boolean;
  /** The site's goal patterns; null until they have loaded. */
  goalPatterns: string[] | null;
  /** Pages picked for the chart; null for the top ones. */
  chosen: string[] | null;
}

const sameKeys = (a: string[], b: string[]) => a.length === b.length && a.every((key) => b.includes(key));

export function usePagesReport({ domain, timeframe, asOf, show, paths, goalPatterns, chosen }: Args) {
  const goals = useMemo(() => goalPatterns ?? [], [goalPatterns]);
  // What the tables depend on; the chart's keys can change without it.
  const base = JSON.stringify([domain, timeframe, asOf, show, goals]);
  const [sql, setSql] = useState<{ base: string; keys: string[] | null; data: PagesData } | null>(null);
  const [rows, setRows] = useState<{ period: string; tables: RowTable[]; rows: SiteRows } | null>(null);
  const [missing, setMissing] = useState(false);
  const [topKeys, setTopKeys] = useState<{ base: string; keys: string[] } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const keys = chosen ?? (topKeys?.base === base ? topKeys.keys : null);
  const keysKey = JSON.stringify(keys);

  useEffect(() => {
    if (goalPatterns === null || missing) return;
    let live = true;
    setError(false);
    const start = timeframeStart(timeframe, asOf)?.getTime() ?? null;
    const asked: string[] | null = JSON.parse(keysKey);
    getPagesReport(domain, start, timeframeUntil(timeframe), show, goals.map(likePattern), isHourly(timeframe), asked).then(
      (data) => {
        if (!live) return;
        if (data === null) setMissing(true);
        else setSql({ base, keys: asked, data });
      },
      (e) => {
        if (!live) return;
        console.error("Loading the Pages report failed:", e);
        setError(true);
      }
    );
    return () => {
      live = false;
    };
  }, [domain, timeframe, asOf, show, goals, goalPatterns, missing, base, keysKey, attempt]);

  // Rows: every table the tab uses before migration 042, else only page views for Paths.
  const period = `${timeframe}|${asOf}`;
  const needed: RowTable[] | null = missing ? PAGE_TABLES : paths ? ["pageViews"] : null;
  const neededKey = needed?.join(",") ?? "";
  const loaded = rows?.period === period && needed?.every((t) => rows.tables.includes(t)) ? rows : null;
  useEffect(() => {
    if (!neededKey || loaded) return;
    let live = true;
    const tables = neededKey.split(",") as RowTable[];
    getSiteRows(domain, timeframe, asOf, tables).then(
      (got) => live && setRows({ period, tables, rows: got }),
      (e) => {
        if (!live) return;
        console.error("Loading the period's rows failed:", e);
        setError(true);
      }
    );
    return () => {
      live = false;
    };
  }, [neededKey, loaded, period, domain, timeframe, asOf, attempt]);

  const fromSql = !missing && sql?.base === base ? sql : null;
  const fromRows = missing && loaded && goalPatterns !== null ? loaded.rows : null;

  const tables = useMemo(() => {
    if (fromSql) return { ...pagesFromSums(fromSql.data.all, fromSql.data.total, fromSql.data.entry), unlinked: fromSql.data.unlinked };
    if (fromRows) {
      const { pageViews, engagement, browserEvents } = fromRows;
      return {
        all: allPagesReport(pageViews, engagement),
        entry: entryPagesReport(pageViews, engagement, browserEvents, goals),
        exit: exitPagesReport(pageViews),
        unlinked: unlinkedViews(pageViews),
      };
    }
    return null;
  }, [fromSql, fromRows, goals]);

  const shown = tables?.[show];
  const top = useMemo(() => shown?.rows.slice(0, PLOTTED).map((r) => r.key) ?? [], [shown]);
  const plotted = chosen ?? top;

  // The database picked its own top pages; if a tie put different ones in the table's top, count those.
  useEffect(() => {
    if (fromSql && !chosen && fromSql.keys === null && !sameKeys(top, fromSql.data.keys)) setTopKeys({ base, keys: top });
  }, [fromSql, chosen, top, base]);

  const points = useMemo(() => {
    if (fromSql) return seriesFromBuckets(fromSql.data.buckets, fromSql.data.first, plotted, timeframe, asOf);
    if (fromRows) {
      const split = entriesAndExits(fromRows.pageViews);
      const charted = show === "all" ? fromRows.pageViews : show === "entry" ? split.entries : split.exits;
      return countSeries(charted, pageKey, plotted, timeframe, asOf);
    }
    return [];
  }, [fromSql, fromRows, show, plotted, timeframe, asOf]);

  return {
    tables,
    plotted,
    points,
    /** The period's page views, once loaded, for the Paths view. */
    pageViews: loaded?.rows.pageViews ?? null,
    error,
    retry: () => setAttempt((n) => n + 1),
  };
}
