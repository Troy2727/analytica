"use client";

import createGlobe, { type Arc, type Marker } from "cobe";
import { useEffect, useRef } from "react";
import { facing } from "@/lib/geo/globe";

/** A few well-known cities, [lat, lng]. Decorative: not visitor data. */
const CITIES: [number, number][] = [
  [40.71, -74.0], // New York
  [37.77, -122.42], // San Francisco
  [-23.55, -46.63], // São Paulo
  [51.51, -0.13], // London
  [52.52, 13.4], // Berlin
  [6.52, 3.38], // Lagos
  [19.08, 72.88], // Mumbai
  [1.35, 103.82], // Singapore
  [35.68, 139.69], // Tokyo
  [-33.87, 151.21], // Sydney
];

const ROUTES: [number, number][] = [
  [0, 3], [1, 8], [2, 5], [3, 6], [4, 7], [6, 9], [0, 2], [3, 4],
];

/** City dots that swell and shrink, each on its own beat. */
function markersAt(time: number): Marker[] {
  return CITIES.map((location, i) => ({ location, size: 0.05 + 0.035 * (0.5 + 0.5 * Math.sin(time / 450 + i * 1.7)) }));
}

/** Arcs drawn as a moving segment, so data looks like it's travelling between cities. */
function arcsAt(time: number): Arc[] {
  return ROUTES.map(([a, b], i) => {
    const head = ((time / 2000 + i / ROUTES.length) % 1) * 1.4;
    return { from: CITIES[a], to: CITIES[b], progress: [Math.max(0, head - 0.4), Math.min(1, head)] };
  });
}

/** Flat dotted world map with glowing cities and travelling arcs, for the closing section's background. */
export default function WorldGlow() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = canvas.offsetWidth;
    const height = canvas.offsetHeight;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const globe = createGlobe(canvas, {
      width,
      height,
      devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      // Centre the map on longitude 10°E, so the Americas sit left and Asia right
      phi: facing([0, 10]).phi,
      theta: 0,
      flatten: 1,
      dark: 1,
      diffuse: 0.4,
      mapSamples: 20000,
      mapBrightness: 6,
      mapBaseBrightness: 0.02,
      baseColor: [0.15, 0.55, 0.8],
      markerColor: [0.2, 0.83, 0.6],
      glowColor: [0.05, 0.12, 0.3],
      markers: markersAt(0),
      arcs: reducedMotion ? arcsAt(0).map((arc) => ({ ...arc, progress: 1 })) : arcsAt(0),
      arcColor: [0.5, 0.78, 1],
      arcWidth: 1.2,
      arcHeight: 0.25,
    });

    if (reducedMotion) return () => globe.destroy();

    // Animate only while the section is on screen
    let frame = 0;
    const tick = (time: number) => {
      globe.update({ arcs: arcsAt(time), markers: markersAt(time) });
      frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting) frame = requestAnimationFrame(tick);
    });
    observer.observe(canvas);

    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      globe.destroy();
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden className="aspect-[2/1] w-full" />;
}
