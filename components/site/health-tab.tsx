"use client";

import { HeartPulse, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import HealthTargetDetail from "@/components/site/health-target-detail";
import HealthTargetDialog, { KIND_ICON } from "@/components/site/health-target-dialog";
import HealthTargetRow from "@/components/site/health-target-row";
import { DocsLink, Panel } from "@/components/site/panel";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { deleteTarget, loadHealth, saveTarget, setTargetAlerts, type TargetData } from "@/lib/health-data";
import { DEMO_DOMAIN, formatTarget, HEALTH_KINDS, KINDS, windowCounts, type HealthKind, type HealthTarget } from "@/lib/health-targets";
import { isMissingTable } from "@/lib/supabase";
import { cn } from "@/lib/utils";

const HOUR = 3_600_000;
const glassButton = "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";
const RPC_MISSING = ["PGRST202", "42883"];
const notSetUp = (error: unknown) => isMissingTable(error) || RPC_MISSING.includes((error as { code?: string } | null)?.code ?? "");

type State = { kind: "loading" } | { kind: "error" } | { kind: "notSetUp" } | { kind: "ready"; targets: TargetData[]; at: number };

const meets = (c: { good: number; total: number }, target: number) => c.total > 0 && c.good * 100 >= target * c.total;

function SummaryTile({ label, help, value, tone = "text-white" }: { label: string; help: string; value: string; tone?: string }) {
  return (
    <div title={help} className="rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-3 sm:p-4">
      <p className="text-xs text-neutral-400 sm:text-sm">{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold tracking-tight sm:text-3xl", tone)}>{value}</p>
      <p className="mt-1 hidden text-xs text-neutral-500 sm:block">{help}</p>
    </div>
  );
}

/**
 * Site health targets: what share of uptime checks, page loads or visits must
 * be good, how much room for failure is left, and how fast it is going.
 * Owner view only; each target has its own window, so the page timeframe doesn't apply.
 */
export default function HealthTab({ domain }: { domain: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ editing: HealthTarget | null } | null>(null);
  const [deleting, setDeleting] = useState<HealthTarget | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [adding, setAdding] = useState<HealthKind | null>(null);
  const readOnly = domain === DEMO_DOMAIN;

  const refresh = useCallback(async () => {
    const at = Date.now();
    try {
      setState({ kind: "ready", targets: await loadHealth(domain, at), at });
    } catch (error) {
      if (notSetUp(error)) setState({ kind: "notSetUp" });
      else {
        console.error("Loading health targets failed:", error);
        setState({ kind: "error" });
      }
    }
  }, [domain]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const header = (
    <CardHeader className="flex flex-col gap-3 border-b border-navy-800 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-1.5">
        <CardTitle className="flex items-center gap-2 text-xl font-bold text-white">
          <HeartPulse aria-hidden className="size-5 text-blue-400" />
          Health targets
        </CardTitle>
        <CardDescription className="text-neutral-400">Decide what healthy means, and see how much room for failure is left</CardDescription>
      </div>
      {state.kind === "ready" && state.targets.length > 0 && !readOnly && (
        <Button
          size="sm"
          variant="outline"
          className={glassButton}
          disabled={state.targets.length >= HEALTH_KINDS.length}
          onClick={() => setDialog({ editing: null })}
        >
          <Plus aria-hidden className="mr-1 size-4" /> Add target
        </Button>
      )}
    </CardHeader>
  );

  if (state.kind === "notSetUp") {
    return (
      <Panel>
        {header}
        <CardContent className="py-8 text-center text-sm text-neutral-400">
          Health targets aren&apos;t set up on this server yet. See the <DocsLink />.
        </CardContent>
      </Panel>
    );
  }

  if (state.kind !== "ready") {
    return (
      <Panel aria-busy={state.kind === "loading"}>
        {header}
        <CardContent className="space-y-3 p-4 sm:p-6">
          {state.kind === "error" ? (
            <p className="text-sm text-red-400">
              Couldn&apos;t load health targets.{" "}
              <button type="button" className="underline hover:text-red-300" onClick={refresh}>
                Try again
              </button>
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {Array.from({ length: 4 }, (_, i) => (
                  <div key={i} className="h-24 animate-pulse rounded-lg bg-navy-800/40" />
                ))}
              </div>
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i} className="h-16 animate-pulse rounded-lg bg-navy-800/40" />
              ))}
            </>
          )}
        </CardContent>
      </Panel>
    );
  }

  const { targets, at } = state;
  const open = targets.find((t) => t.target.id === openId);
  if (open) return <HealthTargetDetail data={open} onBack={() => setOpenId(null)} />;

  const judged = targets.filter((t) => t.status !== "no_data");
  const onDay = judged.filter((t) => meets(windowCounts(t.hourly, at, 24 * HOUR), t.target.target)).length;
  const onHour = judged.filter((t) => meets(windowCounts(t.recent, at, HOUR), t.target.target)).length;
  const alerting = targets.filter((t) => t.burn.some((b) => b.fire)).length;

  async function addPreset(kind: HealthKind) {
    setAdding(kind);
    setActionError(null);
    const message = await saveTarget(domain, { kind, target: KINDS[kind].defaultTarget, window_days: 28, alerts_enabled: true });
    setAdding(null);
    if (message) setActionError(message);
    else refresh();
  }

  async function toggleAlerts(t: HealthTarget) {
    setActionError(null);
    if (await setTargetAlerts(t.id, !t.alerts_enabled)) refresh();
    else setActionError("Couldn't change the alerts. Try again.");
  }

  async function confirmDelete() {
    if (!deleting) return;
    setActionError(null);
    const ok = await deleteTarget(deleting.id);
    setDeleting(null);
    if (ok) refresh();
    else setActionError("Couldn't delete the target. Try again.");
  }

  return (
    <div className="space-y-4">
      <Panel>
        {header}
        <CardContent className="space-y-5 p-4 sm:p-6">
          {readOnly && <p className="text-sm text-neutral-400">The demo site&apos;s targets are fixed. Add your own site to set targets.</p>}
          {actionError && (
            <p role="alert" className="text-sm text-red-400">
              {actionError}
            </p>
          )}

          {targets.length === 0 ? (
            <div data-testid="health-empty" className="space-y-4 py-4 text-center">
              <p className="text-sm text-neutral-300">No health targets yet. Start with one of these, or set your own.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                {HEALTH_KINDS.map((kind) => {
                  const Icon = KIND_ICON[kind];
                  return (
                    <button
                      key={kind}
                      type="button"
                      disabled={adding !== null || readOnly}
                      onClick={() => addPreset(kind)}
                      className="rounded-lg border border-navy-800 bg-navy-950/40 p-4 text-left transition-colors duration-150 hover:border-emerald-400/50 hover:bg-navy-800/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40 disabled:opacity-50"
                    >
                      <Icon aria-hidden className="mb-2 size-5 text-blue-400" />
                      <span className="block text-sm font-semibold text-white">
                        {KINDS[kind].label} · {formatTarget(KINDS[kind].defaultTarget)}
                      </span>
                      <span className="block text-xs text-neutral-400">{KINDS[kind].description}</span>
                      <span className="mt-2 block text-xs text-emerald-400">{adding === kind ? "Adding…" : "Add this target"}</span>
                    </button>
                  );
                })}
              </div>
              {!readOnly && (
                <Button size="sm" variant="outline" className={glassButton} onClick={() => setDialog({ editing: null })}>
                  <Plus aria-hidden className="mr-1 size-4" /> Add target
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <SummaryTile label="On target · last day" help="Targets met over the last 24 hours" value={`${onDay} of ${judged.length}`} />
                <SummaryTile label="On target · last hour" help="Targets met over the last hour" value={`${onHour} of ${judged.length}`} />
                <SummaryTile label="Targets set" help="One of each type per site" value={`${targets.length} of ${HEALTH_KINDS.length}`} />
                <SummaryTile
                  label="Alerting now"
                  help="Targets with a burn alert firing"
                  value={String(alerting)}
                  tone={alerting ? "text-red-400" : "text-emerald-400"}
                />
              </div>

              <div>
                <div className="mb-2 flex justify-end">
                  <button
                    type="button"
                    className="rounded-md px-2 py-1 text-xs text-neutral-400 hover:bg-navy-800/60 hover:text-white"
                    onClick={() => setExpanded(expanded.size === targets.length ? new Set() : new Set(targets.map((t) => t.target.id)))}
                  >
                    {expanded.size === targets.length ? "Collapse all" : "Expand all"}
                  </button>
                </div>
                <div
                  aria-hidden
                  className="hidden grid-cols-[auto_minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto_auto] gap-x-4 border-b border-navy-800 px-3 pb-2 text-[11px] font-medium uppercase tracking-wide text-neutral-500 sm:grid"
                >
                  <span className="w-6" />
                  <span>Target</span>
                  <span>Now</span>
                  <span>Budget left</span>
                  <span>Burndown</span>
                  <span>Status</span>
                  <span className="w-14 text-right">Alerts</span>
                </div>
                <ul className="mt-2 space-y-2">
                  {targets.map((t) => (
                    <HealthTargetRow
                      key={t.target.id}
                      data={t}
                      readOnly={readOnly}
                      expanded={expanded.has(t.target.id)}
                      onToggle={() => {
                        const next = new Set(expanded);
                        if (next.has(t.target.id)) next.delete(t.target.id);
                        else next.add(t.target.id);
                        setExpanded(next);
                      }}
                      onOpen={() => setOpenId(t.target.id)}
                      onEdit={() => setDialog({ editing: t.target })}
                      onToggleAlerts={() => toggleAlerts(t.target)}
                      onDelete={() => setDeleting(t.target)}
                    />
                  ))}
                </ul>
              </div>
            </>
          )}
        </CardContent>
      </Panel>

      {dialog && (
        <HealthTargetDialog
          key={dialog.editing?.id ?? "new"}
          open
          onOpenChange={(o) => !o && setDialog(null)}
          domain={domain}
          editing={dialog.editing}
          taken={targets.map((t) => t.target.kind)}
          onSaved={refresh}
        />
      )}

      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent className="border-navy-800 bg-navy-900">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-white">Delete the {deleting ? KINDS[deleting.kind].label.toLowerCase() : ""} target?</AlertDialogTitle>
            <AlertDialogDescription className="text-neutral-400">
              Its alerts stop. The data it was measured from stays, so you can add it again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={glassButton}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-red-900 text-red-100 hover:bg-red-900/80">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
