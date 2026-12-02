// Server-only: hand rendered report emails to Resend, one message per recipient
// so no one sees another recipient's address and each gets their own
// unsubscribe link. Plain fetch to the batch endpoint, no SDK.
//
// REPORTS_DRY_RUN=1 renders everything but sends nothing. Without
// RESEND_API_KEY or REPORTS_FROM, sending reports `not_configured`.

import { scrubError } from "@/lib/report-recipients";

export interface OutgoingMessage {
  recipientId: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  oneClickUrl: string;
}

export type Outcome = "sent" | "dry_run" | "failed";
export interface DeliveryResult {
  recipient_id: string;
  outcome: Outcome;
  provider_id: string | null;
}

const RESEND_URL = "https://api.resend.com/emails/batch";
const TIMEOUT_MS = 15_000;
const BATCH = 100;

export class NotConfiguredError extends Error {}

export const isDryRun = () => process.env.REPORTS_DRY_RUN === "1";
export const isEmailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.REPORTS_FROM);

/**
 * Send every message. Never throws for a provider failure: those come back as
 * `failed` results plus an error text that holds no addresses or keys.
 * `idempotencyKey` makes a repeated call for the same run a no-op at Resend.
 */
export async function deliver(messages: OutgoingMessage[], idempotencyKey: string): Promise<{ results: DeliveryResult[]; error: string | null }> {
  if (isDryRun()) return { results: messages.map((m) => ({ recipient_id: m.recipientId, outcome: "dry_run", provider_id: null })), error: null };
  const key = process.env.RESEND_API_KEY;
  const from = process.env.REPORTS_FROM;
  if (!key || !from) throw new NotConfiguredError("not_configured");

  const results: DeliveryResult[] = [];
  let error: string | null = null;
  for (let i = 0; i < messages.length; i += BATCH) {
    const chunk = messages.slice(i, i + BATCH);
    const failAll = (why: string) => {
      error ??= scrubError(why);
      for (const m of chunk) results.push({ recipient_id: m.recipientId, outcome: "failed", provider_id: null });
    };
    try {
      const response = await fetch(RESEND_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `${idempotencyKey}:${i / BATCH}`.slice(0, 256),
        },
        body: JSON.stringify(
          chunk.map((m) => ({
            from,
            to: [m.to],
            subject: m.subject,
            html: m.html,
            text: m.text,
            headers: {
              "List-Unsubscribe": `<${m.oneClickUrl}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
          }))
        ),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: "error",
      });
      if (!response.ok) {
        failAll(`Resend ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}`);
        continue;
      }
      const body = (await response.json().catch(() => null)) as { data?: { id?: string }[] } | null;
      chunk.forEach((m, j) => {
        const id = body?.data?.[j]?.id;
        results.push({ recipient_id: m.recipientId, outcome: typeof id === "string" ? "sent" : "failed", provider_id: typeof id === "string" ? id : null });
      });
    } catch (e) {
      failAll(e instanceof Error ? e.message : "Resend request failed");
    }
  }
  return { results, error };
}
