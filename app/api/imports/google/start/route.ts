// Begin connecting Google for an import. `POST /api/imports/google/start`
// `{domain}` with the owner's Supabase access token as a bearer. Creates the
// import (connecting), keeps a one-time state in an httpOnly cookie and its hash
// on the row, and returns Google's consent URL for the browser to open.

import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { MAX_IMPORTS_PER_SITE } from "@/lib/ga-import";
import { consentUrl, googleConfig } from "@/lib/google-analytics";
import { STATE_COOKIE } from "@/lib/import-auth";
import { isDemoUser, readJson } from "@/lib/report-auth";
import { requireSiteOwner } from "@/lib/webhook-auth";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const config = googleConfig();
  if (!config) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const body = await readJson(request);
  if (!body || typeof body.domain !== "string" || !body.domain) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const auth = await requireSiteOwner(request, body.domain);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { db, userId, websiteId, domain } = auth;
  if (await isDemoUser(db, userId)) return NextResponse.json({ error: "demo_account" }, { status: 403 });

  // A connection the owner abandoned earlier doesn't block a new one.
  await db.from("imports").delete().eq("website_id", websiteId).eq("status", "connecting");
  const { data: existing, error: listError } = await db.from("imports").select("status").eq("website_id", websiteId);
  if (listError) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  if ((existing ?? []).some((row) => row.status === "queued" || row.status === "running")) {
    return NextResponse.json({ error: "import_running" }, { status: 409 });
  }
  if ((existing ?? []).length >= MAX_IMPORTS_PER_SITE) return NextResponse.json({ error: "import_limit" }, { status: 409 });

  const state = randomBytes(32).toString("base64url");
  const { data: row, error } = await db
    .from("imports")
    .insert({ website_id: websiteId, domain, oauth_state_hash: createHash("sha256").update(state).digest("hex") })
    .select("id")
    .single();
  if (error) return NextResponse.json({ error: error.code === "23505" ? "import_running" : "bad_request" }, { status: error.code === "23505" ? 409 : 500 });

  const origin = request.nextUrl.origin;
  const response = NextResponse.json({ url: consentUrl(config, origin, state) });
  response.cookies.set(STATE_COOKIE, `${row.id}.${state}`, {
    httpOnly: true,
    secure: origin.startsWith("https://"),
    sameSite: "lax", // sent on Google's top-level redirect back to us
    path: "/api/imports/google",
    maxAge: 15 * 60,
  });
  return response;
}
