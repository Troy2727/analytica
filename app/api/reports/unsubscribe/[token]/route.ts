// One-click unsubscribe (RFC 8058): mail clients POST here from the
// List-Unsubscribe header. The confirm button on /reports/unsubscribe/<token>
// posts here too. GET never changes anything: link scanners prefetch URLs.

import { NextResponse, type NextRequest } from "next/server";
import { unsubscribe } from "@/lib/report-unsubscribe";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const { token } = await params;
  return NextResponse.redirect(new URL(`/reports/unsubscribe/${encodeURIComponent(token)}`, request.url), 303);
}

export async function POST(request: NextRequest, { params }: Params) {
  const { token } = await params;
  const body = await request.text().catch(() => "");
  let found: boolean;
  try {
    found = await unsubscribe(supabaseAdmin(), token);
  } catch (error) {
    console.error("Unsubscribe failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "bad_request" }, { status: 500 });
  }
  // A mail client's one-click POST wants a plain success; a browser form gets the page back.
  if (body.includes("List-Unsubscribe=One-Click")) return NextResponse.json({ ok: found }, { status: found ? 200 : 404 });
  return NextResponse.redirect(new URL(`/reports/unsubscribe/${encodeURIComponent(token)}?done=1`, request.url), 303);
}
