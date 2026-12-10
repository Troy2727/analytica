"use client";

// The Events tab's report on events sent from pages. The database adds it up
// (events_report and event_detail, migration 044); before that migration the
// tab reads the period's browser events and page views and adds them up itself,
// as it always did.

import { useEffect, useMemo, useState } from "react";
import type { BrowserEvent } from "@/lib/browser-events";
import {
  type CountRow,
  countRows,
  detailNames,
  detailValues,
  detailValuesFromCounts,
  eventCountries,
  eventPages,
  eventsFromSums,
  eventsReport,
} from "@/lib/events-report";
import { type EventDetailData, type EventsData, getEventDetail, getEventsReport, getSiteRows } from "@/lib/queries";
import { countSeries, seriesFromBuckets } from "@/lib/report-series";
import { isHourly, timeframeStart, timeframeUntil } from "@/lib/timeframe";
import type { PageView } from "@/types";

const PLOTTED = 5;

/** The period's rows, read only before migration 044. */
export interface EventRows {
  browserEvents: BrowserEvent[];
  pageViews: PageView[];
}

const sameKeys = (a: string[], b: string[]) => a.length === b.length && a.every((key) => b.includes(key));

export function useEventsReport({ domain, timeframe, asOf, chosen }: { domain: string; timeframe: string; asOf: number; chosen: string[] | null }) {
  const base = JSON.stringify([domain, timeframe, asOf]);
  const [sql, setSql] = useState<{ base: string; keys: string[] | null; data: EventsData } | null>(null);
  const [rows, setRows] = useState<{ base: string; rows: EventRows } | null>(null);
  const [missing, setMissing] = useState(false);
  const [topKeys, setTopKeys] = useState<{ base: string; keys: string[] } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const keys = chosen ?? (topKeys?.base === base ? topKeys.keys : null);
  const keysKey = JSON.stringify(keys);

  useEffect(() => {
    if (missing) return;
    let live = true;
    setError(false);
    const start = timeframeStart(timeframe, asOf)?.getTime() ?? null;
    const asked: string[] | null = JSON.parse(keysKey);
    getEventsReport(domain, start, timeframeUntil(timeframe), isHourly(timeframe), asked).then(
      (data) => {
        if (!live) return;
        if (data === null) setMissing(true);
        else setSql({ base, keys: asked, data });
      },
      (e) => {
        if (!live) return;
        console.error("Loading the Events report failed:", e);
        setError(true);
      }
    );
    return () => {
      live = false;
    };
  }, [domain, timeframe, asOf, missing, base, keysKey, attempt]);

  // Before migration 044: the period's browser events and page views.
  const loaded = rows?.base === base ? rows.rows : null;
  useEffect(() => {
    if (!missing || loaded) return;
    let live = true;
    setError(false);
    getSiteRows(domain, timeframe, asOf, ["browserEvents", "pageViews"]).then(
      (got) => live && setRows({ base, rows: { browserEvents: got.browserEvents, pageViews: got.pageViews } }),
      (e) => {
        if (!live) return;
        console.error("Loading the period's events failed:", e);
        setError(true);
      }
    );
    return () => {
      live = false;
    };
  }, [missing, loaded, base, domain, timeframe, asOf, attempt]);

  const fromSql = !missing && sql?.base === base ? sql : null;
  const fromRows = missing ? loaded : null;

  const report = useMemo(() => {
    if (fromSql) return eventsFromSums(fromSql.data.rows, fromSql.data.total);
    if (fromRows) return eventsReport(fromRows.browserEvents);
    return null;
  }, [fromSql, fromRows]);

  const top = useMemo(() => report?.rows.slice(0, PLOTTED).map((r) => r.name) ?? [], [report]);
  const plotted = chosen ?? top;

  // The database picked its own top events; if a tie put different ones in the table's top, count those.
  useEffect(() => {
    if (fromSql && !chosen && fromSql.keys === null && !sameKeys(top, fromSql.data.keys)) setTopKeys({ base, keys: top });
  }, [fromSql, chosen, top, base]);

  const points = useMemo(() => {
    if (fromSql) return seriesFromBuckets(fromSql.data.buckets, fromSql.data.first, plotted, timeframe, asOf);
    if (fromRows) return countSeries(fromRows.browserEvents, (e) => e.name, plotted, timeframe, asOf);
    return [];
  }, [fromSql, fromRows, plotted, timeframe, asOf]);

  return { report, plotted, points, rows: fromRows, error, retry: () => setAttempt((n) => n + 1) };
}

export interface EventDetailReport {
  names: string[];
  valuesOf: (detail: string) => CountRow[];
  countries: CountRow[];
  pages: CountRow[];
}

/** One event's details, countries and pages: from `rows` before migration 044, else from the database. */
export function useEventDetail({ domain, timeframe, asOf, name, rows }: { domain: string; timeframe: string; asOf: number; name: string; rows: EventRows | null }) {
  const query = JSON.stringify([domain, timeframe, asOf, name]);
  const [sql, setSql] = useState<{ query: string; data: EventDetailData } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (rows) return;
    let live = true;
    setError(false);
    const start = timeframeStart(timeframe, asOf)?.getTime() ?? null;
    getEventDetail(domain, start, timeframeUntil(timeframe), name).then(
      (data) => live && data && setSql({ query, data }),
      (e) => {
        if (!live) return;
        console.error("Loading the event's details failed:", e);
        setError(true);
      }
    );
    return () => {
      live = false;
    };
  }, [rows, query, domain, timeframe, asOf, name, attempt]);

  const fromSql = !rows && sql?.query === query ? sql.data : null;
  const detail = useMemo((): EventDetailReport | null => {
    if (rows) {
      const events = rows.browserEvents.filter((e) => e.name === name);
      return {
        names: detailNames(events),
        valuesOf: (d) => detailValues(events, d),
        countries: eventCountries(events, rows.pageViews),
        pages: eventPages(events),
      };
    }
    if (fromSql) {
      return {
        names: countRows(fromSql.names).map((r) => r.key),
        valuesOf: (d) => detailValuesFromCounts(fromSql.values.filter((v) => v.detail === d), fromSql.events),
        countries: countRows(fromSql.countries),
        pages: countRows(fromSql.pages),
      };
    }
    return null;
  }, [rows, fromSql, name]);

  return { detail, error, retry: () => setAttempt((n) => n + 1) };
}
