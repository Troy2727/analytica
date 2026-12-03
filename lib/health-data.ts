// Client-side reads and writes for the Health tab (migration 024). RLS limits
// everything to the signed-in owner's sites.

import { supabase } from "@/lib/supabase";
import {
  checkBurn,
  HEALTH,
  statusOf,
  type BurnCheck,
  type Counts,
  type HealthKind,
  type HealthStatus,
  type HealthTarget,
  type SeriesPoint,
} from "@/lib/health-targets";
import type { AlertEvent } from "@/types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface TargetData {
  target: HealthTarget;
  hourly: SeriesPoint[]; // the whole window, one bucket per hour
  recent: SeriesPoint[]; // the last 6 h in 5-minute buckets (the alert windows)
  totals: Counts; // the whole window
  burn: BurnCheck[];
  status: HealthStatus;
}

const iso = (ms: number) => new Date(ms).toISOString();
const asSeries = (rows: unknown): SeriesPoint[] =>
  ((rows ?? []) as { bucket: string; good: number | string; total: number | string }[]).map((r) => ({
    bucket: r.bucket,
    good: Number(r.good),
    total: Number(r.total),
  }));

async function loadOne(target: HealthTarget, now: number): Promise<TargetData> {
  const goal = Number(target.target);
  const windowStart = now - target.window_days * DAY;
  const [hourly, recent, totals] = await Promise.all([
    supabase.rpc("health_series", {
      p_domain: target.domain,
      p_kind: target.kind,
      p_from: iso(Math.floor(windowStart / HOUR) * HOUR),
      p_to: iso(now),
      p_bucket_minutes: 60,
    }),
    supabase.rpc("health_series", {
      p_domain: target.domain,
      p_kind: target.kind,
      p_from: iso(now - HEALTH.burn.slow.longMs),
      p_to: iso(now),
      p_bucket_minutes: 5,
    }),
    supabase.rpc("health_totals", { p_domain: target.domain, p_kind: target.kind, p_from: iso(windowStart), p_to: iso(now) }),
  ]);
  const failed = [hourly, recent, totals].find((r) => r.error);
  if (failed?.error) throw failed.error;
  const row = ((totals.data ?? []) as { good: number | string; total: number | string }[])[0];
  const counts = { good: Number(row?.good ?? 0), total: Number(row?.total ?? 0) };
  const recentSeries = asSeries(recent.data);
  const burn = checkBurn(recentSeries, goal, now);
  const fastFiring = burn.some((b) => b.level === "fast" && b.fire);
  return {
    target: { ...target, target: goal },
    hourly: asSeries(hourly.data),
    recent: recentSeries,
    totals: counts,
    burn,
    status: statusOf(counts, goal, fastFiring),
  };
}

const KIND_ORDER: HealthKind[] = ["uptime", "fast_pages", "error_free"];

export async function loadHealth(domain: string, now: number): Promise<TargetData[]> {
  const { data, error } = await supabase.from("health_targets").select("*").eq("domain", domain);
  if (error) throw error;
  const targets = ((data ?? []) as HealthTarget[]).sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  return Promise.all(targets.map((t) => loadOne(t, now)));
}

/** The last 10 budget-burn alerts for one target. */
export async function loadTargetAlerts(domain: string, targetId: string): Promise<AlertEvent[]> {
  const { data, error } = await supabase
    .from("alert_events")
    .select("id, kind, key, title, detail, delivery, created_at")
    .eq("domain", domain)
    .eq("kind", "budget_burn")
    .like("key", `${targetId}:%`)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) throw error;
  return (data ?? []) as AlertEvent[];
}

export interface TargetInput {
  kind: HealthKind;
  target: number;
  window_days: 7 | 28;
  alerts_enabled: boolean;
}

/** Plain-language message for a failed save, or null on success. */
export async function saveTarget(domain: string, input: TargetInput, id?: string): Promise<string | null> {
  const { error, count } = id
    ? await supabase
        .from("health_targets")
        .update(
          { target: input.target, window_days: input.window_days, alerts_enabled: input.alerts_enabled, updated_at: new Date().toISOString() },
          { count: "exact" }
        )
        .eq("id", id)
    : await supabase.from("health_targets").insert({ domain, ...input }, { count: "exact" });
  // RLS hides rows it won't let you change, so a blocked update is "0 rows", not an error.
  if (!error && count === 0) return "You can't change the targets of this site.";
  if (!error) return null;
  if (error.code === "23505") return "This site already has a target of that type.";
  if (error.code === "42501") return "You can't change the targets of this site.";
  console.error("Saving the health target failed:", error);
  return "Couldn't save the target. Try again.";
}

export async function setTargetAlerts(id: string, enabled: boolean): Promise<boolean> {
  const { error, count } = await supabase
    .from("health_targets")
    .update({ alerts_enabled: enabled, updated_at: new Date().toISOString() }, { count: "exact" })
    .eq("id", id);
  return !error && count === 1;
}

export async function deleteTarget(id: string): Promise<boolean> {
  const { error, count } = await supabase.from("health_targets").delete({ count: "exact" }).eq("id", id);
  return !error && count === 1;
}
