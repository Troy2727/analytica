"use client";

import { useLayoutEffect, useRef, useState } from "react";

export interface PopoverAt {
  /** Pointer position relative to the container. */
  x: number;
  y: number;
  lines: React.ReactNode;
}

const OFFSET = 12;

/**
 * Floating tooltip for mouse users, styled like the web-vitals tooltip. It sits
 * 12 px below-right of the pointer and flips or clamps to stay inside the
 * container. Touch never shows it; the readout row is the touch surface.
 */
export default function ChartPopover({ at, bounds }: { at: PopoverAt | null; bounds: { width: number; height: number } }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!at || !ref.current) return;
    const { offsetWidth: w, offsetHeight: h } = ref.current;
    let left = at.x + OFFSET;
    let top = at.y + OFFSET;
    if (left + w > bounds.width) left = Math.max(0, at.x - OFFSET - w);
    if (top + h > bounds.height) top = Math.max(0, at.y - OFFSET - h);
    setPos({ left, top });
  }, [at, bounds.width, bounds.height]);

  return (
    <div
      ref={ref}
      aria-hidden
      style={{ left: pos.left, top: pos.top }}
      className={`pointer-events-none absolute z-50 w-max max-w-64 rounded-md border border-navy-800 bg-navy-900 px-3 py-2 shadow-lg transition-opacity duration-100 motion-reduce:transition-none ${
        at ? "opacity-100" : "opacity-0"
      }`}
    >
      {at?.lines}
    </div>
  );
}
