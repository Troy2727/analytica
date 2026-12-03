// Import worker: `POST /api/imports/run` with `Authorization: Bearer <CRON_SECRET>`,
// called every minute by pg_cron (migration 023). Advances queued and running
// imports for up to BUDGET_MS; see runImports in lib/ga-import.ts.

import { NextResponse, type NextRequest } from "next/server";
import { runImports } from "@/lib/ga-import";
import { googleClient, googleConfig } from "@/lib/google-analytics";
import { importStore } from "@/lib/import-store";
import { supabaseAdmin } from "@/lib/supabase";
import { authorizedCron } from "@/lib/webhook-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** No request is started after this, leaving time for the one in flight. */
const BUDGET_MS = 30_000;

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "not configured" }, { status: 500 });
  if (!authorizedCron(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const config = googleConfig();
  if (!config) return NextResponse.json({ steps: 0, finished: 0, failed: 0 });
  try {
    return NextResponse.json(await runImports(importStore(supabaseAdmin()), googleClient(config), Date.now() + BUDGET_MS));
  } catch (error) {
    console.error("Import run failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Import run failed" }, { status: 500 });
  }
}
