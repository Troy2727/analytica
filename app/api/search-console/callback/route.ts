// Google sends the owner back here after the consent screen. The state must
// match the httpOnly cookie and the hash on the link row; then the code is
// swapped for tokens (server-side only), the matching Search Console property
// is picked, and the owner returns to the Keywords tab.

import { createHash, timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { exchangeCode, googleConfig } from "@/lib/google-analytics";
import { listSites, matchSite, SC_STATE_COOKIE, scRedirectUri } from "@/lib/search-console";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const MAX_AGE_MS = 15 * 60 * 1000;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function expired() {
  const response = new NextResponse("This link has expired. Go back to Analytica and connect Search Console again.", {
    status: 400,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
  response.cookies.delete({ name: SC_STATE_COOKIE, path: "/api/search-console" });
  return response;
}

export async function GET(request: NextRequest) {
  const config = googleConfig();
  const params = request.nextUrl.searchParams;
  const state = params.get("state") ?? "";
  const [websiteId, cookieState] = (request.cookies.get(SC_STATE_COOKIE)?.value ?? "").split(".");
  if (!config || !websiteId || !cookieState || !state || !same(state, cookieState) || !/^[0-9a-f-]{36}$/i.test(websiteId)) return expired();

  const db = supabaseAdmin();
  const { data: row } = await db
    .from("search_console_links")
    .select("status, oauth_state_hash, created_at, websites!inner(name)")
    .eq("website_id", websiteId)
    .maybeSingle();
  if (!row || row.status !== "connecting" || !row.oauth_state_hash || !same(row.oauth_state_hash, sha256(state)) || Date.now() - Date.parse(row.created_at) > MAX_AGE_MS) {
    return expired();
  }
  const domain = (row.websites as unknown as { name: string }).name;

  const back = (result: string) => {
    const response = NextResponse.redirect(new URL(`/site/${encodeURIComponent(domain)}?tab=keywords&searchConsole=${result}`, request.nextUrl.origin));
    response.cookies.delete({ name: SC_STATE_COOKIE, path: "/api/search-console" });
    return response;
  };

  const code = params.get("code");
  if (!code) {
    await db.from("search_console_links").delete().eq("website_id", websiteId); // "access_denied" or any other refusal
    return back("denied");
  }
  try {
    const origin = request.nextUrl.origin;
    const tokens = await exchangeCode(config, origin, code, scRedirectUri(origin));
    const { error } = await db.from("search_console_tokens").insert({
      website_id: websiteId,
      refresh_token: tokens.refreshToken,
      access_token: tokens.accessToken,
      expires_at: new Date(tokens.expiresAt).toISOString(),
    });
    if (error) throw new Error(error.message);
    const siteUrl = matchSite(domain, await listSites(tokens.accessToken));
    await db
      .from("search_console_links")
      .update({ status: siteUrl ? "connected" : "no_site", site_url: siteUrl, oauth_state_hash: null })
      .eq("website_id", websiteId);
    return back(siteUrl ? "connected" : "no_site");
  } catch (error) {
    console.error("Search Console connection failed:", error instanceof Error ? error.message : "unknown");
    await db.from("search_console_links").delete().eq("website_id", websiteId);
    return back("failed");
  }
}
