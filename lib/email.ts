// Server-only: send one email through Resend (invites, alerts). Same settings as
// scheduled reports: RESEND_API_KEY and REPORTS_FROM, REPORTS_DRY_RUN=1 sends nothing.

import { isDryRun, isEmailConfigured } from "@/lib/report-delivery";

const RESEND_URL = "https://api.resend.com/emails";
const TIMEOUT_MS = 15_000;

export interface Email {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Resend drops a repeat with the same key, so a retried run can't send twice. */
  idempotencyKey: string;
}

export type EmailOutcome = "sent" | "dry_run" | "not_configured" | "failed";

/** Never throws: a failure is logged without the address or key. */
export async function sendEmail(email: Email): Promise<EmailOutcome> {
  if (isDryRun()) return "dry_run";
  if (!isEmailConfigured()) return "not_configured";
  try {
    const response = await fetch(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": email.idempotencyKey.slice(0, 256),
      },
      body: JSON.stringify({ from: process.env.REPORTS_FROM, to: [email.to], subject: email.subject, html: email.html, text: email.text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
    if (response.ok) return "sent";
    console.error(`Email not sent: Resend ${response.status}`);
  } catch (error) {
    console.error("Email not sent:", error instanceof Error ? error.name : "request failed");
  }
  return "failed";
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ENTITIES[c]);

/** A short navy email: a heading, paragraphs or rows, and one button. Every value is escaped. */
export function simpleEmail({ heading, lines, rows = [], button }: { heading: string; lines: string[]; rows?: [string, string][]; button?: { label: string; url: string } }): { html: string; text: string } {
  const html = `<!doctype html><html><body style="margin:0;background:#050b1a;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#e5e7eb">
<div style="max-width:560px;margin:0 auto;padding:32px 24px">
<p style="margin:0 0 20px;font-weight:700;font-size:18px;color:#60a5fa">Analytica</p>
<h1 style="margin:0 0 16px;font-size:20px;color:#fff">${escapeHtml(heading)}</h1>
${lines.map((l) => `<p style="margin:0 0 12px;line-height:1.5">${escapeHtml(l)}</p>`).join("\n")}
${rows.length ? `<table style="border-collapse:collapse;margin:8px 0 16px">${rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#9ca3af">${escapeHtml(k)}</td><td style="padding:4px 0;color:#fff">${escapeHtml(v)}</td></tr>`).join("")}</table>` : ""}
${button ? `<p style="margin:24px 0"><a href="${escapeHtml(button.url)}" style="display:inline-block;background:linear-gradient(90deg,#2563eb,#10b981);color:#fff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px">${escapeHtml(button.label)}</a></p>` : ""}
</div></body></html>`;
  const text = [heading, "", ...lines, ...rows.map(([k, v]) => `${k}: ${v}`), ...(button ? ["", `${button.label}: ${button.url}`] : [])].join("\n");
  return { html, text };
}
