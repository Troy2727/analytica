// Server only. The two webhook events nothing else produces: a traffic spike
// and a goal conversion. The other four ride on detection that already runs
// (uptime transitions in the monitor route, error spikes and poor Web Vitals in
// the alert runner), which is why they live there and these live here.
//
// Traffic spikes are the mirror of `detectTrafficDrop`: the alert rules only
// ever looked for drops. Goals were only ever computed in the browser, so this
// is the first time they are evaluated on the server; the matching itself is
// the same pure code the dashboard uses, so a webhook and the Goals tab can
// never disagree about what counts as a conversion.
//
// Everything here is keyed on `website_id`, never on the domain string. A
// domain can be held by more than one account (`websites.name` is not unique),
// and goals belong to one website, so evaluating per domain would put one
// owner's goal names and URL patterns into another owner's webhook. Page views
// are domain-keyed and already shared by every owner of the name, so the spike
// numbers are the same for each of them; the event, its cooldown and its
// delivery are still per owner.

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildSessions } from "@/lib/analytics";
import { THRESHOLDS, type AlertSettings } from "@/lib/alerts";
import { goalStats, sessionPaths, type SessionPaths } from "@/lib/goals";
import { enqueueWebhookEvent } from "@/lib/webhook-dispatch";
import type { PageView } from "@/types";

type Db = SupabaseClient;

/** One evaluation window: the cadence of the monitor route's 15-minute block. */
export const SIGNAL_WINDOW_MS = 15 * 60_000;

const iso = (ms: number) => new Date(ms).toISOString();

export interface GoalRow {
  id: string;
  name: string;
  pattern: string;
}

export interface GoalConversion {
  goal: GoalRow;
  conversions: number;
}

/**
 * Page views in the last 6 h against the 6 h before them: at least 3x, and the
 * earlier window needs enough views to compare against, so a site going from 1
 * view to 5 is not a spike. `factor` is only meaningful when `fire` is true.
 */
export function detectTrafficSpike(current: number, previous: number) {
  const { minPrevious, spikeFactor } = THRESHOLDS.traffic;
  return {
    fire: previous >= minPrevious && current >= previous * spikeFactor,
    factor: previous > 0 ? Math.round((current / previous) * 10) / 10 : 0,
  };
}

/**
 * One entry per goal that converted at least once, aggregated over the window.
 * A conversion is a session with at least one matching page view, the same
 * `uniques` the Goals tab shows, not a count of matching views.
 */
export function goalConversions(paths: SessionPaths, goals: GoalRow[]): GoalConversion[] {
  return goals
    .map((goal) => ({ goal, conversions: goalStats(paths, goal.pattern).uniques }))
    .filter((entry) => entry.conversions >= 1);
}

async function countViews(db: Db, domain: string, from: number, to: number): Promise<number> {
  const { count, error } = await db
    .from("page_views")
    .select("*", { count: "exact", head: true })
    .eq("domain", domain)
    .gte("created_at", iso(from))
    .lt("created_at", iso(to));
  if (error) throw error;
  return count ?? 0;
}

/** Page views in the window, 1000 per page, at most 10 pages, like `vitalsSince`. */
async function viewsIn(db: Db, domain: string, from: number, to: number): Promise<PageView[]> {
  const rows: PageView[] = [];
  for (let page = 0; page < 10; page++) {
    const { data, error } = await db
      .from("page_views")
      .select("page, created_at, client_session_id")
      .eq("domain", domain)
      .gte("created_at", iso(from))
      .lt("created_at", iso(to))
      .order("created_at", { ascending: false })
      .range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    rows.push(...((data ?? []) as PageView[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

async function emitTrafficSpike(db: Db, websiteId: string, domain: string, now: number): Promise<number> {
  // The 24 h cooldown has to live in `webhook_events`: a traffic spike is not an
  // alert kind, so it never writes the `alert_events` row that `lastFired` reads.
  const { data: recent, error } = await db
    .from("webhook_events")
    .select("id")
    .eq("website_id", websiteId)
    .eq("type", "traffic_spike")
    .gte("created_at", iso(now - THRESHOLDS.cooldownMs.traffic))
    .limit(1);
  if (error) throw error;
  if (recent?.length) return 0;

  const span = THRESHOLDS.traffic.windowMs;
  const [current, previous] = await Promise.all([
    countViews(db, domain, now - span, now),
    countViews(db, domain, now - 2 * span, now - span),
  ]);
  const spike = detectTrafficSpike(current, previous);
  if (!spike.fire) return 0;

  const { queued } = await enqueueWebhookEvent(db, {
    domain,
    websiteId,
    type: "traffic_spike",
    data: {
      window_hours: span / 3_600_000,
      page_views: current,
      previous_page_views: previous,
      factor: spike.factor,
    },
    dedupeKey: `traffic_spike:${Math.floor(now / SIGNAL_WINDOW_MS)}`,
  });
  return queued ? 1 : 0;
}

async function emitGoalCompletions(db: Db, websiteId: string, domain: string, now: number): Promise<number> {
  // This website's goals only. Scoping by domain instead would read every
  // owner's goals and deliver them to whichever owner subscribed.
  const { data: goalData, error: goalError } = await db
    .from("goals")
    .select("id, name, pattern")
    .eq("website_id", websiteId);
  if (goalError) throw goalError;
  const goals = (goalData ?? []) as GoalRow[];
  if (!goals.length) return 0;

  const from = now - SIGNAL_WINDOW_MS;
  const views = await viewsIn(db, domain, from, now);
  if (!views.length) return 0;

  const paths = sessionPaths(buildSessions(views));
  // One window, one event per goal: the key is the window, so a tick that runs
  // twice cannot produce two events for the same goal.
  const window = Math.floor(now / SIGNAL_WINDOW_MS);
  let emitted = 0;
  for (const { goal, conversions } of goalConversions(paths, goals)) {
    const { queued } = await enqueueWebhookEvent(db, {
      domain,
      websiteId,
      type: "goal_completed",
      data: {
        goal: { id: goal.id, name: goal.name, pattern: goal.pattern },
        conversions,
        window_start: iso(from),
        window_end: iso(now),
      },
      dedupeKey: `goal_completed:${goal.id}:${window}`,
    });
    if (queued) emitted += 1;
  }
  return emitted;
}

/** One owner's signals. Nothing is computed unless their own endpoints subscribe. */
async function emitForWebsite(
  db: Db,
  websiteId: string,
  domain: string,
  settings: AlertSettings,
  now: number
): Promise<number> {
  const { data: endpoints, error } = await db
    .from("webhook_endpoints")
    .select("event_types")
    .eq("website_id", websiteId)
    .eq("enabled", true);
  if (error) throw error;
  const subscribed = new Set((endpoints ?? []).flatMap((row) => row.event_types as string[]));

  // A spike is a traffic rule, so the site's traffic toggle governs it. Goals
  // have no toggle: subscribing to the event is the opt-in.
  const wantsSpike = subscribed.has("traffic_spike") && settings.traffic_alerts;
  const wantsGoals = subscribed.has("goal_completed");
  if (!wantsSpike && !wantsGoals) return 0;

  let emitted = 0;
  if (wantsSpike) emitted += await emitTrafficSpike(db, websiteId, domain, now);
  if (wantsGoals) emitted += await emitGoalCompletions(db, websiteId, domain, now);
  return emitted;
}

/**
 * Evaluate both signals for every owner of one domain, each on their own rows.
 * Returns how many events were recorded. A domain whose owners have no webhooks
 * costs one small query per owner instead of counting its page views.
 */
export async function emitSignals(db: Db, domain: string, settings: AlertSettings, now: number): Promise<number> {
  const { data: sites, error } = await db.from("websites").select("id").eq("name", domain);
  if (error) throw error;

  let emitted = 0;
  for (const site of sites ?? []) {
    emitted += await emitForWebsite(db, site.id as string, domain, settings, now);
  }
  return emitted;
}
