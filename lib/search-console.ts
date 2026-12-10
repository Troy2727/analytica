// Server-only: Google Search Console for the Keywords tab. The owner connects
// their Google account (read-only scope); we pick the Search Console property
// that matches the site and query its search terms and landing pages.

import { GoogleApiError } from "@/lib/ga-import";
import { call, googleClient, type GoogleConfig } from "@/lib/google-analytics";
import type { supabaseAdmin } from "@/lib/supabase";

export const SC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
/** httpOnly cookie holding "<website id>.<state>" between /start and Google's callback. */
export const SC_STATE_COOKIE = "analytica_sc_state";
export const scRedirectUri = (origin: string) => `${origin}/api/search-console/callback`;

const API = "https://www.googleapis.com/webmasters/v3";
const ROW_LIMIT = 250;

export type KeywordShow = "query" | "page";

export interface KeywordRow {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number | null; // 0..1
  position: number | null;
}

interface SiteEntry {
  siteUrl?: string;
  permissionLevel?: string;
}

const bare = (domain: string) => domain.toLowerCase().replace(/^www\./, "");

/**
 * The Search Console property for `domain`, from the ones the account can see:
 * a domain property first (covers every subdomain and protocol), then the
 * https and http URL-prefix properties, with or without www. Unverified
 * entries can't be queried and are skipped.
 */
export function matchSite(domain: string, sites: SiteEntry[]): string | null {
  const host = bare(domain);
  const usable = sites.filter((s) => s.siteUrl && s.permissionLevel !== "siteUnverifiedUser").map((s) => s.siteUrl!);
  const wanted = [`sc-domain:${host}`, `https://${host}/`, `https://www.${host}/`, `http://${host}/`, `http://www.${host}/`];
  return wanted.find((w) => usable.some((u) => u.toLowerCase() === w)) ?? null;
}

interface ApiRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function toRow(row: ApiRow, key: string): KeywordRow {
  return { key, clicks: num(row.clicks) ?? 0, impressions: num(row.impressions) ?? 0, ctr: num(row.ctr), position: num(row.position) };
}

/** A Search Console date: YYYY-MM-DD, a real day. */
export function isDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export async function listSites(accessToken: string): Promise<SiteEntry[]> {
  const body = await call<{ siteEntry?: SiteEntry[] }>(`${API}/sites`, { headers: bearer(accessToken) });
  return body.siteEntry ?? [];
}

/** Totals for the range, and its rows by search term or landing page, most clicks first. Includes the newest days, which Google may still revise. */
export async function searchReport(accessToken: string, siteUrl: string, startDate: string, endDate: string, show: KeywordShow) {
  const query = (body: object) =>
    call<{ rows?: ApiRow[] }>(`${API}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
      method: "POST",
      headers: { ...bearer(accessToken), "Content-Type": "application/json" },
      body: JSON.stringify({ startDate, endDate, dataState: "all", ...body }), // "all" includes the last days Google is still counting
    });
  const [totals, rows] = await Promise.all([query({}), query({ dimensions: [show], rowLimit: ROW_LIMIT })]);
  return {
    totals: toRow(totals.rows?.[0] ?? {}, "Total"),
    rows: (rows.rows ?? []).filter((r) => r.keys?.[0]).map((r) => toRow(r, r.keys![0])),
  };
}

type Db = ReturnType<typeof supabaseAdmin>;

/** A Google access token for the site's link, refreshed when it's about to run out. */
export async function scAccessToken(db: Db, config: GoogleConfig, websiteId: string): Promise<string> {
  const { data: row, error } = await db.from("search_console_tokens").select("refresh_token, access_token, expires_at").eq("website_id", websiteId).maybeSingle();
  if (error || !row) throw new GoogleApiError("revoked", "no search console tokens");
  if (row.access_token && row.expires_at && Date.parse(row.expires_at) - Date.now() > 60_000) return row.access_token as string;
  const fresh = await googleClient(config).refresh(row.refresh_token as string);
  await db
    .from("search_console_tokens")
    .update({ access_token: fresh.accessToken, expires_at: new Date(fresh.expiresAt).toISOString() })
    .eq("website_id", websiteId);
  return fresh.accessToken;
}
