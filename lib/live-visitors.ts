// Live visitors: pure rules for the Live now panel (no React, no network).
// The data comes from the live_snapshot function (migration 021).

export const LIVE_WINDOW_SECONDS = 300;
export const FEED_LIMIT = 25;
export const PHONE_ROWS = 8;
export const POLL_MS = 5_000;
export const REQUEST_TIMEOUT_MS = 8_000;
export const NEW_MS = 8_000;
export const STALE_MS = 20_000;
export const OFFLINE_AFTER = 3;
export const RING_MS = 1_200;
const BACKOFF_MS = [2_000, 5_000, 10_000];
const JITTER_MS = 500;

export interface LiveCountry {
  country_code: string | null;
  country: string | null;
  views: number;
  sessions: number;
}

export interface LiveFeedRow {
  id: string;
  created_at: string;
  page: string | null;
  city: string | null;
  country: string | null;
  country_code: string | null;
  device_type: string | null;
  browser_name: string | null;
}

export interface LiveSnapshot {
  now: string;
  window_seconds: number;
  visitors: number;
  views: number;
  countries: LiveCountry[];
  feed: LiveFeedRow[];
}

/** A feed row as the panel holds it: newSince is the client time it was first seen as new, or null. */
export interface FeedEntry extends LiveFeedRow {
  newSince: number | null;
}

export type LiveStatus = "connecting" | "connected" | "reconnecting" | "offline" | "notSetUp";

const newestFirst = (a: LiveFeedRow, b: LiveFeedRow) =>
  Date.parse(b.created_at) - Date.parse(a.created_at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * Merge a snapshot's feed into the rows already shown. Known ids stay as they
 * are (so marks survive and a repeated snapshot adds nothing); unknown ids are
 * added, and marked new only after the first snapshot and only if they are at
 * most NEW_MS old by the server clock. Keeps the newest FEED_LIMIT.
 */
export function mergeFeed(
  prev: FeedEntry[],
  incoming: LiveFeedRow[],
  serverNow: number,
  clientNow: number,
  firstSnapshot: boolean
): FeedEntry[] {
  const known = new Map(prev.map((r) => [r.id, r]));
  for (const row of incoming) {
    if (known.has(row.id)) continue;
    const fresh = !firstSnapshot && serverNow - Date.parse(row.created_at) <= NEW_MS;
    known.set(row.id, { ...row, newSince: fresh ? clientNow : null });
  }
  return [...known.values()].sort(newestFirst).slice(0, FEED_LIMIT);
}

/** Is the row's New mark still showing at clientNow. */
export const isNew = (row: FeedEntry, clientNow: number) => row.newSince !== null && clientNow - row.newSince < NEW_MS;

/** Wait before the next request: POLL_MS after a success, stepped backoff with jitter after failures. */
export function backoffMs(failures: number, random: () => number = Math.random): number {
  if (failures <= 0) return POLL_MS;
  const base = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1];
  return base + Math.round((random() * 2 - 1) * JITTER_MS);
}

export type ConnectionEvent =
  | { type: "success" }
  | { type: "failure" }
  | { type: "browserOffline" }
  | { type: "missing" };

export interface Connection {
  status: LiveStatus;
  failures: number;
}

export const initialConnection: Connection = { status: "connecting", failures: 0 };

/** The connection state machine of the panel. */
export function nextConnection(state: Connection, event: ConnectionEvent): Connection {
  if (state.status === "notSetUp") return state;
  switch (event.type) {
    case "missing":
      return { status: "notSetUp", failures: 0 };
    case "success":
      return { status: "connected", failures: 0 };
    case "browserOffline":
      return { status: "offline", failures: Math.max(state.failures, OFFLINE_AFTER) };
    case "failure": {
      const failures = state.failures + 1;
      return { status: failures >= OFFLINE_AFTER ? "offline" : "reconnecting", failures };
    }
  }
}

/** What to show: a connected panel that hasn't heard back for STALE_MS is reconnecting. */
export function shownStatus(status: LiveStatus, lastOkAt: number | null, clientNow: number): LiveStatus {
  if (status === "connected" && lastOkAt !== null && clientNow - lastOkAt > STALE_MS) return "reconnecting";
  return status;
}

/** "just now", "12 s ago", "3 min ago", "2 h ago" by the server-corrected clock. */
export function ageLabel(createdAt: string, serverNow: number): string {
  const s = Math.max(0, Math.floor((serverNow - Date.parse(createdAt)) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}

/** The page as a path, without query string or hash. */
export function pagePath(url: string | null): string {
  if (!url) return "/";
  try {
    return new URL(url).pathname || "/";
  } catch {
    return url.split(/[?#]/)[0] || "/";
  }
}

/** Country codes of the rows newly marked in this merge, for the map rings. */
export function freshCountries(rows: FeedEntry[], clientNow: number): string[] {
  return [...new Set(rows.filter((r) => r.newSince === clientNow && r.country_code).map((r) => r.country_code!))];
}

/** Offset to add to Date.now() to get the database's time. */
export const clockOffset = (serverNow: string, clientNow: number) => Date.parse(serverNow) - clientNow;

/** "Berlin, Germany - mobile - Chrome", leaving out unknown parts. */
export function rowMeta(row: LiveFeedRow): string {
  const place = [row.city, row.country].filter((p) => p && p !== "Unknown").join(", ");
  return [place, row.device_type, row.browser_name].filter((p) => p && p !== "Unknown").join(" - ");
}
