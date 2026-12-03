import type { LiveStatus } from "@/lib/live-visitors";
import { cn } from "@/lib/utils";

const CHIP: Record<Exclude<LiveStatus, "notSetUp">, { label: string; chip: string; dot: string }> = {
  connecting: { label: "Connecting", chip: "bg-navy-800/60 text-neutral-400", dot: "bg-neutral-500" },
  connected: { label: "Live", chip: "bg-emerald-500/15 text-emerald-400", dot: "bg-emerald-400 animate-live-pulse" },
  reconnecting: { label: "Reconnecting", chip: "bg-amber-500/15 text-amber-400", dot: "bg-amber-400 animate-live-pulse-fast" },
  offline: { label: "Offline", chip: "bg-red-500/15 text-red-400", dot: "bg-red-400" },
};

/** The connection chip: a dot plus a word, never colour alone. */
export default function LiveStatusChip({ status }: { status: Exclude<LiveStatus, "notSetUp"> }) {
  const c = CHIP[status];
  return (
    <span
      data-testid="live-status"
      className={cn("inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3 py-1 text-sm font-semibold", c.chip)}
    >
      <span aria-hidden className="relative flex size-2">
        {status === "connected" && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-40 motion-reduce:hidden" />
        )}
        <span className={cn("relative inline-flex size-2 rounded-full motion-reduce:animate-none", c.dot)} />
      </span>
      {c.label}
    </span>
  );
}
