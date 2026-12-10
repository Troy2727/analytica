"use client";

// The Goals tab's numbers. The database counts them (goals_report, migration
// 043); before that migration the tab reads the period's page views and counts
// them itself, as it always did.

import { useEffect, useMemo, useState } from "react";
import { buildSessions } from "@/lib/analytics";
import {
  funnelFromReached,
  funnelStats,
  goalFromCounts,
  goalStats,
  type FunnelStats,
  type GoalStats,
  likePattern,
  sessionPaths,
} from "@/lib/goals";
import { getGoalsReport, getSiteRows, type GoalsData } from "@/lib/queries";
import type { PageView } from "@/types";
import { timeframeStart, timeframeUntil } from "@/lib/timeframe";

interface Args {
  domain: string;
  timeframe: string;
  asOf: number;
  /** The goals' patterns; null until the goals have loaded. */
  goalPatterns: string[] | null;
  /** The shown funnel's steps; empty for none. */
  funnelSteps: string[];
}

export interface GoalsReport {
  sessions: number;
  goals: GoalStats[];
  funnel: FunnelStats | null;
}

export function useGoalsReport({ domain, timeframe, asOf, goalPatterns, funnelSteps }: Args) {
  const query = JSON.stringify([domain, timeframe, asOf, goalPatterns, funnelSteps]);
  const period = `${domain}|${timeframe}|${asOf}`;
  const [sql, setSql] = useState<{ query: string; data: GoalsData } | null>(null);
  const [rows, setRows] = useState<{ period: string; pageViews: PageView[] } | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (missing) return;
    const [, , , patterns, steps] = JSON.parse(query) as [string, string, number, string[] | null, string[]];
    if (patterns === null) return;
    let live = true;
    setError(false);
    const start = timeframeStart(timeframe, asOf)?.getTime() ?? null;
    getGoalsReport(domain, start, timeframeUntil(timeframe), patterns.map(likePattern), steps.map(likePattern)).then(
      (data) => {
        if (!live) return;
        if (data === null) setMissing(true);
        else setSql({ query, data });
      },
      (e) => {
        if (!live) return;
        console.error("Loading the Goals report failed:", e);
        setError(true);
      }
    );
    return () => {
      live = false;
    };
  }, [query, domain, timeframe, asOf, missing, attempt]);

  // Before migration 043: the period's page views.
  const loaded = rows?.period === period ? rows : null;
  useEffect(() => {
    if (!missing || loaded) return;
    let live = true;
    setError(false);
    getSiteRows(domain, timeframe, asOf, ["pageViews"]).then(
      (got) => live && setRows({ period, pageViews: got.pageViews }),
      (e) => {
        if (!live) return;
        console.error("Loading the period's page views failed:", e);
        setError(true);
      }
    );
    return () => {
      live = false;
    };
  }, [missing, loaded, period, domain, timeframe, asOf, attempt]);

  const fromSql = !missing && sql?.query === query ? sql.data : null;
  const sessions = useMemo(() => (missing && loaded ? sessionPaths(buildSessions(loaded.pageViews)) : null), [missing, loaded]);

  const report = useMemo((): GoalsReport | null => {
    if (goalPatterns === null) return null;
    if (fromSql) {
      return {
        sessions: fromSql.sessions,
        goals: fromSql.goals.map((g) => goalFromCounts(g.uniques, g.total, fromSql.sessions)),
        funnel: funnelSteps.length ? funnelFromReached(funnelSteps, fromSql.funnel, fromSql.sessions) : null,
      };
    }
    if (sessions) {
      return {
        sessions: sessions.length,
        goals: goalPatterns.map((pattern) => goalStats(sessions, pattern)),
        funnel: funnelSteps.length ? funnelStats(sessions, funnelSteps) : null,
      };
    }
    return null;
  }, [fromSql, sessions, goalPatterns, funnelSteps]);

  return { report, error, retry: () => setAttempt((n) => n + 1) };
}
