// What the Import history panel may offer: whether Google is set up on this
// server and whether the caller is the demo account (which can't import).
// `GET /api/imports/config` with the owner's bearer token.

import { NextResponse, type NextRequest } from "next/server";
import { googleConfig } from "@/lib/google-analytics";
import { isDemoUser } from "@/lib/report-auth";
import { resolveCaller } from "@/lib/webhook-auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const caller = await resolveCaller(request);
  if (!caller.ok) return NextResponse.json({ error: caller.error }, { status: caller.status });
  return NextResponse.json({ configured: googleConfig() !== null, demo: await isDemoUser(caller.db, caller.userId) });
}
