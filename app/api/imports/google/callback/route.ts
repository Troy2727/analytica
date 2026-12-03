// Google sends the owner back here after the consent screen. The state in the
// query must match both the httpOnly cookie set by /start and the hash on the
// import row; then the code is swapped for tokens (kept server-side only) and
// the owner returns to Settings to pick a property.

import { createHash, timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { exchangeCode, googleConfig } from "@/lib/google-analytics";
import { STATE_COOKIE } from "@/lib/import-auth";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const MAX_AGE_MS = 15 * 60 * 1000;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function expired() {
  const response = new NextResponse("This link has expired. Go back to Analytica and connect Google again.", {
    status: 400,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
  response.cookies.delete({ name: STATE_COOKIE, path: "/api/imports/google" });
  return response;
}

export async function GET(request: NextRequest) {
  const config = googleConfig();
  const params = request.nextUrl.searchParams;
  const state = params.get("state") ?? "";
  const [id, cookieState] = (request.cookies.get(STATE_COOKIE)?.value ?? "").split(".");
  if (!config || !id || !cookieState || !state || !same(state, cookieState) || !/^[0-9a-f-]{36}$/i.test(id)) return expired();

  const db = supabaseAdmin();
  const { data: row } = await db.from("imports").select("id, domain, status, oauth_state_hash, created_at").eq("id", id).maybeSingle();
  if (
    !row ||
    row.status !== "connecting" ||
    !row.oauth_state_hash ||
    !same(row.oauth_state_hash, sha256(state)) ||
    Date.now() - Date.parse(row.created_at) > MAX_AGE_MS
  ) {
    return expired();
  }

  const back = (result: string) => {
    const response = NextResponse.redirect(new URL(`/site/${encodeURIComponent(row.domain)}?import=${result}`, request.nextUrl.origin));
    response.cookies.delete({ name: STATE_COOKIE, path: "/api/imports/google" });
    return response;
  };

  const code = params.get("code");
  if (!code) {
    await db.from("imports").delete().eq("id", id); // "access_denied" or any other refusal
    return back("denied");
  }
  try {
    const tokens = await exchangeCode(config, request.nextUrl.origin, code);
    const { error } = await db
      .from("import_tokens")
      .insert({ import_id: id, refresh_token: tokens.refreshToken, access_token: tokens.accessToken, expires_at: new Date(tokens.expiresAt).toISOString() });
    if (error) throw new Error(error.message);
    await db.from("imports").update({ oauth_state_hash: null }).eq("id", id);
    return back(id);
  } catch (error) {
    console.error("Google connection failed:", error instanceof Error ? error.message : "unknown");
    await db.from("imports").delete().eq("id", id);
    return back("failed");
  }
}
