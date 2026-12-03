// Session journeys: one visit (a tracking-script session id) at a time, built
// from rows the dashboard already loads. Pure, no React, no network.

import { buildSessions, pathOf, sourceLabel } from "@/lib/analytics";
import { errorLocation } from "@/lib/js-errors";
import { rate, VITAL_KEYS, VITALS, type VitalKey } from "@/lib/web-vitals";
import type { Engagement, JsError, LinkEvent, PageView, Visit, WebVital } from "@/types";

export const SESSIONS_PER_PAGE = 50;
export const JOURNEY_TYPES = ["page", "click", "vitals", "error"] as const;
export type JourneyType = (typeof JOURNEY_TYPES)[number];

export interface SessionRows {
  pageViews: PageView[];
  visits: Visit[];
  engagement: Engagement[];
  linkEvents: LinkEvent[];
  webVitals: WebVital[];
  jsErrors: JsError[];
}

export interface SessionSummary {
  id: string;
  startedAt: string;
  /** The session's last activity: a page view, click, error, speed report or time-on-page report. */
  endedAt: string;
  /** Seconds from the first page view to the last activity (the General tab's Visit Duration only spans page views). */
  duration: number;
  pages: number;
  paths: string[]; // in order, "/" for the home page
  city: string | null;
  region: string | null;
  country: string | null;
  device: string | null;
  os: string | null;
  browser: string | null;
  source: string; // "Direct Traffic" when there was no referrer
  errors: number;
  poorVitals: number; // page loads with at least one poor vital
}

export type JourneyEvent =
  | { type: "page"; id: string; at: string; path: string; engagedMs: number | null }
  | { type: "click"; id: string; at: string; path: string | null; kind: LinkEvent["kind"]; url: string }
  | { type: "vitals"; id: string; at: string; path: string; values: Partial<Record<VitalKey, number>> }
  | { type: "error"; id: string; at: string; path: string; name: string; message: string; location: string | null };

const path = (page: string | null) => (page ? `/${pathOf(page)}` : null);
const known = (value: string | null | undefined) => (value && value !== "Unknown" ? value : null);
const time = (iso: string) => Date.parse(iso);

/** The five vitals of one row as numbers, leaving out the ones the browser didn't measure. */
export function vitalValues(row: WebVital): Partial<Record<VitalKey, number>> {
  const values: Partial<Record<VitalKey, number>> = {};
  for (const key of VITAL_KEYS) {
    const raw = row[VITALS[key].column];
    if (raw === null || raw === undefined || raw === "") continue;
    const value = Number(raw);
    if (Number.isFinite(value)) values[key] = value;
  }
  return values;
}

const isPoor = (row: WebVital) => Object.entries(vitalValues(row)).some(([key, value]) => rate(key as VitalKey, value!) === "poor");

function countBySession<T extends { client_session_id: string | null }>(rows: T[], keep: (row: T) => boolean = () => true) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.client_session_id && keep(row)) counts.set(row.client_session_id, (counts.get(row.client_session_id) ?? 0) + 1);
  }
  return counts;
}

/** Every session with at least one page view, newest first. */
export function sessionSummaries(rows: SessionRows): SessionSummary[] {
  const errors = countBySession(rows.jsErrors);
  const poor = countBySession(rows.webVitals, isPoor);
  const lastSeen = new Map<string, number>();
  for (const row of [...rows.engagement, ...rows.linkEvents, ...rows.webVitals, ...rows.jsErrors]) {
    const id = row.client_session_id;
    if (id) lastSeen.set(id, Math.max(lastSeen.get(id) ?? -Infinity, time(row.created_at)));
  }
  const sources = new Map<string, string | null>();
  for (const visit of rows.visits) {
    if (visit.client_session_id && visit.event === "session_start" && !sources.has(visit.client_session_id)) {
      sources.set(visit.client_session_id, visit.source);
    }
  }
  return buildSessions(rows.pageViews)
    .map((views) => {
      const first = views[0];
      const last = views[views.length - 1];
      const id = first.client_session_id!;
      const end = Math.max(time(last.created_at), lastSeen.get(id) ?? -Infinity);
      return {
        id,
        startedAt: first.created_at,
        endedAt: new Date(end).toISOString(),
        duration: Math.max(0, end - time(first.created_at)) / 1000,
        pages: views.length,
        paths: views.map((v) => path(v.page) ?? "/"),
        city: known(first.city),
        region: known(first.region),
        country: known(first.country),
        device: known(first.device_type),
        os: known(first.operating_system),
        browser: known(first.browser_name),
        source: sourceLabel(sources.get(id) ?? null),
        errors: errors.get(id) ?? 0,
        poorVitals: poor.get(id) ?? 0,
      };
    })
    .sort((a, b) => time(b.startedAt) - time(a.startedAt) || (a.id < b.id ? 1 : -1));
}

/** Page views in the range that can't be grouped into a session (sent before session ids existed). */
export const withoutSession = (views: PageView[]) => views.filter((v) => !v.client_session_id).length;

/** Sessions that viewed a page whose path contains `query` (case-insensitive). */
export function matchPage(sessions: SessionSummary[], query: string): SessionSummary[] {
  const q = query.trim().toLowerCase();
  return q ? sessions.filter((s) => s.paths.some((p) => p.toLowerCase().includes(q))) : sessions;
}

const ORDER: Record<JourneyType, number> = { page: 0, vitals: 1, click: 2, error: 3 };

/**
 * Everything one session did, oldest first. Time on page (engagement) is folded
 * into the latest view of the same page before it was reported.
 */
export function journeyOf(sessionId: string, rows: SessionRows): JourneyEvent[] {
  const mine = <T extends { client_session_id?: string | null }>(list: T[]) => list.filter((r) => r.client_session_id === sessionId);
  const pages: Extract<JourneyEvent, { type: "page" }>[] = mine(rows.pageViews).map((v) => ({
    type: "page",
    id: v.id,
    at: v.created_at,
    path: path(v.page) ?? "/",
    engagedMs: null,
  }));
  pages.sort((a, b) => time(a.at) - time(b.at));
  for (const row of mine(rows.engagement)) {
    const target = path(row.page);
    const view = [...pages].reverse().find((p) => p.path === target && time(p.at) <= time(row.created_at));
    if (view) view.engagedMs = (view.engagedMs ?? 0) + row.engaged_ms;
  }

  const events: JourneyEvent[] = [
    ...pages,
    ...mine(rows.linkEvents).map((l) => ({ type: "click" as const, id: l.id, at: l.created_at, path: path(l.page), kind: l.kind, url: l.url })),
    ...mine(rows.webVitals).map((w) => ({ type: "vitals" as const, id: w.id, at: w.created_at, path: path(w.page) ?? "/", values: vitalValues(w) })),
    ...mine(rows.jsErrors).map((e) => ({
      type: "error" as const,
      id: e.id,
      at: e.created_at,
      path: path(e.page) ?? "/",
      name: e.name,
      message: e.message,
      location: errorLocation(e),
    })),
  ];
  return events.sort((a, b) => time(a.at) - time(b.at) || ORDER[a.type] - ORDER[b.type]);
}

export function journeyCounts(events: JourneyEvent[]): Record<JourneyType, number> {
  const counts = { page: 0, click: 0, vitals: 0, error: 0 };
  for (const event of events) counts[event.type]++;
  return counts;
}

/** The text "Find in visit" searches: path, URL, error name and message. */
const searchable = (e: JourneyEvent) =>
  [e.path, e.type === "click" ? e.url : "", e.type === "error" ? `${e.name} ${e.message}` : ""].join(" ").toLowerCase();

export function filterJourney(events: JourneyEvent[], shown: ReadonlySet<JourneyType>, query: string): JourneyEvent[] {
  const q = query.trim().toLowerCase();
  return events.filter((e) => shown.has(e.type) && (!q || searchable(e).includes(q)));
}

/** The worst (highest) value of each vital across the session's page loads. */
export function worstVitals(events: JourneyEvent[]): Partial<Record<VitalKey, number>> {
  const worst: Partial<Record<VitalKey, number>> = {};
  for (const event of events) {
    if (event.type !== "vitals") continue;
    for (const [key, value] of Object.entries(event.values) as [VitalKey, number][]) {
      if (worst[key] === undefined || value > worst[key]!) worst[key] = value;
    }
  }
  return worst;
}

/** Time since the session started: "+0:04", "+12:30", "+1:02:03". */
export function offsetLabel(startIso: string, atIso: string): string {
  const total = Math.max(0, Math.floor((time(atIso) - time(startIso)) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `+${h}:${String(m).padStart(2, "0")}:${s}` : `+${m}:${s}`;
}

/** "Berlin, Germany", leaving out unknown parts; null when nothing is known. */
export function placeOf(s: Pick<SessionSummary, "city" | "country">): string | null {
  return [s.city, s.country].filter(Boolean).join(", ") || null;
}
