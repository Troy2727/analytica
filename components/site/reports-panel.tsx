"use client";

import { Mail } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Panel } from "@/components/site/panel";
import { ReportForm, type ReportFormValue } from "@/components/site/report-form";
import { MAX_REPORTS_PER_SITE } from "@/lib/report-recipients";
import { describeSchedule, type Frequency } from "@/lib/report-schedule";
import { isMissingTable, supabase } from "@/lib/supabase";
import { callWebhookApi } from "@/lib/webhook-client";

interface Run {
  status: string;
  skip_reason: string | null;
  error: string | null;
  recipient_count: number;
  delivered_count: number;
  trigger: string;
  created_at: string;
  stats: { dry_run?: boolean } | null;
}
interface Report {
  id: string;
  frequency: Frequency;
  send_hour: number;
  weekday: number | null;
  month_day: number | null;
  timezone: string;
  skip_if_empty: boolean;
  enabled: boolean;
  scheduled_report_recipients: { id: string; kind: string; email: string | null; unsubscribed_at: string | null }[];
  scheduled_report_runs: Run[];
}

const ERROR_TEXT: Record<string, string> = {
  demo_account: "The demo account can't send emails. Sign in with your own account to schedule reports.",
  report_limit: `You've reached the limit of ${MAX_REPORTS_PER_SITE} reports for this site`,
  recipient_limit: "Up to 10 outside recipients",
  invalid_email: "One of the addresses doesn't look right",
  invalid_timezone: "Pick a timezone from the list",
  no_recipients: "Add at least one recipient",
  not_configured: "Email sending isn't set up on this server yet.",
  rate_limited: "You just sent this one. Give it a minute.",
  unauthorized: "Your session expired. Reload the page.",
  not_found: "That report no longer exists.",
  network: "Couldn't reach the server. Try again.",
};
const errorText = (code: string) => ERROR_TEXT[code] ?? "Something went wrong. Try again.";

const SKIP_TEXT: Record<string, string> = {
  no_data: "skipped: no visits or checks",
  missed_window: "skipped: the server was down at send time",
  no_recipients: "skipped: everyone has unsubscribed",
};

function runText(run: Run | undefined): { text: string; tone: string } | null {
  if (!run) return null;
  const when = new Date(run.created_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const dry = run.stats?.dry_run ? " (test mode, not emailed)" : "";
  if (run.status === "success") return { text: `Last sent ${when} to ${run.delivered_count} of ${run.recipient_count}${dry}`, tone: "text-emerald-400" };
  if (run.status === "skipped") return { text: `${when}: ${SKIP_TEXT[run.skip_reason ?? ""] ?? "skipped"}`, tone: "text-neutral-400" };
  if (run.status === "error") return { text: `${when}: failed${run.error ? ` (${run.error})` : ""}`, tone: "text-red-400" };
  return { text: `${when}: ${run.status === "retrying" ? "will retry shortly" : "sending…"}`, tone: "text-amber-300" };
}

const FREQ_LABEL: Record<Frequency, string> = { daily: "Daily report", weekly: "Weekly report", monthly: "Monthly report" };

/** Scheduled email reports for one site: list, add, edit, pause, send now, preview. */
export default function ReportsPanel({ domain }: { domain: string }) {
  const [reports, setReports] = useState<Report[] | null>(null);
  const [siteZone, setSiteZone] = useState("UTC");
  const [ownerEmail, setOwnerEmail] = useState<string | null>(null);
  const [notSetUp, setNotSetUp] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [editing, setEditing] = useState<Report | "new" | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [rowMessage, setRowMessage] = useState<{ id: string; text: string; tone: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);

  const load = useCallback(async () => {
    const [{ data, error }, { data: site }, { data: session }] = await Promise.all([
      supabase
        .from("scheduled_reports")
        .select(
          "id, frequency, send_hour, weekday, month_day, timezone, skip_if_empty, enabled, websites!inner(name), scheduled_report_recipients(id, kind, email, unsubscribed_at), scheduled_report_runs(status, skip_reason, error, recipient_count, delivered_count, trigger, created_at, stats)"
        )
        .eq("websites.name", domain)
        .order("created_at", { ascending: true })
        .order("created_at", { referencedTable: "scheduled_report_runs", ascending: false })
        .limit(1, { referencedTable: "scheduled_report_runs" }),
      supabase.from("websites").select("timezone").eq("name", domain).order("created_at", { ascending: true }).limit(1).maybeSingle(),
      supabase.auth.getSession(),
    ]);
    if (error) throw error;
    setReports((data ?? []) as unknown as Report[]);
    if (site?.timezone) setSiteZone(site.timezone as string);
    setOwnerEmail(session.session?.user.email ?? null);
  }, [domain]);

  useEffect(() => {
    load().catch((error) => {
      if (isMissingTable(error)) setNotSetUp(true);
      else setLoadError(true);
      setReports([]);
    });
  }, [load]);

  const reload = () => load().catch(() => setLoadError(true));

  const save = async (v: ReportFormValue) => {
    setSaving(true);
    setFormError(null);
    const body = JSON.stringify({ ...v, domain });
    const result = editing === "new" || !editing
      ? await callWebhookApi("/api/reports", { method: "POST", body })
      : await callWebhookApi(`/api/reports/${editing.id}`, { method: "PATCH", body });
    setSaving(false);
    if (!result.ok) return setFormError(errorText(result.error));
    setEditing(null);
    await reload();
  };

  const act = async (report: Report, action: "toggle" | "send" | "delete" | "preview") => {
    setBusy(report.id);
    setRowMessage(null);
    if (action === "toggle") {
      const r = await callWebhookApi(`/api/reports/${report.id}`, { method: "PATCH", body: JSON.stringify({ enabled: !report.enabled }) });
      if (!r.ok) setRowMessage({ id: report.id, text: errorText(r.error), tone: "text-red-400" });
    } else if (action === "send") {
      const r = await callWebhookApi<{ status: string; run: Run | null }>(`/api/reports/${report.id}/send`, { method: "POST" });
      if (!r.ok) setRowMessage({ id: report.id, text: errorText(r.error), tone: "text-red-400" });
      else {
        const t = runText(r.data.run ?? undefined);
        if (t) setRowMessage({ id: report.id, ...t });
      }
    } else if (action === "delete") {
      if (!window.confirm("Delete this report? Recipients stop getting it.")) return setBusy(null);
      const r = await callWebhookApi(`/api/reports/${report.id}`, { method: "DELETE" });
      if (!r.ok) setRowMessage({ id: report.id, text: errorText(r.error), tone: "text-red-400" });
    } else {
      const r = await callWebhookApi<{ subject: string; html: string }>(`/api/reports/${report.id}/preview`);
      if (!r.ok) setRowMessage({ id: report.id, text: errorText(r.error), tone: "text-red-400" });
      else setPreview(r.data);
    }
    setBusy(null);
    if (action !== "preview") await reload();
  };

  const atLimit = (reports?.length ?? 0) >= MAX_REPORTS_PER_SITE;
  const formValue = (r: Report | "new"): ReportFormValue =>
    r === "new"
      ? { frequency: "weekly", send_hour: 8, weekday: 1, month_day: 1, timezone: siteZone, skip_if_empty: false, include_owner: true, recipients: [] }
      : {
          frequency: r.frequency,
          send_hour: r.send_hour,
          weekday: r.weekday ?? 1,
          month_day: r.month_day ?? 1,
          timezone: r.timezone,
          skip_if_empty: r.skip_if_empty,
          include_owner: r.scheduled_report_recipients.some((x) => x.kind === "owner"),
          recipients: r.scheduled_report_recipients.filter((x) => x.kind === "external" && x.email).map((x) => x.email as string),
        };

  return (
    <Panel aria-busy={reports === null}>
      <CardHeader className="flex-col gap-3 border-b border-navy-800 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-xl font-bold text-white">
            <Mail className="size-5 text-blue-400" />
            Email reports
          </CardTitle>
          <CardDescription className="text-neutral-400">A summary of this site in your inbox, daily, weekly or monthly</CardDescription>
        </div>
        {!notSetUp ? (
          <button
            type="button"
            disabled={atLimit || editing !== null}
            title={atLimit ? `You've reached the limit of ${MAX_REPORTS_PER_SITE} reports` : undefined}
            onClick={() => {
              setFormError(null);
              setEditing("new");
            }}
            className="h-10 w-full rounded-xl bg-gradient-to-r from-blue-400 to-emerald-400 px-4 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50 sm:w-auto"
          >
            Add report
          </button>
        ) : null}
      </CardHeader>

      <CardContent className="space-y-4 p-4 sm:p-6">
        {notSetUp ? (
          <p className="text-sm text-neutral-500">Email reports aren&apos;t set up on this server yet.</p>
        ) : loadError ? (
          <p className="text-sm text-red-400">Couldn&apos;t load reports. Refresh to try again.</p>
        ) : reports === null ? (
          <div className="h-16 animate-pulse rounded-lg bg-navy-800/40 motion-reduce:animate-none" />
        ) : (
          <>
            {editing === "new" ? (
              <ReportForm initial={formValue("new")} ownerEmail={ownerEmail} saving={saving} error={formError} onSave={save} onCancel={() => setEditing(null)} />
            ) : null}
            {reports.length === 0 && editing === null ? (
              <div className="rounded-lg border border-dashed border-navy-800 p-6 text-center">
                <p className="text-sm text-neutral-500">No reports yet. Add one to get this site&apos;s numbers by email.</p>
              </div>
            ) : null}
            {reports.map((r) =>
              editing !== "new" && editing?.id === r.id ? (
                <ReportForm key={r.id} initial={formValue(r)} ownerEmail={ownerEmail} saving={saving} error={formError} onSave={save} onCancel={() => setEditing(null)} />
              ) : (
                <ReportRowView
                  key={r.id}
                  report={r}
                  ownerEmail={ownerEmail}
                  busy={busy === r.id}
                  message={rowMessage?.id === r.id ? rowMessage : null}
                  onEdit={() => {
                    setFormError(null);
                    setEditing(r);
                  }}
                  onAct={(a) => act(r, a)}
                />
              )
            )}
          </>
        )}
      </CardContent>

      {preview ? (
        <div role="dialog" aria-modal="true" aria-label="Email preview" className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-6" onClick={() => setPreview(null)}>
          <div className="flex h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-navy-900 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 border-b border-navy-800 p-3">
              <p className="truncate text-sm text-neutral-200">{preview.subject}</p>
              <button type="button" onClick={() => setPreview(null)} className="h-9 shrink-0 rounded-lg border border-navy-800 px-3 text-sm text-neutral-200 hover:bg-navy-800">
                Close
              </button>
            </div>
            {/* sandbox with no permissions: the email's HTML can't run scripts or navigate this page */}
            <iframe title="Email preview" sandbox="" srcDoc={preview.html} className="w-full flex-1 bg-white" />
          </div>
        </div>
      ) : null}
    </Panel>
  );
}

function ReportRowView({
  report: r,
  ownerEmail,
  busy,
  message,
  onEdit,
  onAct,
}: {
  report: Report;
  ownerEmail: string | null;
  busy: boolean;
  message: { text: string; tone: string } | null;
  onEdit: () => void;
  onAct: (a: "toggle" | "send" | "delete" | "preview") => void;
}) {
  const sentence = describeSchedule({ frequency: r.frequency, hour: r.send_hour, weekday: r.weekday, monthDay: r.month_day, timezone: r.timezone }, Date.now());
  const who = r.scheduled_report_recipients.map((x) => {
    const email = x.kind === "owner" ? (ownerEmail ? `${ownerEmail} (you)` : "You") : (x.email ?? "");
    return { id: x.id, email, off: x.unsubscribed_at !== null };
  });
  const last = message ?? runText(r.scheduled_report_runs[0]);
  const btn = "h-9 rounded-lg border border-navy-800 px-3 text-sm text-neutral-200 hover:bg-navy-800 disabled:opacity-50";

  return (
    <div className={`space-y-3 rounded-lg border border-navy-800 bg-navy-900/40 p-4 ${r.enabled ? "" : "opacity-70"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-white">
            {FREQ_LABEL[r.frequency]}
            {!r.enabled ? <span className="ml-2 rounded-full bg-neutral-700 px-2 py-0.5 text-xs text-neutral-200">Paused</span> : null}
          </p>
          <p className="mt-1 text-sm text-neutral-400">{r.enabled ? sentence.replace(/ On shorter.*$/, "").replace(/ Clocks change.*$/, "") : "Not sending while paused."}</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-neutral-300">
          <input type="checkbox" role="switch" className="size-4 accent-emerald-400" checked={r.enabled} disabled={busy} onChange={() => onAct("toggle")} />
          {r.enabled ? "On" : "Off"}
        </label>
      </div>
      <ul className="flex flex-wrap gap-2">
        {who.map((x) => (
          <li key={x.id} className={`break-all rounded-full border border-navy-800 px-3 py-1 text-xs ${x.off ? "text-neutral-500 line-through" : "text-neutral-200"}`} title={x.off ? "Unsubscribed" : undefined}>
            {x.email}
          </li>
        ))}
      </ul>
      {last ? <p className={`text-sm ${last.tone}`} aria-live="polite">{last.text}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} disabled={busy} onClick={() => onAct("send")}>{busy ? "Working…" : "Send now"}</button>
        <button type="button" className={btn} disabled={busy} onClick={() => onAct("preview")}>Preview</button>
        <button type="button" className={btn} disabled={busy} onClick={onEdit}>Edit</button>
        <button type="button" className={`${btn} text-red-300`} disabled={busy} onClick={() => onAct("delete")}>Delete</button>
      </div>
    </div>
  );
}
