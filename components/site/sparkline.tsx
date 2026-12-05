import type { SparkBar } from "@/lib/sparkline";
import { cn } from "@/lib/utils";

/**
 * A stat tile's trend: one bar per hour or day, drawn from the bottom of a 40 px slot.
 * With no bars it is an empty slot of the same height.
 */
export function Sparkline({
  bars,
  label,
  partialLast = false,
  selected = false,
}: {
  bars: SparkBar[];
  /** What the bars show, for screen readers ("Trend: peak ... low ..."). */
  label: string;
  /** The last bar's hour or day isn't over yet: drawn lighter so it doesn't read as a drop. */
  partialLast?: boolean;
  selected?: boolean;
}) {
  const drawn = bars.length > 0;
  return (
    <span
      data-testid="spark"
      role={drawn ? "img" : undefined}
      aria-label={drawn ? label : undefined}
      className={cn(
        "mt-1.5 flex h-10 w-full items-end transition-opacity duration-150 motion-reduce:transition-none",
        selected ? "opacity-90" : "opacity-[0.55] group-hover:opacity-75"
      )}
    >
      {bars.map((bar, i) => (
        <span key={i} aria-hidden className="flex h-full flex-1 items-end justify-center">
          {bar && (
            <span
              className={cn(
                "w-3/4 rounded-[1px] bg-blue-400",
                bar.stub && "h-px opacity-30",
                partialLast && i === bars.length - 1 && !bar.stub && "opacity-60"
              )}
              style={bar.stub ? undefined : { height: `${bar.pct}%` }}
            />
          )}
        </span>
      ))}
    </span>
  );
}
