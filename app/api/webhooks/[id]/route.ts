// Update one webhook endpoint: `PATCH /api/webhooks/<id>`. Changing the URL
// re-validates it and clears the failure count, because the old count was about
// a different address. Turning an endpoint off or pointing it somewhere else
// cancels whatever was still queued for it.

import { NextResponse, type NextRequest } from "next/server";
import { requireEndpointOwner } from "@/lib/webhook-auth";
import { cancelPending } from "@/lib/webhook-dispatch";
import { validateUrl } from "@/lib/webhooks";
import { AVAILABLE_EVENT_TYPES } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8_192;

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "bad_request" }, { status: 413 });
  }
  let body: { name?: string; url?: string; event_types?: string[]; enabled?: boolean };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const auth = await requireEndpointOwner(request, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { db } = auth;

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  let urlChanged = false;
  let turnedOff = false;

  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 1 || name.length > 60) return NextResponse.json({ error: "invalid_name" }, { status: 400 });
    update.name = name;
  }

  if (body.url !== undefined) {
    const checked = validateUrl(typeof body.url === "string" ? body.url.trim() : "");
    if (!checked.ok) return NextResponse.json({ error: "invalid_url" }, { status: 400 });
    update.url = checked.url;
    // A new address deserves a clean slate; the old failures were someone else's.
    update.consecutive_failures = 0;
    urlChanged = true;
  }

  if (body.event_types !== undefined) {
    const types = Array.isArray(body.event_types) ? [...new Set(body.event_types)] : [];
    const known = AVAILABLE_EVENT_TYPES as readonly string[];
    if (!types.length || types.length > known.length || types.some((t) => !known.includes(t))) {
      return NextResponse.json({ error: "invalid_events" }, { status: 400 });
    }
    update.event_types = types;
  }

  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "bad_request" }, { status: 400 });
    if (body.enabled) {
      // Re-check the stored URL: rules may have tightened since it was saved.
      const { data: current } = await db.from("webhook_endpoints").select("url").eq("id", id).maybeSingle();
      const target = (update.url as string | undefined) ?? (current?.url as string | undefined) ?? "";
      if (!validateUrl(target).ok) return NextResponse.json({ error: "invalid_url" }, { status: 400 });
      update.enabled = true;
      update.disabled_reason = null;
      update.disabled_at = null;
      update.consecutive_failures = 0;
    } else {
      update.enabled = false;
      update.disabled_reason = "manual";
      update.disabled_at = new Date().toISOString();
      turnedOff = true;
    }
  }

  const { data: endpoint, error } = await db.from("webhook_endpoints").update(update).eq("id", id).select("*").single();
  if (error) {
    if (error.code === "23505") {
      return NextResponse.json({ error: error.message.includes("url") ? "duplicate_url" : "invalid_name" }, { status: 409 });
    }
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  // Record the change first, then clear the queue it invalidated.
  if (turnedOff) await cancelPending(db, id, "endpoint_disabled");
  else if (urlChanged) await cancelPending(db, id, "endpoint_changed");

  return NextResponse.json({ endpoint });
}
