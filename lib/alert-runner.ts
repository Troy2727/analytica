// Server only. Evaluates the smart-alert rules for each site against its stored
// analytics, records every fired alert in alert_events, and DMs the owners.
// Called by /api/monitor every 15 minutes; the weekly summary on Monday 09:00 UTC.

import { randomUUID } from "node:crypto";
import type { APIEmbed } from "discord-api-types/v10";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  alertSummary,
  alertTitle,
  buildAlertEmbed,
  buildWeeklyEmbed,
  countsAgainstCap,
  detectErrorSpike,
  detectNewErrors,
  detectPoorVitals,
  fingerprintGroups,
  isCoolingDown,
  THRESHOLDS,
  type AlertInput,
  type AlertKind,
  type AlertSettings,
  type ErrorGroupCount,
  type WeeklySiteSummary,
} from "@/lib/alerts";
import { alertEmail } from "@/lib/alert-email";
import { allRows } from "@/lib/all-rows";
import { changeOf } from "@/lib/compare";
import { sendDiscordDm } from "@/lib/discord";
import { sendEmail } from "@/lib/email";
import { burnKey, checkBurn, HEALTH, remainingBudget, type HealthTarget, type SeriesPoint } from "@/lib/health-targets";
import { alertSpan, detectBelowRange, toHourly, type HourRow } from "@/lib/traffic-forecast";
import { isDryRun, isEmailConfigured } from "@/lib/report-delivery";
import { formatUptime, toWindows } from "@/lib/uptime";
import { enqueueWebhookEvent } from "@/lib/webhook-queue";
import { formatVital, percentile, valuesOf, VITAL_KEYS, VITALS, type VitalKey } from "@/lib/web-vitals";
import type { Delivery, WebVital } from "@/types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface Owner {
  userId: string;
  discordId: string | null;
  email?: string | null; // the account's address, for email alerts
}
export interface Site {
  domain: string;
  owners: Owner[];
}

/**
 * DM every owner who linked Discord and, with `email` (the site's Email alerts
 * switch) and email set up, email every owner. "sent" if at least one went out;
 * "no_discord" when there was nowhere to send it.
 */
export async function deliver(owners: Owner[], embed: APIEmbed, { email = false }: { email?: boolean } = {}): Promise<Exclude<Delivery, "capped">> {
  const discord = owners.filter((o) => o.discordId);
  const mailed = email && (isEmailConfigured() || isDryRun()) ? owners.filter((o) => o.email) : [];
  if (!discord.length && !mailed.length) return "no_discord";
  let sent = false;
  const token = process.env.DISCORD_BOT_TOKEN;
  if (discord.length && !token) console.error("Alert DM not sent: DISCORD_BOT_TOKEN is not configured");
  for (const owner of token ? discord : []) {
    try {
      await sendDiscordDm(owner.discordId!, embed, token!);
      sent = true;
    } catch (error) {
      console.error("Alert DM failed:", error instanceof Error ? error.message : error);
    }
  }
  const message = mailed.length ? alertEmail(embed) : null;
  for (const owner of mailed) {
    const outcome = await sendEmail({ to: owner.email!, ...message!, idempotencyKey: `alert:${randomUUID()}` });
    if (outcome === "sent" || outcome === "dry_run") sent = true;
  }
  return sent ? "sent" : "failed";
}

const iso = (ms: number) => new Date(ms).toISOString();

async function errorGroups(db: SupabaseClient, domain: string, from: number, to: number): Promise<ErrorGroupCount[]> {
  const { data, error } = await db.rpc("js_error_groups", { p_domain: domain, p_from: iso(from), p_to: iso(to) });
  if (error) throw error;
  return ((data ?? []) as { name: string; message: string; occurrences: number | string; sessions: number | string }[]).map(
    (row) => ({ name: row.name, message: row.message, occurrences: Number(row.occurrences), sessions: Number(row.sessions) })
  );
}

async function countRows(
  db: SupabaseClient,
  table: string,
  domainColumn: string,
  domain: string,
  from: number,
  to: number,
  extra?: [string, string]
): Promise<number> {
  let query = db.from(table).select("*", { count: "exact", head: true }).eq(domainColumn, domain).gte("created_at", iso(from)).lt("created_at", iso(to));
  if (extra) query = query.eq(extra[0], extra[1]);
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

/** Web Vitals rows since `from`, newest first, 1000 per page, at most 10 pages. */
async function vitalsSince(db: SupabaseClient, domain: string, from: number): Promise<WebVital[]> {
  const rows: WebVital[] = [];
  for (let page = 0; page < 10; page++) {
    const { data, error } = await db
      .from("web_vitals")
      .select("lcp_ms, inp_ms, cls, fcp_ms, ttfb_ms, created_at")
      .eq("domain", domain)
      .gte("created_at", iso(from))
      .order("created_at", { ascending: false })
      .range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    rows.push(...((data ?? []) as WebVital[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

interface RecentEvent {
  kind: AlertKind;
  key: string | null;
  detail: { fingerprints?: string[] } | null;
  created_at: string;
}

/**
 * Two of the alert rules are also webhook events. Only these two map: a
 * "new error type" is interesting to a person but says nothing a machine can
 * act on, and the traffic rule only detects drops, which is not a spike.
 */
async function emitWebhookFor(db: SupabaseClient, input: AlertInput, at: string): Promise<void> {
  if (input.kind === "error_spike") {
    await enqueueWebhookEvent(db, {
      domain: input.domain,
      type: "error_burst",
      data: {
        window_minutes: 60,
        occurrences: input.occurrences,
        sessions: input.sessions,
        baseline_per_hour: input.baselinePerHour,
        top: input.top ? { name: input.top.name.slice(0, 300), message: input.top.message.slice(0, 300) } : null,
      },
      dedupeKey: `error_burst:${at}`,
    });
    return;
  }
  if (input.kind === "poor_vital") {
    await enqueueWebhookEvent(db, {
      domain: input.domain,
      type: "web_vital_degraded",
      data: { metric: input.key, p75: input.p75, samples: input.samples, rating: "poor" },
      dedupeKey: `web_vital_degraded:${input.key}:${at}`,
    });
  }
}

/** Evaluate every enabled rule for one site. Returns how many alerts fired. */
export async function evaluateSite(
  db: SupabaseClient,
  site: Site,
  settings: AlertSettings,
  siteDown: boolean,
  now: number
): Promise<number> {
  const { domain } = site;
  const { data: recentData, error: recentError } = await db
    .from("alert_events")
    .select("kind, key, detail, created_at")
    .eq("domain", domain)
    .gte("created_at", iso(now - 7 * DAY))
    .order("created_at", { ascending: false })
    .limit(500);
  if (recentError) throw recentError;
  const recent = (recentData ?? []) as RecentEvent[];
  const lastFired = (kind: AlertKind, key?: string) =>
    recent.find((e) => e.kind === kind && (key === undefined || e.key === key))?.created_at ?? null;

  let fired = 0;
  /** Record first (that is the cooldown), then DM, then store the delivery result: a failure can't repeat a DM. */
  async function fire(input: AlertInput, key: string | null, extra: Record<string, unknown> = {}) {
    const at = iso(now);
    const capped = countsAgainstCap(recent, now);
    const { data: inserted, error } = await db
      .from("alert_events")
      .insert({
        domain,
        kind: input.kind,
        key: key?.slice(0, 300) ?? null,
        title: alertTitle(input).slice(0, 200),
        detail: { summary: alertSummary(input), ...extra },
        delivery: capped ? "capped" : "failed", // replaced below once the DM is attempted
      })
      .select("id")
      .single();
    if (error) throw error;
    recent.unshift({ kind: input.kind, key, detail: extra as RecentEvent["detail"], created_at: at });
    fired++;
    // Webhooks go to a machine, so the daily DM cap (which protects a person's
    // inbox) doesn't apply, and a webhook failure must not stop the DM.
    try {
      await emitWebhookFor(db, input, at);
    } catch (error) {
      console.error(`Queueing the webhook for ${domain} failed:`, error);
    }
    if (capped) return;
    const delivery = await deliver(site.owners, buildAlertEmbed(input, at), { email: settings.email_alerts });
    if (delivery !== "failed") await db.from("alert_events").update({ delivery }).eq("id", inserted.id);
  }

  if (settings.error_alerts) {
    const hourAgo = now - HOUR;
    const current = await errorGroups(db, domain, hourAgo, now);
    const occurrences = current.reduce((sum, g) => sum + g.occurrences, 0);

    if (occurrences >= THRESHOLDS.spike.minCount && !isCoolingDown(lastFired("error_spike"), THRESHOLDS.cooldownMs.spike, now)) {
      const baseline = (await errorGroups(db, domain, hourAgo - DAY, hourAgo)).reduce((sum, g) => sum + g.occurrences, 0);
      const { data: sessionRows, error } = await allRows(() =>
        db
          .from("js_errors")
          .select("client_session_id")
          .eq("domain", domain)
          .gte("created_at", iso(hourAgo))
          .order("id")
          .returns<{ client_session_id: string | null }[]>()
      );
      if (error) throw error;
      const ids = (sessionRows ?? []).map((r) => r.client_session_id as string | null);
      const sessions = new Set(ids.filter(Boolean)).size + ids.filter((id) => !id).length;
      const spike = detectErrorSpike({ occurrences, sessions }, baseline);
      if (spike.fire) {
        await fire(
          { kind: "error_spike", domain, occurrences, baselinePerHour: spike.baselinePerHour, sessions, top: current[0] ?? null },
          null
        );
      }
    }

    if (current.length && !isCoolingDown(lastFired("new_error"), THRESHOLDS.cooldownMs.newErrorPerSite, now)) {
      // Known limit: js_error_groups returns the 1000 most frequent name+message pairs, so on a site with
      // more distinct messages a rare old error can be reported as new (once; then its 7-day cooldown applies).
      const known = new Set(
        fingerprintGroups(await errorGroups(db, domain, hourAgo - THRESHOLDS.newError.lookbackMs, hourAgo)).map((g) => g.fingerprint)
      );
      // A type already alerted on in the last 7 days doesn't alert again.
      for (const e of recent) if (e.kind === "new_error") for (const fp of e.detail?.fingerprints ?? []) known.add(fp);
      const fresh = detectNewErrors(fingerprintGroups(current), known);
      if (fresh.length) {
        await fire({ kind: "new_error", domain, groups: fresh }, fresh[0].fingerprint, {
          fingerprints: fresh.map((g) => g.fingerprint),
        });
      }
    }
  }

  if (settings.vitals_alerts) {
    const rows = await vitalsSince(db, domain, now - THRESHOLDS.vitals.bucketMs * THRESHOLDS.vitals.buckets);
    for (const key of VITAL_KEYS) {
      const result = detectPoorVitals(rows, key, now);
      if (!result.fire || result.p75 === null) continue;
      if (isCoolingDown(lastFired("poor_vital", key), THRESHOLDS.cooldownMs.vital, now)) continue;
      const worst = Math.max(...result.bucketP75s.map((v) => v ?? -Infinity));
      await fire({ kind: "poor_vital", domain, key, p75: result.p75, samples: result.samples, worst }, key);
    }
  }

  if (settings.traffic_alerts && !isCoolingDown(lastFired("traffic_drop"), THRESHOLDS.cooldownMs.traffic, now)) {
    const { from, to } = alertSpan(now);
    const { data, error } = await db.rpc("hourly_page_views", { p_domain: domain, p_from: iso(from), p_to: iso(to) });
    if (error && !notSetUp(error)) throw error;
    if (!error) {
      const below = detectBelowRange(toHourly((data ?? []) as HourRow[], from, to), now, siteDown);
      if (below.fire) {
        const { actual, expected, lower, upper } = below;
        await fire({ kind: "traffic_drop", domain, actual, expected, lower, upper, hours: 3 }, null);
      }
    }
  }

  await evaluateHealthTargets(db, domain, now, lastFired, fire);

  return fired;
}

/** Migration 024/025 not applied yet: skip those rules instead of failing every other alert. */
const notSetUp = (error: { code?: string }) => ["42P01", "PGRST205", "PGRST202", "42883"].includes(error.code ?? "");

/** Budget-burn alerts for each health target with alerts on. A fast burn on a target suppresses its slow one this round. */
async function evaluateHealthTargets(
  db: SupabaseClient,
  domain: string,
  now: number,
  lastFired: (kind: AlertKind, key?: string) => string | null,
  fire: (input: AlertInput, key: string | null) => Promise<void>
): Promise<void> {
  const { data, error } = await db.from("health_targets").select("*").eq("domain", domain).eq("alerts_enabled", true);
  if (error) {
    if (notSetUp(error)) return;
    throw error;
  }
  for (const target of (data ?? []) as HealthTarget[]) {
    const series = await db.rpc("health_series", {
      p_domain: domain,
      p_kind: target.kind,
      p_from: iso(now - HEALTH.burn.slow.longMs),
      p_to: iso(now),
      p_bucket_minutes: 5,
    });
    if (series.error) throw series.error;
    const points = ((series.data ?? []) as SeriesPoint[]).map((p) => ({ ...p, good: Number(p.good), total: Number(p.total) }));
    const goal = Number(target.target);
    for (const check of checkBurn(points, goal, now)) {
      if (!check.fire || check.burn === null) continue;
      const key = burnKey(target.id, check.level);
      // A fast burn already alerted on and still going covers the slow one too.
      if (isCoolingDown(lastFired("budget_burn", key), HEALTH.burn[check.level].cooldownMs, now)) {
        if (check.level === "fast") break;
        continue;
      }
      const totals = await db.rpc("health_totals", {
        p_domain: domain,
        p_kind: target.kind,
        p_from: iso(now - target.window_days * DAY),
        p_to: iso(now),
      });
      if (totals.error) throw totals.error;
      const row = ((totals.data ?? []) as { good: number | string; total: number | string }[])[0];
      const remaining = row ? remainingBudget({ good: Number(row.good), total: Number(row.total) }, goal) : null;
      await fire(
        { kind: "budget_burn", domain, targetKind: target.kind, level: check.level, target: goal, windowDays: target.window_days, burn: check.burn, remaining },
        key
      );
      break; // fast fired: don't also send the slow one
    }
  }
}

/** One site's numbers for the weekly summary, or null when it had no traffic and no checks. */
async function weeklyNumbers(db: SupabaseClient, domain: string, now: number): Promise<WeeklySiteSummary | null> {
  const weekAgo = now - 7 * DAY;
  const [views, previousViews, incidents, errors, newErrorAlerts, alerts, summary, vitalRows] = await Promise.all([
    countRows(db, "page_views", "domain", domain, weekAgo, now),
    countRows(db, "page_views", "domain", domain, weekAgo - 7 * DAY, weekAgo),
    countRows(db, "uptime_events", "domain", domain, weekAgo, now, ["status", "down"]),
    countRows(db, "js_errors", "domain", domain, weekAgo, now),
    countRows(db, "alert_events", "domain", domain, weekAgo, now, ["kind", "new_error"]),
    db
      .from("alert_events")
      .select("*", { count: "exact", head: true })
      .eq("domain", domain)
      .neq("kind", "weekly_summary")
      .gte("created_at", iso(weekAgo))
      .then(({ count, error }) => {
        if (error) throw error;
        return count ?? 0;
      }),
    db.rpc("uptime_summary", { p_domain: domain }).then(({ data, error }) => {
      if (error) throw error;
      return toWindows(data ?? []).find((w) => w.windowHours === 168)!;
    }),
    vitalsSince(db, domain, weekAgo),
  ]);
  if (views + previousViews === 0 && summary.total === 0) return null;

  const vitals = (["lcp", "inp", "cls"] as VitalKey[]).flatMap((key) => {
    const values = valuesOf(vitalRows, key);
    return values.length >= 20 ? [`${VITALS[key].label} ${formatVital(key, percentile(values, 75))}`] : [];
  });
  return {
    domain,
    views,
    viewsChange: changeOf("relative", views, previousViews),
    uptime: formatUptime(summary.up, summary.total),
    incidents,
    errors,
    newErrorAlerts,
    vitals,
    alerts,
  };
}

/**
 * One DM per owner listing their sites that have the summary on. Each site is
 * summarized at most once per 6 days; sites not reached before `deadline` are
 * picked up by the next tick in the 09:00-09:14 window.
 */
export async function sendWeeklySummaries(
  db: SupabaseClient,
  sites: Site[],
  settingsOf: (domain: string) => AlertSettings,
  now: number,
  deadline: number
): Promise<number> {
  const eligible = sites.filter((s) => settingsOf(s.domain).weekly_summary);
  if (!eligible.length) return 0;

  const alreadySent = new Set<string>();
  for (let i = 0; i < eligible.length; i += 200) {
    const { data: done, error } = await db
      .from("alert_events")
      .select("domain")
      .eq("kind", "weekly_summary")
      .gte("created_at", iso(now - 6 * DAY))
      .in("domain", eligible.slice(i, i + 200).map((s) => s.domain));
    if (error) throw error;
    for (const row of done ?? []) alreadySent.add(row.domain as string);
  }

  const numbers = new Map<string, WeeklySiteSummary>();
  for (const site of eligible) {
    if (Date.now() > deadline) break;
    if (alreadySent.has(site.domain)) continue;
    const summary = await weeklyNumbers(db, site.domain, now);
    if (summary) numbers.set(site.domain, summary);
  }
  if (!numbers.size) return 0;

  // Record first (the 6-day dedupe), then DM, then store each site's delivery result.
  const { data: inserted, error: insertError } = await db
    .from("alert_events")
    .insert(
      [...numbers.values()].map((s) => ({
        domain: s.domain,
        kind: "weekly_summary",
        key: null,
        title: `Weekly summary for ${s.domain}`.slice(0, 200),
        detail: { summary: `${s.views} views, uptime ${s.uptime ?? "—"}, ${s.errors} JS errors, ${s.alerts} alerts` },
        delivery: "failed",
      }))
    )
    .select("id, domain");
  if (insertError) throw insertError;

  const byOwner = new Map<string, { owner: Owner; sites: WeeklySiteSummary[] }>();
  for (const site of eligible) {
    const summary = numbers.get(site.domain);
    if (!summary) continue;
    for (const owner of site.owners) {
      const entry = byOwner.get(owner.userId) ?? { owner, sites: [] };
      entry.sites.push(summary);
      byOwner.set(owner.userId, entry);
    }
  }

  const deliveries = new Map<string, Exclude<Delivery, "capped">>();
  for (const { owner, sites: ownerSites } of byOwner.values()) {
    const email = ownerSites.some((s) => settingsOf(s.domain).email_alerts);
    const delivery = await deliver([owner], buildWeeklyEmbed(ownerSites, iso(now)), { email });
    for (const s of ownerSites) if (deliveries.get(s.domain) !== "sent") deliveries.set(s.domain, delivery);
  }
  for (const row of (inserted ?? []) as { id: string; domain: string }[]) {
    const delivery = deliveries.get(row.domain);
    if (delivery && delivery !== "failed") await db.from("alert_events").update({ delivery }).eq("id", row.id);
  }
  return numbers.size;
}
