"use client";

import NumberFlow from "@number-flow/react";
import { Radio, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import LiveFeed from "@/components/site/live-feed";
import LiveStatusChip from "@/components/site/live-status-chip";
import { DocsLink, Panel } from "@/components/site/panel";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { LiveVisitors } from "@/hooks/useLiveVisitors";
import { LIVE_WINDOW_SECONDS, shownStatus } from "@/lib/live-visitors";

const ANNOUNCE_MS = 15_000;
const minutes = LIVE_WINDOW_SECONDS / 60;

/**
 * Who is on the site right now: a live count, the newest page views and the
 * connection state. The count animates with NumberFlow (MIT,
 * github.com/barvian/number-flow). All timers live in useLiveVisitors.
 */
export default function LiveNowPanel({ live }: { live: LiveVisitors }) {
  const { snapshot, rows, lastOkAt, offset, resuming, retryNow } = live;
  const clientNow = useNow();
  // A connected panel that hasn't heard back for a while is shown as reconnecting,
  // except right after the tab comes back, while its catch-up request is out.
  const status = resuming ? live.status : shownStatus(live.status, lastOkAt, clientNow);
  const announced = useAnnouncement(status === "connected" || status === "reconnecting" ? snapshot?.visitors ?? null : null);

  if (status === "notSetUp") {
    return (
      <Panel>
        <CardContent className="py-8 text-center text-sm text-neutral-400">
          Live visitors isn&apos;t set up on this server yet. See the <DocsLink />.
        </CardContent>
      </Panel>
    );
  }

  const countries = snapshot?.countries.filter((c) => c.country_code || c.country).length ?? 0;
  const ago = lastOkAt ? Math.max(0, Math.round((clientNow - lastOkAt) / 1000)) : 0;
  const trouble = status === "reconnecting" || status === "offline";

  return (
    <Panel aria-busy={status === "connecting" || undefined} data-testid="live-now">
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 border-b border-navy-800 px-4 py-4 sm:px-6">
        <CardTitle className="flex items-center gap-2 text-xl font-bold text-white">
          <Radio aria-hidden className="size-5 text-blue-400" />
          Live now
        </CardTitle>
        <LiveStatusChip status={status} />
      </CardHeader>

      <CardContent className="grid gap-4 p-4 sm:gap-6 sm:p-6 lg:grid-cols-3">
        <div className="space-y-3">
          <div className="rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-4 sm:p-5">
            {status === "connecting" ? (
              <div className="space-y-3">
                <div className="h-12 w-24 animate-pulse rounded-md bg-navy-800/60" />
                <div className="h-3 w-40 animate-pulse rounded-sm bg-navy-800/40" />
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <p
                    data-testid="live-count"
                    data-value={status === "offline" || !snapshot ? "" : snapshot.visitors}
                    className="text-4xl font-semibold tracking-tight text-white tabular-nums sm:text-5xl">
                    {status === "offline" || !snapshot ? (
                      <span aria-label="unavailable">&mdash;</span>
                    ) : (
                      <NumberFlow value={snapshot.visitors} />
                    )}
                  </p>
                  <p className="text-sm text-neutral-400">
                    {snapshot?.visitors === 0 && status !== "offline"
                      ? "No one is on your site right now."
                      : `${snapshot?.visitors === 1 ? "visitor" : "visitors"} in the last ${minutes} minutes`}
                  </p>
                </div>
                {snapshot && status !== "offline" && (
                  <p className="mt-2 text-xs text-neutral-500">
                    {snapshot.views.toLocaleString("en-US")} page {snapshot.views === 1 ? "view" : "views"} -{" "}
                    {countries === 0 ? "No locations yet" : `${countries} ${countries === 1 ? "country" : "countries"}`}
                  </p>
                )}
                {status === "reconnecting" && lastOkAt && (
                  <p className="mt-2 text-xs text-amber-400">Showing data from {ago} s ago</p>
                )}
              </>
            )}
          </div>

          {trouble && (
            <div
              role="status"
              className={
                status === "offline"
                  ? "flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300"
                  : "flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300"
              }
            >
              <span>{status === "offline" ? "Live data is unavailable. Retrying every 10 seconds." : "Connection lost. Trying again."}</span>
              <button
                type="button"
                onClick={retryNow}
                className="inline-flex h-10 items-center gap-1.5 rounded-md px-2 font-medium text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-8"
              >
                <RotateCw aria-hidden className="size-3.5" />
                Retry now
              </button>
            </div>
          )}

          <p className="sr-only" aria-live="polite">
            {announced === null ? "" : `${announced} ${announced === 1 ? "visitor" : "visitors"} on the site right now`}
          </p>
        </div>

        <div className="lg:col-span-2">
          <LiveFeed rows={rows} offset={offset} clientNow={clientNow} loading={status === "connecting"} dimmed={status === "offline"} />
        </div>
      </CardContent>
    </Panel>
  );
}

/** Client time, ticking once a second while the tab is visible. Local to the panel so the rest of the tab doesn't re-render. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => document.visibilityState === "visible" && setNow(Date.now());
    const timer = setInterval(tick, 1_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}

/** The count for screen readers: only when it changed, at most every 15 s. */
function useAnnouncement(value: number | null): number | null {
  const [said, setSaid] = useState<number | null>(null);
  const lastAt = useRef(0);
  useEffect(() => {
    if (value === null || value === said) return;
    const wait = Math.max(0, lastAt.current + ANNOUNCE_MS - Date.now());
    const t = setTimeout(() => {
      lastAt.current = Date.now();
      setSaid(value);
    }, wait);
    return () => clearTimeout(t);
  }, [value, said]);
  return said;
}
