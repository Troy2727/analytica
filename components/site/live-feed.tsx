"use client";

import { useState } from "react";
import { FEED_LIMIT, PHONE_ROWS, ageLabel, isNew, pagePath, rowMeta, type FeedEntry } from "@/lib/live-visitors";
import { cn } from "@/lib/utils";

interface Props {
  rows: FeedEntry[];
  /** Server time minus client time. */
  offset: number;
  clientNow: number;
  loading: boolean;
  dimmed: boolean;
}

/** The newest page views, newest first. New ones carry a tag and an emerald edge for 8 s. */
export default function LiveFeed({ rows, offset, clientNow, loading, dimmed }: Props) {
  const [expanded, setExpanded] = useState(false);
  const serverNow = clientNow + offset;
  const box = "divide-y divide-navy-800/70 overflow-hidden rounded-lg border border-navy-800 bg-navy-900/40";

  if (loading) {
    return (
      <ul aria-busy="true" className={box}>
        {Array.from({ length: 5 }, (_, i) => (
          <li key={i} className="flex min-h-14 flex-col justify-center gap-2 px-3">
            <span className="h-3 w-2/3 animate-pulse rounded-sm bg-navy-800/60" />
            <span className="h-2.5 w-1/3 animate-pulse rounded-sm bg-navy-800/40" />
          </li>
        ))}
      </ul>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="grid min-h-40 place-items-center rounded-lg border border-dashed border-navy-800 bg-navy-900/30 p-6 text-center">
        <div>
          <p className="text-sm text-neutral-300">Waiting for the next page view.</p>
          <p className="mt-1 text-xs text-neutral-500">New views appear here within a few seconds.</p>
        </div>
      </div>
    );
  }

  const hidden = rows.length - PHONE_ROWS;
  return (
    <div className="space-y-2">
      <ul
        data-testid="live-feed"
        aria-label="Latest page views"
        data-dimmed={dimmed || undefined}
        className={cn(box, "sm:max-h-[26rem] sm:overflow-y-auto", dimmed && "opacity-60")}
      >
        {rows.map((row, i) => {
          const fresh = isNew(row, clientNow);
          const meta = rowMeta(row);
          return (
            <li
              key={row.id}
              data-new={fresh || undefined}
              className={cn(
                "flex min-h-14 flex-col justify-center gap-0.5 border-l-2 border-transparent px-3 py-2 transition-colors duration-150 [@media(hover:hover)]:hover:bg-navy-800/40",
                fresh && "animate-row-in border-emerald-400 bg-emerald-400/5 motion-reduce:animate-none",
                i >= PHONE_ROWS && !expanded && "hidden sm:flex"
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                {fresh && (
                  <span className="shrink-0 animate-new-tag-settle rounded-[3px] border border-emerald-400/30 bg-emerald-500/15 px-[5px] py-px text-[10px] font-semibold uppercase tracking-[0.5px] text-emerald-300 motion-reduce:animate-none">
                    New
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-neutral-100" title={pagePath(row.page)}>
                  {pagePath(row.page)}
                </span>
                <time dateTime={row.created_at} className="shrink-0 text-xs tabular-nums text-neutral-500">
                  {ageLabel(row.created_at, serverNow)}
                </time>
              </div>
              {meta && <p className="truncate text-xs text-neutral-400">{meta}</p>}
            </li>
          );
        })}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="h-10 w-full rounded-md border border-navy-800 bg-navy-900/40 text-sm text-blue-400 hover:text-blue-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:hidden"
        >
          {expanded ? "Show fewer" : `Show all ${Math.min(rows.length, FEED_LIMIT)}`}
        </button>
      )}
    </div>
  );
}
