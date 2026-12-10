"use client";

import { Activity, ExternalLink, LineChart, RefreshCcw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Sparkline } from "@/components/site/sparkline";
import { Skeleton } from "@/components/site/skeleton";
import { cardRange, type CardStats, dayBefore, focusAnswer, summarizeCard } from "@/lib/agent-card";
import type { CardWindow } from "@/lib/discussions";
import { sparkHeights } from "@/lib/sparkline";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

const ROW_LIMIT = 10_000;
const PAGE = 1_000; // the API returns at most this many rows per request

/** Rows of a query, a page at a time, up to ROW_LIMIT. The first page also carries the exact count. */
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown; count?: number | null }>) {
  const rows: T[] = [];
  let count: number | null = null;
  for (let from = 0; from < ROW_LIMIT; from += PAGE) {
    const res = await page(from, from + PAGE - 1);
    if (res.error) return { rows, count, error: res.error };
    if (from === 0) count = res.count ?? null;
    rows.push(...(res.data ?? []));
    if ((res.data ?? []).length < PAGE) break;
  }
  return { rows, count, error: null };
}

/** Every number on the card, read live under the owner's row-level security. */
async function loadStats(domain: string, card: CardWindow): Promise<CardStats> {
  const range = cardRange(card);
  const iso = (ms: number) => new Date(ms).toISOString();
  const prev = dayBefore(range);
  const [views, previous, visits, errors, checks] = await Promise.all([
    allRows<{ created_at: string }>((a, b) =>
      supabase.from("page_views").select("created_at", { count: "exact" }).eq("domain", domain).gte("created_at", iso(range.from)).lt("created_at", iso(range.to)).order("created_at").range(a, b)
    ),
    supabase.from("page_views").select("id", { count: "exact", head: true }).eq("domain", domain).gte("created_at", iso(prev.from)).lt("created_at", iso(prev.to)),
    allRows<{ source: string | null }>((a, b) =>
      supabase.from("visits").select("source").eq("website_id", domain).gte("created_at", iso(range.from)).lt("created_at", iso(range.to)).order("created_at").range(a, b)
    ),
    supabase.from("js_errors").select("id", { count: "exact", head: true }).eq("domain", domain).gte("created_at", iso(range.from)).lt("created_at", iso(range.to)),
    allRows<{ ok: boolean }>((a, b) =>
      supabase.from("uptime_checks").select("ok").eq("domain", domain).gte("checked_at", iso(range.from)).lt("checked_at", iso(range.to)).order("checked_at").range(a, b)
    ),
  ]);
  const failed = [views, previous, visits].find((r) => r.error);
  if (failed?.error) throw failed.error;
  return summarizeCard(
    {
      views: views.rows.map((r) => r.created_at),
      viewCount: views.count ?? undefined,
      previousViews: previous.count ?? 0,
      sources: visits.rows.map((r) => r.source),
      // A site without error tracking or uptime checks just shows a dash.
      errors: errors.error ? 0 : (errors.count ?? 0),
      checks: checks.error ? [] : checks.rows.map((r) => Boolean(r.ok)),
    },
    range
  );
}

function windowLabel(card: CardWindow): string {
  if ("hours" in card) return `Last ${card.hours} hours`;
  const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return `${fmt(card.from)} – ${fmt(card.to)}`;
}

type Status = "good" | "warn" | "bad";

const STATUS: Record<Status, string> = {
  good: "bg-emerald-500/15 text-emerald-300",
  warn: "bg-amber-500/15 text-amber-300",
  bad: "bg-rose-500/15 text-rose-300",
};

/** Uptime from 99% up to 100% is a warning; below 99% it's bad. */
const uptimeStatus = (uptime: number): Status => (uptime >= 100 ? "good" : uptime >= 99 ? "warn" : "bad");

function Cell({ label, value, hint, tone, status, answers }: { label: string; value: string; hint?: string; tone?: "good" | "bad"; status?: Status; answers?: boolean }) {
  return (
    <div data-answers={answers || undefined} className={cn("min-w-0 rounded-lg border bg-navy-950/40 px-3 py-2", answers ? "border-emerald-400/60" : "border-navy-800")}>
      <p className="text-[11px] uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="truncate text-base font-bold tabular-nums text-white sm:text-lg" title={value}>
        {value}
      </p>
      {hint &&
        (status ? (
          <Badge data-status={status} title={hint} className={cn("mt-0.5 max-w-full border-transparent px-1.5 py-0 text-[11px] font-medium leading-5", STATUS[status])}>
            <span className="truncate whitespace-nowrap">{hint}</span>
          </Badge>
        ) : (
          <p className={cn("text-xs leading-tight", tone === "good" ? "text-emerald-300" : tone === "bad" ? "text-rose-300" : "text-neutral-500")}>{hint}</p>
        ))}
    </div>
  );
}

/** The agent's card in a thread: traffic, top source, errors and uptime for its window. Refresh re-reads the live data.
 *  A card that answers a question says the answer first and outlines the numbers it comes from. */
export function LiveCard({ domain, card }: { domain: string; card: CardWindow }) {
  const [stats, setStats] = useState<CardStats | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);

  // Polling re-creates the message objects: key on the window's value, not its identity.
  const cardKey = JSON.stringify(card);
  const refresh = useCallback(() => {
    setLoading(true);
    setFailed(false);
    loadStats(domain, JSON.parse(cardKey) as CardWindow)
      .then(setStats)
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, [domain, cardKey]);

  useEffect(refresh, [refresh]);

  const change = stats?.change;
  const focus = card.focus;

  return (
    <section
      data-testid="live-card"
      aria-label="Live traffic card"
      className="relative mt-2 max-w-xl overflow-hidden rounded-xl border border-emerald-400/40 bg-gradient-to-br from-blue-900/20 to-black shadow-[0_0_28px_-12px_rgba(52,211,153,0.6)]"
    >
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-300/80 to-transparent" />
      <header className="flex items-center gap-2 border-b border-navy-800 px-3 py-2">
        <LineChart className="size-4 text-emerald-300" aria-hidden />
        <span className="text-sm font-medium text-white">Traffic at this moment</span>
        <span className="rounded-full bg-emerald-400/10 px-1.5 text-[10px] font-semibold tracking-wider text-emerald-300 ring-1 ring-emerald-400/20">LIVE</span>
        <span className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            aria-label="Refresh card"
            className="rounded-md p-1.5 text-neutral-400 hover:bg-navy-800 hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
          >
            <RefreshCcw className={cn("size-3.5", loading && "animate-spin motion-reduce:animate-none")} />
          </button>
          <Link
            href={`/site/${encodeURIComponent(domain)}`}
            aria-label="Open site analytics"
            className="rounded-md p-1.5 text-neutral-400 hover:bg-navy-800 hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
          >
            <ExternalLink className="size-3.5" />
          </Link>
        </span>
      </header>
      <div className="space-y-2 p-3">
        <p className="flex items-center gap-1.5 text-xs text-neutral-400">
          <Activity className="size-3" aria-hidden />
          {domain} · {windowLabel(card)}
        </p>
        {failed ? (
          <p role="alert" className="text-sm text-red-300">
            Could not load the numbers. Try refresh.
          </p>
        ) : !stats ? (
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-16 rounded-lg" />
            ))}
          </div>
        ) : (
          <>
            {focus && (
              <p data-testid="card-answer" className="text-sm leading-snug text-emerald-100">
                {focusAnswer(focus, stats)}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <Cell
                answers={focus === "compare"}
                label="Page views"
                value={stats.views.toLocaleString()}
                hint={change === null || change === undefined ? "no data day before" : `${change > 0 ? "+" : ""}${change}% vs day before`}
                tone={change ? (change > 0 ? "good" : "bad") : undefined}
              />
              <Cell answers={focus === "sources"} label="Top source" value={stats.topSource?.name ?? "—"} hint={stats.topSource ? `${stats.topSource.visits} visits` : "no visits"} />
              <Cell answers={focus === "errors"} label="JS errors" value={stats.errors.toLocaleString()} status={stats.errors > 0 ? "bad" : "good"} hint={stats.errors > 0 ? "check Errors tab" : "none"} />
              <Cell
                answers={focus === "errors"}
                label="Uptime"
                value={stats.uptime === null ? "—" : `${stats.uptime}%`}
                hint={stats.uptime === null ? "no checks" : stats.uptime < 100 ? "had downtime" : "no downtime"}
                status={stats.uptime === null ? undefined : uptimeStatus(stats.uptime)}
              />
            </div>
            <Sparkline
              bars={sparkHeights(stats.hourly, "pageViews")}
              label={`Page views per hour: peak ${Math.max(0, ...stats.hourly)}`}
              selected
            />
          </>
        )}
      </div>
    </section>
  );
}
