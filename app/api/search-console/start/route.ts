// Begin connecting Search Console. `POST /api/search-console/start` `{domain}`
// with the owner's Supabase access token as a bearer. Keeps a one-time state in
// an httpOnly cookie and its hash on the link row, and returns Google's consent
// URL for the browser to open. Same pattern as /api/imports/google/start.

import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { consentUrl, googleConfig } from "@/lib/google-analytics";
import { isDemoUser, readJson } from "@/lib/report-auth";
import { SC_SCOPE, SC_STATE_COOKIE, scRedirectUri } from "@/lib/search-console";
import { requireSiteOwner } from "@/lib/webhook-auth";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const config = googleConfig();
  if (!config) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const body = await readJson(request);
  if (!body || typeof body.domain !== "string" || !body.domain) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const auth = await requireSiteOwner(request, body.domain);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { db, userId, websiteId } = auth;
  if (await isDemoUser(db, userId)) return NextResponse.json({ error: "demo_account" }, { status: 403 });

  const state = randomBytes(32).toString("base64url");
  // Reconnecting replaces the old link and its tokens.
  await db.from("search_console_links").delete().eq("website_id", websiteId);
  const { error } = await db.from("search_console_links").insert({
    website_id: websiteId,
    status: "connecting",
    oauth_state_hash: createHash("sha256").update(state).digest("hex"),
    connected_by: userId,
  });
  if (error) return NextResponse.json({ error: "bad_request" }, { status: 500 });

  const origin = request.nextUrl.origin;
  const response = NextResponse.json({ url: consentUrl(config, origin, state, { scope: SC_SCOPE, redirect: scRedirectUri(origin) }) });
  response.cookies.set(SC_STATE_COOKIE, `${websiteId}.${state}`, {
    httpOnly: true,
    secure: origin.startsWith("https://"),
    sameSite: "lax", // sent on Google's top-level redirect back to us
    path: "/api/search-console",
    maxAge: 15 * 60,
  });
  return response;
}
