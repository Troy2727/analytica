// Queue the import of one GA4 property. `POST /api/imports/{id}/start`
// `{property_id}` with the owner's bearer token. The range runs from the
// property's creation to the day before this site's first native page view.

import { NextResponse, type NextRequest } from "next/server";
import { FIRST_CURSOR, importRange, stepsFor } from "@/lib/ga-import";
import { getProperty, googleConfig } from "@/lib/google-analytics";
import { freshAccessToken, googleFailure, requireImportOwner } from "@/lib/import-auth";
import { readJson } from "@/lib/report-auth";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const config = googleConfig();
  if (!config) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const body = await readJson(request);
  const propertyId = typeof body?.property_id === "string" ? body.property_id : "";
  if (!/^\d{1,20}$/.test(propertyId)) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const auth = await requireImportOwner(request, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { db, row } = auth;
  if (row.status !== "connecting") return NextResponse.json({ error: "not_found" }, { status: 404 });

  let property: { name: string; createTime: string };
  try {
    // Read with the owner's own token: Google only answers for properties they can see.
    property = await getProperty(await freshAccessToken(db, config, id), propertyId);
  } catch (error) {
    const { status, error: code } = googleFailure(error);
    return NextResponse.json({ error: code }, { status });
  }

  const { data: first, error: firstError } = await db
    .from("page_views")
    .select("created_at")
    .eq("domain", row.domain)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (firstError) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  const range = importRange(property.createTime, first?.created_at ?? null, Date.now());
  if (!range) return NextResponse.json({ error: "nothing_to_import" }, { status: 409 });

  const { error } = await db
    .from("imports")
    .update({
      status: "queued",
      property_id: propertyId,
      property_name: property.name,
      range_start: range.start,
      range_end: range.end,
      steps: stepsFor(range.start, range.end),
      step: 0,
      cursor: FIRST_CURSOR,
      last_progress_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "connecting");
  if (error) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  return NextResponse.json({ range_start: range.start, range_end: range.end });
}
