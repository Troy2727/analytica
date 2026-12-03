"use client";

import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BurnRateChart, BurndownChart, SliChart } from "@/components/site/health-charts";
import { KIND_ICON } from "@/components/site/health-target-dialog";
import { meetsTone, STATUS } from "@/components/site/health-target-row";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Panel } from "@/components/site/panel";
import { loadTargetAlerts, type TargetData } from "@/lib/health-data";
import { formatBudget, formatBurn, formatSli, formatTarget, HEALTH, KINDS, remainingBudget, sliOf, type BurnLevel } from "@/lib/health-targets";
import { cn } from "@/lib/utils";
import type { AlertEvent } from "@/types";

const LEVEL: Record<BurnLevel, { title: string; rule: string }> = {
  fast: { title: "Fast burn", rule: `${HEALTH.burn.fast.rate}× too fast over the last hour and 15 minutes` },
  slow: { title: "Slow burn", rule: `${HEALTH.burn.slow.rate}× too fast over the last 6 hours and 30 minutes` },
};

const DELIVERY: Record<AlertEvent["delivery"], { label: string; className: string }> = {
  sent: { label: "Sent", className: "bg-emerald-500/15 text-emerald-400" },
  no_discord: { label: "Not delivered", className: "bg-navy-800/60 text-neutral-400" },
  failed: { label: "Failed", className: "bg-red-500/15 text-red-400" },
  capped: { label: "Limited", className: "bg-navy-800/60 text-neutral-400" },
};

const dateTime = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

function Tile({ label, value, tone = "text-white", testId }: { label: string; value: string; tone?: string; testId?: string }) {
  return (
    <div className="flex flex-col rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-3 sm:p-4">
      <p className="text-xs text-neutral-400 sm:text-sm">{label}</p>
      <p data-testid={testId} className={cn("flex flex-1 items-center py-2 text-3xl font-semibold tracking-tight sm:text-5xl", tone)}>
        {value}
      </p>
    </div>
  );
}

function ChartRow({ title, help, chart, big }: { title: string; help: string; chart: React.ReactNode; big: React.ReactNode }) {
  return (
    <div className="grid gap-3 lg:grid-cols-4">
      <Panel className="lg:col-span-3">
        <CardHeader className="p-4 pb-0">
          <CardTitle className="text-base text-white">{title}</CardTitle>
          <p className="text-xs text-neutral-400">{help}</p>
        </CardHeader>
        <CardContent className="p-2 sm:p-4">{chart}</CardContent>
      </Panel>
      {big}
    </div>
  );
}

/** Everything about one target: alert states, the SLI, the budget burndown and burn rate, and its recent alerts. */
export default function HealthTargetDetail({ data, onBack }: { data: TargetData; onBack: () => void }) {
  const { target, totals, hourly, burn, status } = data;
  const info = KINDS[target.kind];
  const Icon = KIND_ICON[target.kind];
  const sli = sliOf(totals);
  const remaining = remainingBudget(totals, target.target);
  const hasData = status !== "no_data";
  const meets = hasData && sli !== null ? totals.good * 100 >= target.target * totals.total : null;
  const lastHour = burn.find((b) => b.level === "fast")?.burn ?? null; // the fast rule's long window is the last hour
  const [alerts, setAlerts] = useState<AlertEvent[] | null>(null);
  const [alertsError, setAlertsError] = useState(false);
  const top = useRef<HTMLDivElement>(null);

  // Opened from far down the list: start at the top, clear of the sticky header (scroll-mt).
  useEffect(() => {
    top.current?.scrollIntoView({ block: "start" });
  }, [target.id]);

  useEffect(() => {
    let live = true;
    loadTargetAlerts(target.domain, target.id)
      .then((rows) => live && setAlerts(rows))
      .catch((error) => {
        console.error("Loading health alerts failed:", error);
        if (live) setAlertsError(true);
      });
    return () => {
      live = false;
    };
  }, [target.domain, target.id]);

  return (
    <div ref={top} data-testid="health-detail" className="scroll-mt-28 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-blue-300 hover:bg-navy-800/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
        >
          <ArrowLeft aria-hidden className="size-4" /> All targets
        </button>
        <span className={cn("rounded-full px-3 py-1 text-sm font-semibold", STATUS[status].className)}>{STATUS[status].label}</span>
      </div>

      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold text-white">
          <Icon aria-hidden className="size-5 text-blue-400" /> {info.label}
        </h2>
        <p className="text-sm text-neutral-400">
          {info.description}. Source: {info.source}.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {burn.map((b) => (
          <div
            key={b.level}
            data-testid={`burn-${b.level}`}
            data-state={b.fire ? "firing" : "ok"}
            className={cn(
              "flex flex-col justify-between rounded-lg p-3 sm:p-4",
              b.fire ? "bg-red-500/80 text-white" : "bg-emerald-500/20 text-emerald-100 ring-1 ring-emerald-400/40"
            )}
            title={LEVEL[b.level].rule}
          >
            <p className="text-sm font-medium">{LEVEL[b.level].title} alert</p>
            <p className="mt-1 text-3xl font-bold tracking-tight sm:text-4xl">{b.fire ? "Firing" : "OK"}</p>
            <p className="mt-1 text-xs opacity-80">{LEVEL[b.level].rule}</p>
          </div>
        ))}
        <Tile label="Window" value={`${target.window_days} d`} />
        <Tile label="Target" value={formatTarget(target.target)} />
      </div>

      <ChartRow
        title={info.label}
        help={`Share of good ${info.noun} each hour`}
        chart={
          hourly.length ? <SliChart series={hourly} target={target.target} /> : <p className="py-16 text-center text-sm text-neutral-500">No {info.noun} yet.</p>
        }
        big={<Tile label={`Last ${target.window_days} days`} value={hasData ? formatSli(sli) : "—"} tone={meetsTone(meets)} testId="detail-sli" />}
      />

      <ChartRow
        title="Budget burndown"
        help="How much room for failure is left in the window"
        chart={hourly.length ? <BurndownChart series={hourly} target={target.target} /> : <p className="py-16 text-center text-sm text-neutral-500">Nothing to show yet.</p>}
        big={
          <Tile
            label="Budget left"
            value={hasData ? formatBudget(remaining) : "—"}
            tone={hasData && remaining !== null ? (remaining > HEALTH.atRiskRemaining ? "text-emerald-400" : remaining > 0 ? "text-amber-400" : "text-red-400") : "text-neutral-400"}
            testId="detail-budget"
          />
        }
      />

      <ChartRow
        title="Burn rate"
        help="1× uses exactly the whole budget by the end of the window"
        chart={hourly.length ? <BurnRateChart series={hourly} target={target.target} /> : <p className="py-16 text-center text-sm text-neutral-500">Nothing to show yet.</p>}
        big={
          <Tile
            label="Burn rate · last hour"
            value={formatBurn(lastHour)}
            tone={lastHour === null ? "text-neutral-400" : lastHour >= HEALTH.burn.slow.rate ? "text-red-400" : lastHour > 1 ? "text-amber-400" : "text-emerald-400"}
            testId="detail-burn"
          />
        }
      />

      <Panel>
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-base text-white">Recent alerts</CardTitle>
          <p className="text-xs text-neutral-400">{target.alerts_enabled ? "Sent to your Discord" : "Alerts are paused for this target"}</p>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          {alertsError ? (
            <p className="text-sm text-red-400">Couldn&apos;t load alerts.</p>
          ) : alerts === null ? (
            <div className="h-10 animate-pulse rounded bg-navy-800/40" />
          ) : alerts.length === 0 ? (
            <p className="text-sm text-neutral-500">No alerts for this target yet.</p>
          ) : (
            <ul className="divide-y divide-navy-800 rounded-lg border border-navy-800">
              {alerts.map((a) => {
                const level = a.key?.endsWith(":fast") ? "fast" : "slow";
                return (
                  <li key={a.id} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-center sm:gap-4">
                    <span className="text-neutral-400 sm:w-44">{dateTime(a.created_at)}</span>
                    <span className={cn("w-fit rounded-full px-2 py-0.5 text-xs font-semibold", level === "fast" ? "bg-red-500/15 text-red-400" : "bg-amber-500/15 text-amber-400")}>
                      {LEVEL[level].title}
                    </span>
                    <span className="min-w-0 flex-1 text-neutral-200">{a.detail?.summary ?? a.title}</span>
                    <span className={cn("w-fit rounded-full px-2 py-0.5 text-xs", DELIVERY[a.delivery].className)}>{DELIVERY[a.delivery].label}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Panel>
    </div>
  );
}
