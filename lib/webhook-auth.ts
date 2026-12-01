// Server-only: who is allowed to call the webhook routes.
//
// These routes use the service-role client, which bypasses row-level security,
// so ownership has to be checked in code on every call. A caller who isn't the
// owner gets 404 rather than 403, so the routes never confirm that a domain or
// an endpoint exists.

import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

type Db = ReturnType<typeof supabaseAdmin>;

export type AuthFailure = { ok: false; status: 401 | 404 | 500; error: string };
export type OwnerAuth = { ok: true; db: Db; userId: string; domain: string };

function bearer(header: string | null): string | null {
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token || null;
}

/** Same constant-time check and missing-secret behaviour as /api/monitor. */
export function authorizedCron(header: string | null, secret: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Resolve the caller's Supabase session and confirm they own `domain`. The
 * token comes from an Authorization header rather than a cookie, so there is
 * no CSRF surface on these routes.
 */
export async function requireSiteOwner(request: NextRequest, domain: string): Promise<OwnerAuth | AuthFailure> {
  const token = bearer(request.headers.get("authorization"));
  if (!token) return { ok: false, status: 401, error: "unauthorized" };

  let db: Db;
  try {
    db = supabaseAdmin();
  } catch {
    return { ok: false, status: 500, error: "not_configured" };
  }

  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return { ok: false, status: 401, error: "unauthorized" };

  const { data: site, error: siteError } = await db
    .from("websites")
    .select("name")
    .eq("name", domain)
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (siteError) return { ok: false, status: 500, error: "bad_request" };
  if (!site) return { ok: false, status: 404, error: "not_found" };

  return { ok: true, db, userId: data.user.id, domain };
}

/**
 * The same check starting from an endpoint id: load the endpoint with the
 * service role, then prove the caller owns its domain.
 */
export async function requireEndpointOwner(
  request: NextRequest,
  endpointId: string
): Promise<(OwnerAuth & { endpointId: string }) | AuthFailure> {
  if (!/^[0-9a-f-]{36}$/i.test(endpointId)) return { ok: false, status: 404, error: "not_found" };

  const token = bearer(request.headers.get("authorization"));
  if (!token) return { ok: false, status: 401, error: "unauthorized" };

  let db: Db;
  try {
    db = supabaseAdmin();
  } catch {
    return { ok: false, status: 500, error: "not_configured" };
  }

  const { data: endpoint, error } = await db
    .from("webhook_endpoints")
    .select("domain")
    .eq("id", endpointId)
    .maybeSingle();
  if (error) return { ok: false, status: 500, error: "bad_request" };
  if (!endpoint) return { ok: false, status: 404, error: "not_found" };

  const owner = await requireSiteOwner(request, endpoint.domain as string);
  if (!owner.ok) return owner;
  return { ...owner, endpointId };
}
