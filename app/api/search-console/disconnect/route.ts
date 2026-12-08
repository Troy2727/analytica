// Stop reading Search Console for a site. `POST /api/search-console/disconnect`
// `{domain}` with the owner's Supabase access token. Deletes the link and,
// through the foreign key, its Google tokens.

import { NextResponse, type NextRequest } from "next/server";
import { readJson } from "@/lib/report-auth";
import { requireSiteOwner } from "@/lib/webhook-auth";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = await readJson(request);
  if (!body || typeof body.domain !== "string" || !body.domain) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const auth = await requireSiteOwner(request, body.domain);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { error } = await auth.db.from("search_console_links").delete().eq("website_id", auth.websiteId);
  if (error) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
