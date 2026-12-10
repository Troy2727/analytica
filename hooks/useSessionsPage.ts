"use client";

// The Sessions tab's list, a page at a time. The database picks each page's
// sessions (sessions_page, migration 045) and only those sessions' rows are
// read; before that migration the tab reads the period's rows and pages them
// itself, as it always did.

import { useEffect, useMemo, useState } from "react";
import { getSessionsPage, getSiteRows, type RowTable } from "@/lib/queries";
import { journeyOf, matchPage, SESSIONS_PER_PAGE, sessionSummaries, type SessionRows, type SessionSummary, withoutSession } from "@/lib/sessions";
import { timeframeStart, timeframeUntil } from "@/lib/timeframe";

const SESSION_TABLES = ["pageViews", "visits", "engagement", "linkEvents", "webVitals", "jsErrors"] as const satisfies readonly RowTable[];

interface Args {
  domain: string;
  timeframe: string;
  asOf: number;
  /** The page search, as typed (debounced). */
  query: string;
  /** The open session, or null. */
  sessionId: string | null;
}

interface Loaded {
  key: string;
  total: number;
  matching: number;
  without: number;
  sessions: SessionSummary[];
  rows: SessionRows;
}

const joinRows = (a: SessionRows, b: SessionRows): SessionRows =>
  Object.fromEntries(SESSION_TABLES.map((table) => [table, [...a[table], ...b[table]]])) as unknown as SessionRows;

/** The rows of `ids` and their summaries, in the order of `ids`. */
async function readSessions(domain: string, timeframe: string, asOf: number, ids: string[]) {
  const got = await getSiteRows(domain, timeframe, asOf, SESSION_TABLES, ids);
  const rows: SessionRows = got;
  const order = new Map(ids.map((id, i) => [id, i]));
  const sessions = sessionSummaries(rows).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return { rows, sessions };
}

export function useSessionsPage({ domain, timeframe, asOf, query, sessionId }: Args) {
  const q = query.trim();
  const key = JSON.stringify([domain, timeframe, asOf, q]);
  const period = `${domain}|${timeframe}|${asOf}`;
  // The period's [start, end): rolling ranges end at asOf, so pages read later line up with the first.
  const start = timeframeStart(timeframe, asOf)?.getTime() ?? null;
  const end = timeframeUntil(timeframe) ?? asOf;

  const [list, setList] = useState<Loaded | null>(null);
  const [more, setMore] = useState<"idle" | "loading" | "failed">("idle");
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (missing) return;
    let live = true;
    setError(false);
    setMore("idle");
    (async () => {
      const page = await getSessionsPage(domain, start, end, q, SESSIONS_PER_PAGE, 0);
      if (!live) return;
      if (page === null) return setMissing(true);
      const { rows, sessions } = await readSessions(domain, timeframe, asOf, page.ids);
      if (live) setList({ key, total: page.total, matching: page.matching, without: page.without, sessions, rows });
    })().catch((e) => {
      if (!live) return;
      console.error("Loading the sessions failed:", e);
      setError(true);
    });
    return () => {
      live = false;
    };
  }, [key, domain, timeframe, asOf, q, start, end, missing, attempt]);

  // Before migration 045: the period's rows, paged here.
  const [all, setAll] = useState<{ period: string; rows: SessionRows } | null>(null);
  const [limit, setLimit] = useState<{ key: string; n: number }>({ key, n: SESSIONS_PER_PAGE });
  const loadedAll = all?.period === period ? all : null;
  useEffect(() => {
    if (!missing || loadedAll) return;
    let live = true;
    setError(false);
    getSiteRows(domain, timeframe, asOf, SESSION_TABLES).then(
      (got) => live && setAll({ period, rows: got }),
      (e) => {
        if (!live) return;
        console.error("Loading the period's sessions failed:", e);
        setError(true);
      }
    );
    return () => {
      live = false;
    };
  }, [missing, loadedAll, period, domain, timeframe, asOf, attempt]);
  const allSessions = useMemo(() => (loadedAll ? sessionSummaries(loadedAll.rows) : null), [loadedAll]);
  const allMatching = useMemo(() => (allSessions ? matchPage(allSessions, q) : null), [allSessions, q]);

  const current = !missing && list?.key === key ? list : null;
  const shown = limit.key === key ? limit.n : SESSIONS_PER_PAGE;
  const view = current
    ? { total: current.total, matching: current.matching, without: current.without, sessions: current.sessions, rows: current.rows }
    : allSessions && allMatching && loadedAll
      ? {
          total: allSessions.length,
          matching: allMatching.length,
          without: withoutSession(loadedAll.rows.pageViews),
          sessions: allMatching.slice(0, shown),
          rows: loadedAll.rows,
        }
      : null;

  const loadMore = () => {
    if (!current) return setLimit({ key, n: shown + SESSIONS_PER_PAGE });
    if (more === "loading") return;
    setMore("loading");
    (async () => {
      const page = await getSessionsPage(domain, start, end, q, SESSIONS_PER_PAGE, current.sessions.length);
      if (page === null) throw new Error("sessions_page is missing");
      const seen = new Set(current.sessions.map((s) => s.id));
      const got = await readSessions(domain, timeframe, asOf, page.ids.filter((id) => !seen.has(id)));
      setList((prev) =>
        prev?.key === key
          ? { ...prev, matching: page.matching, sessions: [...prev.sessions, ...got.sessions], rows: joinRows(prev.rows, got.rows) }
          : prev
      );
      setMore("idle");
    })().catch((e) => {
      console.error("Loading more sessions failed:", e);
      setMore("failed");
    });
  };

  // The open session: from the list when it's there, otherwise read on its own.
  const listed = sessionId && view ? (view.sessions.find((s) => s.id === sessionId) ?? null) : null;
  const inAll = sessionId && allSessions ? (allSessions.find((s) => s.id === sessionId) ?? null) : null;
  const [single, setSingle] = useState<{ id: string; period: string; session: SessionSummary | null; rows: SessionRows } | null>(null);
  const needSingle = sessionId !== null && !missing && !listed && current !== null;
  useEffect(() => {
    if (!needSingle || !sessionId) return;
    let live = true;
    readSessions(domain, timeframe, asOf, [sessionId]).then(
      ({ rows, sessions }) => live && setSingle({ id: sessionId, period, session: sessions[0] ?? null, rows }),
      (e) => console.error("Loading the session failed:", e)
    );
    return () => {
      live = false;
    };
  }, [needSingle, sessionId, period, domain, timeframe, asOf]);
  const lone = needSingle && single?.id === sessionId && single.period === period ? single : null;

  const open = listed ?? inAll ?? lone?.session ?? null;
  const openRows = listed && view ? view.rows : inAll && loadedAll ? loadedAll.rows : lone?.rows;
  const events = useMemo(() => (open && openRows ? journeyOf(open.id, openRows) : []), [open, openRows]);

  return {
    list: view && { total: view.total, matching: view.matching, without: view.without, sessions: view.sessions },
    more,
    loadMore,
    open,
    events,
    error,
    retry: () => setAttempt((n) => n + 1),
  };
}
