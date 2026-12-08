// Server-only: who is allowed to call the webhook routes.
//
// These routes use the service-role client, which bypasses row-level security,
// so ownership has to be checked in code on every call. A caller who isn't the
// owner gets 404 rather than 403, so the routes never confirm that a domain or
// an endpoint exists.

import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { needsCode } from "@/lib/two-step";

type Db = ReturnType<typeof supabaseAdmin>;

export type AuthFailure = { ok: false; status: 401 | 404 | 500; error: string };
/**
 * `websiteId` is the authorization key, not `domain`: `websites.name` has no
 * unique constraint, so a domain string can belong to several owners while a
 * website id belongs to exactly one.
 */
export type OwnerAuth = { ok: true; db: Db; userId: string; domain: string; websiteId: string };

function bearer(header: string | null): string | null {
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token || null;
}

/** The caller's user id from the bearer token, validated by Supabase. */
export async function resolveCaller(request: NextRequest): Promise<{ ok: true; db: Db; userId: string } | AuthFailure> {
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
  // Signed in with the password but not yet the authenticator code.
  if (needsCode(token, data.user.factors)) return { ok: false, status: 401, error: "code_required" };
  return { ok: true, db, userId: data.user.id };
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
  const caller = await resolveCaller(request);
  if (!caller.ok) return caller;
  const { db, userId } = caller;

  const { data: site, error: siteError } = await db
    .from("websites")
    .select("id")
    .eq("name", domain)
    .eq("user_id", userId)
    // Nothing stops one user holding two rows with the same name, so pick the
    // oldest rather than an arbitrary one: an unordered limit could resolve the
    // same owner and domain to a different website on each request.
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (siteError) return { ok: false, status: 500, error: "bad_request" };
  if (!site) return { ok: false, status: 404, error: "not_found" };

  return { ok: true, db, userId, domain, websiteId: site.id as string };
}

/**
 * The same check starting from an endpoint id: load the endpoint with the
 * service role, then prove the caller owns the website it belongs to. Checking
 * the website id rather than the domain matters, because another account can
 * hold a `websites` row with the same name.
 */
export async function requireEndpointOwner(
  request: NextRequest,
  endpointId: string
): Promise<(OwnerAuth & { endpointId: string }) | AuthFailure> {
  if (!/^[0-9a-f-]{36}$/i.test(endpointId)) return { ok: false, status: 404, error: "not_found" };

  const caller = await resolveCaller(request);
  if (!caller.ok) return caller;
  const { db, userId } = caller;

  const { data: endpoint, error } = await db
    .from("webhook_endpoints")
    .select("domain, website_id")
    .eq("id", endpointId)
    .maybeSingle();
  if (error) return { ok: false, status: 500, error: "bad_request" };
  if (!endpoint) return { ok: false, status: 404, error: "not_found" };

  const { data: site, error: siteError } = await db
    .from("websites")
    .select("id")
    .eq("id", endpoint.website_id as string)
    .eq("user_id", userId)
    .maybeSingle();
  if (siteError) return { ok: false, status: 500, error: "bad_request" };
  if (!site) return { ok: false, status: 404, error: "not_found" };

  return {
    ok: true,
    db,
    userId,
    domain: endpoint.domain as string,
    websiteId: endpoint.website_id as string,
    endpointId,
  };
}
