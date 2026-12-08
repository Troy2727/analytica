// Accept a teammate invite. POST { token } with the signed-in user's bearer token.
// The account's email must be the invited one; then the user becomes a viewer.

import { NextResponse, type NextRequest } from "next/server";
import { checkInvite, hashToken, isToken } from "@/lib/team";
import { resolveCaller } from "@/lib/webhook-auth";

export const dynamic = "force-dynamic";

const json = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  if (!isToken(body?.token)) return json({ error: "not_found" }, 404);

  const caller = await resolveCaller(request);
  if (!caller.ok) return json({ error: caller.error }, caller.status);
  const { db, userId } = caller;

  const { data: invite } = await db
    .from("website_invites")
    .select("id, website_id, email, expires_at, accepted_at, websites!inner(name, user_id)")
    .eq("token_hash", hashToken(body.token))
    .maybeSingle();
  if (!invite) return json({ error: "not_found" }, 404);
  const site = (invite as unknown as { websites: { name: string; user_id: string } }).websites;
  if (site.user_id === userId) return json({ error: "own_site", domain: site.name }, 409);

  const { data: user } = await db.from("users").select("email").eq("id", userId).maybeSingle();
  const check = checkInvite(invite, user?.email, Date.now());
  if (check !== "ok") return json({ error: check }, check === "wrong_account" ? 403 : 410);

  // Mark it used first, only if still unused, so one link can't add two accounts.
  const { data: claimed } = await db
    .from("website_invites")
    .update({ accepted_at: new Date().toISOString() })
    .eq("id", invite.id)
    .is("accepted_at", null)
    .select("id");
  if (!claimed?.length) return json({ error: "used" }, 410);

  const { error } = await db
    .from("website_members")
    .upsert({ website_id: invite.website_id, user_id: userId, email: invite.email, role: "viewer" }, { onConflict: "website_id,user_id", ignoreDuplicates: true });
  if (error) return json({ error: "bad_request" }, 500);
  return json({ domain: site.name });
}
