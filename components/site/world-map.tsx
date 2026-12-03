"use client";

import createGlobe, { type Globe, type Marker } from "cobe";
import { Globe2, Map as MapIcon, Maximize2, Minus, Plus } from "lucide-react";
import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import useElementSize from "@/hooks/useElementSize";
import { RAMP } from "@/lib/color-scale";
import { RING_MS } from "@/lib/live-visitors";
import { angleToward, facing, project, type View } from "@/lib/geo/globe";
import type { Centroids } from "@/lib/geo/world";
import { cn } from "@/lib/utils";

const MIN_SCALE = 1;
const MAX_SCALE = 2.4;
const ZOOM_STEP = 1.25;
const SPIN = 0.0025; // radians per frame while idle
const RESUME_MS = 3000; // idle spin resumes this long after the last touch
const HIT_PX = 18;
const LABELS = 6; // floating labels for the busiest countries

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const DIM: [number, number, number] = [0.16, 0.2, 0.4];
/** The globe fills a little more of the frame than cobe's fit; the flat map keeps cobe's fit. */
const effectiveScale = (scale: number, flatten: number) => scale * (1.12 - 0.12 * flatten);

export interface MapCountry {
  code: string;
  value: number;
  step: number; // ramp step 1..5
}

export interface MapProps {
  centroids: Centroids;
  /** Countries with visits and a known position, busiest first. */
  countries: MapCountry[];
  selected: string | null;
  onSelect: (a2: string | null) => void;
  /** Mouse hover, with the pointer position relative to the frame; null on leave. */
  onHover: (a2: string | null, at?: { x: number; y: number }) => void;
  highlight: number | null;
  valueText: (a2: string) => string;
  /** Live mode: countries that just got a page view play one ring; `at` tells repeats apart. */
  rings?: { codes: string[]; at: number };
}

/**
 * The visitor globe: cobe (MIT, github.com/shuding/cobe) in Analytica's navy,
 * one marker per country sized and coloured by traffic, labels on the busiest.
 * Drag to turn, Globe/Flat to unroll it. Loaded on demand, never server-rendered.
 */
export default function WorldMap({ centroids, countries, selected, onSelect, onHover, highlight, valueText, rings }: MapProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelRefs = useRef(new Map<string, HTMLButtonElement>());
  const ringRefs = useRef(new Map<string, HTMLSpanElement>());
  const size = useElementSize(frameRef);
  const [flat, setFlat] = useState(false);
  const [scale, setScale] = useState(1);
  const [hint, setHint] = useState(false);

  // Everything the animation loop reads lives in one mutable object.
  const live = useRef({
    phi: 0,
    theta: 0.3,
    flatten: 0,
    scale: 1,
    target: null as { phi: number; theta: number } | null,
    dragging: null as { x: number; y: number; moved: boolean } | null,
    pointerOver: false,
    quietUntil: 0, // the idle spin waits until this time (ms) after the user's last touch
    holding: false, // a country is selected: stay facing it
    flatTarget: 0,
    scaleTarget: 1,
  });

  /** Hold the idle spin until RESUME_MS after now. */
  const pause = () => {
    live.current.quietUntil = performance.now() + RESUME_MS;
  };

  const reducedMotion = useMemo(() => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const located = useMemo(() => countries.filter((c) => centroids.has(c.code)), [countries, centroids]);
  const [activeRings, setActiveRings] = useState<{ codes: string[]; at: number } | null>(null);
  useEffect(() => {
    // Only fresh rings: a map mounted later (switching to Live now) must not replay an old one.
    if (!rings?.codes.length || reducedMotion || Date.now() - rings.at >= RING_MS) return;
    setActiveRings({ codes: rings.codes.filter((c) => centroids.has(c)), at: rings.at });
    const t = setTimeout(() => setActiveRings(null), RING_MS);
    return () => clearTimeout(t);
  }, [rings, reducedMotion, centroids]);
  const max = located[0]?.value ?? 1;

  const markers = useMemo<Marker[]>(
    () =>
      located.map((c) => ({
        id: c.code,
        location: centroids.get(c.code)!,
        size: 0.025 + 0.065 * Math.sqrt(c.value / max),
        color: highlight !== null && c.step !== highlight ? DIM : rgb(RAMP[c.step - 1]),
      })),
    [located, centroids, max, highlight]
  );

  // Start facing the busiest country.
  useEffect(() => {
    const first = located[0] && centroids.get(located[0].code);
    if (first) Object.assign(live.current, facing(first));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on first data
  }, []);

  // Turn to the selected country.
  useEffect(() => {
    const at = selected ? centroids.get(selected) : null;
    if (!at) {
      if (live.current.holding) pause(); // cleared: wait a moment before spinning away
      live.current.holding = false;
      return;
    }
    live.current.holding = true;
    const f = facing(at);
    live.current.target = { phi: angleToward(live.current.phi, f.phi), theta: f.theta };
  }, [selected, centroids]);

  useEffect(() => {
    live.current.flatTarget = flat ? 1 : 0;
  }, [flat]);
  useEffect(() => {
    live.current.scaleTarget = scale;
    if (scale !== 1) pause();
  }, [scale]);

  // The globe and its animation loop.
  const globeRef = useRef<Globe | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size.width || !size.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const globe = createGlobe(canvas, {
      width: size.width,
      height: size.height,
      devicePixelRatio: dpr,
      phi: live.current.phi,
      theta: live.current.theta,
      dark: 1,
      diffuse: 0.35,
      mapSamples: 16000,
      mapBrightness: 7,
      mapBaseBrightness: 0.04,
      baseColor: [0.22, 0.3, 0.68],
      markerColor: rgb(RAMP[3]),
      glowColor: [0.12, 0.28, 0.75],
      markers,
      scale: effectiveScale(live.current.scale, live.current.flatten),
      flatten: live.current.flatten,
    });
    globeRef.current = globe;

    let frame = 0;
    const aspect = size.width / size.height;
    const tick = () => {
      const s = live.current;
      const ease = reducedMotion ? 1 : 0.12;
      if (s.target) {
        s.phi += (s.target.phi - s.phi) * ease;
        s.theta += (s.target.theta - s.theta) * ease;
        if (Math.abs(s.target.phi - s.phi) < 0.001 && Math.abs(s.target.theta - s.theta) < 0.001) s.target = null;
      } else if (!s.holding && performance.now() > s.quietUntil && !s.dragging && !s.pointerOver && !reducedMotion && s.flatten < 0.5) {
        s.phi += SPIN;
      }
      s.flatten += (s.flatTarget - s.flatten) * ease;
      s.scale += (s.scaleTarget - s.scale) * ease;
      const scaleNow = effectiveScale(s.scale, s.flatten);
      globe.update({ phi: s.phi, theta: s.theta, flatten: s.flatten, scale: scaleNow });

      const view: View = { phi: s.phi, theta: s.theta, flatten: s.flatten, scale: scaleNow, aspect };
      for (const [code, el] of labelRefs.current) {
        const at = centroids.get(code);
        if (!at) continue;
        const p = project(at, view);
        el.style.transform = `translate(${p.x * size.width}px, ${p.y * size.height}px) translate(-50%, calc(-100% - 6px))`;
        el.style.opacity = p.visible ? "1" : "0";
        el.style.pointerEvents = p.visible ? "auto" : "none";
        el.tabIndex = p.visible ? 0 : -1;
      }
      for (const [code, el] of ringRefs.current) {
        const at = centroids.get(code);
        if (!at) continue;
        const p = project(at, view);
        el.style.transform = `translate(${p.x * size.width}px, ${p.y * size.height}px)`;
        el.style.opacity = p.visible ? "1" : "0";
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      globe.destroy();
      globeRef.current = null;
    };
    // markers are pushed separately below; recreate only on resize
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height, centroids, reducedMotion]);

  useEffect(() => {
    globeRef.current?.update({ markers });
  }, [markers]);

  /** The visible country nearest the pointer, within HIT_PX. */
  const hitTest = (clientX: number, clientY: number): string | null => {
    const rect = frameRef.current!.getBoundingClientRect();
    const s = live.current;
    const view: View = { phi: s.phi, theta: s.theta, flatten: s.flatten, scale: effectiveScale(s.scale, s.flatten), aspect: rect.width / rect.height };
    let best: string | null = null;
    let bestD = HIT_PX;
    for (const c of located) {
      const p = project(centroids.get(c.code)!, view);
      if (!p.visible) continue;
      const d = Math.hypot(p.x * rect.width - (clientX - rect.left), p.y * rect.height - (clientY - rect.top));
      if (d < bestD) [best, bestD] = [c.code, d];
    }
    return best;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    pause();
    live.current.dragging = { x: e.clientX, y: e.clientY, moved: false };
    live.current.target = null;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = live.current;
    const rect = frameRef.current!.getBoundingClientRect();
    if (s.dragging) {
      const dx = e.clientX - s.dragging.x;
      const dy = e.clientY - s.dragging.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) s.dragging.moved = true;
      s.phi += (dx / rect.width) * Math.PI / s.scale;
      if (e.pointerType === "mouse") s.theta = Math.max(-0.8, Math.min(0.8, s.theta + (dy / rect.height) * Math.PI / s.scale));
      s.dragging.x = e.clientX;
      s.dragging.y = e.clientY;
      return;
    }
    if (e.pointerType !== "mouse") return;
    const code = hitTest(e.clientX, e.clientY);
    onHover(code, code ? { x: e.clientX - rect.left, y: e.clientY - rect.top } : undefined);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const drag = live.current.dragging;
    live.current.dragging = null;
    pause(); // count the wait from when the finger lifts
    if (drag && !drag.moved) {
      const code = hitTest(e.clientX, e.clientY);
      onSelect(code && code !== selected ? code : null);
    }
  };

  // Ctrl/Cmd + wheel (and trackpad pinch) zooms; a plain wheel scrolls the page.
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    let hideHint: ReturnType<typeof setTimeout>;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        setHint(true);
        clearTimeout(hideHint);
        hideHint = setTimeout(() => setHint(false), 1200);
        return;
      }
      e.preventDefault();
      setScale((s) => Math.max(MIN_SCALE, Math.min(MAX_SCALE, s * Math.exp(-e.deltaY / 300))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      clearTimeout(hideHint);
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const s = live.current;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => (s.phi -= 0.25),
      ArrowRight: () => (s.phi += 0.25),
      ArrowUp: () => (s.theta = Math.max(-0.8, s.theta - 0.15)),
      ArrowDown: () => (s.theta = Math.min(0.8, s.theta + 0.15)),
      "+": () => setScale((v) => Math.min(MAX_SCALE, v * ZOOM_STEP)),
      "=": () => setScale((v) => Math.min(MAX_SCALE, v * ZOOM_STEP)),
      "-": () => setScale((v) => Math.max(MIN_SCALE, v / ZOOM_STEP)),
      "0": () => setScale(1),
      Escape: () => onSelect(null),
    };
    if (e.target === e.currentTarget && keys[e.key]) {
      e.preventDefault();
      pause();
      s.target = null;
      keys[e.key]();
    }
  };

  const control =
    "grid size-10 place-items-center rounded-md border border-navy-800 bg-navy-900/80 text-neutral-200 backdrop-blur-sm hover:bg-navy-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-40 sm:size-8";
  const segment = (active: boolean) =>
    cn(
      "flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      active ? "bg-navy-800 text-white" : "text-neutral-400 hover:text-white"
    );

  return (
    <div
      ref={frameRef}
      role="group"
      tabIndex={0}
      aria-label="Visitor globe. Arrow keys turn it, plus and minus zoom. The table lists every country."
      onKeyDown={onKeyDown}
      className="relative size-full select-none overflow-hidden rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ touchAction: "pan-y" }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (live.current.dragging = null)}
      onPointerEnter={(e) => e.pointerType === "mouse" && (live.current.pointerOver = true)}
      onPointerLeave={() => {
        live.current.pointerOver = false;
        onHover(null);
      }}
    >
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(37,99,235,0.18),transparent_65%)]" />
      <canvas ref={canvasRef} aria-hidden className="absolute inset-0 size-full cursor-grab active:cursor-grabbing" style={{ width: size.width, height: size.height }} />

      {located.slice(0, LABELS).map((c) => (
        <button
          key={c.code}
          ref={(el) => {
            if (el) labelRefs.current.set(c.code, el);
            else labelRefs.current.delete(c.code);
          }}
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onSelect(selected === c.code ? null : c.code)}
          aria-label={valueText(c.code)}
          aria-pressed={selected === c.code}
          style={{ opacity: 0 }}
          className={cn(
            "absolute left-0 top-0 flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums shadow-lg backdrop-blur-sm transition-[opacity,background-color] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
            selected === c.code ? "border-white/70 bg-navy-800/95 text-white" : "border-navy-700/80 bg-navy-900/80 text-neutral-100 hover:bg-navy-800/95",
            highlight !== null && c.step !== highlight && "!opacity-30"
          )}
        >
          <Image src={`https://flagcdn.com/w40/${c.code.toLowerCase()}.png`} alt="" width={16} height={12} className="h-3 w-4 rounded-[2px] object-cover" />
          {c.value.toLocaleString("en-US")}
          <span aria-hidden className="absolute left-1/2 top-full h-1.5 w-px -translate-x-1/2 bg-neutral-400/70" />
        </button>
      ))}

      {activeRings?.codes.map((code) => (
        <span
          key={`${code}-${activeRings.at}`}
          ref={(el) => {
            if (el) ringRefs.current.set(code, el);
            else ringRefs.current.delete(code);
          }}
          data-testid="live-ring"
          aria-hidden
          style={{ opacity: 0 }}
          className="pointer-events-none absolute left-0 top-0"
        >
          <span className="absolute left-0 top-0 size-6 animate-dot-ring rounded-full border-2 border-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.6)]" />
        </span>
      ))}

      <div onPointerDown={(e) => e.stopPropagation()} className="absolute left-2 top-2 flex gap-1 rounded-md border border-navy-800 bg-navy-900/70 p-1 backdrop-blur-sm" role="group" aria-label="Map view">
        <button type="button" aria-pressed={!flat} onClick={() => setFlat(false)} className={segment(!flat)}>
          <Globe2 aria-hidden className="size-3.5" />
          Globe
        </button>
        <button type="button" aria-pressed={flat} onClick={() => setFlat(true)} className={segment(flat)}>
          <MapIcon aria-hidden className="size-3.5" />
          Flat
        </button>
      </div>

      <div onPointerDown={(e) => e.stopPropagation()} className="absolute bottom-2 right-2 flex flex-col gap-1">
        <button type="button" aria-label="Zoom in" aria-disabled={scale >= MAX_SCALE} className={control} onClick={() => setScale((v) => Math.min(MAX_SCALE, v * ZOOM_STEP))}>
          <Plus className="size-4" />
        </button>
        <button type="button" aria-label="Zoom out" aria-disabled={scale <= MIN_SCALE} className={control} onClick={() => setScale((v) => Math.max(MIN_SCALE, v / ZOOM_STEP))}>
          <Minus className="size-4" />
        </button>
        {scale > MIN_SCALE && (
          <button type="button" aria-label="Reset zoom" className={control} onClick={() => setScale(1)}>
            <Maximize2 className="size-4" />
          </button>
        )}
      </div>

      <p
        aria-hidden
        className={cn(
          "pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-md bg-navy-900/90 px-3 py-1 text-xs text-neutral-200 transition-opacity duration-150",
          hint ? "opacity-100" : "opacity-0"
        )}
      >
        Hold Ctrl and scroll to zoom
      </p>
    </div>
  );
}
