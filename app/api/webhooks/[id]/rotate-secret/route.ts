// Rotate an endpoint's signing secret: `POST /api/webhooks/<id>/rotate-secret`.
// The old secret keeps signing for 24 hours, so during the overlap each request
// carries two signatures and a receiver can switch without dropping events.

import { NextResponse, type NextRequest } from "next/server";
import { isSigningConfigured } from "@/lib/webhook-crypto";
import { requireEndpointOwner } from "@/lib/webhook-auth";
import { rotateSecret } from "@/lib/webhook-dispatch";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireEndpointOwner(request, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!isSigningConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 500 });

  const secret = await rotateSecret(auth.db, id);
  // Shown once, like the create response; no other route returns it.
  return NextResponse.json({ secret });
}
