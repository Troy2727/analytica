"use client";

// The Performance tab's real-user Web Vitals. The database computes them
// (vitals_report, migration 046); before that migration the tab reads the
// period's web_vitals rows and computes them itself, as it always did.

import { useEffect, useState } from "react";
import { getSiteRows, getVitalsReport } from "@/lib/queries";
import { timeframeStart, timeframeUntil } from "@/lib/timeframe";
import { vitalsReport, type VitalsReport } from "@/lib/web-vitals";

export function useVitalsReport({ domain, timeframe, asOf }: { domain: string; timeframe: string; asOf: number }) {
  const period = `${domain}|${timeframe}|${asOf}`;
  const [loaded, setLoaded] = useState<{ period: string; report: VitalsReport } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setError(false);
    (async () => {
      const start = timeframeStart(timeframe, asOf)?.getTime() ?? null;
      const fromSql = await getVitalsReport(domain, start, timeframeUntil(timeframe));
      // Before migration 046: the period's rows.
      const report = fromSql ?? vitalsReport((await getSiteRows(domain, timeframe, asOf, ["webVitals"])).webVitals);
      if (live) setLoaded({ period, report });
    })().catch((e) => {
      if (!live) return;
      console.error("Loading the Web Vitals failed:", e);
      setError(true);
    });
    return () => {
      live = false;
    };
  }, [period, domain, timeframe, asOf, attempt]);

  return { report: loaded?.period === period ? loaded.report : null, error, retry: () => setAttempt((n) => n + 1) };
}
