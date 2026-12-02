// The email exactly as the next send would render it, for the preview frame.
// Unsubscribe links point nowhere real; nothing is sent or written.

import { NextResponse, type NextRequest } from "next/server";
import { requireReportOwner } from "@/lib/report-auth";
import { loadReportData } from "@/lib/report-data";
import { renderReportEmail } from "@/lib/report-email";
import { reportLinks, scheduleOf } from "@/lib/report-runner";
import { reportWindow } from "@/lib/report-schedule";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireReportOwner(request, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { db, report, domain } = auth;
  const data = await loadReportData(db, domain, report.frequency, report.timezone, reportWindow(scheduleOf(report), Date.now()));
  const links = reportLinks(domain, "0".repeat(64));
  const email = renderReportEmail(data, links);
  return NextResponse.json({ subject: email.subject, html: email.html });
}
