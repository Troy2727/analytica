"use client";

import { Bell, BellOff, ChevronDown, MoreHorizontal } from "lucide-react";
import { SliChart, BurndownSparkline } from "@/components/site/health-charts";
import { KIND_ICON } from "@/components/site/health-target-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { TargetData } from "@/lib/health-data";
import { formatBudget, formatSli, formatTarget, KINDS, remainingBudget, sliOf, type HealthStatus } from "@/lib/health-targets";
import { cn } from "@/lib/utils";

export const STATUS: Record<HealthStatus, { label: string; className: string }> = {
  on_target: { label: "On target", className: "bg-emerald-500/15 text-emerald-400" },
  at_risk: { label: "At risk", className: "bg-amber-500/15 text-amber-400" },
  missed: { label: "Missed", className: "bg-red-500/15 text-red-400" },
  no_data: { label: "No data", className: "bg-navy-800/60 text-neutral-400" },
};

/** Emerald when the number meets the target, red when it doesn't, grey when there is nothing to judge. */
export const meetsTone = (meets: boolean | null) => (meets === null ? "text-neutral-400" : meets ? "text-emerald-400" : "text-red-400");

function Stat({ label, value, tone = "text-white" }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{label}</p>
      <p className={cn("text-lg font-semibold", tone)}>{value}</p>
    </div>
  );
}

/** One target in the list: headline numbers, burndown, status; expands to the window's numbers and SLI chart. */
export default function HealthTargetRow({
  data,
  expanded,
  onToggle,
  onOpen,
  onEdit,
  onToggleAlerts,
  onDelete,
  readOnly,
}: {
  data: TargetData;
  expanded: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onEdit: () => void;
  onToggleAlerts: () => void;
  onDelete: () => void;
  readOnly: boolean;
}) {
  const { target, totals, hourly, status } = data;
  const info = KINDS[target.kind];
  const Icon = KIND_ICON[target.kind];
  const sli = sliOf(totals);
  const remaining = remainingBudget(totals, target.target);
  const hasData = status !== "no_data";
  const meets = hasData && sli !== null ? totals.good * 100 >= target.target * totals.total : null;
  const pill = STATUS[status];
  const bad = totals.total - totals.good;
  const panelId = `health-row-${target.id}`;

  return (
    <li data-testid="health-row" data-kind={target.kind} className="rounded-lg border border-navy-800 bg-navy-950/40">
      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 p-3 sm:grid-cols-[auto_minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto_auto] sm:gap-x-4">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-label={`${expanded ? "Collapse" : "Expand"} ${info.label}`}
          className="rounded-md p-1 text-neutral-400 hover:bg-navy-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
        >
          <ChevronDown aria-hidden className={cn("size-4 transition-transform duration-150", expanded ? "rotate-0" : "-rotate-90")} />
        </button>

        <div className="min-w-0">
          <button
            type="button"
            onClick={onOpen}
            className="flex items-center gap-2 text-left font-semibold text-blue-300 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
          >
            <Icon aria-hidden className="size-4 shrink-0 text-blue-400" />
            {info.label}
          </button>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-neutral-400">
            <span>
              {formatTarget(target.target)} over {target.window_days} days
            </span>
            <span className="rounded border border-navy-800 px-1.5 py-px text-[11px] text-neutral-400">{info.source}</span>
          </p>
        </div>

        {/* phones: status sits top right; the numbers wrap to a second line */}
        <span className={cn("justify-self-end rounded-full px-2.5 py-0.5 text-xs font-semibold sm:hidden", pill.className)}>{pill.label}</span>

        <div className="col-span-3 grid grid-cols-3 items-center gap-3 sm:col-span-3 sm:contents">
          <div>
            <p className="text-[11px] text-neutral-500 sm:hidden">Now</p>
            <p data-testid="health-sli" className={cn("font-semibold", meetsTone(meets))}>
              {hasData ? formatSli(sli) : "—"}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-neutral-500 sm:hidden">Budget left</p>
            <p data-testid="health-budget" className={cn("font-semibold", hasData && remaining !== null && remaining > 0 ? "text-emerald-400" : meetsTone(hasData ? false : null))}>
              {hasData ? formatBudget(remaining) : "—"}
            </p>
          </div>
          <div>
            <BurndownSparkline series={hourly} target={target.target} />
          </div>
        </div>

        <span className={cn("hidden justify-self-start rounded-full px-2.5 py-0.5 text-xs font-semibold sm:inline-block", pill.className)}>{pill.label}</span>

        <div className="col-span-3 flex items-center justify-between gap-2 sm:col-span-1 sm:justify-end">
          <span className="flex items-center gap-1.5 text-xs text-neutral-400 sm:sr-only">
            {target.alerts_enabled ? <Bell aria-hidden className="size-3.5 text-emerald-400" /> : <BellOff aria-hidden className="size-3.5" />}
            {target.alerts_enabled ? "Alerts on" : "Alerts off"}
          </span>
          <span className="hidden sm:inline" title={target.alerts_enabled ? "Alerts on" : "Alerts off"} aria-hidden>
            {target.alerts_enabled ? <Bell className="size-4 text-emerald-400" /> : <BellOff className="size-4 text-neutral-500" />}
          </span>
          {!readOnly && (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={`Actions for ${info.label}`}
                className="rounded-md p-1.5 text-neutral-400 hover:bg-navy-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
              >
                <MoreHorizontal aria-hidden className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="border-navy-800 bg-navy-900 text-neutral-100">
                <DropdownMenuItem onSelect={onEdit}>Edit</DropdownMenuItem>
                <DropdownMenuItem onSelect={onToggleAlerts}>{target.alerts_enabled ? "Pause alerts" : "Resume alerts"}</DropdownMenuItem>
                <DropdownMenuSeparator className="bg-navy-800" />
                <DropdownMenuItem onSelect={onDelete} className="text-red-300 focus:text-red-200">
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {expanded && (
        <div id={panelId} className="space-y-4 border-t border-navy-800 p-3 sm:p-4">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="This window" value={hasData ? formatSli(sli) : "—"} tone={meetsTone(meets)} />
            <Stat label="Target" value={formatTarget(target.target)} />
            <Stat label="Failed" value={totals.total ? bad.toLocaleString() : "—"} tone={bad > 0 ? "text-red-400" : "text-white"} />
            <Stat label="Total" value={totals.total ? totals.total.toLocaleString() : "—"} />
          </div>
          <div>
            <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-500">Per hour, last {target.window_days} days</p>
            {hourly.length ? (
              <SliChart series={hourly} target={target.target} className="h-[160px]" />
            ) : (
              <p className="py-6 text-center text-sm text-neutral-500">No {info.noun} in this window yet.</p>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
