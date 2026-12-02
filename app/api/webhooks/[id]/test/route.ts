// Send a test event now: `POST /api/webhooks/<id>/test`. Synchronous, so the
// owner sees the receiver's actual answer. It works on a disabled endpoint, so a
// fix can be proved before turning it back on, and it never touches the failure
// counter, because a test isn't live traffic.

import { NextResponse, type NextRequest } from "next/server";
import { isSigningConfigured } from "@/lib/webhook-crypto";
import { requireEndpointOwner } from "@/lib/webhook-auth";
import { sendTest } from "@/lib/webhook-dispatch";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Five tests per endpoint per minute, counted from the rows the tests leave behind. */
const TESTS_PER_MINUTE = 5;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireEndpointOwner(request, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { db } = auth;
  if (!isSigningConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 500 });

  const minuteAgo = new Date(Date.now() - 60_000).toISOString();
  const { count, error: countError } = await db
    .from("webhook_deliveries")
    .select("id", { count: "exact", head: true })
    .eq("endpoint_id", id)
    .eq("trigger_kind", "test")
    .gte("created_at", minuteAgo);
  if (countError) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  if ((count ?? 0) >= TESTS_PER_MINUTE) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const { data: endpoint, error } = await db
    .from("webhook_endpoints")
    .select("id, website_id, domain, name, url, enabled, consecutive_failures")
    .eq("id", id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  if (!endpoint) return NextResponse.json({ error: "not_found" }, { status: 404 });

  return NextResponse.json(await sendTest(db, endpoint));
}
