"use client";

import { ExternalLink, Flag, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/site/panel";
import { Skeleton } from "@/components/site/skeleton";
import { KIND_STYLE, LABEL_MAX, MARKER_KINDS, type Marker, type MarkerKind, parseMarker, type SharedMarker } from "@/lib/markers";
import { isMissingTable, supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

const inputClass = "border-navy-800 bg-navy-950/60 text-neutral-100 placeholder:text-neutral-600";
const glassButton = "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";
const iconButton =
  "rounded-md p-1.5 text-neutral-400 hover:bg-navy-800 hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40";
const SHOWN = 10;

const exactTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

function relativeTime(iso: string, now: number): string {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/** "2026-12-02T14:05" in local time, for a datetime-local input. */
function localInputValue(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

function AddMarkerDialog({
  domain,
  open,
  onOpenChange,
  onAdded,
}: {
  domain: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: (marker: Marker) => void;
}) {
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<MarkerKind>("deploy");
  const [when, setWhen] = useState(() => localInputValue(Date.now()));
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const reset = () => {
    setLabel("");
    setKind("deploy");
    setWhen(localInputValue(Date.now()));
    setLink("");
    setError(null);
  };

  async function save() {
    const at = when ? new Date(when).toISOString() : undefined;
    const parsed = parseMarker({ label, kind, at, link }, Date.now());
    if (!parsed.ok) return setError(parsed.error.charAt(0).toUpperCase() + parsed.error.slice(1));
    setSaving(true);
    setError(null);
    const { data, error: insertError } = await supabase
      .from("markers")
      .insert({ domain, ...parsed.value })
      .select("id, at, label, kind, source, link")
      .single<Marker>();
    setSaving(false);
    if (insertError || !data) {
      if (isMissingTable(insertError)) setError("Markers aren't set up on this server yet.");
      else if (insertError?.code === "42501") setError("You can't add markers to this site.");
      else setError("Couldn't add the marker. Try again.");
      return;
    }
    onAdded(data);
    reset();
    onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90vh] w-[calc(100%-16px)] max-w-lg overflow-y-auto border-navy-800 bg-navy-900 text-neutral-100">
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <DialogHeader>
            <DialogTitle>Add marker</DialogTitle>
          </DialogHeader>
          <div className="space-y-1">
            <label htmlFor="marker-label" className="text-sm font-medium">
              What happened
            </label>
            <Input
              id="marker-label"
              value={label}
              maxLength={LABEL_MAX}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Deployed v2.4 (new checkout)"
              className={inputClass}
              autoFocus
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="marker-kind" className="text-sm font-medium">
                Kind
              </label>
              <select
                id="marker-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as MarkerKind)}
                className={`h-9 w-full rounded-md border px-3 text-sm ${inputClass}`}
              >
                {MARKER_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_STYLE[k].label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="marker-when" className="text-sm font-medium">
                When
              </label>
              <Input
                id="marker-when"
                type="datetime-local"
                value={when}
                onChange={(e) => setWhen(e.target.value)}
                className={`${inputClass} [color-scheme:dark]`}
              />
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="marker-link" className="text-sm font-medium">
              Link <span className="font-normal text-neutral-500">(optional)</span>
            </label>
            <Input
              id="marker-link"
              type="url"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://github.com/you/site/releases/v2.4"
              className={inputClass}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-300">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className={glassButton} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving} className="bg-gradient-to-r from-blue-400 to-emerald-400 text-navy-950 hover:opacity-90">
              {saving ? "Saving..." : "Add marker"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The latest markers, under the traffic chart. The owner can add and delete;
 * a share link sees them read-only. Clicking one points it out on the chart.
 */
export default function MarkersPanel({
  domain,
  markers,
  onChange,
  onPick,
  loading = false,
}: {
  domain: string;
  markers: (Marker | SharedMarker)[];
  /** Owner view only: without it the panel is read-only. */
  onChange?: (markers: Marker[]) => void;
  onPick: (marker: SharedMarker) => void;
  /** The period is changing: placeholders cover the old period's markers. */
  loading?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const editable = Boolean(onChange);
  if (!editable && markers.length === 0) return null;

  const newestFirst = [...markers].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const shown = showAll ? newestFirst : newestFirst.slice(0, SHOWN);
  const now = Date.now();

  async function remove(marker: Marker) {
    setDeleteError(null);
    const { error } = await supabase.from("markers").delete().eq("id", marker.id);
    setConfirming(null);
    if (error) return setDeleteError("Couldn't delete the marker. Try again.");
    onChange!((markers as Marker[]).filter((m) => m.id !== marker.id));
  }

  return (
    <Panel data-testid="markers-panel">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center justify-between gap-3 text-base text-neutral-300 md:text-lg">
          <span className="flex items-center gap-2">
            <Flag className="h-5 w-5" />
            Markers
          </span>
          {editable && (
            <Button size="sm" variant="outline" className={glassButton} onClick={() => setAdding(true)}>
              <Plus className="mr-1 h-4 w-4" /> Add marker
            </Button>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="relative">
        {loading && (
          <span data-testid="markers-loading" className="absolute inset-x-6 bottom-6 top-0 z-10 space-y-2 overflow-hidden">
            {Array.from({ length: SHOWN }, (_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </span>
        )}
        <div className={cn("space-y-2", loading && "invisible")}>
          {markers.length === 0 ? (
            <p className="rounded-lg border border-dashed border-navy-800 p-4 text-sm text-neutral-400">
              No markers in this range. Add one for a launch or a campaign, or send one from your deploy pipeline (Settings →
              Deploy markers) so every deploy shows up on the chart.
            </p>
          ) : (
            <ul className="space-y-2">
              {shown.map((marker, i) => {
                const owned = "id" in marker ? marker : null;
                const key = owned?.id ?? `${marker.at}-${i}`;
                return (
                  <li
                    key={key}
                    data-testid="marker-row"
                    className="flex items-center gap-3 rounded-lg border border-navy-800 bg-navy-950/40 px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => onPick(marker)}
                      className="flex min-w-0 flex-1 items-start gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
                      aria-label={`Show "${marker.label}" on the chart`}
                    >
                      <span className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: KIND_STYLE[marker.kind].color }} />
                      <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
                        <span className="block truncate text-sm font-medium text-neutral-100">{marker.label}</span>
                        <span className="block shrink-0 text-xs text-neutral-500" title={exactTime(marker.at)}>
                          {relativeTime(marker.at, now)} · {exactTime(marker.at)}
                        </span>
                      </span>
                    </button>
                    {owned && (
                      <span className="hidden shrink-0 rounded-full bg-navy-800/60 px-2 py-0.5 text-xs text-neutral-400 sm:inline">
                        {owned.source === "api" ? "API" : "Manual"}
                      </span>
                    )}
                    {owned?.link && (
                      <a href={owned.link} target="_blank" rel="noopener noreferrer" className={iconButton} aria-label="Open link">
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    )}
                    {owned && editable && confirming !== owned.id && (
                      <button type="button" className={iconButton} aria-label={`Delete "${owned.label}"`} onClick={() => setConfirming(owned.id)}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                    {owned && editable && confirming === owned.id && (
                      <span className="flex shrink-0 items-center gap-1 text-xs">
                        <button type="button" className="rounded-md bg-red-500/15 px-2 py-1 text-red-300 hover:bg-red-500/25" onClick={() => remove(owned)}>
                          Delete
                        </button>
                        <button type="button" className="rounded-md px-2 py-1 text-neutral-400 hover:bg-navy-800" onClick={() => setConfirming(null)}>
                          Keep
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {markers.length > SHOWN && (
            <button type="button" className="text-sm text-blue-400 hover:text-blue-300" onClick={() => setShowAll(!showAll)}>
              {showAll ? "Show fewer" : `Show all ${markers.length}`}
            </button>
          )}
          {deleteError && (
            <p role="alert" className="text-sm text-red-300">
              {deleteError}
            </p>
          )}
        </div>
      </CardContent>
      {editable && (
        <AddMarkerDialog
          domain={domain}
          open={adding}
          onOpenChange={setAdding}
          onAdded={(marker) => onChange!([...(markers as Marker[]), marker])}
        />
      )}
    </Panel>
  );
}
