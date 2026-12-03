// Markers API: `POST /api/markers` with `Authorization: Bearer <API key>`, e.g.
// from a CI step after each deploy. Adds a marker to the site's traffic chart.

import { NextRequest, NextResponse } from "next/server";
import { CORS_HEADERS } from "@/lib/cors";
import { MAX_PER_HOUR, parseMarker } from "@/lib/markers";
import { isMissingTable, supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// The public demo site: anyone can sign in to it, so its API key isn't a secret.
const DEMO_DOMAIN = "analytica-phi.vercel.app";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: CORS_HEADERS });

export function OPTIONS() {
  return new Response(null, { headers: CORS_HEADERS });
}

export async function POST(request: NextRequest) {
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return reply({ error: "Unauthorized - Invalid API" }, 401);

  let body: { domain?: unknown; label?: unknown; kind?: unknown; at?: unknown; link?: unknown };
  try {
    body = await request.json();
  } catch {
    return reply({ error: "Body must be JSON." }, 400);
  }
  if (typeof body !== "object" || body === null) return reply({ error: "Body must be a JSON object." }, 400);
  const domain = typeof body.domain === "string" ? body.domain.trim() : "";
  if (!domain) return reply({ error: "domain is required." }, 400);
  const parsed = parseMarker(body, Date.now());
  if (!parsed.ok) return reply({ error: parsed.error }, 400);

  try {
    // API-key requests have no user session: the admin client is used and
    // ownership is checked here instead of by RLS.
    const db = supabaseAdmin();
    const { data: owner } = await db.from("users").select("id").eq("api", auth.slice("Bearer ".length)).maybeSingle();
    if (!owner) return reply({ error: "Unauthorized - Invalid API" }, 403);

    const { data: site } = await db.from("websites").select("id").eq("name", domain).eq("user_id", owner.id).maybeSingle();
    if (!site || domain === DEMO_DOMAIN) return reply({ error: "Forbidden - Domain not registered to this API key" }, 403);

    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count, error: countError } = await db
      .from("markers")
      .select("id", { count: "exact", head: true })
      .eq("domain", domain)
      .gte("created_at", hourAgo);
    if (countError) {
      if (isMissingTable(countError)) return reply({ error: "Markers are not set up yet." }, 503);
      throw new Error(countError.message);
    }
    if ((count ?? 0) >= MAX_PER_HOUR) {
      return reply({ error: `At most ${MAX_PER_HOUR} markers per site per hour.` }, 429);
    }

    const { data: marker, error } = await db
      .from("markers")
      .insert({ domain, ...parsed.value, source: "api" })
      .select("id, at")
      .single();
    if (error) throw new Error(error.message);
    return reply(marker, 201);
  } catch (error) {
    console.error("Adding a marker failed:", error instanceof Error ? error.message : "unknown");
    return reply({ error: "Failed to add the marker" }, 500);
  }
}
