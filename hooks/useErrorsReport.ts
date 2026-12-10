"use client";

// The Errors tab's error groups. The database computes them (errors_report,
// migration 046) and each group's occurrences are read when it's opened;
// before that migration the tab reads the period's js_errors rows and groups
// them itself, as it always did.

import { useEffect, useState } from "react";
import { errorsReport, type ErrorsReport, type ErrorSummary } from "@/lib/js-errors";
import { getErrorOccurrences, getErrorsReport, getSiteRows } from "@/lib/queries";
import { timeframeStart, timeframeUntil } from "@/lib/timeframe";
import type { JsError } from "@/types";

interface Period {
  domain: string;
  timeframe: string;
  asOf: number;
}

export function useErrorsReport({ domain, timeframe, asOf, bars }: Period & { bars: number }) {
  const period = `${domain}|${timeframe}|${asOf}|${bars}`;
  const [loaded, setLoaded] = useState<{ period: string; report: ErrorsReport; rows: JsError[] | null } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setError(false);
    (async () => {
      const start = timeframeStart(timeframe, asOf)?.getTime() ?? null;
      const fromSql = await getErrorsReport(domain, start, timeframeUntil(timeframe), asOf, bars);
      if (fromSql) {
        if (live) setLoaded({ period, report: fromSql, rows: null });
        return;
      }
      // Before migration 046: the period's rows.
      const rows = (await getSiteRows(domain, timeframe, asOf, ["jsErrors"])).jsErrors;
      if (live) setLoaded({ period, report: errorsReport(rows, asOf, bars), rows });
    })().catch((e) => {
      if (!live) return;
      console.error("Loading the JavaScript errors failed:", e);
      setError(true);
    });
    return () => {
      live = false;
    };
  }, [period, domain, timeframe, asOf, bars, attempt]);

  const current = loaded?.period === period ? loaded : null;
  return { report: current?.report ?? null, rows: current?.rows ?? null, error, retry: () => setAttempt((n) => n + 1) };
}

/**
 * The newest `limit` occurrences of an open error group: from `rows` when the
 * tab has them (before migration 046), otherwise read from the database.
 */
export function useOccurrences({ domain, timeframe, asOf, group, rows, limit }: Period & { group: ErrorSummary; rows: JsError[] | null; limit: number }) {
  const key = JSON.stringify([domain, timeframe, asOf, group.name, group.message, limit]);
  const [loaded, setLoaded] = useState<{ key: string; list: JsError[] } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (rows) return;
    let live = true;
    setError(false);
    const start = timeframeStart(timeframe, asOf)?.getTime() ?? null;
    getErrorOccurrences(domain, start, timeframeUntil(timeframe), group, limit).then(
      (list) => live && setLoaded({ key, list }),
      (e) => {
        if (!live) return;
        console.error("Loading the error's occurrences failed:", e);
        setError(true);
      }
    );
    return () => {
      live = false;
    };
  }, [key, rows, domain, timeframe, asOf, group, limit, attempt]);

  if (rows) {
    const mine = rows
      .filter((row) => row.name === group.name && row.message === group.message)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return { list: mine.slice(0, limit), error: false, retry: () => {} };
  }
  // While more load, the ones already shown stay.
  return { list: loaded?.list ?? null, error, retry: () => setAttempt((n) => n + 1) };
}
