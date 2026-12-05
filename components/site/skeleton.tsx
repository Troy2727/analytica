import { Panel } from "@/components/site/panel";
import { cn } from "@/lib/utils";

/** A pulsing block that holds a value's place while it loads. A span, so it can sit inside buttons. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cn("block animate-pulse rounded-lg bg-navy-800/40 motion-reduce:animate-none", className)} />;
}

/** Stands in for a whole tab while its period loads. */
export function TabLoading() {
  return (
    <div aria-hidden data-testid="tab-loading" className="min-h-[480px] space-y-6">
      {["h-24", "h-64", "h-48"].map((height) => (
        <Panel key={height} className={cn(height, "p-4")}>
          <Skeleton className="h-full" />
        </Panel>
      ))}
    </div>
  );
}
