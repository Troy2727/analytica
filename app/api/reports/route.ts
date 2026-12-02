// Create a scheduled email report. `POST /api/reports` with the owner's Supabase
// access token as a bearer. The table has no insert policy: next_run_at and the
// recipient rules are enforced here.

import { NextResponse, type NextRequest } from "next/server";
import { isDemoUser, readJson, validateReportInput } from "@/lib/report-auth";
import { MAX_REPORTS_PER_SITE } from "@/lib/report-recipients";
import { scheduleOf } from "@/lib/report-runner";
import { nextRunAfter } from "@/lib/report-schedule";
import { requireSiteOwner } from "@/lib/webhook-auth";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = await readJson(request);
  if (!body || typeof body.domain !== "string" || !body.domain) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const auth = await requireSiteOwner(request, body.domain);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { db, userId, websiteId } = auth;
  if (await isDemoUser(db, userId)) return NextResponse.json({ error: "demo_account" }, { status: 403 });

  const checked = validateReportInput(body);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
  const input = checked.value;

  const { count, error: countError } = await db.from("scheduled_reports").select("id", { count: "exact", head: true }).eq("website_id", websiteId);
  if (countError) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  if ((count ?? 0) >= MAX_REPORTS_PER_SITE) return NextResponse.json({ error: "report_limit" }, { status: 409 });

  const row = { frequency: input.frequency, send_hour: input.send_hour, weekday: input.weekday, month_day: input.month_day, timezone: input.timezone, skip_if_empty: input.skip_if_empty };
  const { data: report, error } = await db
    .from("scheduled_reports")
    .insert({ website_id: websiteId, ...row, next_run_at: new Date(nextRunAfter(scheduleOf(row), Date.now())).toISOString() })
    .select("id")
    .single();
  if (error) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const recipients = [
    ...(input.include_owner ? [{ report_id: report.id, kind: "owner", user_id: userId }] : []),
    ...input.recipients.map((email) => ({ report_id: report.id, kind: "external", email })),
  ];
  const { error: recipientError } = await db.from("scheduled_report_recipients").insert(recipients);
  if (recipientError) {
    await db.from("scheduled_reports").delete().eq("id", report.id); // no report without recipients
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  return NextResponse.json({ id: report.id }, { status: 201 });
}
