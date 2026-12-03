// Server-only: the import worker's storage (migration 023) on the service-role
// client. Every write is safe to repeat: a step that is retried after a crash
// skips the days and rows it already stored.

import type { SupabaseClient } from "@supabase/supabase-js";
import { type BreakdownRow, CLAIM_MS, type Cursor, type DailyRow, type ImportJob, type ImportStore } from "@/lib/ga-import";

const JOB_COLUMNS = "id, domain, property_id, range_start, range_end, cursor, step, page_views, last_progress_at, created_at";
const BATCH = 1000;
const iso = (ms: number) => new Date(ms).toISOString();
/** PostgREST `or` filter: not held, or held past its claim. */
const free = (now: number) => `locked_until.is.null,locked_until.lt."${iso(now)}"`;

function check(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function batches<T>(rows: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += BATCH) out.push(rows.slice(i, i + BATCH));
  return out;
}

export function importStore(db: SupabaseClient): ImportStore {
  return {
    async claimNext(now) {
      const { data: next, error } = await db
        .from("imports")
        .select("id")
        .in("status", ["queued", "running"])
        .or(free(now))
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      check(error, "claim");
      if (!next) return null;
      // Conditional on still being free, so two workers can't both take it.
      const { data: job, error: claimError } = await db
        .from("imports")
        .update({ status: "running", locked_until: iso(now + CLAIM_MS) })
        .eq("id", next.id)
        .in("status", ["queued", "running"])
        .or(free(now))
        .select(JOB_COLUMNS)
        .maybeSingle();
      check(claimError, "claim");
      return (job as ImportJob | null) ?? null;
    },

    async tokens(id) {
      const { data, error } = await db.from("import_tokens").select("refresh_token, access_token, expires_at").eq("import_id", id).maybeSingle();
      check(error, "tokens");
      return data;
    },

    async saveAccessToken(id, accessToken, expiresAt) {
      const { error } = await db.from("import_tokens").update({ access_token: accessToken, expires_at: iso(expiresAt) }).eq("import_id", id);
      check(error, "save token");
    },

    async insertDaily(job, rows) {
      const kept: DailyRow[] = [];
      for (const batch of batches(rows)) {
        const { data, error } = await db
          .from("imported_daily")
          .upsert(
            batch.map((row) => ({ ...row, import_id: job.id, domain: job.domain })),
            { onConflict: "domain,day", ignoreDuplicates: true }
          )
          .select("day, visitors, visits, page_views, bounces, duration_s");
        check(error, "insert days");
        kept.push(...((data ?? []) as DailyRow[]));
      }
      return kept;
    },

    async heldDays(id, from, to) {
      const { data, error } = await db.from("imported_daily").select("day").eq("import_id", id).gte("day", from).lte("day", to).limit(400);
      check(error, "held days");
      return new Set((data ?? []).map((row) => row.day as string));
    },

    async insertBreakdown(job, rows: BreakdownRow[]) {
      for (const batch of batches(rows)) {
        const { error } = await db
          .from("imported_breakdown")
          .upsert(
            batch.map((row) => ({ ...row, import_id: job.id, domain: job.domain })),
            { onConflict: "import_id,day,dimension,value", ignoreDuplicates: true }
          );
        check(error, "insert breakdown");
      }
    },

    async saveProgress(id, progress: { cursor: Cursor; step: number; page_views: number; last_progress_at: string }) {
      const { error } = await db.from("imports").update(progress).eq("id", id);
      check(error, "save progress");
    },

    async finish(id, status, message, now) {
      const { error } = await db
        .from("imports")
        .update({ status, error: message, finished_at: iso(now), locked_until: null })
        .eq("id", id);
      check(error, "finish");
      const { error: tokenError } = await db.from("import_tokens").delete().eq("import_id", id);
      check(tokenError, "drop tokens");
    },

    async release(id) {
      const { error } = await db.from("imports").update({ locked_until: null }).eq("id", id);
      check(error, "release");
    },
  };
}
