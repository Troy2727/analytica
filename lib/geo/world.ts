// Client-only: loads where each country's marker sits on the globe (built by
// scripts/build-country-centroids.mjs from Natural Earth) once per page session.

export const CENTROIDS_URL = "/geo/country-centroids.v1.json";

export type Centroids = Map<string, [number, number]>; // ISO alpha-2 -> [lat, lng]

let cached: Promise<Centroids> | null = null;

async function build(): Promise<Centroids> {
  const response = await fetch(CENTROIDS_URL);
  if (!response.ok) throw new Error(`Map asset: HTTP ${response.status}`);
  const { centroids } = (await response.json()) as { centroids: Record<string, [number, number]> };
  return new Map(Object.entries(centroids));
}

/**
 * Country positions, fetched once per page session; a failed load can be
 * retried. Not abortable: the promise is shared by every caller, so one
 * unmounting caller must not cancel it for the others.
 */
export function loadCentroids(): Promise<Centroids> {
  cached ??= build().catch((error) => {
    cached = null;
    throw error;
  });
  return cached;
}

/** True when this browser can draw the WebGL globe. */
export function canDrawGlobe(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}
