// Server-only: claims due report runs and carries each one through
// render -> delivery. Called every 5 minutes by /api/reports/run, and directly
// by "Send now".
//
// Retry rule: a run that fails while rendering (nothing sent yet) is retried
// with backoff; a run that reached delivery is never retried, because some
// messages may already have gone out. The stage is written before sending.

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isEmptyReport, loadReportData } from "@/lib/report-data";
import { deliver, NotConfiguredError, isDryRun, type OutgoingMessage } from "@/lib/report-delivery";
import { renderReportEmail } from "@/lib/report-email";
import { maxAttempts, retryDelaySeconds, scrubError } from "@/lib/report-recipients";
import { nextRunAfter, reportWindow, runKeyFor, type Frequency, type Schedule } from "@/lib/report-schedule";

const MINUTE = 60_000;
/** A slot found more than this late (an outage) is logged as missed, not sent. */
const MISSED_WINDOW_MS = 6 * 60 * MINUTE;
/** A run still "working" after this long was cut off mid-way. */
const STUCK_MS = 10 * MINUTE;
const DUE_LIMIT = 50;

export interface ReportRow {
  id: string;
  website_id: string;
  frequency: Frequency;
  send_hour: number;
  weekday: number | null;
  month_day: number | null;
  timezone: string;
  skip_if_empty: boolean;
  enabled: boolean;
  next_run_at: string;
}

export const scheduleOf = (r: Pick<ReportRow, "frequency" | "send_hour" | "weekday" | "month_day" | "timezone">): Schedule => ({
  frequency: r.frequency,
  hour: r.send_hour,
  weekday: r.weekday,
  monthDay: r.month_day,
  timezone: r.timezone,
});

export const emailHash = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

export function appUrl(): string {
  return (process.env.APP_URL || "https://analytica-phi.vercel.app").replace(/\/+$/, "");
}

export function reportLinks(domain: string, token: string) {
  const base = appUrl();
  return {
    dashboard: `${base}/site/${encodeURIComponent(domain)}`,
    manage: `${base}/site/${encodeURIComponent(domain)}`,
    unsubscribe: `${base}/reports/unsubscribe/${token}`,
    oneClick: `${base}/api/reports/unsubscribe/${token}`,
  };
}

const iso = (ms: number) => new Date(ms).toISOString();

/** Reap stuck runs, claim due slots and retries, and carry each through. */
export async function runDueReports(db: SupabaseClient, now: number, deadline: number) {
  const reaped = await reapStuck(db, now);
  const claimed: string[] = [];
  let missed = 0;

  const { data: due, error } = await db
    .from("scheduled_reports")
    .select("*")
    .eq("enabled", true)
    .lte("next_run_at", iso(now))
    .order("next_run_at", { ascending: true })
    .limit(DUE_LIMIT);
  if (error) throw error;

  for (const report of (due ?? []) as ReportRow[]) {
    const s = scheduleOf(report);
    const slot = Date.parse(report.next_run_at);
    const w = reportWindow(s, slot);
    const runId = await claim(db, report.id, runKeyFor(s, slot), "schedule", slot, w.from, w.to, nextRunAfter(s, Math.max(now, slot)));
    if (!runId) continue;
    if (now - slot > MISSED_WINDOW_MS) {
      await finish(db, runId, { status: "skipped", skip_reason: "missed_window" });
      missed++;
    } else claimed.push(runId);
  }

  const { data: retries, error: retryError } = await db
    .from("scheduled_report_runs")
    .select("id")
    .eq("status", "retrying")
    .lte("next_attempt_at", iso(now))
    .limit(DUE_LIMIT);
  if (retryError) throw retryError;
  for (const { id } of retries ?? []) {
    const { data: attempt, error: claimError } = await db.rpc("claim_report_retry", { p_run_id: id });
    if (claimError) throw claimError;
    if (attempt !== null) claimed.push(id as string);
  }

  const outcomes: Record<string, number> = {};
  for (const id of claimed) {
    if (Date.now() > deadline) break; // left "working"; the reaper retries it
    const status = await executeRun(db, id);
    outcomes[status] = (outcomes[status] ?? 0) + 1;
  }
  return { reaped, missed, claimed: claimed.length, outcomes };
}

export async function claim(
  db: SupabaseClient,
  reportId: string,
  runKey: string,
  trigger: "schedule" | "manual",
  scheduledFor: number | null,
  from: number,
  to: number,
  nextRunAt: number | null
): Promise<string | null> {
  const { data, error } = await db.rpc("start_report_run", {
    p_report_id: reportId,
    p_run_key: runKey,
    p_trigger: trigger,
    p_scheduled_for: scheduledFor === null ? null : iso(scheduledFor),
    p_period_start: iso(from),
    p_period_end: iso(to),
    p_next_run_at: nextRunAt === null ? null : iso(nextRunAt),
    p_max_attempts: maxAttempts(process.env.REPORTS_MAX_ATTEMPTS),
  });
  if (error) throw error;
  return (data as string | null) ?? null;
}

async function reapStuck(db: SupabaseClient, now: number): Promise<number> {
  const { data, error } = await db
    .from("scheduled_report_runs")
    .select("id, stage, attempt, max_attempts")
    .eq("status", "working")
    .lt("started_at", iso(now - STUCK_MS));
  if (error) throw error;
  for (const run of data ?? []) {
    if (run.stage === "render" && run.attempt < run.max_attempts) {
      await finish(db, run.id, { status: "retrying", next_attempt_at: iso(now + retryDelaySeconds(run.attempt) * 1000), error: "Timed out while preparing" }, "working");
    } else {
      await finish(db, run.id, { status: "error", error: run.stage === "delivery" ? "Timed out while sending; some messages may have gone out" : "Timed out while preparing" }, "working");
    }
  }
  return data?.length ?? 0;
}

/** Update a run, only while it is still in `from` (so two workers can't both finish it). */
async function finish(db: SupabaseClient, id: string, patch: Record<string, unknown>, from: string = "working") {
  const done = ["success", "error", "skipped"].includes(patch.status as string);
  const { error } = await db
    .from("scheduled_report_runs")
    .update({ ...patch, ...(done ? { finished_at: iso(Date.now()), next_attempt_at: null } : {}) })
    .eq("id", id)
    .eq("status", from);
  if (error) throw error;
}

/** Carry one claimed ("working") run through to its end. Returns the final status. */
export async function executeRun(db: SupabaseClient, runId: string): Promise<string> {
  const { data: run, error } = await db
    .from("scheduled_report_runs")
    .select("id, report_id, run_key, period_start, period_end, attempt, max_attempts")
    .eq("id", runId)
    .single();
  if (error) throw error;

  let messages: OutgoingMessage[];
  let stats: Record<string, unknown>;
  try {
    const { data: report, error: reportError } = await db
      .from("scheduled_reports")
      .select("*, websites!inner(name, user_id)")
      .eq("id", run.report_id)
      .single();
    if (reportError) throw reportError;
    const r = report as ReportRow & { websites: { name: string; user_id: string } };
    const s = scheduleOf(r);
    const from = Date.parse(run.period_start);
    const to = Date.parse(run.period_end);
    const w = reportWindow(s, to); // to is a local midnight, so this rebuilds the same window and its comparison
    const data = await loadReportData(db, r.websites.name, r.frequency, r.timezone, { ...w, from, to });

    const recipients = await activeRecipients(db, r.id, r.websites.user_id);
    if (!recipients.length) {
      await finish(db, runId, { status: "skipped", skip_reason: "no_recipients" });
      return "skipped";
    }
    if (r.skip_if_empty && isEmptyReport(data)) {
      await finish(db, runId, { status: "skipped", skip_reason: "no_data", stats: { views: 0 } });
      return "skipped";
    }
    messages = recipients.map((rc) => {
      const links = reportLinks(r.websites.name, rc.token);
      const email = renderReportEmail(data, links);
      return { recipientId: rc.id, to: rc.email, subject: email.subject, html: email.html, text: email.text, oneClickUrl: links.oneClick };
    });
    stats = { views: data.views, visitors: data.visitors, incidents: data.incidentsTotal, ...(isDryRun() ? { dry_run: true } : {}) };
  } catch (e) {
    const message = scrubError(e instanceof Error ? e.message : String(e));
    if (run.attempt < run.max_attempts) {
      await finish(db, runId, { status: "retrying", next_attempt_at: iso(Date.now() + retryDelaySeconds(run.attempt) * 1000), error: message });
      return "retrying";
    }
    await finish(db, runId, { status: "error", error: message });
    return "error";
  }

  // From here on, never retried.
  const { error: stageError } = await db
    .from("scheduled_report_runs")
    .update({ stage: "delivery", recipient_count: messages.length, stats })
    .eq("id", runId)
    .eq("status", "working");
  if (stageError) throw stageError;

  try {
    const { results, error: sendError } = await deliver(messages, `report-run:${runId}`);
    const delivered = results.filter((x) => x.outcome !== "failed").length;
    await finish(db, runId, {
      status: delivered > 0 ? "success" : "error",
      delivered_count: delivered,
      results,
      error: sendError,
    });
    return delivered > 0 ? "success" : "error";
  } catch (e) {
    await finish(db, runId, { status: "error", error: e instanceof NotConfiguredError ? "Email sending isn't configured on this server" : scrubError(String(e)) });
    return "error";
  }
}

/** Who gets this run: the owner (current users.email) plus outside addresses, minus opt-outs. */
async function activeRecipients(db: SupabaseClient, reportId: string, ownerId: string) {
  const { data, error } = await db
    .from("scheduled_report_recipients")
    .select("id, kind, email, token")
    .eq("report_id", reportId)
    .is("unsubscribed_at", null);
  if (error) throw error;
  const rows = data ?? [];
  let ownerEmail: string | null = null;
  if (rows.some((r) => r.kind === "owner")) {
    const { data: user, error: userError } = await db.from("users").select("email").eq("id", ownerId).single();
    if (userError) throw userError;
    ownerEmail = (user.email as string).toLowerCase();
  }
  const list = rows
    .map((r) => ({ id: r.id as string, token: r.token as string, email: r.kind === "owner" ? ownerEmail : (r.email as string) }))
    .filter((r): r is { id: string; token: string; email: string } => Boolean(r.email));
  if (!list.length) return list;
  const { data: suppressed, error: supError } = await db
    .from("report_suppressions")
    .select("email_hash")
    .in("email_hash", list.map((r) => emailHash(r.email)));
  if (supError) throw supError;
  const blocked = new Set((suppressed ?? []).map((x) => x.email_hash as string));
  return list.filter((r) => !blocked.has(emailHash(r.email)));
}
