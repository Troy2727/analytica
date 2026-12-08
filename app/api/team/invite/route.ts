// Teammate invites. POST (owner, bearer token): invite an email address to view a
// site; the invite link is emailed and also returned once so the owner can copy
// it. GET ?token=: which site an invite is for, for the /invite page.

import { NextResponse, type NextRequest } from "next/server";
import { sendEmail } from "@/lib/email";
import { DEMO_DOMAIN } from "@/lib/health-targets";
import { appUrl } from "@/lib/report-runner";
import { supabaseAdmin } from "@/lib/supabase";
import { hashToken, inviteEmail, inviteExpiry, isToken, MAX_TEAM, maskEmail, newToken, normalizeEmail } from "@/lib/team";
import { requireSiteOwner } from "@/lib/webhook-auth";

export const dynamic = "force-dynamic";

const json = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { domain?: unknown; email?: unknown } | null;
  if (typeof body?.domain !== "string" || !body.domain) return json({ error: "bad_request" }, 400);
  const email = normalizeEmail(body.email);
  if (!email) return json({ error: "invalid_email" }, 400);

  const auth = await requireSiteOwner(request, body.domain);
  if (!auth.ok) return json({ error: auth.error }, auth.status);
  const { db, userId, domain, websiteId } = auth;
  if (domain === DEMO_DOMAIN) return json({ error: "demo_site" }, 403);

  const { data: owner } = await db.from("users").select("email").eq("id", userId).maybeSingle();
  if (owner?.email?.toLowerCase() === email) return json({ error: "own_email" }, 400);

  const [members, invites] = await Promise.all([
    db.from("website_members").select("email").eq("website_id", websiteId),
    db.from("website_invites").select("email").eq("website_id", websiteId).is("accepted_at", null).gt("expires_at", new Date().toISOString()),
  ]);
  if (members.error || invites.error) return json({ error: "bad_request" }, 500);
  if (members.data.some((m) => m.email.toLowerCase() === email)) return json({ error: "already_member" }, 409);
  const others = invites.data.filter((i) => i.email !== email).length;
  if (members.data.length + others >= MAX_TEAM) return json({ error: "team_full" }, 409);

  // A new invite to the same address replaces the old one (its link stops working).
  await db.from("website_invites").delete().eq("website_id", websiteId).eq("email", email).is("accepted_at", null);
  const token = newToken();
  const { data: invite, error } = await db
    .from("website_invites")
    .insert({ website_id: websiteId, email, token_hash: hashToken(token), invited_by: userId, expires_at: inviteExpiry(Date.now()) })
    .select("id, email, created_at, expires_at")
    .single();
  if (error || !invite) return json({ error: "bad_request" }, 500);

  const link = `${appUrl()}/invite/${token}`;
  const outcome = await sendEmail({ to: email, ...inviteEmail({ owner: owner?.email ?? "Someone", domain, link }), idempotencyKey: `invite:${invite.id}` });
  return json({ invite, link, emailed: outcome === "sent" || outcome === "dry_run" });
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token");
  if (!isToken(token)) return json({ error: "not_found" }, 404);
  const db = supabaseAdmin();
  const { data } = await db
    .from("website_invites")
    .select("email, expires_at, accepted_at, websites!inner(name)")
    .eq("token_hash", hashToken(token))
    .maybeSingle();
  if (!data) return json({ error: "not_found" }, 404);
  const site = (data as unknown as { websites: { name: string } }).websites;
  return json({
    domain: site.name,
    email: maskEmail(data.email),
    expired: Date.parse(data.expires_at) <= Date.now(),
    used: Boolean(data.accepted_at),
  });
}
