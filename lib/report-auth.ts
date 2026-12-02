// Server-only: request parsing and ownership checks for the /api/reports routes.
// Same rules as the webhook routes: bearer token, 404 for anything not yours.

import type { NextRequest } from "next/server";
import { resolveCaller, type AuthFailure } from "@/lib/webhook-auth";
import { isValidZone, type Frequency } from "@/lib/report-schedule";
import { validateRecipients } from "@/lib/report-recipients";
import type { ReportRow } from "@/lib/report-runner";
import type { supabaseAdmin } from "@/lib/supabase";

type Db = ReturnType<typeof supabaseAdmin>;

export const DEMO_EMAIL = "demo@example.com";
const MAX_BODY_BYTES = 8_192;

export interface ReportInput {
  frequency: Frequency;
  send_hour: number;
  weekday: number | null;
  month_day: number | null;
  timezone: string;
  skip_if_empty: boolean;
  include_owner: boolean;
  recipients: string[];
}

export async function readJson(request: NextRequest): Promise<Record<string, unknown> | null> {
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(raw);
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

const int = (v: unknown, min: number, max: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : null);

export type InputCheck = { ok: true; value: ReportInput } | { ok: false; error: string };

export function validateReportInput(body: Record<string, unknown>): InputCheck {
  const frequency = body.frequency;
  if (frequency !== "daily" && frequency !== "weekly" && frequency !== "monthly") return { ok: false, error: "bad_request" };
  const send_hour = int(body.send_hour, 0, 23);
  if (send_hour === null) return { ok: false, error: "bad_request" };
  const weekday = frequency === "weekly" ? int(body.weekday, 1, 7) : null;
  const month_day = frequency === "monthly" ? int(body.month_day, 1, 31) : null;
  if ((frequency === "weekly" && weekday === null) || (frequency === "monthly" && month_day === null)) return { ok: false, error: "bad_request" };
  if (typeof body.timezone !== "string" || !isValidZone(body.timezone)) return { ok: false, error: "invalid_timezone" };
  const list = Array.isArray(body.recipients) ? body.recipients : [];
  if (!list.every((x) => typeof x === "string")) return { ok: false, error: "bad_request" };
  const recipients = validateRecipients(list as string[]);
  if (!recipients.ok) return { ok: false, error: recipients.error.startsWith("Up to") ? "recipient_limit" : "invalid_email" };
  const include_owner = body.include_owner !== false;
  if (!include_owner && !recipients.emails.length) return { ok: false, error: "no_recipients" };
  return {
    ok: true,
    value: { frequency, send_hour, weekday, month_day, timezone: body.timezone, skip_if_empty: body.skip_if_empty === true, include_owner, recipients: recipients.emails },
  };
}

export async function isDemoUser(db: Db, userId: string): Promise<boolean> {
  const { data } = await db.from("users").select("email").eq("id", userId).maybeSingle();
  return (data?.email as string | undefined)?.toLowerCase() === DEMO_EMAIL;
}

export type ReportAuth = { ok: true; db: Db; userId: string; report: ReportRow; domain: string };

/** The caller must own the report's website. The token is checked first, so strangers can't probe ids. */
export async function requireReportOwner(request: NextRequest, reportId: string): Promise<ReportAuth | AuthFailure> {
  const caller = await resolveCaller(request);
  if (!caller.ok) return caller;
  const { db, userId } = caller;
  if (!/^[0-9a-f-]{36}$/i.test(reportId)) return { ok: false, status: 404, error: "not_found" };
  const { data, error } = await db.from("scheduled_reports").select("*, websites!inner(name, user_id)").eq("id", reportId).maybeSingle();
  if (error) return { ok: false, status: 500, error: "bad_request" };
  const site = (data as { websites?: { name: string; user_id: string } } | null)?.websites;
  if (!data || !site || site.user_id !== userId) return { ok: false, status: 404, error: "not_found" };
  return { ok: true, db, userId, report: data as ReportRow, domain: site.name };
}
