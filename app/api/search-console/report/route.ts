// The Keywords tab's data. `GET /api/search-console/report?domain=&start=&end=&show=query|page`
// with the caller's Supabase access token. Owners and teammates may read it.
// Answers with the link's status, and for a connected site the totals and rows.

import { NextResponse, type NextRequest } from "next/server";
import { googleConfig } from "@/lib/google-analytics";
import { demoKeywords } from "@/lib/demo-keywords";
import { googleFailure } from "@/lib/import-auth";
import { isDemoUser } from "@/lib/report-auth";
import { isDay, scAccessToken, searchReport } from "@/lib/search-console";
import { resolveCaller } from "@/lib/webhook-auth";

export const dynamic = "force-dynamic";

const MAX_DAYS = 16 * 31; // Search Console keeps 16 months

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const domain = params.get("domain") ?? "";
  const start = params.get("start");
  const end = params.get("end");
  const show = params.get("show") === "page" ? "page" : "query";
  if (!domain || !isDay(start) || !isDay(end) || start > end || (Date.parse(end) - Date.parse(start)) / 86_400_000 > MAX_DAYS) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const caller = await resolveCaller(request);
  if (!caller.ok) return NextResponse.json({ error: caller.error }, { status: caller.status });
  const { db, userId } = caller;

  // The caller's own site, else one shared with them.
  const { data: own } = await db.from("websites").select("id").eq("name", domain).eq("user_id", userId).order("created_at").limit(1).maybeSingle();
  let websiteId = own?.id as string | undefined;
  if (!websiteId) {
    const { data: shared } = await db.from("website_members").select("website_id, websites!inner(name)").eq("user_id", userId).eq("websites.name", domain).limit(1).maybeSingle();
    websiteId = shared?.website_id as string | undefined;
  }
  if (!websiteId) return NextResponse.json({ error: "not_found" }, { status: 404 });
  // The public demo account can't connect Google, so it sees sample data instead.
  if (await isDemoUser(db, userId)) return NextResponse.json({ status: "ok", canConnect: false, sample: true, siteUrl: "", ...demoKeywords(domain, start, end, show) });
  const canConnect = !!own && !!googleConfig();

  const { data: link } = await db.from("search_console_links").select("status, site_url").eq("website_id", websiteId).maybeSingle();
  if (!link || link.status === "connecting") return NextResponse.json({ status: "not_connected", canConnect });
  if (link.status === "no_site" || !link.site_url) return NextResponse.json({ status: "no_site", canConnect });

  const config = googleConfig();
  if (!config) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  try {
    const token = await scAccessToken(db, config, websiteId);
    const report = await searchReport(token, link.site_url, start, end, show);
    return NextResponse.json({ status: "ok", canConnect, siteUrl: link.site_url, ...report });
  } catch (error) {
    const failure = googleFailure(error);
    if (failure.error === "google_revoked") return NextResponse.json({ status: "revoked", canConnect });
    return NextResponse.json({ error: failure.error }, { status: failure.status });
  }
}
