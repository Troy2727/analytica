// Server-only: look up and act on an unsubscribe token. An outside address that
// opts out is also added (hashed) to the shared suppression list, so no other
// report on Analytica emails it either.

import type { SupabaseClient } from "@supabase/supabase-js";
import { maskEmail, TOKEN_RE } from "@/lib/report-recipients";
import { emailHash } from "@/lib/report-runner";

export interface TokenInfo {
  id: string;
  domain: string;
  maskedEmail: string | null;
  unsubscribed: boolean;
}

export async function lookupToken(db: SupabaseClient, token: string): Promise<TokenInfo | null> {
  if (!TOKEN_RE.test(token)) return null;
  const { data, error } = await db
    .from("scheduled_report_recipients")
    .select("id, kind, email, unsubscribed_at, scheduled_reports!inner(websites!inner(name))")
    .eq("token", token)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const site = (data as unknown as { scheduled_reports: { websites: { name: string } } }).scheduled_reports.websites;
  return {
    id: data.id as string,
    domain: site.name,
    maskedEmail: data.email ? maskEmail(data.email as string) : null,
    unsubscribed: data.unsubscribed_at !== null,
  };
}

/** Idempotent. False when the token doesn't exist. */
export async function unsubscribe(db: SupabaseClient, token: string): Promise<boolean> {
  if (!TOKEN_RE.test(token)) return false;
  const { data, error } = await db
    .from("scheduled_report_recipients")
    .update({ unsubscribed_at: new Date().toISOString() })
    .eq("token", token)
    .is("unsubscribed_at", null)
    .select("kind, email");
  if (error) throw error;
  const row = data?.[0];
  if (row?.kind === "external" && row.email) {
    const { error: supError } = await db.from("report_suppressions").upsert({ email_hash: emailHash(row.email as string) }, { onConflict: "email_hash", ignoreDuplicates: true });
    if (supError) throw supError;
  }
  if (row) return true;
  const { count } = await db.from("scheduled_report_recipients").select("id", { count: "exact", head: true }).eq("token", token);
  return (count ?? 0) > 0;
}
