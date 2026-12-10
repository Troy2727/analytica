"use client";

import { useEffect, useState } from "react";
import type { Filter } from "@/lib/filters";
import type { Overview } from "@/lib/overview";
import { getOverview } from "@/lib/queries";

/** [start, end) in ms; null for an open side. */
export interface Bounds {
  start: number | null;
  end: number | null;
}

interface Result {
  key: string;
  current: Overview | null;
  previous: Overview | null;
  error: boolean;
}

/**
 * The General tab's period, and the one it is compared with, narrowed by `filters`, from
 * site_overview. Nothing is read without filters (`filters` null or empty): the page
 * already has both periods unfiltered. `current` is null while loading or after an error.
 */
export default function useFilteredOverview(
  domain: string,
  filters: Filter[] | null,
  period: Bounds,
  previousPeriod: Bounds | null,
  hourly: boolean
) {
  const [result, setResult] = useState<Result>({ key: "", current: null, previous: null, error: false });
  const [attempt, setAttempt] = useState(0);
  const active = Boolean(filters?.length);
  const key = active ? JSON.stringify([domain, filters, period, previousPeriod, hourly, attempt]) : "";

  useEffect(() => {
    if (!key || !filters) return;
    let live = true;
    const read = (bounds: Bounds) => getOverview(domain, bounds.start, bounds.end, filters, hourly);
    Promise.all([read(period), previousPeriod ? read(previousPeriod) : null]).then(
      ([current, previous]) => live && setResult({ key, current, previous, error: false }),
      (error) => {
        console.error("Loading the filtered numbers failed:", error);
        if (live) setResult({ key, current: null, previous: null, error: true });
      }
    );
    return () => {
      live = false;
    };
    // `key` covers every input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const settled = active && result.key === key;
  return {
    current: settled ? result.current : null,
    previous: settled ? result.previous : null,
    loading: active && !settled,
    error: settled && result.error,
    onRetry: () => setAttempt((n) => n + 1),
  };
}
