"use client";

import { ExternalLink, MessagesSquare } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { KIND_STYLE, type MarkerPin, type SharedMarker } from "@/lib/markers";

const MIXED = "#e2e8f0";
const HIT_RADIUS = 14;

/** The line and pin color: the kind's color, or a neutral one when kinds are mixed. */
export function pinColor(pin: MarkerPin): string {
  const kinds = new Set(pin.markers.map((m) => m.kind));
  return kinds.size === 1 ? KIND_STYLE[pin.markers[0].kind].color : MIXED;
}

export function pinLabel(pin: MarkerPin): string {
  return pin.markers.length === 1
    ? `Marker: ${pin.markers[0].label}`
    : `${pin.markers.length} markers: ${pin.markers.map((m) => m.label).join(", ")}`;
}

const whenLabel = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * The pin a marker line ends in, drawn on the bottom edge of the plot. Given to
 * a Recharts ReferenceLine as its label, so it receives the line's viewBox.
 */
export function MarkerPinShape({
  viewBox,
  pin,
  highlighted,
  onOpen,
  onLeave,
}: {
  viewBox?: { x?: number; y?: number; height?: number };
  pin: MarkerPin;
  highlighted: boolean;
  onOpen: (pin: MarkerPin, target: Element, pinned: boolean) => void;
  onLeave: () => void;
}) {
  if (viewBox?.x === undefined || viewBox.y === undefined || viewBox.height === undefined) return null;
  const cx = viewBox.x;
  const cy = viewBox.y + viewBox.height;
  const color = pinColor(pin);
  const count = pin.markers.length;
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={pinLabel(pin)}
      data-testid="marker-pin"
      className="cursor-pointer outline-none [&:focus-visible>circle:nth-child(2)]:stroke-white"
      // Hover only for a mouse: on a tap, opening here redraws the chart between
      // mousedown and mouseup, the browser then drops the click, and the card never pins.
      onPointerEnter={(e) => e.pointerType === "mouse" && onOpen(pin, e.currentTarget, false)}
      onPointerLeave={(e) => e.pointerType === "mouse" && onLeave()}
      onClick={(e) => onOpen(pin, e.currentTarget, true)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(pin, e.currentTarget, true);
        }
      }}
    >
      <circle cx={cx} cy={cy} r={HIT_RADIUS} fill="transparent" />
      <circle cx={cx} cy={cy} r={count > 1 ? 8 : 5} fill="#020617" stroke={color} strokeWidth={2} />
      {count > 1 && (
        <text x={cx} y={cy} dy="0.35em" textAnchor="middle" fontSize={9} fontWeight={700} fill={color}>
          {count}
        </text>
      )}
      {highlighted && (
        <circle
          cx={cx}
          cy={cy}
          r={9}
          fill="none"
          stroke={color}
          strokeWidth={2}
          className="animate-ping motion-reduce:animate-none"
          style={{ transformBox: "fill-box", transformOrigin: "center" }}
        />
      )}
    </g>
  );
}

export interface OpenPin {
  pin: MarkerPin;
  x: number; // pin center, relative to the chart's container
  y: number;
  pinned: boolean; // clicked or tapped: stays until closed
}

/** What a pin's markers are: shown on hover, kept open on click or tap. */
export function MarkerCard({
  open,
  bounds,
  onClose,
  onHover,
}: {
  open: OpenPin;
  bounds: { width: number };
  onClose: () => void;
  onHover: (inside: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(open.x);

  useLayoutEffect(() => {
    const width = ref.current?.offsetWidth ?? 0;
    setLeft(Math.min(Math.max(0, open.x - width / 2), Math.max(0, bounds.width - width)));
  }, [open.x, bounds.width]);

  useEffect(() => {
    if (!open.pinned) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!ref.current?.contains(target) && !target?.closest?.("[data-testid='marker-pin']")) onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open.pinned, onClose]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={pinLabel(open.pin)}
      data-testid="marker-card"
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      style={{ left, bottom: `calc(100% - ${open.y}px + 18px)` }}
      className="absolute z-50 w-max min-w-48 max-w-72 space-y-2 rounded-md border border-navy-800 bg-navy-900 px-3 py-2 shadow-lg"
    >
      {open.pin.markers.map((marker: SharedMarker & { link?: string | null }, i) => (
        <div key={`${marker.at}-${i}`} className="space-y-0.5">
          <p className="flex items-center gap-2 text-xs text-neutral-400">
            <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: KIND_STYLE[marker.kind].color }} />
            <span className="font-semibold uppercase">{KIND_STYLE[marker.kind].label}</span>
            <span>{whenLabel(marker.at)}</span>
          </p>
          <p className="break-words text-sm font-medium text-white">{marker.label}</p>
          <div className="flex flex-wrap items-center gap-3">
            {marker.link && (
              <a
                href={marker.link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
              >
                Open link <ExternalLink className="size-3" />
              </a>
            )}
            {"id" in marker && typeof marker.id === "string" && (
              <a
                href={`/discuss?marker=${encodeURIComponent(marker.id)}`}
                className="inline-flex items-center gap-1 text-xs text-emerald-300 hover:text-emerald-200"
              >
                Discuss <MessagesSquare className="size-3" />
              </a>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
