"use client";

import { ChevronUp } from "lucide-react";
import { NO_DATA, ZERO, ZERO_OUTLINE, type LegendStep } from "@/lib/color-scale";
import { compactNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Hatched "no data" fill, shared by heatmap cells and the legend. */
export const NO_DATA_STYLE: React.CSSProperties = {
  backgroundColor: NO_DATA,
  backgroundImage: `repeating-linear-gradient(45deg, ${ZERO_OUTLINE} 0 1px, transparent 1px 4px)`,
  outline: `1px dashed ${ZERO_OUTLINE}`,
  outlineOffset: "-1px",
};
export const ZERO_STYLE: React.CSSProperties = { backgroundColor: ZERO, outline: `1px solid ${ZERO_OUTLINE}`, outlineOffset: "-1px" };

const range = (s: LegendStep) =>
  s.upper === null ? `${compactNumber(s.lower)}+` : s.upper === s.lower ? compactNumber(s.lower) : `${compactNumber(s.lower)}-${compactNumber(s.upper)}`;

interface Props {
  steps: LegendStep[];
  /** Show a hatched "No data" swatch after "None" (heatmap only). */
  withNoData?: boolean;
  /** Ramp step currently hovered or focused in the drawing; gets a caret. */
  activeStep?: number | null;
  highlight: number | null;
  onHighlight: (step: number | null) => void;
  caption?: string;
}

/** Quiet-to-busy legend; pressing a step dims everything else in the drawing. */
export default function ColorLegend({ steps, withNoData = false, activeStep = null, highlight, onHighlight, caption }: Props) {
  const swatch = "h-3 w-full rounded-sm";
  const item = "flex min-w-0 flex-1 flex-col items-center gap-1";
  const label = "px-0.5 text-xs tabular-nums text-neutral-300";
  return (
    <div className="space-y-1">
      <div role="group" aria-label="Color scale, quiet to busy" className="flex items-start gap-2">
        <span className="pt-0.5 text-xs text-neutral-400">Quiet</span>
        <div className="flex min-w-0 flex-1 gap-0.5 sm:gap-1">
          <div className={item}>
            <span className={swatch} style={ZERO_STYLE} />
            <span className={label}>None</span>
          </div>
          {withNoData && (
            <div className={item}>
              <span className={swatch} style={NO_DATA_STYLE} />
              <span className={cn(label, "text-center leading-tight")}>No data</span>
            </div>
          )}
          {steps.map((s) => (
            <button
              key={s.step}
              type="button"
              aria-pressed={highlight === s.step}
              aria-label={`${range(s)}${highlight === s.step ? ", highlighted" : ""}`}
              onClick={() => onHighlight(highlight === s.step ? null : s.step)}
              className={cn(item, "rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
            >
              <span
                className={cn(swatch, "transition-opacity duration-150 motion-reduce:transition-none", highlight !== null && highlight !== s.step && "opacity-25")}
                style={{ backgroundColor: s.color }}
              />
              <span className={cn(label, highlight === s.step && "text-white")}>
                <span className="sm:hidden">{compactNumber(s.lower)}+</span>
                <span className="hidden sm:inline">{range(s)}</span>
              </span>
              <ChevronUp aria-hidden className={cn("-mt-1 size-3 text-white", activeStep === s.step ? "visible" : "invisible")} />
            </button>
          ))}
        </div>
        <span className="pt-0.5 text-xs text-neutral-400">Busy</span>
      </div>
      {caption && <p className="text-right text-xs text-neutral-500">{caption}</p>}
    </div>
  );
}
