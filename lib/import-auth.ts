// Server-only: who may act on an import, and a usable Google access token for it.
// Same rules as lib/webhook-auth.ts: the service-role client bypasses RLS, so
// ownership is checked here, by website id, and strangers get 404.

import type { NextRequest } from "next/server";
import { accessToken, GoogleApiError } from "@/lib/ga-import";
import { googleClient, type GoogleConfig } from "@/lib/google-analytics";
import { importStore } from "@/lib/import-store";
import { isDemoUser } from "@/lib/report-auth";
import { type AuthFailure, resolveCaller } from "@/lib/webhook-auth";

/** httpOnly cookie holding "<import id>.<state>" between the start route and Google's callback. */
export const STATE_COOKIE = "analytica_ga_state";

type Db = Extract<Awaited<ReturnType<typeof resolveCaller>>, { ok: true }>["db"];

export interface ImportRow {
  id: string;
  website_id: string;
  domain: string;
  status: "connecting" | "queued" | "running" | "done" | "failed";
}

export type ImportAuth = { ok: true; db: Db; userId: string; row: ImportRow } | AuthFailure | { ok: false; status: 403; error: string };

export async function requireImportOwner(request: NextRequest, id: string): Promise<ImportAuth> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, status: 404, error: "not_found" };
  const caller = await resolveCaller(request);
  if (!caller.ok) return caller;
  const { db, userId } = caller;

  const { data: row, error } = await db.from("imports").select("id, website_id, domain, status").eq("id", id).maybeSingle();
  if (error) return { ok: false, status: 500, error: "bad_request" };
  if (!row) return { ok: false, status: 404, error: "not_found" };
  const { data: site, error: siteError } = await db
    .from("websites")
    .select("id")
    .eq("id", row.website_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (siteError) return { ok: false, status: 500, error: "bad_request" };
  if (!site) return { ok: false, status: 404, error: "not_found" };
  if (await isDemoUser(db, userId)) return { ok: false, status: 403, error: "demo_account" };
  return { ok: true, db, userId, row: row as ImportRow };
}

/** A Google access token for the import, refreshed when it's about to expire. */
export const freshAccessToken = (db: Db, config: GoogleConfig, importId: string) =>
  accessToken(importStore(db), googleClient(config), importId, Date.now());

/** The HTTP answer for a Google error during a route call. */
export function googleFailure(error: unknown): { status: number; error: string } {
  if (error instanceof GoogleApiError) {
    if (error.kind === "revoked") return { status: 409, error: "google_revoked" };
    if (error.kind === "denied") return { status: 403, error: "google_denied" };
    return { status: 503, error: "google_busy" };
  }
  console.error("Import route failed:", error instanceof Error ? error.message : "unknown");
  return { status: 500, error: "bad_request" };
}
