"use client";

import { CalendarClock } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import ChartPopover, { type PopoverAt } from "@/components/site/chart-popover";
import ColorLegend, { NO_DATA_STYLE, ZERO_STYLE } from "@/components/site/color-legend";
import { Panel } from "@/components/site/panel";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import useElementSize from "@/hooks/useElementSize";
import {
  METRIC_LABEL,
  WEEKDAYS,
  buildHeatGrid,
  heatInsights,
  heatKind,
  hourLabel,
  metricText,
  periodLabel,
  shareLabel,
  shortSlotLabel,
  slotLabel,
  thinLabels,
  type HeatCell,
  type HeatRow,
  type Metric,
} from "@/lib/audience";
import { RAMP, bucketOf, legendSteps, linearScale, textToneOn } from "@/lib/color-scale";
import { cn } from "@/lib/utils";

const ROW_LABEL_PX = 36;
const HOURS = Array.from({ length: 24 }, (_, h) => h);

interface Props {
  rows: HeatRow[];
  metric: Metric;
  timezone: string;
  timeframe: string;
  /** Rendered above the grid, e.g. the timezone prompt. */
  notice?: React.ReactNode;
}

type Slot = { d: number; h: number }; // d: 0 = Monday

/** Weekday x hour grid of traffic in the website's timezone; quiet is dark, busy is bright. */
export default function TrafficHeatmapPanel({ rows, metric, timezone, timeframe, notice }: Props) {
  const grid = useMemo(() => buildHeatGrid(rows), [rows]);
  const insights = useMemo(() => heatInsights(grid, metric), [grid, metric]);
  const scale = useMemo(() => linearScale(insights.max), [insights.max]);

  const frameRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(frameRef);
  const pitch = size.width ? (size.width - ROW_LABEL_PX) / 24 : 0;
  const labelled = new Set(thinLabels(24, pitch || 13.5));
  // Too narrow for numbers across 24 hours (phones): turn the grid so hours run down
  // and the 7 days go across, which leaves each cell wide enough for its number.
  const vertical = size.width > 0 && pitch < 28;
  const showNumbers = vertical || pitch >= 28;

  const [focus, setFocus] = useState<Slot>({ d: 0, h: 0 });
  const [selected, setSelected] = useState<Slot | null>(null);
  const [hovered, setHovered] = useState<Slot | null>(null);
  const [popover, setPopover] = useState<PopoverAt | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const cellRefs = useRef<(HTMLTableCellElement | null)[]>([]);
  const lastPointer = useRef("mouse");

  const unit = METRIC_LABEL[metric].many;
  const header = (
    <CardHeader className="border-b border-navy-800">
      <CardTitle className="flex items-center gap-2 text-xl font-bold text-white">
        <CalendarClock aria-hidden className="size-5 text-blue-400" />
        Busiest times
      </CardTitle>
      <CardDescription className="text-neutral-400">
        {unit[0].toUpperCase() + unit.slice(1)} by weekday and hour, {timezone}
      </CardDescription>
    </CardHeader>
  );

  if (insights.total === 0) {
    return (
      <Panel>
        {header}
        <CardContent className="py-10 text-center">
          {notice}
          <p className="text-neutral-300">No busy-times data in this period</p>
          <p className="mt-1 text-sm text-neutral-500">Try a longer timeframe.</p>
        </CardContent>
      </Panel>
    );
  }

  const stepOf = (cell: HeatCell) => (heatKind(cell, metric) === "value" ? bucketOf(scale, cell[metric] ?? 0) : 0);
  const describe = (cell: HeatCell) => {
    const kind = heatKind(cell, metric);
    const value = cell[metric] ?? 0;
    return {
      title: slotLabel(cell.dow, cell.hour),
      value: kind === "nodata" ? "No data yet" : kind === "zero" ? `No ${unit}` : metricText(value, metric),
      share: kind === "nodata" ? "This hour hasn't happened in the selected period." : `${shareLabel((100 * value) / insights.total)} of all traffic`,
      peak: kind === "value" && value === insights.max,
    };
  };

  const lines = (cell: HeatCell) => {
    const d = describe(cell);
    return (
      <>
        <p className="text-sm font-semibold text-neutral-100">{d.title}</p>
        <p className="text-sm font-bold text-white">{d.value}</p>
        <p className="flex items-center gap-2 text-xs text-neutral-400">
          {d.share}
          {d.peak && <span className="rounded-full bg-emerald-500/15 px-2 text-xs text-emerald-400">Busiest hour</span>}
        </p>
        <p className="text-xs text-neutral-500">
          {periodLabel(timeframe)} - {timezone}
        </p>
      </>
    );
  };

  const moveFocus = (d: number, h: number) => {
    const next = { d: Math.min(6, Math.max(0, d)), h: Math.min(23, Math.max(0, h)) };
    setFocus(next);
    cellRefs.current[next.d * 24 + next.h]?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const { d, h } = focus;
    const [across, down] = vertical ? [[1, 0], [0, 1]] : [[0, 1], [1, 0]]; // [dd, dh] per arrow
    const keys: Record<string, () => void> = {
      ArrowRight: () => moveFocus(d + across[0], h + across[1]),
      ArrowLeft: () => moveFocus(d - across[0], h - across[1]),
      ArrowDown: () => moveFocus(d + down[0], h + down[1]),
      ArrowUp: () => moveFocus(d - down[0], h - down[1]),
      Home: () => (e.ctrlKey ? moveFocus(0, 0) : moveFocus(d, 0)),
      End: () => (e.ctrlKey ? moveFocus(6, 23) : moveFocus(d, 23)),
      Enter: () => setSelected({ d, h }),
      " ": () => setSelected({ d, h }),
      Escape: () => setSelected(null),
    };
    if (keys[e.key]) {
      e.preventDefault();
      keys[e.key]();
    }
  };

  const pointAt = (e: React.PointerEvent): [number, number] => {
    const rect = frameRef.current!.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  };

  const cellAt = (d: number, h: number) => {
    const cell = grid[d][h];
    const kind = heatKind(cell, metric);
    const step = stepOf(cell);
    const isSelected = selected?.d === d && selected?.h === h;
    const info = describe(cell);
    return (
      <td
        key={`${d}-${h}`}
        ref={(el) => {
          cellRefs.current[d * 24 + h] = el;
        }}
        role="gridcell"
        tabIndex={focus.d === d && focus.h === h ? 0 : -1}
        aria-selected={isSelected}
        aria-label={`${info.title}, ${info.value}`}
        data-kind={kind}
        data-step={step}
        onFocus={() => (setFocus({ d, h }), setHovered({ d, h }))}
        onPointerDown={(e) => (lastPointer.current = e.pointerType)}
        onClick={(e) => {
          setSelected(isSelected ? null : { d, h });
          if (lastPointer.current === "mouse") return; // mouse users already have it on hover
          // Touch: open the details box on the tapped cell, or close it on a second tap.
          const frame = frameRef.current!.getBoundingClientRect();
          const box = e.currentTarget.getBoundingClientRect();
          setPopover(isSelected ? null : { x: box.left - frame.left + box.width / 2, y: box.top - frame.top + box.height / 2, lines: lines(cell) });
        }}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse") return;
          setHovered({ d, h });
          const [x, y] = pointAt(e);
          setPopover({ x, y, lines: lines(cell) });
        }}
        style={kind === "value" ? { backgroundColor: RAMP[step - 1], color: textToneOn(step) } : kind === "zero" ? ZERO_STYLE : NO_DATA_STYLE}
        className={cn(
          "h-6 rounded-sm text-center text-[11px] font-medium tabular-nums transition-[box-shadow,opacity] duration-150 focus-visible:outline-none motion-reduce:transition-none sm:h-8 lg:h-9",
          // hover ring only with a real pointer: iOS keeps :hover on the last tapped cell
          "[@media(hover:hover)]:hover:shadow-[0_0_0_2px_#050a24,0_0_0_4px_#fff] focus-visible:shadow-[0_0_0_2px_#050a24,0_0_0_4px_#3b82f6]",
          isSelected && "shadow-[0_0_0_2px_#050a24,0_0_0_4px_#fff]",
          highlight !== null && step !== highlight && "opacity-25"
        )}
      >
        {kind === "value" && <span className={showNumbers ? "" : "sr-only"}>{cell[metric]}</span>}
      </td>
    );
  };

  const readoutCell = selected ?? hovered;
  const readout = readoutCell ? describe(grid[readoutCell.d][readoutCell.h]) : null;
  const activeStep = readoutCell ? stepOf(grid[readoutCell.d][readoutCell.h]) || null : null;

  return (
    <Panel>
      {header}
      <CardContent className="space-y-4 p-4 sm:p-6">
        {notice}
        <p className="text-sm text-neutral-300">
          Busiest: {shortSlotLabel(insights.busiest!.dow, insights.busiest!.hour)} ({metricText(insights.max, metric)}).
          {insights.quietest && ` Quietest: ${shortSlotLabel(insights.quietest.dow, insights.quietest.hour)}.`}
        </p>

        <div ref={frameRef} className="relative rounded-lg bg-[#050a24] p-2" onPointerLeave={(e) => e.pointerType === "mouse" && (setHovered(null), setPopover(null))}>
          <table role="grid" aria-label={`${unit} by weekday and hour`} className="w-full table-fixed border-separate border-spacing-0.5" onKeyDown={onKeyDown}>
            {vertical ? (
              <>
                <thead>
                  <tr>
                    <th scope="col" className="w-9">
                      <span className="sr-only">Hour</span>
                    </th>
                    {WEEKDAYS.map((day) => (
                      <th key={day} scope="col" className="text-center text-xs font-normal text-[#9CA3AF]">
                        <abbr title={day} className="no-underline">
                          {day.slice(0, 3)}
                        </abbr>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {HOURS.map((h) => (
                    <tr key={h}>
                      <th scope="row" className="pr-1 text-left text-[11px] font-normal text-[#9CA3AF]">
                        <span aria-hidden>{hourLabel(h)}</span>
                        <span className="sr-only">{`${String(h).padStart(2, "0")}:00`}</span>
                      </th>
                      {grid.map((_, d) => cellAt(d, h))}
                    </tr>
                  ))}
                </tbody>
              </>
            ) : (
              <>
                <thead>
                  <tr>
                    <th scope="col" className="w-9">
                      <span className="sr-only">Weekday</span>
                    </th>
                    {HOURS.map((h) => (
                      <th key={h} scope="col" className="text-center text-[10px] font-normal text-[#9CA3AF] sm:text-xs">
                        <span aria-hidden className={labelled.has(h) ? "" : "invisible"}>
                          {hourLabel(h)}
                        </span>
                        <span className="sr-only">{`${String(h).padStart(2, "0")}:00`}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {grid.map((row, d) => (
                    <tr key={d}>
                      <th scope="row" className="pr-1 text-left text-xs font-normal text-[#9CA3AF]">
                        <abbr title={WEEKDAYS[d]} className="no-underline">
                          {WEEKDAYS[d].slice(0, 3)}
                        </abbr>
                      </th>
                      {row.map((_, h) => cellAt(d, h))}
                    </tr>
                  ))}
                </tbody>
              </>
            )}
          </table>
          <ChartPopover at={popover} bounds={size} />
        </div>

        <ColorLegend
          steps={legendSteps(scale, insights.max)}
          withNoData
          activeStep={activeStep}
          highlight={highlight}
          onHighlight={setHighlight}
          caption={`${insights.max.toLocaleString("en-US")} = busiest hour`}
        />

        <p aria-live="polite" className="min-h-5 text-sm text-neutral-300">
          {readout ? (
            [readout.title, readout.value, readout.share].join(" - ")
          ) : (
            <>
              <span className="[@media(hover:hover)]:hidden">Tap a cell for details</span>
              <span className="hidden [@media(hover:hover)]:inline">Hover or focus a cell for details</span>
            </>
          )}
        </p>
      </CardContent>
    </Panel>
  );
}
