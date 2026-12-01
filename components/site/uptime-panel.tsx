"use client";

import { Activity } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DocsLink, Panel } from "@/components/site/panel";
import { isMissingTable, supabase } from "@/lib/supabase";
import { displayStatus, formatDuration, formatUptime, isCheckableHost, stripCells, toWindows, type UptimeWindow } from "@/lib/uptime";
import type { UptimeCheck, UptimeEvent, UptimeStateRow } from "@/types";

const CELLS = 90; // 7.5 h of 5-minute checks; the newest 30 on phones
const MOBILE_CELLS = 30;
const POLL_MS = 60_000;

interface UptimeData {
  checks: UptimeCheck[];
  state: UptimeStateRow | null;
  events: UptimeEvent[];
  windows: UptimeWindow[];
}

const PILL = {
  none: { label: "No data", className: "bg-navy-800/60 text-neutral-400" },
  up: { label: "Up", className: "bg-emerald-500/15 text-emerald-400" },
  checking: { label: "Checking", className: "bg-amber-500/15 text-amber-400" },
  down: { label: "Down", className: "bg-red-500/15 text-red-400" },
};
const CELL_COLOR = { up: "bg-emerald-400", down: "bg-red-500", none: "bg-navy-800" };

const RPC_MISSING = ["PGRST202", "42883"];
const missing = (error: unknown) =>
  isMissingTable(error) || RPC_MISSING.includes((error as { code?: string } | null)?.code ?? "");

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const dateTime = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

async function loadUptime(domain: string): Promise<UptimeData> {
  const [checks, state, events, summary] = await Promise.all([
    supabase.from("uptime_checks").select("checked_at, ok, status_code, response_ms, error").eq("domain", domain).order("checked_at", { ascending: false }).limit(CELLS),
    supabase.from("uptime_state").select("*").eq("domain", domain).maybeSingle(),
    supabase.from("uptime_events").select("id, status, message, delivery, created_at").eq("domain", domain).order("created_at", { ascending: false }).limit(10),
    supabase.rpc("uptime_summary", { p_domain: domain }),
  ]);
  const failed = [checks, state, events, summary].find((r) => r.error);
  if (failed?.error) throw failed.error;
  return {
    checks: (checks.data ?? []) as UptimeCheck[],
    state: (state.data as UptimeStateRow | null) ?? null,
    events: (events.data ?? []) as UptimeEvent[],
    windows: toWindows(summary.data ?? []),
  };
}

function Tile({ label, value, tone = "text-white", className = "" }: { label: string; value: string; tone?: string; className?: string }) {
  return (
    <div className={`rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-3 sm:p-4 ${className}`}>
      <p className="text-xs text-neutral-400 sm:text-sm">{label}</p>
      <p className={`mt-1 text-xl font-semibold tracking-tight sm:text-2xl ${tone}`}>{value}</p>
    </div>
  );
}

function uptimeTone(w: UptimeWindow): string {
  if (!w.total) return "text-neutral-400";
  if (w.up === w.total) return "text-emerald-400";
  return w.up / w.total < 0.99 ? "text-red-400" : "text-white";
}

const DELIVERY_LABEL: Record<string, string> = { sent: "DM sent", no_discord: "No Discord ID", failed: "Not sent" };

/**
 * Is the site reachable: a check from our servers every 5 minutes, shown as a
 * strip of recent results, response times, uptime over 24 h / 7 d / 30 d and
 * the list of status changes. Owner view only.
 */
export default function UptimePanel({ domain }: { domain: string }) {
  const [data, setData] = useState<UptimeData | null>(null);
  const [notSetUp, setNotSetUp] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setData(await loadUptime(domain));
      setLoadError(false);
    } catch (error) {
      if (missing(error)) setNotSetUp(true);
      else {
        console.error("Loading uptime failed:", error);
        setLoadError(true);
      }
    }
  }, [domain]);

  useEffect(() => {
    refresh();
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const status = displayStatus(data?.state ?? null);
  const pill = PILL[status];
  const latest = data?.checks[0];
  const cells = stripCells(data?.checks ?? [], CELLS);
  const byCell = [...(data?.checks ?? [])].reverse(); // oldest first, aligned to the right of the strip
  const padding = CELLS - byCell.length;

  const header = (
    <CardHeader className="flex flex-col gap-3 border-b border-navy-800 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-1.5">
        <CardTitle className="flex items-center gap-2 text-xl font-bold text-white">
          <Activity aria-hidden className="size-5 text-blue-400" />
          Uptime
        </CardTitle>
        <CardDescription className="text-neutral-400">Checked every 5 minutes from our servers</CardDescription>
      </div>
      {data && !notSetUp && (
        <div className="flex flex-wrap items-center gap-2">
          <span data-testid="uptime-status" className={`rounded-full px-3 py-1 text-sm font-semibold ${pill.className}`}>
            {pill.label}
          </span>
          {status === "down" && data.state && (
            <span className="text-sm text-neutral-400">
              since {clock(data.state.since)} ({formatDuration(Date.now() - Date.parse(data.state.since))})
            </span>
          )}
        </div>
      )}
    </CardHeader>
  );

  if (notSetUp) {
    return (
      <Panel>
        {header}
        <CardContent className="py-8 text-center text-sm text-neutral-400">
          Uptime monitoring isn&apos;t set up on this server yet. See the <DocsLink />.
        </CardContent>
      </Panel>
    );
  }

  if (!data) {
    return (
      <Panel aria-busy="true">
        {header}
        <CardContent className="space-y-4 p-4 sm:p-6">
          {loadError ? (
            <p className="text-sm text-red-400">Couldn&apos;t load uptime data. Retrying.</p>
          ) : (
            <>
              <div className="flex h-6 gap-0.5 sm:h-8">
                {Array.from({ length: MOBILE_CELLS }, (_, i) => (
                  <span key={i} className="min-w-0 flex-1 animate-pulse rounded-sm bg-navy-800/60" />
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {Array.from({ length: 5 }, (_, i) => (
                  <div key={i} className="h-20 animate-pulse rounded-lg bg-navy-800/40" />
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Panel>
    );
  }

  const noChecks = data.checks.length === 0;
  const [day, week, month] = data.windows;

  return (
    <Panel className={status === "down" ? "border-red-500/40" : undefined}>
      {header}
      <CardContent className="space-y-6 p-4 sm:p-6">
        {loadError && <p className="text-sm text-red-400">Couldn&apos;t load uptime data. Retrying.</p>}

        <div>
          <div className="flex h-6 gap-0.5 sm:h-8" role="img" aria-label={`Last ${byCell.length} checks`}>
            {cells.map((cell, i) => {
              const check = i >= padding ? byCell[i - padding] : null;
              const label = check
                ? `${clock(check.checked_at)}, ${check.ok ? "Up" : "Down"}, ${check.ok ? `${check.response_ms ?? "—"} ms` : (check.error ?? "failed")}`
                : "No check";
              return (
                <span
                  key={i}
                  title={label}
                  className={`min-w-0 flex-1 rounded-sm transition-opacity duration-150 hover:opacity-70 ${CELL_COLOR[cell]} ${
                    i < CELLS - MOBILE_CELLS ? "hidden sm:block" : ""
                  }`}
                />
              );
            })}
          </div>
          <div className="mt-1.5 flex justify-between text-xs text-neutral-500">
            <span>
              <span className="sm:hidden">2.5 h ago</span>
              <span className="hidden sm:inline">7.5 h ago</span>
            </span>
            <span>now</span>
          </div>
          {noChecks && (
            <p className="mt-4 text-center text-sm text-neutral-400">
              {isCheckableHost(domain)
                ? "No checks yet. The first result appears within 5 minutes."
                : "This domain can't be monitored from our servers (it isn't a public address)."}
            </p>
          )}
          {status === "checking" && latest && (
            <p className="mt-3 text-sm text-amber-400">
              Last check failed ({latest.error ?? "unreachable"}). Confirming on the next check.
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Tile label="Response" value={latest?.ok && latest.response_ms !== null ? `${latest.response_ms} ms` : "—"} />
          <Tile label="Avg response (24 h)" value={day.avgMs === null ? "—" : `${Math.round(day.avgMs)} ms`} />
          <Tile label="Uptime 24 h" value={formatUptime(day.up, day.total) ?? "—"} tone={uptimeTone(day)} />
          <Tile label="Uptime 7 d" value={formatUptime(week.up, week.total) ?? "—"} tone={uptimeTone(week)} />
          <Tile
            label="Uptime 30 d"
            value={formatUptime(month.up, month.total) ?? "—"}
            tone={uptimeTone(month)}
            className="col-span-2 sm:col-span-1"
          />
        </div>

        <div>
          <h3 className="mb-2 text-sm font-medium text-neutral-300">Status changes</h3>
          {data.events.length === 0 ? (
            <p className="text-sm text-neutral-500">No status changes yet.</p>
          ) : (
            <ul className="divide-y divide-navy-800 rounded-lg border border-navy-800">
              {data.events.map((event) => (
                <li key={event.id} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-center sm:gap-4">
                  <span className="flex items-center gap-3">
                    <span className={`w-14 rounded-full py-0.5 text-center text-xs font-semibold ${PILL[event.status].className}`}>
                      {PILL[event.status].label}
                    </span>
                    <span className="text-neutral-400 sm:w-44">{dateTime(event.created_at)}</span>
                  </span>
                  <span className="min-w-0 flex-1 break-words text-neutral-200">
                    {event.message}
                    {event.delivery && <span className="ml-2 text-xs text-neutral-500">· {DELIVERY_LABEL[event.delivery]}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Panel>
  );
}
