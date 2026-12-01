// Uptime monitoring: which hosts may be checked, how a check result is judged,
// the up/down state machine, and formatting for the Uptime panel. Pure: used by
// /api/monitor on the server and by the panel in the browser.

import type { UptimeCheck } from "@/types";

export const CHECK_TIMEOUT_MS = 10_000;
export const RETRY_DELAY_MS = 3_000;
/** Consecutive failed runs before a site counts as down (one failed run shows "Checking"). */
export const DOWN_AFTER = 2;

export type UpStatus = "up" | "down";
export interface UptimeState {
  status: UpStatus;
  consecutiveFailures: number;
  since: string;
}
export interface UptimeWindow {
  windowHours: 24 | 168 | 720;
  total: number;
  up: number;
  avgMs: number | null;
}

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const BLOCKED_SUFFIXES = [".local", ".internal", ".localhost"];

/**
 * A plain public hostname: at least two labels, an alphabetic top-level label
 * (so IPv4 literals fail), no port, path, credentials or brackets.
 */
export function isCheckableHost(domain: string): boolean {
  const host = domain.toLowerCase();
  if (!host || host.length > 253 || host === "localhost") return false;
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return false;
  const labels = host.split(".");
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return false;
  return /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(labels[labels.length - 1]);
}

function ipv4Octets(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return null;
  const octets = parts.map(Number);
  return octets.every((o) => o <= 255) ? octets : null;
}

function privateIpv4([a, b, c, d]: number[]): boolean {
  return (
    a === 0 || // "this network", 0.0.0.0
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT (includes some cloud metadata addresses)
    (a === 169 && b === 254) || // link-local, incl. 169.254.169.254 metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224 || // multicast and reserved
    (a === 255 && b === 255 && c === 255 && d === 255)
  );
}

/** Eight 16-bit groups, or null if `ip` isn't IPv6. An embedded dotted IPv4 tail becomes two groups. */
function ipv6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const v4 = text.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const octets = ipv4Octets(v4[2]);
    if (!octets) return null;
    text = `${v4[1]}${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parse = (s: string) => (s ? s.split(":") : []);
  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}

/** True for addresses a server-side check must never reach: private, loopback, link-local, metadata... */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ipv4Octets(ip);
  if (v4) return privateIpv4(v4);
  const g = ipv6Groups(ip);
  if (!g) return true; // unparseable: refuse
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  const embedded = (hi: number, lo: number) => privateIpv4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  // IPv4-mapped / IPv4-compatible, and NAT64 (64:ff9b::/96): judge the embedded IPv4 address
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return embedded(g[6], g[7]);
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return embedded(g[6], g[7]);
  if (g[0] === 0x2002) return embedded(g[1], g[2]); // 6to4 carries an IPv4 address in groups 1-2
  return (
    (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) || // local-use NAT64 (64:ff9b:1::/48)
    (g[0] === 0x2001 && g[1] === 0) || // Teredo tunnels
    (g[0] & 0xffc0) === 0xfe80 || // link-local
    (g[0] & 0xffc0) === 0xfec0 || // deprecated site-local
    (g[0] & 0xfe00) === 0xfc00 || // unique local (incl. fd00:ec2::254 metadata)
    (g[0] & 0xff00) === 0xff00 // multicast
  );
}

/**
 * Only 5xx counts as down. Many sites answer server-side requests with 403/429
 * (bot protection) or 401/404 on "/": the server is up, so those are not outages.
 */
export function classifyResponse(status: number): boolean {
  return status < 500 || status > 599;
}

/** A short fixed phrase for a failed request; never the raw error text. */
export function describeError(err: unknown): string {
  const e = err as { name?: string; code?: string; cause?: { code?: string; name?: string } } | null;
  const name = e?.name ?? e?.cause?.name ?? "";
  if (name === "TimeoutError" || name === "AbortError") return `Timed out after ${CHECK_TIMEOUT_MS / 1000} s`;
  const code = e?.cause?.code ?? e?.code ?? "";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ENODATA") return "DNS lookup failed";
  if (code === "ECONNREFUSED") return "Connection refused";
  if (code === "ECONNRESET") return "Connection reset";
  if (/CERT|TLS|SSL/.test(code)) return "TLS error";
  return "Network error";
}

/** The state after one run's result, and the status change it causes (if any). */
export function nextState(
  prev: UptimeState | null,
  ok: boolean,
  now: string
): { state: UptimeState; event: "started" | "down" | "up" | null } {
  if (!prev) {
    return ok
      ? { state: { status: "up", consecutiveFailures: 0, since: now }, event: "started" }
      : { state: { status: "up", consecutiveFailures: 1, since: now }, event: null };
  }
  if (ok) {
    if (prev.status === "down") return { state: { status: "up", consecutiveFailures: 0, since: now }, event: "up" };
    return { state: { ...prev, consecutiveFailures: 0 }, event: null };
  }
  const failures = prev.consecutiveFailures + 1;
  if (prev.status === "up" && failures >= DOWN_AFTER) {
    return { state: { status: "down", consecutiveFailures: failures, since: now }, event: "down" };
  }
  return { state: { ...prev, consecutiveFailures: failures }, event: null };
}

/** What the panel's status pill shows. */
export function displayStatus(
  state: { status: UpStatus; consecutive_failures: number } | null
): "none" | "up" | "checking" | "down" {
  if (!state) return "none";
  if (state.status === "down") return "down";
  return state.consecutive_failures > 0 ? "checking" : "up";
}

/** "99.93%", truncated (never rounded up to "100%"); null when there are no checks. */
export function formatUptime(up: number, total: number): string | null {
  if (!total) return null;
  const hundredths = Math.floor((up * 10_000) / total);
  return `${(hundredths / 100).toFixed(2).replace(/\.?0+$/, "")}%`;
}

/** "12 min", "3 h 5 min", "2 d 4 h": the two largest units. */
export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "under 1 min";
  const parts: [number, string][] = [
    [Math.floor(minutes / 1440), "d"],
    [Math.floor((minutes % 1440) / 60), "h"],
    [minutes % 60, "min"],
  ];
  const first = parts.findIndex(([n]) => n > 0);
  return parts
    .slice(first, first + 2)
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}`)
    .join(" ");
}

/** The newest `count` checks, oldest first, padded on the left with "none". */
export function stripCells(checks: Pick<UptimeCheck, "checked_at" | "ok">[], count: number): ("up" | "down" | "none")[] {
  const newest = [...checks]
    .sort((a, b) => Date.parse(a.checked_at) - Date.parse(b.checked_at))
    .slice(-count)
    .map((c) => (c.ok ? "up" : "down") as "up" | "down");
  return [...Array<"none">(count - newest.length).fill("none"), ...newest];
}

/** Rows from uptime_summary(), as 24 h / 7 d / 30 d windows (a missing window has no checks). */
export function toWindows(
  rows: { window_hours: number; total: number | string; up: number | string; avg_ms: number | string | null }[]
): UptimeWindow[] {
  return ([24, 168, 720] as const).map((hours) => {
    const row = rows.find((r) => Number(r.window_hours) === hours);
    return {
      windowHours: hours,
      total: Number(row?.total ?? 0),
      up: Number(row?.up ?? 0),
      avgMs: row?.avg_ms === null || row?.avg_ms === undefined ? null : Number(row.avg_ms),
    };
  });
}
