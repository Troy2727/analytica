"use client";

import NumberFlow, { type Format } from "@number-flow/react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { CardHeader, CardTitle } from "@/components/ui/card";
import { Panel } from "@/components/site/panel";
import { Skeleton } from "@/components/site/skeleton";
import { cn } from "@/lib/utils";

const COMPACT: Format = { notation: "compact", minimumFractionDigits: 2, maximumFractionDigits: 2 };

/**
 * A tile number that counts up from 0 when it appears and rolls to each new value
 * (NumberFlow, MIT). `text` is the same number as plain text, for screen readers and tests.
 */
export function TileNumber({ value, text, suffix }: { value: number; text: string; suffix?: string }) {
  const [shown, setShown] = useState(0);
  useEffect(() => setShown(value), [value]);
  return (
    <>
      <span className="sr-only">{text}</span>
      <NumberFlow aria-hidden value={shown} suffix={suffix} format={suffix || shown < 1000 ? { maximumFractionDigits: 2 } : COMPACT} />
    </>
  );
}

/**
 * A headline number with an icon and label, e.g. "Page Views 1.2K". With `onSelect`
 * it becomes a toggle button that picks the chart series.
 */
export function StatTile({
  icon: Icon,
  label,
  value,
  selected = false,
  onSelect,
  change,
  changeTitle,
  previous,
  spark,
  loading = false,
}: {
  icon: LucideIcon;
  label: string;
  value: React.ReactNode;
  selected?: boolean;
  onSelect?: () => void;
  /** The change badge, "loading", or null for none; when given, its row's height is kept either way. */
  change?: "loading" | React.ReactNode | null;
  /** The badge's tooltip, e.g. "vs. Nov 1 – Nov 7". */
  changeTitle?: string;
  /** The previous period's value, shown as "vs <value>" (Compare on). */
  previous?: string;
  /** Trend bars (a Sparkline, which keeps its 40 px slot even with no bars). */
  spark?: React.ReactNode;
  /** The period is changing: placeholders cover the value, badge and trend. */
  loading?: boolean;
}) {
  const content = (
    <>
      <span className="flex items-center gap-2">
        <Icon className="h-6 w-6 shrink-0" />
        <span
          className={cn(
            "text-sm text-neutral-500 transition-colors duration-150",
            onSelect && "group-hover:text-neutral-200",
            selected && "text-neutral-200"
          )}
        >
          {label}
        </span>
      </span>
      {/* One line tall whatever the value: NumberFlow's element is taller than plain text, which would misalign the rows below. */}
      <span className="relative flex h-9 items-center md:h-10">
        {/* Solid color: NumberFlow's moving digits don't render through gradient (background-clip) text. */}
        <span
          className={cn("whitespace-nowrap text-3xl font-bold tabular-nums tracking-tight text-white md:text-4xl", loading && "invisible")}
        >
          {value}
        </span>
        {loading && <Skeleton className="absolute left-0 top-0 h-9 w-24 rounded-md md:h-10 md:w-28" />}
      </span>
      {change !== undefined && (
        <span className="flex h-5 items-center">
          {loading || change === "loading" ? (
            <Skeleton className="h-5 w-14 rounded-full" />
          ) : (
            change && (
              <span data-testid="stat-change" title={changeTitle} className="rounded-full bg-white/5 px-2 py-0.5 ring-1 ring-white/10">
                {change}
              </span>
            )
          )}
        </span>
      )}
      {previous !== undefined && (
        <span data-testid="stat-previous" className={cn("mt-1 whitespace-nowrap text-sm font-semibold text-neutral-500/80", (loading || !previous) && "invisible")}>
          <span className="font-normal">vs </span>
          {previous}
        </span>
      )}
      {spark !== undefined && (loading ? <Skeleton className="mt-1.5 h-10 w-full rounded-md" /> : spark)}
    </>
  );

  return (
    <Panel
      data-loading={loading || undefined}
      className={cn(
        "relative overflow-hidden transition-shadow duration-200",
        onSelect && "hover:ring-1 hover:ring-blue-400/30",
        selected && "ring-1 ring-blue-400/60 shadow-[0_0_28px_-8px_rgba(96,165,250,0.7)]"
      )}
    >
      {/* Spotlight glow in the corner and a lit top edge, for a glass look. */}
      <span aria-hidden className="pointer-events-none absolute -left-8 -top-8 h-32 w-32 rounded-full bg-blue-300/40 blur-2xl" />
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blue-300/80 to-transparent" />
      {selected && (
        <span aria-hidden className="pointer-events-none absolute inset-x-6 bottom-0 h-0.5 rounded-full bg-gradient-to-r from-blue-400 to-emerald-400" />
      )}
      <CardHeader className="relative p-4">
        <CardTitle className="text-base text-neutral-300 md:text-lg">
          {onSelect ? (
            <button
              type="button"
              aria-pressed={selected}
              onClick={onSelect}
              className={cn(
                "group flex w-full flex-col items-start gap-1 rounded-md p-2 text-left transition-colors duration-150",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              )}
            >
              {content}
            </button>
          ) : (
            <span className="flex flex-col items-start gap-1 p-2">{content}</span>
          )}
        </CardTitle>
      </CardHeader>
    </Panel>
  );
}
