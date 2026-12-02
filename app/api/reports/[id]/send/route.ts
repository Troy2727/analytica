// "Send now": one manual run covering the period the next scheduled send would.
// Doesn't move the schedule. At most one per report per minute.

import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { isDemoUser, requireReportOwner } from "@/lib/report-auth";
import { isDryRun, isEmailConfigured } from "@/lib/report-delivery";
import { claim, executeRun, scheduleOf } from "@/lib/report-runner";
import { reportWindow } from "@/lib/report-schedule";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireReportOwner(request, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { db, userId, report } = auth;
  if (await isDemoUser(db, userId)) return NextResponse.json({ error: "demo_account" }, { status: 403 });
  if (!isDryRun() && !isEmailConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 500 });

  const { count } = await db
    .from("scheduled_report_runs")
    .select("id", { count: "exact", head: true })
    .eq("report_id", id)
    .eq("trigger", "manual")
    .gte("created_at", new Date(Date.now() - 60_000).toISOString());
  if ((count ?? 0) > 0) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const w = reportWindow(scheduleOf(report), Date.now());
  const runId = await claim(db, id, `manual:${randomUUID()}`, "manual", null, w.from, w.to, null);
  if (!runId) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  const status = await executeRun(db, runId);
  const { data: run } = await db.from("scheduled_report_runs").select("status, skip_reason, error, recipient_count, delivered_count, trigger, created_at, stats").eq("id", runId).single();
  return NextResponse.json({ status, run });
}
