"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { autoLoadsPrevious } from "@/lib/compare";
import { countPeriodRows, getPeriodData, type PeriodData } from "@/lib/queries";
import { comparisonWindows, type ComparisonWindows } from "@/lib/timeframe";

/** "skipped": the previous period is too large to load unless Compare is on. */
export type ComparisonStatus = "idle" | "loading" | "ready" | "error" | "skipped";

export interface Comparison {
  available: boolean; // false for Lifetime
  enabled: boolean; // the stored preference: chart overlay and "vs" values
  onToggle: () => void;
  status: ComparisonStatus;
  previous: PeriodData | null;
  windows: ComparisonWindows | null;
  onRetry: () => void;
  /** Starts loading the previous period of a timeframe about to load, so both arrive together. */
  prefetch: (timeframe: string, asOf: number) => void;
}

const storageKey = (domain: string) => `compare-period:${domain}`;

type Outcome = Pick<Result, "status" | "previous">;

interface Result {
  window: string;
  timeframe: string;
  status: "ready" | "error" | "skipped";
  previous: PeriodData | null;
}

/**
 * The previous period for one site's timeframe, for the change badges, plus the
 * "Compare" preference (kept in localStorage per site) that adds the chart overlay.
 * The previous period loads by itself unless it is very large; Compare forces it.
 */
export default function useComparison(domain: string, timeframe: string, asOf: number | undefined): Comparison {
  const [enabled, setEnabled] = useState(false);
  const [result, setResult] = useState<Result>({ window: "", timeframe: "", status: "ready", previous: null });
  const [attempt, setAttempt] = useState(0);
  const enabledRef = useRef(enabled);
  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);
  // Requests started early (prefetch) or not yet used, by window and mode. An entry
  // leaves the map once its result is applied, so a refresh or retry asks again.
  const inflight = useRef(new Map<string, Promise<Outcome>>());

  const fetchPrevious = useCallback(
    (start: number, end: number, full: boolean) => {
      const id = `${start}|${end}|${full ? "full" : "auto"}`;
      let request = inflight.current.get(id);
      if (!request) {
        request = (async (): Promise<Outcome> => {
          if (!full && !autoLoadsPrevious(await countPeriodRows(domain, start, end), false)) return { status: "skipped", previous: null };
          return { status: "ready", previous: await getPeriodData(domain, start, end) };
        })();
        inflight.current.set(id, request);
      }
      return { id, request };
    },
    [domain]
  );

  const prefetch = useCallback(
    (nextTimeframe: string, asOf: number) => {
      const next = comparisonWindows(nextTimeframe, asOf);
      if (!next) return;
      inflight.current.clear(); // earlier periods' requests won't be used
      fetchPrevious(next.previousStart, next.previousEnd, enabledRef.current).request.catch(() => {});
    },
    [fetchPrevious]
  );

  useEffect(() => {
    try {
      setEnabled(localStorage.getItem(storageKey(domain)) === "1");
    } catch {
      // storage blocked: the preference lasts for this page only
    }
  }, [domain]);

  const available = comparisonWindows(timeframe, 0) !== null;
  const windows = useMemo(() => (asOf === undefined ? null : comparisonWindows(timeframe, asOf)), [timeframe, asOf]);
  // Identifies the previous window and try; results for any other window are stale.
  const windowKey = windows ? `${windows.previousStart}|${windows.previousEnd}|${attempt}` : "";
  // A skipped (too large) result stands only while Compare is off.
  const settled = windowKey !== "" && result.window === windowKey && (result.status !== "skipped" || !enabled);
  const request = windowKey && !settled ? `${windowKey}|${enabled ? "full" : "auto"}` : "";
  const start = windows?.previousStart;
  const end = windows?.previousEnd;

  useEffect(() => {
    if (!request || start === undefined || end === undefined) return;
    let current = true;
    const save = (outcome: Outcome) => current && setResult({ window: windowKey, timeframe, ...outcome });
    const { id, request: pending } = fetchPrevious(start, end, enabled);
    const used = () => inflight.current.get(id) === pending && inflight.current.delete(id);
    pending.then(
      (outcome) => {
        used();
        save(outcome);
      },
      (error) => {
        used();
        console.error("Loading the previous period failed:", error);
        save({ status: "error", previous: null });
      }
    );
    return () => {
      current = false;
    };
  }, [fetchPrevious, request, start, end, enabled, windowKey, timeframe]);

  const onToggle = useCallback(() => {
    if (!available) return;
    const next = !enabled;
    try {
      if (next) localStorage.setItem(storageKey(domain), "1");
      else localStorage.removeItem(storageKey(domain));
    } catch {
      // storage blocked: keep the in-memory state
    }
    setEnabled(next);
  }, [available, domain, enabled]);

  // A refresh moves the window a little: keep showing the last previous period of
  // this timeframe until the new one arrives, so the badges don't flash.
  const held = !settled && result.status === "ready" && result.timeframe === timeframe;
  return {
    available,
    enabled,
    onToggle,
    status: !windowKey ? "idle" : settled ? result.status : "loading",
    previous: settled || held ? result.previous : null,
    windows,
    onRetry: () => setAttempt((n) => n + 1),
    prefetch,
  };
}
