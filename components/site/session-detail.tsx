"use client";

import { AlertTriangle, Download, ExternalLink, FileText, Gauge, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import CopyButton from "@/components/copy-button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { browserIcon, deviceIcon, osIcon } from "@/components/site/platform-icons";
import { capitalize, formatDuration } from "@/lib/format";
import {
  filterJourney,
  JOURNEY_TYPES,
  journeyCounts,
  type JourneyEvent,
  type JourneyType,
  offsetLabel,
  placeOf,
  type SessionSummary,
  worstVitals,
} from "@/lib/sessions";
import { cn } from "@/lib/utils";
import { formatVital, rate, type Rating, VITAL_KEYS, VITALS, type VitalKey } from "@/lib/web-vitals";

const TYPE_STYLE: Record<JourneyType, { label: string; dot: string; chip: string }> = {
  page: { label: "Pages", dot: "bg-blue-400", chip: "data-[on=true]:border-blue-400/50 data-[on=true]:bg-blue-500/15" },
  click: { label: "Clicks", dot: "bg-emerald-400", chip: "data-[on=true]:border-emerald-400/50 data-[on=true]:bg-emerald-500/15" },
  vitals: { label: "Speed", dot: "bg-violet-400", chip: "data-[on=true]:border-violet-400/50 data-[on=true]:bg-violet-500/15" },
  error: { label: "Errors", dot: "bg-rose-400", chip: "data-[on=true]:border-rose-400/50 data-[on=true]:bg-rose-500/15" },
};

const RATING_PILL: Record<Rating, { label: string; className: string }> = {
  good: { label: "Good", className: "bg-emerald-500/15 text-emerald-400" },
  "needs-improvement": { label: "Needs work", className: "bg-amber-500/15 text-amber-400" },
  poor: { label: "Poor", className: "bg-rose-500/15 text-rose-400" },
};

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });
const day = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-sm">
      <dt className="shrink-0 text-neutral-400">{label}</dt>
      <dd className="min-w-0 text-right text-neutral-100">{children}</dd>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-navy-800 bg-gradient-to-br from-blue-900/20 to-black/40 px-4 py-3">
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-neutral-400">{title}</h3>
      <dl className="divide-y divide-navy-900">{children}</dl>
    </section>
  );
}

function VitalPill({ vitalKey, value }: { vitalKey: VitalKey; value: number }) {
  const pill = RATING_PILL[rate(vitalKey, value)];
  return (
    <span className="inline-flex items-center gap-2">
      <span className="tabular-nums">{formatVital(vitalKey, value)}</span>
      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", pill.className)}>{pill.label}</span>
    </span>
  );
}

function EventIcon({ event }: { event: JourneyEvent }) {
  const cls = "h-4 w-4";
  if (event.type === "page") return <FileText className={cn(cls, "text-blue-400")} />;
  if (event.type === "vitals") return <Gauge className={cn(cls, "text-violet-400")} />;
  if (event.type === "error") return <AlertTriangle className={cn(cls, "text-rose-400")} />;
  return event.kind === "download" ? <Download className={cn(cls, "text-emerald-400")} /> : <ExternalLink className={cn(cls, "text-emerald-400")} />;
}

function EventBody({ event }: { event: JourneyEvent }) {
  switch (event.type) {
    case "page":
      return (
        <>
          <p className="text-sm font-medium text-neutral-100">
            Viewed <span className="break-all font-mono text-blue-300">{event.path}</span>
          </p>
          {event.engagedMs !== null && <p className="text-xs text-neutral-400">Active on the page for {formatDuration(event.engagedMs / 1000)}</p>}
        </>
      );
    case "click":
      return (
        <>
          <p className="text-sm font-medium text-neutral-100">
            {event.kind === "download" ? "Downloaded a file from" : "Left for"} {host(event.url)}
          </p>
          <p className="break-all font-mono text-xs text-neutral-400">{event.url}</p>
        </>
      );
    case "vitals": {
      const keys = VITAL_KEYS.filter((k) => event.values[k] !== undefined);
      return (
        <>
          <p className="text-sm font-medium text-neutral-100">
            Page speed on <span className="break-all font-mono text-blue-300">{event.path}</span>
          </p>
          <p className="mt-1 flex flex-wrap gap-1.5">
            {keys.map((k) => {
              const value = event.values[k]!;
              return (
                <span key={k} className={cn("rounded-md px-2 py-0.5 text-xs", RATING_PILL[rate(k, value)].className)}>
                  {VITALS[k].label} {formatVital(k, value)}
                </span>
              );
            })}
          </p>
        </>
      );
    }
    case "error":
      return (
        <>
          <p className="text-sm font-medium text-rose-300">{event.name}</p>
          <p className="break-words text-xs text-neutral-300">{event.message}</p>
          {event.location && <p className="break-all font-mono text-xs text-neutral-500">{event.location}</p>}
        </>
      );
  }
}

/**
 * One visit: who (place, device), how it went (pages, time, errors, speed) and
 * everything it did in order. A side sheet on wide screens, full screen on phones.
 */
export default function SessionDetail({
  session,
  events,
  onClose,
}: {
  session: SessionSummary | null;
  events: JourneyEvent[];
  onClose: () => void;
}) {
  const [shown, setShown] = useState<Set<JourneyType>>(() => new Set(JOURNEY_TYPES));
  const [query, setQuery] = useState("");
  const counts = useMemo(() => journeyCounts(events), [events]);
  const visible = useMemo(() => filterJourney(events, shown, query), [events, shown, query]);
  const worst = useMemo(() => worstVitals(events), [events]);
  const toggle = (type: JourneyType) =>
    setShown((current) => {
      const next = new Set(current);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });

  return (
    <Dialog open={session !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-testid="session-detail"
        className="left-auto right-0 top-0 h-[100dvh] w-full max-w-xl translate-x-0 translate-y-0 content-start gap-5 overflow-y-auto rounded-none border-y-0 border-r-0 border-navy-800 bg-navy-950 p-5 text-neutral-100 data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-left-0 data-[state=open]:slide-in-from-left-0 data-[state=closed]:slide-out-to-top-0 data-[state=open]:slide-in-from-top-0 data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100 sm:rounded-none sm:p-6"
      >
        {session && (
          <>
            <div className="space-y-1 pr-8">
              <DialogTitle className="text-lg">Visit on {day(session.startedAt)}</DialogTitle>
              <DialogDescription className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                Session <span className="font-mono text-neutral-400">{session.id.slice(0, 8)}</span>
                <CopyButton text={session.id} what="Session id" className="h-7 px-2 text-xs" />
              </DialogDescription>
            </div>

            <div className="grid gap-3">
              <Card title="Visit">
                <Row label="Started">{clock(session.startedAt)}</Row>
                <Row label="Duration">{formatDuration(session.duration)}</Row>
                <Row label="Pages">{session.pages}</Row>
                <Row label="Path">
                  <span className="break-all font-mono text-xs text-blue-300">
                    {session.paths[0]}
                    {session.pages > 1 && ` → ${session.paths[session.paths.length - 1]}`}
                  </span>
                </Row>
                <Row label="Came from">{session.source}</Row>
              </Card>
              <Card title="Visitor">
                <Row label="Place">{placeOf(session) ?? "Unknown"}</Row>
                <Row label="Device">
                  <span className="inline-flex items-center gap-2">
                    {deviceIcon(session.device ?? "")}
                    {session.device ? capitalize(session.device) : "Unknown"}
                  </span>
                </Row>
                <Row label="System">
                  <span className="inline-flex items-center gap-2">
                    {osIcon(session.os ?? "")}
                    {session.os ?? "Unknown"}
                  </span>
                </Row>
                <Row label="Browser">
                  <span className="inline-flex items-center gap-2">
                    {browserIcon(session.browser ?? "")}
                    {session.browser ?? "Unknown"}
                  </span>
                </Row>
              </Card>
              <Card title="Experience">
                <Row label="JavaScript errors">
                  <span className={session.errors ? "text-rose-300" : undefined}>{session.errors}</span>
                </Row>
                {VITAL_KEYS.filter((k) => worst[k] !== undefined).map((k) => (
                  <Row key={k} label={`Slowest ${VITALS[k].label}`}>
                    <VitalPill vitalKey={k} value={worst[k]!} />
                  </Row>
                ))}
                {VITAL_KEYS.every((k) => worst[k] === undefined) && <Row label="Page speed">Not measured</Row>}
              </Card>
            </div>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-neutral-200">Journey</h3>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Show in the journey">
                {JOURNEY_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    data-on={shown.has(type)}
                    aria-pressed={shown.has(type)}
                    onClick={() => toggle(type)}
                    className={cn(
                      "inline-flex items-center gap-2 rounded-full border border-navy-800 px-3 py-1 text-xs text-neutral-400 data-[on=true]:text-neutral-100",
                      TYPE_STYLE[type].chip
                    )}
                  >
                    <span className={cn("size-2 rounded-full", TYPE_STYLE[type].dot)} />
                    {TYPE_STYLE[type].label} ({counts[type]})
                  </button>
                ))}
              </div>
              <label className="relative block">
                <span className="sr-only">Find in this visit</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Find in this visit (page, link, error)"
                  className="h-9 w-full rounded-md border border-navy-800 bg-navy-950/60 pl-9 pr-9 text-sm text-neutral-100 placeholder:text-neutral-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-neutral-500 hover:text-neutral-200"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </label>

              {visible.length === 0 ? (
                <p className="rounded-lg border border-dashed border-navy-800 p-4 text-sm text-neutral-400">Nothing matches.</p>
              ) : (
                <ol className="relative space-y-1 border-l border-navy-800 pl-5" data-testid="journey">
                  {visible.map((event) => (
                    <li key={`${event.type}-${event.id}`} data-testid="journey-event" data-type={event.type} className="relative pb-3">
                      <span className={cn("absolute -left-[25px] top-1.5 size-2.5 rounded-full ring-4 ring-navy-950", TYPE_STYLE[event.type].dot)} />
                      <div className="flex items-start gap-3">
                        <div className="w-20 shrink-0 text-xs tabular-nums">
                          <p className="text-neutral-300">{clock(event.at)}</p>
                          <p className="text-neutral-500">{offsetLabel(session.startedAt, event.at)}</p>
                        </div>
                        <EventIcon event={event} />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <EventBody event={event} />
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
