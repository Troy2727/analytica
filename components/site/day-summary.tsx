"use client";

import { BarChart2, TrendingUp, Users, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { compactNumber } from "@/lib/format";

function Share({ icon: Icon, recent, total }: { icon: LucideIcon; recent: number; total: number }) {
  const percent = total ? (recent * 100) / total : 0;
  const quiet = Math.floor(percent) === 0;
  return (
    <span className="flex items-center gap-2">
      <Icon className="h-5 w-5 text-neutral-400" />
      <span className="text-sm font-medium">{recent.toLocaleString()}</span>
      <span className={`flex items-center text-sm font-medium ${quiet ? "text-neutral-400" : "text-emerald-500"}`}>
        <TrendingUp className="mr-0.5 h-4 w-4" />
        {compactNumber(percent)}%
      </span>
    </span>
  );
}

/** Dismissible banner: visits and page views in the last 24 hours, and their share of the total. */
export default function DaySummary({
  visits,
  pageViews,
  onClose,
}: {
  visits: { recent: number; total: number };
  pageViews: { recent: number; total: number };
  onClose: () => void;
}) {
  return (
    <Card className="relative mb-8 overflow-hidden border-blue-400/15 bg-gradient-to-br from-blue-900/30 to-navy-950/80 text-white backdrop-blur-md">
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blue-300/60 to-transparent" />
      <CardContent className="flex flex-col items-start justify-between gap-4 p-4 sm:flex-row sm:items-center">
        <p className="flex items-center gap-3 text-sm font-medium">
          <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/30">
            <span className="relative flex size-2">
              <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 motion-safe:animate-ping" />
              <span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
            </span>
            Live
          </span>
          Last 24-hour stats
        </p>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6">
          <Share icon={Users} {...visits} />
          <Share icon={BarChart2} {...pageViews} />
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          className="h-8 w-8 self-end rounded-full hover:bg-navy-800 hover:text-white sm:self-auto"
        >
          <X className="h-4 w-4" />
          <span className="sr-only">Close 24-hour stats</span>
        </Button>
      </CardContent>
    </Card>
  );
}
