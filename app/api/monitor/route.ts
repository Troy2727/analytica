// Uptime monitoring and smart alerts: `POST /api/monitor` with
// `Authorization: Bearer <CRON_SECRET>`, called every 5 minutes by Supabase
// pg_cron (migration 016). Checks every registered site, records the result,
// DMs owners when a site goes down or comes back, and every 15 minutes
// evaluates the smart-alert rules (lib/alert-runner.ts). Records are always
// written before a DM is sent, so a failure part-way can't repeat a DM.

import { timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { NextRequest, NextResponse } from "next/server";
import { deliver, evaluateSite, sendWeeklySummaries, type Owner, type Site } from "@/lib/alert-runner";
import { buildDownEmbed, buildUpEmbed, resolveSettings, type AlertSettings } from "@/lib/alerts";
import { supabaseAdmin } from "@/lib/supabase";
import { enqueueWebhookEvent } from "@/lib/webhook-queue";
import { emitSignals } from "@/lib/webhook-signals";
import {
  CHECK_TIMEOUT_MS,
  classifyResponse,
  describeError,
  formatDuration,
  isCheckableHost,
  isPrivateAddress,
  nextState,
  RETRY_DELAY_MS,
  type UpStatus,
  type UptimeState,
} from "@/lib/uptime";
import type { UptimeStateRow } from "@/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CONCURRENCY = 10;
const DNS_TIMEOUT_MS = 3_000;
/**
 * Time budgets from the start of the run (maxDuration is 60 s). A check can take
 * up to ~29 s (two DNS lookups and attempts plus the retry wait), so no check
 * starts after 20 s, leaving ~10 s for status-change DMs; sites not reached this
 * tick come first on a later one.
 */
const CHECK_BUDGET_MS = 20_000;
const ALERT_BUDGET_MS = 50_000;
const WEEKLY_BUDGET_MS = 52_000;
/** A second call within this long of the last check is ignored, so it can't count as another failed run. */
const DUPLICATE_WINDOW_MS = 60_000;

type Db = ReturnType<typeof supabaseAdmin>;

function authorized(header: string | null, secret: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "not configured" }, { status: 500 });
  if (!authorized(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await run(Date.now()));
  } catch (error) {
    console.error("Monitor run failed:", error);
    return NextResponse.json({ error: "Monitor run failed" }, { status: 500 });
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const chunks = <T,>(items: T[], size = 200): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

/** Run `task` over `items`, at most `limit` at a time; items not started before `deadline` stay undefined. */
async function pool<T, R>(items: T[], limit: number, deadline: number, task: (item: T) => Promise<R>): Promise<(R | undefined)[]> {
  const results: (R | undefined)[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length && Date.now() < deadline) {
      const i = next++;
      results[i] = await task(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

interface CheckResult {
  ok: boolean;
  status_code: number | null;
  response_ms: number | null;
  error: string | null;
}

/**
 * One GET of the site's home page. Redirects aren't followed (a redirect still
 * means the server answered) and the body is never read: only status and time.
 */
async function attempt(domain: string): Promise<CheckResult> {
  const started = performance.now();
  try {
    const response = await fetch(`https://${domain}/`, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      headers: { "user-agent": "AnalyticaUptime/1.0 (+https://analytica-phi.vercel.app)", accept: "*/*" },
    });
    const elapsed = Math.round(performance.now() - started);
    await response.body?.cancel().catch(() => {});
    const ok = classifyResponse(response.status);
    return { ok, status_code: response.status, response_ms: elapsed, error: ok ? null : `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, status_code: null, response_ms: null, error: describeError(error) };
  }
}

/** Resolve first so private and internal addresses are never requested. null = skipped. */
async function resolveAndAttempt(domain: string): Promise<CheckResult | null> {
  let addresses: { address: string }[];
  try {
    addresses = await Promise.race([
      lookup(domain, { all: true }),
      sleep(DNS_TIMEOUT_MS).then(() => {
        throw Object.assign(new Error("DNS timeout"), { code: "EAI_AGAIN" });
      }),
    ]);
  } catch {
    return { ok: false, status_code: null, response_ms: null, error: "DNS lookup failed" };
  }
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) return null;
  return attempt(domain);
}

/** One retry, DNS included, so a single blip isn't recorded as a failure. */
async function check(domain: string): Promise<CheckResult | null> {
  const first = await resolveAndAttempt(domain);
  if (!first || first.ok) return first;
  await sleep(RETRY_DELAY_MS);
  return resolveAndAttempt(domain);
}

/** Every registered domain with its owners (a domain can be registered by more than one user). */
async function loadSites(db: Db): Promise<Site[]> {
  const websites: { name: string; user_id: string }[] = [];
  for (let page = 0; ; page++) {
    const { data, error } = await db
      .from("websites")
      .select("name, user_id")
      .order("name")
      .order("user_id")
      .range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    websites.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }

  const accounts = new Map<string, { discordId: string | null; email: string | null }>();
  for (const ids of chunks([...new Set(websites.map((w) => w.user_id))])) {
    const { data, error } = await db.from("users").select("id, discord_id, email").in("id", ids);
    if (error) throw error;
    for (const u of data ?? []) accounts.set(u.id, { discordId: u.discord_id || null, email: u.email || null });
  }

  const sites = new Map<string, Owner[]>();
  for (const w of websites) {
    const owners = sites.get(w.name) ?? [];
    owners.push({ userId: w.user_id, discordId: accounts.get(w.user_id)?.discordId ?? null, email: accounts.get(w.user_id)?.email ?? null });
    sites.set(w.name, owners);
  }
  return [...sites].map(([domain, owners]) => ({ domain, owners }));
}

async function loadByDomain<T extends { domain: string }>(db: Db, table: string, domains: string[]): Promise<Map<string, T>> {
  const rows = new Map<string, T>();
  for (const part of chunks(domains)) {
    const { data, error } = await db.from(table).select("*").in("domain", part);
    if (error) throw error;
    for (const row of (data ?? []) as T[]) rows.set(row.domain, row);
  }
  return rows;
}

async function run(now: number) {
  const db = supabaseAdmin();
  const tickAt = new Date(now).toISOString();
  const sites = await loadSites(db);
  const domains = sites.map((s) => s.domain);
  const [states, settingRows] = await Promise.all([
    loadByDomain<UptimeStateRow>(db, "uptime_state", domains),
    loadByDomain<Partial<AlertSettings> & { domain: string }>(db, "alert_settings", domains),
  ]);
  const settingsOf = (domain: string) => resolveSettings(settingRows.get(domain) ?? null);

  // --- Uptime checks ---
  // Start from a different site each tick so, if the budget runs out, the same sites aren't always left out.
  const checkable = rotate(
    sites.filter((s) => {
      const last = states.get(s.domain)?.last_checked_at;
      return isCheckableHost(s.domain) && !(last && now - Date.parse(last) < DUPLICATE_WINDOW_MS);
    }),
    Math.floor(now / 300_000)
  );
  const results = await pool(checkable, CONCURRENCY, now + CHECK_BUDGET_MS, (site) => check(site.domain));
  const checked = checkable.flatMap((site, i) => (results[i] ? [{ site, result: results[i]! }] : []));

  for (const part of chunks(checked, 500)) {
    const { error } = await db.from("uptime_checks").insert(part.map(({ site, result }) => ({ domain: site.domain, checked_at: tickAt, ...result })));
    if (error) throw error;
  }

  // Save every site's new state before any DM, so a later failure can't make the next run send the same DM again.
  const changes: { site: Site; result: CheckResult; prev: UptimeState | null; status: UpStatus; event: "started" | "down" | "up" }[] = [];
  const stateRows: UptimeStateRow[] = [];
  for (const { site, result } of checked) {
    const row = states.get(site.domain);
    const prev: UptimeState | null = row
      ? { status: row.status, consecutiveFailures: row.consecutive_failures, since: row.since }
      : null;
    const { state, event } = nextState(prev, result.ok, tickAt);
    const stateRow = {
      domain: site.domain,
      status: state.status,
      consecutive_failures: state.consecutiveFailures,
      since: state.since,
      last_checked_at: tickAt,
    };
    stateRows.push(stateRow);
    states.set(site.domain, stateRow);
    if (event) changes.push({ site, result, prev, status: state.status, event });
  }
  for (const part of chunks(stateRows, 500)) {
    const { error } = await db.from("uptime_state").upsert(part, { onConflict: "domain" });
    if (error) throw error;
  }

  for (const { site, result, prev, status, event } of changes) {
    try {
      let message = "Monitoring started";
      let embed = null;
      if (event === "down") {
        message = result.error ?? "Unreachable";
        embed = buildDownEmbed({ domain: site.domain, message, at: tickAt });
      } else if (event === "up") {
        const downtimeMs = now - Date.parse(prev!.since);
        message = `Recovered after ${formatDuration(downtimeMs)}`;
        embed = buildUpEmbed({ domain: site.domain, downtimeMs, at: tickAt });
      }
      const { data: inserted, error } = await db
        .from("uptime_events")
        .insert({ domain: site.domain, status, message: message.slice(0, 200), created_at: tickAt })
        .select("id")
        .single();
      if (error) console.error(`Recording the status change for ${site.domain} failed:`, error.message);

      // Webhooks go to a machine, not a person, so they ignore the DM toggle and
      // the DM cap. A webhook failure must never stop the owner's DM.
      if (event === "down" || event === "up") {
        try {
          await enqueueWebhookEvent(db, {
            domain: site.domain,
            type: event === "down" ? "site_down" : "site_up",
            data:
              event === "down"
                ? { status: "down", reason: message.slice(0, 200), since: tickAt }
                : { status: "up", downtime_ms: now - Date.parse(prev!.since), recovered_at: tickAt },
            dedupeKey: `${event === "down" ? "site_down" : "site_up"}:${tickAt}`,
          });
        } catch (webhookError) {
          console.error(`Queueing the webhook for ${site.domain} failed:`, webhookError);
        }
      }

      if (!embed || !settingsOf(site.domain).uptime_alerts) continue;
      const delivery = await deliver(site.owners, embed, { email: settingsOf(site.domain).email_alerts });
      if (inserted) await db.from("uptime_events").update({ delivery }).eq("id", inserted.id);
    } catch (error) {
      console.error(`Status change handling failed for ${site.domain}:`, error);
    }
  }

  // --- Smart alerts, every 15 minutes ---
  const tick = new Date(now);
  let alerts = 0;
  let signals = 0;
  if (tick.getUTCMinutes() % 15 < 5) {
    for (const site of rotate(sites, Math.floor(now / 900_000))) {
      if (Date.now() - now > ALERT_BUDGET_MS) break;
      try {
        alerts += await evaluateSite(db, site, settingsOf(site.domain), states.get(site.domain)?.status === "down", now);
      } catch (error) {
        console.error(`Alert evaluation failed for ${site.domain}:`, error);
      }
      // Webhook-only signals, in their own try so a failure here can't lose the
      // alerts above, which have already been recorded and DMed.
      try {
        signals += await emitSignals(db, site.domain, settingsOf(site.domain), now);
      } catch (error) {
        console.error(`Signal evaluation failed for ${site.domain}:`, error);
      }
    }
  }
  // Weekly summary: the 09:00-09:14 UTC ticks on Monday; sites not finished in one tick go out on the next.
  if (tick.getUTCDay() === 1 && tick.getUTCHours() === 9 && tick.getUTCMinutes() < 15) {
    try {
      alerts += await sendWeeklySummaries(db, sites, settingsOf, now, now + WEEKLY_BUDGET_MS);
    } catch (error) {
      console.error("Weekly summary failed:", error);
    }
  }

  return { checked: checked.length, skipped: sites.length - checked.length, transitions: changes.length, alerts, signals };
}

/** `items` starting at index `offset % length`, wrapping around. */
function rotate<T>(items: T[], offset: number): T[] {
  if (!items.length) return items;
  const start = offset % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}
