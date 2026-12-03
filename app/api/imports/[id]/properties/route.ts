// The GA4 properties the connected Google account can see, for the owner to pick
// one. `GET /api/imports/{id}/properties` with the owner's bearer token.

import { NextResponse, type NextRequest } from "next/server";
import { googleConfig, listProperties } from "@/lib/google-analytics";
import { freshAccessToken, googleFailure, requireImportOwner } from "@/lib/import-auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const config = googleConfig();
  if (!config) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const auth = await requireImportOwner(request, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (auth.row.status !== "connecting") return NextResponse.json({ error: "not_found" }, { status: 404 });

  try {
    const token = await freshAccessToken(auth.db, config, id);
    return NextResponse.json({ properties: await listProperties(token) });
  } catch (error) {
    const { status, error: code } = googleFailure(error);
    return NextResponse.json({ error: code }, { status });
  }
}
