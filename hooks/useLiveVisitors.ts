"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isMissingTable, supabase } from "@/lib/supabase";
import {
  FEED_LIMIT,
  LIVE_WINDOW_SECONDS,
  REQUEST_TIMEOUT_MS,
  backoffMs,
  clockOffset,
  freshCountries,
  initialConnection,
  mergeFeed,
  nextConnection,
  shownStatus,
  type Connection,
  type ConnectionEvent,
  type FeedEntry,
  type LiveSnapshot,
  type LiveStatus,
} from "@/lib/live-visitors";

const RPC_MISSING = ["PGRST202", "42883"];
const missing = (error: unknown) =>
  isMissingTable(error) || RPC_MISSING.includes((error as { code?: string } | null)?.code ?? "");

export interface LiveVisitors {
  status: LiveStatus;
  snapshot: LiveSnapshot | null;
  rows: FeedEntry[];
  /** Country codes that got a new page view in the latest snapshot, and when (client ms). */
  rings: { codes: string[]; at: number };
  lastOkAt: number | null;
  /** Server time minus client time, in ms. */
  offset: number;
  /** Client time, ticking once a second while the tab is visible. */
  clientNow: number;
  retryNow: () => void;
}

/**
 * Polls live_snapshot for one site: one request at a time, POLL_MS after each
 * response, stepped backoff after failures, nothing while the tab is hidden.
 * The only owner of timers for the Live now panel.
 */
export default function useLiveVisitors(domain: string): LiveVisitors {
  const [connection, setConnection] = useState<Connection>(initialConnection);
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [rows, setRows] = useState<FeedEntry[]>([]);
  const [rings, setRings] = useState<{ codes: string[]; at: number }>({ codes: [], at: 0 });
  const [lastOkAt, setLastOkAt] = useState<number | null>(null);
  const [offset, setOffset] = useState(0);
  const [clientNow, setClientNow] = useState(() => Date.now());

  const conn = useRef<Connection>(initialConnection);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const seq = useRef(0);
  const succeeded = useRef(false);
  const rowsRef = useRef<FeedEntry[]>([]);
  const attemptRef = useRef<() => void>(() => {});

  const apply = useCallback((event: ConnectionEvent) => {
    conn.current = nextConnection(conn.current, event);
    setConnection(conn.current);
  }, []);

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    inFlight.current?.abort();
    inFlight.current = null;
  }, []);

  const schedule = useCallback((ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => attemptRef.current(), ms);
  }, []);

  const attempt = useCallback(async () => {
    stop();
    if (document.visibilityState === "hidden" || conn.current.status === "notSetUp") return;
    const id = ++seq.current;
    const controller = new AbortController();
    inFlight.current = controller;
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let result: { data: unknown; error: unknown };
    try {
      result = await supabase
        .rpc("live_snapshot", { p_domain: domain, p_window_seconds: LIVE_WINDOW_SECONDS, p_feed_limit: FEED_LIMIT })
        .abortSignal(controller.signal);
    } catch (error) {
      result = { data: null, error };
    } finally {
      clearTimeout(timeout);
    }
    // A newer request, a hidden tab or an unmount already took over.
    if (id !== seq.current || inFlight.current !== controller) return;
    inFlight.current = null;

    if (result.error || !result.data) {
      if (missing(result.error)) {
        apply({ type: "missing" });
        return;
      }
      apply(navigator.onLine === false ? { type: "browserOffline" } : { type: "failure" });
      schedule(backoffMs(conn.current.failures));
      return;
    }

    const snap = result.data as LiveSnapshot;
    const now = Date.now();
    const off = clockOffset(snap.now, now);
    const first = !succeeded.current;
    succeeded.current = true;
    const merged = mergeFeed(rowsRef.current, snap.feed, Date.parse(snap.now), now, first);
    rowsRef.current = merged;
    setRows(merged);
    const codes = freshCountries(merged, now);
    if (codes.length) setRings({ codes, at: now });
    setSnapshot(snap);
    setOffset(off);
    setLastOkAt(now);
    setClientNow(now);
    apply({ type: "success" });
    schedule(backoffMs(0));
  }, [domain, apply, schedule, stop]);

  attemptRef.current = attempt;

  useEffect(() => {
    conn.current = initialConnection;
    succeeded.current = false;
    rowsRef.current = [];
    setConnection(initialConnection);
    setSnapshot(null);
    setRows([]);
    attempt();

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        seq.current++;
        stop();
      } else {
        setClientNow(Date.now());
        attempt();
      }
    };
    const onOnline = () => attempt();
    const onOffline = () => apply({ type: "browserOffline" });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    const tick = setInterval(() => {
      if (document.visibilityState === "visible") setClientNow(Date.now());
    }, 1_000);
    return () => {
      seq.current++;
      stop();
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [attempt, apply, stop]);

  return {
    status: shownStatus(connection.status, lastOkAt, clientNow),
    snapshot,
    rows,
    rings,
    lastOkAt,
    offset,
    clientNow,
    retryNow: attempt,
  };
}
