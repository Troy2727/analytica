"use client";

import { useState } from "react";
import { DAY_STYLE } from "@/components/status/day-style";
import { DAYS_SHOWN, DAYS_SHOWN_PHONE, formatDowntime, longDay, outageRange, type StatusDay } from "@/lib/status-page";
import { cn } from "@/lib/utils";

const summary = (d: StatusDay) => (d.state === "none" ? "no data" : d.downS ? `down ${formatDowntime(d.downS)}` : "no downtime");

function DayDetails({ day }: { day: StatusDay }) {
  return (
    <div data-testid="day-details" className="mt-3 space-y-1 rounded-lg border border-navy-800 bg-navy-950/60 p-3 text-sm">
      <p className="font-medium text-neutral-100">{longDay(day.day)}</p>
      <p className={day.downS ? "text-red-300" : "text-neutral-400"}>
        {day.state === "none" ? "No data: this day wasn't checked." : day.downS ? `Down ${formatDowntime(day.downS)}` : "No downtime."}
      </p>
      {day.outages.map((o) => (
        <p key={o.start} className="text-xs text-neutral-400">
          {outageRange(o)}
        </p>
      ))}
    </div>
  );
}

/**
 * One bar per day, oldest first: all of them from `sm` up, the newest
 * DAYS_SHOWN_PHONE on phones. Hover or focus shows a day's details; a click
 * or tap keeps them open.
 */
export default function DayBars({ days, uptime, uptimePhone }: { days: StatusDay[]; uptime: string | null; uptimePhone: string | null }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const shown = hovered ?? pinned;
  const phoneFrom = days.length - DAYS_SHOWN_PHONE;

  return (
    <div>
      <div role="group" aria-label="Uptime by day" className="flex h-9 gap-px sm:gap-0.5" onMouseLeave={() => setHovered(null)}>
        {days.map((d, i) => (
          <button
            key={d.day}
            type="button"
            data-testid="day-bar"
            data-state={d.state}
            aria-label={`${longDay(d.day)}: ${summary(d)}`}
            aria-pressed={pinned === i}
            onMouseEnter={() => setHovered(i)}
            onFocus={() => setHovered(i)}
            onBlur={() => setHovered(null)}
            onClick={() => {
              setHovered(null);
              setPinned(pinned === i ? null : i);
            }}
            className={cn(
              "min-w-0 flex-1 rounded-[2px] transition-opacity hover:opacity-80 focus-visible:outline-none",
              DAY_STYLE[d.state].bar,
              i < phoneFrom && "hidden sm:block",
              shown === i && "ring-2 ring-white/70"
            )}
          />
        ))}
      </div>
      <div className="mt-2 flex items-center gap-3 text-xs text-neutral-500">
        <span className="sm:hidden">{DAYS_SHOWN_PHONE} days ago</span>
        <span className="hidden sm:inline">{DAYS_SHOWN} days ago</span>
        <span aria-hidden className="h-px flex-1 bg-navy-800" />
        <span className="whitespace-nowrap text-neutral-300">
          <span data-testid="uptime" className="sm:hidden">
            {uptimePhone ? `${uptimePhone} uptime` : "No data"}
          </span>
          <span data-testid="uptime" className="hidden sm:inline">
            {uptime ? `${uptime} uptime` : "No data"}
          </span>
        </span>
        <span aria-hidden className="h-px flex-1 bg-navy-800" />
        <span>Today</span>
      </div>
      {shown !== null && <DayDetails day={days[shown]} />}
    </div>
  );
}
