// Create a webhook endpoint. `POST /api/webhooks` with the owner's Supabase
// access token as a bearer. Writes go through this route rather than straight
// to the table because URL safety has to be enforced server side, so the table
// has no insert policy at all.

import { NextResponse, type NextRequest } from "next/server";
import { generateSecret, isSigningConfigured, NotConfiguredError, secretHint } from "@/lib/webhook-crypto";
import { requireSiteOwner } from "@/lib/webhook-auth";
import { createSecret } from "@/lib/webhook-dispatch";
import { MAX_ENDPOINTS, validateEndpointInput } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8_192;

export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "bad_request" }, { status: 413 });
  }
  let body: { domain?: string; name?: string; url?: string; event_types?: string[] };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  if (typeof body.domain !== "string" || !body.domain) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const auth = await requireSiteOwner(request, body.domain);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { db, domain, websiteId } = auth;

  const checked = validateEndpointInput(body);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
  const { name, url, event_types } = checked.value;

  // The limit is per owner, not per domain, so one owner cannot use up another
  // owner's allowance on a domain they both hold.
  const { count, error: countError } = await db
    .from("webhook_endpoints")
    .select("id", { count: "exact", head: true })
    .eq("website_id", websiteId);
  if (countError) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  if ((count ?? 0) >= MAX_ENDPOINTS) return NextResponse.json({ error: "endpoint_limit" }, { status: 409 });

  // Checked before anything is written: an endpoint row with no secret could never sign.
  if (!isSigningConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 500 });
  const secret = generateSecret();

  const { data: endpoint, error } = await db
    .from("webhook_endpoints")
    .insert({ website_id: websiteId, domain, name, url, event_types, secret_hint: secretHint(secret) })
    .select("*")
    .single();
  if (error) {
    // 23505: the per-site unique index on url or on lower(name).
    if (error.code === "23505") {
      return NextResponse.json({ error: error.message.includes("url") ? "duplicate_url" : "invalid_name" }, { status: 409 });
    }
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  try {
    await createSecret(db, endpoint.id as string, secret);
  } catch (error) {
    // Don't leave an endpoint that can't sign: take it back out.
    await db.from("webhook_endpoints").delete().eq("id", endpoint.id as string);
    if (error instanceof NotConfiguredError) return NextResponse.json({ error: "not_configured" }, { status: 500 });
    throw error;
  }

  // The only response that ever carries the secret.
  return NextResponse.json({ endpoint, secret }, { status: 201 });
}
