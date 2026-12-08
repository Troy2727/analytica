"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import {
  COMPARE_MODES,
  compareDaysOf,
  daysOf,
  isoDate,
  parseIsoDate,
  PRESETS,
  resolveCompare,
  resolveTimeframe,
  type CompareChoice,
  type CompareMode,
  type DateChoice,
} from "@/lib/date-range";
import { localDateOf } from "@/lib/report-schedule";
import { cn } from "@/lib/utils";

export interface DateRangeValue {
  choice: DateChoice;
  /** Null while Compare is off. */
  compare: CompareChoice | null;
}

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const monthTitle = (y: number, m: number) => new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const dayName = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const shortDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const shiftMonth = (y: number, m: number, n: number) => {
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1 };
};

/** "Nov 9 – Dec 6, 2026" (one day: "Dec 6, 2026"). */
export function daysText(days: { from: string; to: string } | null): string {
  if (!days) return "All time";
  return days.from === days.to ? shortDate(days.from) : `${shortDate(days.from).replace(/, \d{4}$/, "")} – ${shortDate(days.to)}`;
}

/**
 * The site page's period: preset ranges, a calendar for custom ones and what to compare with.
 * Nothing changes until Apply. A popover on wider screens, a sheet from the bottom on phones.
 */
export function DateRangePicker({
  value,
  zone,
  timeframe,
  label,
  compareText,
  onApply,
  className,
}: {
  value: DateRangeValue;
  zone: string;
  /** The timeframe on screen, for the button's dates. */
  timeframe: string;
  /** The button's name: the choice on screen or the one loading. */
  label: string;
  /** The compared days, shown under the dates while Compare is on. */
  compareText?: string;
  onApply: (next: DateRangeValue) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus({ preventScroll: true });
    };
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  const days = daysText(daysOf(timeframe, zone));

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Date range: ${label}, ${days}`}
        onClick={() => {
          // Wider screens: fit the popover into the space below the button, so it scrolls
          // inside instead of the page. Phones use the sheet's own height.
          const below = window.innerHeight - (buttonRef.current?.getBoundingClientRect().bottom ?? 0) - 16;
          setMaxHeight(window.innerWidth >= 640 ? Math.max(320, below) : undefined);
          setOpen((o) => !o);
        }}
        className="flex h-auto min-h-10 w-full items-center gap-2 rounded-md border border-navy-800 bg-navy-900/20 px-3 py-1.5 text-left text-neutral-100 backdrop-blur-sm transition-colors hover:bg-navy-900/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto"
      >
        <CalendarDays className="size-4 shrink-0 text-blue-300" strokeWidth={1.5} />
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-medium uppercase tracking-wide text-blue-200">{label}</span>
          <span className="block truncate text-sm">{days}</span>
          {compareText && <span className="block truncate text-xs text-emerald-300">vs. {compareText}</span>}
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-neutral-400 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <>
          <div aria-hidden className="fixed inset-0 z-40 bg-black/60 sm:hidden" onClick={() => setOpen(false)} />
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-label="Choose a date range"
            tabIndex={-1}
            style={{ maxHeight }}
            className={cn(
              "fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-2xl border border-navy-800 bg-navy-950 text-neutral-100 shadow-2xl outline-none",
              "sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[720px] sm:rounded-xl"
            )}
          >
            <Panel value={value} zone={zone} onCancel={close} onApply={(next) => (onApply(next), close())} />
          </div>
        </>
      )}
    </div>
  );
}

function Panel({ value, zone, onCancel, onApply }: { value: DateRangeValue; zone: string; onCancel: () => void; onApply: (next: DateRangeValue) => void }) {
  const now = useMemo(() => Date.now(), []);
  const today = isoDate(localDateOf(zone, now));
  const initialDays = daysOf(resolveTimeframe(value.choice, zone, now), zone, now);

  const [preset, setPreset] = useState(value.choice.preset);
  const [from, setFrom] = useState(value.choice.from ?? initialDays?.from ?? "");
  const [to, setTo] = useState(value.choice.to ?? initialDays?.to ?? "");
  const [compareOn, setCompareOn] = useState(value.compare !== null);
  const [mode, setMode] = useState<CompareMode>(value.compare?.mode ?? "previous");
  const [cfrom, setCfrom] = useState(value.compare?.from ?? "");
  const [cto, setCto] = useState(value.compare?.to ?? "");
  // Which pair of dates the calendar edits, and whether the next click picks the end.
  const [target, setTarget] = useState<"main" | "compare">("main");
  const [pickingEnd, setPickingEnd] = useState(false);
  const shownDay = parseIsoDate(to) ?? localDateOf(zone, now);
  const [month, setMonth] = useState({ y: shownDay.y, m: shownDay.m });

  const choice: DateChoice = preset === "custom" ? { preset, from, to } : { preset };
  const timeframe = resolveTimeframe(choice, zone, now);
  const isLifetime = timeframe === "0";
  const compareWith = resolveCompare({ mode, from: cfrom, to: cto }, zone);
  const compared = compareOn && !isLifetime && compareWith ? compareDaysOf(timeframe, compareWith, zone, now) : null;
  const shownCompare = mode === "custom" ? { from: cfrom, to: cto } : compared;
  const customIncomplete = preset === "custom" && !(parseIsoDate(from) && parseIsoDate(to));
  const compareIncomplete = compareOn && mode === "custom" && !(parseIsoDate(cfrom) && parseIsoDate(cto));

  const pickPreset = (id: string) => {
    setPreset(id);
    setTarget("main");
    setPickingEnd(false);
    const d = daysOf(resolveTimeframe({ preset: id }, zone, now), zone, now);
    setFrom(d?.from ?? "");
    setTo(d?.to ?? "");
    const end = parseIsoDate(d?.to);
    if (end) setMonth({ y: end.y, m: end.m });
  };

  const pickDay = (iso: string) => {
    const [a, setA, setB] = target === "main" ? [from, setFrom, setTo] : [cfrom, setCfrom, setCto];
    if (target === "main") setPreset("custom");
    else setMode("custom");
    if (!pickingEnd) {
      setA(iso);
      setB(iso);
      setPickingEnd(true);
    } else {
      if (iso < a) setA(iso); // picked before the first day: that becomes the start
      else setB(iso);
      setPickingEnd(false);
    }
  };

  const typed = (which: "from" | "to" | "cfrom" | "cto", v: string) => {
    if (which === "from" || which === "to") {
      setPreset("custom");
      setTarget("main");
      (which === "from" ? setFrom : setTo)(v);
    } else {
      setMode("custom");
      setTarget("compare");
      (which === "cfrom" ? setCfrom : setCto)(v);
    }
    setPickingEnd(false);
    const d = parseIsoDate(v);
    if (d) setMonth({ y: d.y, m: d.m });
  };

  const apply = () =>
    onApply({
      choice,
      compare: compareOn && !isLifetime ? (mode === "custom" ? { mode, from: cfrom, to: cto } : { mode }) : null,
    });

  const inRange = (iso: string, r: { from: string; to: string } | null | undefined) => !!r?.from && !!r.to && iso >= r.from && iso <= r.to;
  const mainRange = isLifetime ? null : { from, to };
  const prev = shiftMonth(month.y, month.m, -1);

  const dateField = (labelText: string, v: string, which: "from" | "to" | "cfrom" | "cto", tone: "blue" | "emerald") => (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] font-medium uppercase tracking-wide text-neutral-400">
      {labelText}
      <input
        type="date"
        value={v}
        max={today}
        onFocus={() => setTarget(which === "from" || which === "to" ? "main" : "compare")}
        onChange={(e) => typed(which, e.target.value)}
        className={cn(
          "h-9 w-full rounded-md border bg-navy-900/60 px-2 text-sm normal-case tracking-normal text-neutral-100 [color-scheme:dark] focus-visible:outline-none focus-visible:ring-2",
          tone === "blue" ? "border-blue-400/40 focus-visible:ring-blue-400" : "border-emerald-400/40 focus-visible:ring-emerald-400"
        )}
      />
    </label>
  );

  return (
    <div className="flex flex-col">
      <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-navy-700 sm:hidden" aria-hidden />
      <div className="grid gap-0 sm:grid-cols-[210px_1fr]">
        {/* Presets and what to compare with */}
        <div className="border-b border-navy-800 p-2 sm:border-b-0 sm:border-r">
          <div role="listbox" aria-label="Preset ranges" className="grid grid-cols-2 gap-1 sm:flex sm:max-h-[420px] sm:flex-col sm:overflow-y-auto">
            {[...PRESETS, { id: "custom", label: "Custom range" }].map((p) => (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={preset === p.id}
                onClick={() => (p.id === "custom" ? (setPreset("custom"), setTarget("main"), setPickingEnd(false)) : pickPreset(p.id))}
                className={cn(
                  "rounded-md px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  preset === p.id ? "bg-blue-500/15 font-medium text-blue-200" : "text-neutral-200 hover:bg-navy-800/70"
                )}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="mt-2 border-t border-navy-800 pt-2">
            <div className="flex items-center justify-between px-3 py-1.5">
              <span id="compare-switch-label" className="text-sm font-medium">
                Compare
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={compareOn && !isLifetime}
                aria-labelledby="compare-switch-label"
                disabled={isLifetime}
                onClick={() => {
                  setCompareOn(!compareOn);
                  setTarget("main");
                }}
                className={cn(
                  "relative h-5 w-9 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40",
                  compareOn && !isLifetime ? "bg-gradient-to-r from-blue-500 to-emerald-400" : "bg-navy-700"
                )}
              >
                <span className={cn("absolute top-0.5 size-4 rounded-full bg-white transition-all", compareOn && !isLifetime ? "left-[18px]" : "left-0.5")} />
              </button>
            </div>
            {isLifetime && <p className="px-3 pb-1 text-xs text-neutral-500">Not available for Lifetime</p>}
            {compareOn && !isLifetime && (
              <div role="radiogroup" aria-label="Compare with" className="mt-1 flex flex-col gap-0.5">
                {COMPARE_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={mode === m.id}
                    onClick={() => {
                      setMode(m.id);
                      setTarget(m.id === "custom" ? "compare" : "main");
                      setPickingEnd(false);
                    }}
                    className={cn(
                      "rounded-md px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      mode === m.id ? "bg-emerald-500/15 font-medium text-emerald-200" : "text-neutral-300 hover:bg-navy-800/70"
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Dates and calendar */}
        <div className="flex flex-col gap-3 p-4">
          <div className="flex items-end gap-2">
            {dateField("Start date", isLifetime ? "" : from, "from", "blue")}
            <span className="pb-2 text-neutral-500">–</span>
            {dateField("End date", isLifetime ? "" : to, "to", "blue")}
          </div>
          {compareOn && !isLifetime && (
            <div className="flex items-end gap-2">
              {dateField("Compare start", shownCompare?.from ?? "", "cfrom", "emerald")}
              <span className="pb-2 text-neutral-500">–</span>
              {dateField("Compare end", shownCompare?.to ?? "", "cto", "emerald")}
            </div>
          )}
          {compareOn && !isLifetime && (
            <p className="text-xs text-neutral-400">
              Calendar picks: <span className={target === "main" ? "text-blue-300" : "text-emerald-300"}>{target === "main" ? "your range" : "the compared range"}</span>
              {pickingEnd ? " — now pick the last day" : ""}
            </p>
          )}

          <div className="flex items-center justify-between">
            <button type="button" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month.y, month.m, -1))} className="rounded-md p-1.5 hover:bg-navy-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronLeft className="size-4" />
            </button>
            <button type="button" aria-label="Next month" onClick={() => setMonth(shiftMonth(month.y, month.m, 1))} className="rounded-md p-1.5 hover:bg-navy-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronRight className="size-4" />
            </button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {[prev, month].map((mm, i) => (
              <Month
                key={`${mm.y}-${mm.m}`}
                y={mm.y}
                m={mm.m}
                className={i === 0 ? "hidden sm:block" : undefined}
                today={today}
                isMain={(iso) => inRange(iso, mainRange)}
                isCompared={(iso) => compareOn && !isLifetime && inRange(iso, shownCompare)}
                isEnd={(iso) => !isLifetime && (iso === from || iso === to)}
                isCompareEnd={(iso) => compareOn && !isLifetime && (iso === shownCompare?.from || iso === shownCompare?.to)}
                onPick={pickDay}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-navy-800 px-4 py-3">
        <p className="min-w-0 truncate text-xs text-neutral-400">
          {customIncomplete || compareIncomplete ? "Pick a first and last day" : `Times in ${zone.replace(/_/g, " ")}`}
        </p>
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={onCancel} className="rounded-md px-3 py-1.5 text-sm text-neutral-200 hover:bg-navy-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Cancel
          </button>
          <button
            type="button"
            onClick={apply}
            disabled={customIncomplete || compareIncomplete}
            className="rounded-md bg-gradient-to-r from-blue-500 to-emerald-500 px-4 py-1.5 text-sm font-medium text-white hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}

function Month({
  y,
  m,
  className,
  today,
  isMain,
  isCompared,
  isEnd,
  isCompareEnd,
  onPick,
}: {
  y: number;
  m: number;
  className?: string;
  today: string;
  isMain: (iso: string) => boolean;
  isCompared: (iso: string) => boolean;
  isEnd: (iso: string) => boolean;
  isCompareEnd: (iso: string) => boolean;
  onPick: (iso: string) => void;
}) {
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return (
    <div className={className}>
      <p className="mb-2 text-center text-sm font-medium text-neutral-200">{monthTitle(y, m)}</p>
      <div className="grid grid-cols-7 text-center text-[11px] text-neutral-500" aria-hidden>
        {WEEKDAYS.map((d, i) => (
          <span key={i} className="py-1">
            {d}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-y-0.5">
        {Array.from({ length: lead }, (_, i) => (
          <span key={`lead-${i}`} />
        ))}
        {Array.from({ length: count }, (_, i) => {
          const iso = isoDate({ y, m, d: i + 1 });
          const future = iso > today;
          const end = isEnd(iso);
          const compareEnd = isCompareEnd(iso);
          return (
            <button
              key={iso}
              type="button"
              disabled={future}
              aria-label={dayName(iso)}
              aria-pressed={end || compareEnd}
              onClick={() => onPick(iso)}
              className={cn(
                "mx-auto flex size-9 items-center justify-center rounded-full text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:text-neutral-700",
                isMain(iso) && !end && "rounded-md bg-blue-500/20 text-blue-100",
                isCompared(iso) && !isMain(iso) && !compareEnd && "rounded-md bg-emerald-500/20 text-emerald-100",
                isCompared(iso) && isMain(iso) && !end && "bg-gradient-to-br from-blue-500/30 to-emerald-500/30",
                compareEnd && !end && "bg-emerald-500 font-medium text-navy-950",
                end && "bg-blue-500 font-medium text-white",
                !future && !end && !compareEnd && "hover:bg-navy-800",
                iso === today && !end && "ring-1 ring-blue-300/70"
              )}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}

