"use client";

import { Activity, Bug, Gauge, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/site/switch";
import { saveTarget } from "@/lib/health-data";
import { allowedBad, HEALTH_KINDS, KINDS, targetError, type HealthKind, type HealthTarget } from "@/lib/health-targets";
import { cn } from "@/lib/utils";

export const KIND_ICON: Record<HealthKind, LucideIcon> = { uptime: Activity, fast_pages: Gauge, error_free: Bug };

const inputClass = "border-navy-800 bg-navy-950/60 text-neutral-100 placeholder:text-neutral-600";
const glassButton = "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";
const chip = "rounded-md border px-2.5 py-1 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40";

/**
 * Add or edit a health target. Editing keeps the type (a site has one target per
 * type); the database checks mirror the form's.
 */
export default function HealthTargetDialog({
  open,
  onOpenChange,
  domain,
  editing,
  taken,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  domain: string;
  editing: HealthTarget | null;
  taken: HealthKind[];
  onSaved: () => void;
}) {
  const firstFree = HEALTH_KINDS.find((k) => !taken.includes(k)) ?? "uptime";
  const [kind, setKind] = useState<HealthKind>(editing?.kind ?? firstFree);
  const [value, setValue] = useState(String(editing?.target ?? KINDS[editing?.kind ?? firstFree].defaultTarget));
  const [windowDays, setWindowDays] = useState<7 | 28>(editing?.window_days ?? 28);
  const [alerts, setAlerts] = useState(editing?.alerts_enabled ?? true);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const error = targetError(value);
  const pickKind = (next: HealthKind) => {
    setKind(next);
    setValue(String(KINDS[next].defaultTarget));
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (error) return;
    setSaving(true);
    setSaveError(null);
    const message = await saveTarget(domain, { kind, target: Number(value), window_days: windowDays, alerts_enabled: alerts }, editing?.id);
    setSaving(false);
    if (message) {
      setSaveError(message);
      return;
    }
    onSaved();
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] w-[calc(100%-16px)] max-w-lg overflow-y-auto border-navy-800 bg-navy-900 text-neutral-100">
        <form onSubmit={submit} className="space-y-5" noValidate>
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${KINDS[editing.kind].label.toLowerCase()} target` : "Add a health target"}</DialogTitle>
            <DialogDescription className="text-neutral-400">Pick what healthy means for this site. We measure it from data you already send.</DialogDescription>
          </DialogHeader>

          {!editing && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">What to measure</legend>
              <div className="grid gap-2" role="radiogroup" aria-label="Target type">
                {HEALTH_KINDS.map((k) => {
                  const Icon = KIND_ICON[k];
                  const disabled = taken.includes(k);
                  return (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={kind === k}
                      disabled={disabled}
                      onClick={() => pickKind(k)}
                      className={cn(
                        "flex items-start gap-3 rounded-lg border p-3 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40 disabled:cursor-not-allowed disabled:opacity-40",
                        kind === k ? "border-emerald-400/60 bg-emerald-500/10" : "border-navy-800 bg-navy-950/40 hover:bg-navy-800/50"
                      )}
                    >
                      <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-blue-400" />
                      <span>
                        <span className="block text-sm font-semibold text-white">
                          {KINDS[k].label}
                          {disabled && <span className="ml-2 text-xs font-normal text-neutral-500">already set</span>}
                        </span>
                        <span className="block text-xs text-neutral-400">{KINDS[k].description}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}

          <div className="space-y-2">
            <label htmlFor="health-target" className="text-sm font-medium">
              Target
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-28">
                <Input
                  id="health-target"
                  inputMode="decimal"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  onBlur={() => setTouched(true)}
                  aria-invalid={touched && !!error}
                  aria-describedby="health-target-help"
                  className={cn(inputClass, "pr-7")}
                />
                <span aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-neutral-500">
                  %
                </span>
              </div>
              {KINDS[kind].presets.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setValue(String(p))}
                  aria-pressed={Number(value) === p}
                  className={cn(chip, Number(value) === p ? "border-blue-400/60 bg-blue-500/15 text-white" : "border-navy-800 text-neutral-300 hover:bg-navy-800/60")}
                >
                  {p}%
                </button>
              ))}
            </div>
            <p id="health-target-help" className={cn("text-xs", touched && error ? "text-red-300" : "text-neutral-400")}>
              {touched && error ? error : error ? "" : `${allowedBad(kind, Number(value), windowDays)}.`}
            </p>
          </div>

          <div className="space-y-2">
            <span id="health-window" className="text-sm font-medium">
              Measured over
            </span>
            <div role="radiogroup" aria-labelledby="health-window" className="inline-flex rounded-md border border-navy-800 p-0.5">
              {([7, 28] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={windowDays === d}
                  onClick={() => setWindowDays(d)}
                  className={cn(
                    "rounded px-3 py-1 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40",
                    windowDays === d ? "bg-navy-800 text-white" : "text-neutral-400 hover:text-neutral-200"
                  )}
                >
                  Last {d} days
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border border-navy-800 p-3">
            <span>
              <span className="block text-sm font-medium">Alert me on Discord</span>
              <span className="block text-xs text-neutral-400">When the room for failure is being used up fast</span>
            </span>
            <Switch checked={alerts} disabled={saving} label="Alert me on Discord" onChange={() => setAlerts(!alerts)} />
          </div>

          {saveError && (
            <p role="alert" className="text-sm text-red-300">
              {saveError}
            </p>
          )}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className={glassButton} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving} className="bg-gradient-to-r from-blue-400 to-emerald-400 text-navy-950 hover:opacity-90">
              {saving ? "Saving…" : editing ? "Save" : "Add target"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
