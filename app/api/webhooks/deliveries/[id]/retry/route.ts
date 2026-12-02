// Resend one failed attempt by hand: `POST /api/webhooks/deliveries/<id>/retry`.
// It queues a new attempt rather than editing the failed one, so the log keeps
// the whole history. The owner asked for it, so it ignores the attempt cap, and
// it schedules no automatic retries of its own.

import { NextResponse, type NextRequest } from "next/server";
import { requireSiteOwner } from "@/lib/webhook-auth";
import { queueManualRetry } from "@/lib/webhook-dispatch";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const STATUS: Record<string, number> = { not_found: 404, rate_limited: 429, bad_request: 400 };

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // Find the row's owner with the service role first, then prove the caller is
  // that owner. Checking the domain alone is not enough: `websites.name` has no
  // unique constraint, so another account can hold a row with the same name and
  // would pass a domain check while owning none of these deliveries.
  let db: ReturnType<typeof supabaseAdmin>;
  try {
    db = supabaseAdmin();
  } catch {
    return NextResponse.json({ error: "not_configured" }, { status: 500 });
  }
  const { data: row, error } = await db
    .from("webhook_deliveries")
    .select("domain, website_id")
    .eq("id", id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const auth = await requireSiteOwner(request, row.domain as string);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  // Same 404 as an unknown id, so the route never confirms a delivery exists.
  if (row.website_id !== auth.websiteId) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const result = await queueManualRetry(auth.db, id, auth.websiteId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: STATUS[result.error] ?? 400 });
  return NextResponse.json({ delivery_id: result.id }, { status: 202 });
}
