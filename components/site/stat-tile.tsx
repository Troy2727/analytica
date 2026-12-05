import type { LucideIcon } from "lucide-react";
import { CardHeader, CardTitle } from "@/components/ui/card";
import { Panel } from "@/components/site/panel";
import { cn } from "@/lib/utils";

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
  compare,
}: {
  icon: LucideIcon;
  label: string;
  value: string | number;
  selected?: boolean;
  onSelect?: () => void;
  /** Comparison with the previous period: still loading, or a change badge and the earlier value. */
  compare?: "loading" | { badge: React.ReactNode; previous: string };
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
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="whitespace-nowrap bg-gradient-to-b from-white via-blue-100 to-emerald-300 bg-clip-text text-3xl font-bold tracking-tight text-transparent md:text-4xl">
          {value}
        </span>
        {compare && compare !== "loading" && compare.badge && (
          <span data-testid="stat-change" className="rounded-full bg-white/5 px-2 py-0.5 ring-1 ring-white/10">
            {compare.badge}
          </span>
        )}
      </span>
      {compare === "loading" && <span aria-hidden className="mt-1 block h-5 w-16 animate-pulse rounded bg-navy-800/60" />}
      {compare && compare !== "loading" && (
        <span data-testid="stat-previous" className="mt-1 whitespace-nowrap text-sm font-semibold text-neutral-500/80">
          <span className="font-normal">vs </span>
          {compare.previous}
        </span>
      )}
    </>
  );

  return (
    <Panel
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
