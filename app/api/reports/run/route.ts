// Scheduled email reports: `POST /api/reports/run` with
// `Authorization: Bearer <CRON_SECRET>`, called every 5 minutes by pg_cron
// (migration 020). Claims due runs and sends them; see lib/report-runner.ts.

import { NextResponse, type NextRequest } from "next/server";
import { runDueReports } from "@/lib/report-runner";
import { supabaseAdmin } from "@/lib/supabase";
import { authorizedCron } from "@/lib/webhook-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** No run is started after this, leaving time for the one in progress to finish. */
const BUDGET_MS = 40_000;

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "not configured" }, { status: 500 });
  if (!authorizedCron(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const now = Date.now();
    return NextResponse.json(await runDueReports(supabaseAdmin(), now, now + BUDGET_MS));
  } catch (error) {
    console.error("Report run failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Report run failed" }, { status: 500 });
  }
}
