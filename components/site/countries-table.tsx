"use client";

import Image from "next/image";
import { useState } from "react";
import { METRIC_LABEL, shareLabel, type CountrySummary, type Metric } from "@/lib/audience";
import { cn } from "@/lib/utils";

const TOP = 10;

interface Props {
  summary: CountrySummary;
  metric: Metric;
  selected: string | null;
  onSelect: (a2: string | null) => void;
}

/** Ranked countries: the map's table fallback and its keyboard and screen-reader path. */
export default function CountriesTable({ summary, metric, selected, onSelect }: Props) {
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? summary.countries : summary.countries.slice(0, TOP);
  const unlocated = summary.unlocated[metric];
  const hasMore = summary.countries.length > TOP || unlocated > 0;
  const cell = "px-2 py-1.5";
  const label = METRIC_LABEL[metric].many;

  return (
    <div className="flex min-h-0 flex-col lg:max-h-[28rem]">
      <div className="min-h-0 overflow-y-auto">
        <table className="w-full text-sm">
          <caption className="pb-2 text-left text-sm font-semibold text-neutral-200">Top countries</caption>
          <thead>
            <tr className="text-xs text-neutral-400">
              <th scope="col" className={cn(cell, "text-left font-normal")}>Country</th>
              <th scope="col" className={cn(cell, "text-right font-normal")}>{label[0].toUpperCase() + label.slice(1)}</th>
              <th scope="col" className={cn(cell, "text-right font-normal")}>Share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.code} aria-current={selected === c.code ? "true" : undefined} className={cn("border-t border-navy-800/60", selected === c.code && "bg-navy-800/60")}>
                <th scope="row" className={cn(cell, "text-left font-normal")}>
                  <button
                    type="button"
                    onClick={() => onSelect(selected === c.code ? null : c.code)}
                    className="w-full truncate text-left text-neutral-200 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex items-center gap-2">
                      <Image src={`https://flagcdn.com/w40/${c.code.toLowerCase()}.png`} alt="" width={20} height={15} className="h-[15px] w-5 shrink-0 rounded-[2px] object-cover" />
                      <span className="truncate">{c.name}</span>
                      {!c.drawn && <span className="shrink-0 text-xs text-neutral-500">(not on map)</span>}
                    </span>
                    <span aria-hidden className="mt-1 block h-1 overflow-hidden rounded-full bg-navy-800/70">
                      <span className="block h-full rounded-full bg-gradient-to-r from-blue-500 to-emerald-400" style={{ width: `${Math.max(2, (100 * c[metric]) / (summary.countries[0]?.[metric] || 1))}%` }} />
                    </span>
                  </button>
                </th>
                <td className={cn(cell, "text-right tabular-nums text-neutral-200")}>{c[metric].toLocaleString("en-US")}</td>
                <td className={cn(cell, "text-right tabular-nums text-neutral-400")}>{shareLabel(c.share)}</td>
              </tr>
            ))}
            {showAll && unlocated > 0 && (
              <tr className="border-t border-navy-800/60">
                <th scope="row" className={cn(cell, "text-left font-normal text-neutral-400")}>Unlocated</th>
                <td className={cn(cell, "text-right tabular-nums text-neutral-200")}>{unlocated.toLocaleString("en-US")}</td>
                <td className={cn(cell, "text-right tabular-nums text-neutral-400")}>{shareLabel((100 * unlocated) / summary.total)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {hasMore && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
          className="mt-2 self-start text-sm text-blue-400 hover:text-blue-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {showAll ? "Show top 10" : "Show all countries"}
        </button>
      )}
    </div>
  );
}
