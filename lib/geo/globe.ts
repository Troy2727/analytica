// Where a [lat, lng] lands on the cobe globe, so HTML labels and pointer hits
// can sit on its markers. Pure. Ported from cobe 2.x's own marker-anchor maths
// (MIT, github.com/shuding/cobe) so it works in browsers without CSS anchor
// positioning.

export interface View {
  phi: number; // rotation around the vertical axis
  theta: number; // tilt
  flatten: number; // 0 = globe, 1 = flat map
  scale: number;
  /** Canvas width / height. */
  aspect: number;
  /** Marker height above the surface (cobe's markerElevation, default 0.05). */
  elevation?: number;
}

const RADIUS = 0.8; // cobe's sphere radius in clip space
const { PI, sin, cos, atan2, asin, hypot, max, min, abs } = Math;

function toVector([lat, lng]: [number, number]): [number, number, number] {
  const la = (lat * PI) / 180;
  const lo = (lng * PI) / 180 - PI;
  const c = cos(la);
  return [-c * cos(lo), sin(la), c * sin(lo)];
}

function fitScale(view: View): number {
  const t = max(1 - view.flatten, 0.01);
  const a = sin(min(t * PI, PI / 2)) / t;
  const o = sin((t * PI) / 2) / t;
  return (view.scale * min(view.aspect / a, 1 / o)) / min(view.aspect, 1);
}

/** Screen position as fractions of the canvas (0..1, y down), and whether it faces the viewer. */
export function project(location: [number, number], view: View): { x: number; y: number; visible: boolean } {
  const r = RADIUS + (view.elevation ?? 0.05);
  const v = toVector(location).map((c) => c * r) as [number, number, number];
  // rotate by phi
  const cp = cos(view.phi);
  const sp = sin(view.phi);
  const p: [number, number, number] = [cp * v[0] + sp * v[2], v[1], cp * v[2] - sp * v[0]];

  const t = max(1 - view.flatten, 0.01);
  const o = RADIUS / t;
  const tilt = view.theta * t;
  const ct = cos(tilt);
  const st = sin(tilt);
  const s = hypot(...p);
  const u = atan2(p[0], p[2]); // longitude around the view axis, -PI..PI
  const lat = t * asin(p[1] / s);
  const lon = t * u;
  const depth = o + s - RADIUS;
  const h = cos(lat) * sin(lon) * depth;
  const m = sin(lat) * depth;
  const g = cos(lat) * cos(lon) * depth;
  const b = ct * m - st * (g + RADIUS - o);
  const E = fitScale(view);
  return {
    x: ((h / view.aspect) * E + 1) / 2,
    y: (-b * E + 1) / 2,
    visible: (st * m + ct * g >= 0 || hypot(h, b - st * (o - RADIUS)) >= o) && (t >= 0.5 || abs(u) <= PI),
  };
}

/** The phi and theta that turn a location to face the viewer. */
export function facing([lat, lng]: [number, number]): { phi: number; theta: number } {
  const lo = (lng * PI) / 180 - PI;
  return { phi: atan2(cos(lo), sin(lo)), theta: max(-0.6, min(0.6, (lat * PI) / 180)) };
}

/** Shortest-way angle from `from` to `to`, for animating phi without spinning the long way round. */
export function angleToward(from: number, to: number): number {
  const d = ((to - from + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI;
  return from + d;
}
