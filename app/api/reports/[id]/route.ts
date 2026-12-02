// Edit or delete one report. Editing the schedule recomputes next_run_at;
// recipients are replaced as a set, keeping the rows (and tokens, and
// unsubscribes) of addresses that stay.

import { NextResponse, type NextRequest } from "next/server";
import { readJson, requireReportOwner, validateReportInput } from "@/lib/report-auth";
import { scheduleOf } from "@/lib/report-runner";
import { nextRunAfter } from "@/lib/report-schedule";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const auth = await requireReportOwner(request, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { db, userId } = auth;
  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  // Just the on/off switch.
  if (Object.keys(body).length === 1 && typeof body.enabled === "boolean") {
    const patch: Record<string, unknown> = { enabled: body.enabled, updated_at: new Date().toISOString() };
    // Turning back on starts from the next slot, never a backlog.
    if (body.enabled) patch.next_run_at = new Date(nextRunAfter(scheduleOf(auth.report), Date.now())).toISOString();
    const { error } = await db.from("scheduled_reports").update(patch).eq("id", id);
    if (error) return NextResponse.json({ error: "bad_request" }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  const checked = validateReportInput(body);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
  const input = checked.value;
  const row = { frequency: input.frequency, send_hour: input.send_hour, weekday: input.weekday, month_day: input.month_day, timezone: input.timezone, skip_if_empty: input.skip_if_empty };
  const { error } = await db
    .from("scheduled_reports")
    .update({ ...row, next_run_at: new Date(nextRunAfter(scheduleOf(row), Date.now())).toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return NextResponse.json({ error: "bad_request" }, { status: 500 });

  const { data: current, error: listError } = await db.from("scheduled_report_recipients").select("id, kind, email").eq("report_id", id);
  if (listError) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  const rows = current ?? [];
  const drop = rows.filter((r) => (r.kind === "owner" ? !input.include_owner : !input.recipients.includes(r.email as string))).map((r) => r.id as string);
  const add = [
    ...(input.include_owner && !rows.some((r) => r.kind === "owner") ? [{ report_id: id, kind: "owner", user_id: userId }] : []),
    ...input.recipients.filter((e) => !rows.some((r) => r.email === e)).map((email) => ({ report_id: id, kind: "external", email })),
  ];
  if (drop.length) {
    const { error: dropError } = await db.from("scheduled_report_recipients").delete().in("id", drop);
    if (dropError) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  }
  if (add.length) {
    const { error: addError } = await db.from("scheduled_report_recipients").insert(add);
    if (addError) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const auth = await requireReportOwner(request, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { error } = await auth.db.from("scheduled_reports").delete().eq("id", id);
  if (error) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  return new NextResponse(null, { status: 204 });
}
