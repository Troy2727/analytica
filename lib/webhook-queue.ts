// Server only. Recording an event and what is queued against it: the first
// attempt per subscribed owner, a manual resend, and cancelling what is still
// pending. Split out of webhook-dispatch.ts as pure code motion.
//
// The order is always record first, then act, like the monitor and the alert
// runner: the event row and its pending attempts exist before anything leaves
// the server, so a crash part-way can never lose an event or send it twice
// without a record of it.

import type { SupabaseClient } from "@supabase/supabase-js";
import { ERROR_TEXT, truncate, type WebhookErrorCode, type WebhookEventData } from "@/lib/webhooks";
import type { WebhookEventType } from "@/types";

type Db = SupabaseClient;

/** A unique-violation from Postgres: the row is already there, which is fine. */
export const UNIQUE_VIOLATION = "23505";

export interface DeliveryRow {
  id: string;
  endpoint_id: string;
  event_id: string;
  website_id: string;
  domain: string;
  event_type: string;
  retry_of: string | null;
  attempt: number;
  trigger_kind: "event" | "retry" | "manual" | "test";
}


/**
 * Record one event and queue a first attempt for every enabled endpoint that
 * subscribes to it. `dedupeKey` makes a second call for the same logical event
 * a no-op, so a detector that runs twice in a window can't double-send.
 */
export async function enqueueWebhookEvent(
  db: Db,
  input: {
    domain: string;
    type: WebhookEventType;
    data: WebhookEventData;
    dedupeKey?: string | null;
    createdAt?: string;
    /** Record for this one website only. Omitted, every subscribed owner of the domain gets their own event. */
    websiteId?: string;
  }
): Promise<{ events: number; queued: number }> {
  let query = db
    .from("webhook_endpoints")
    .select("id, website_id")
    .eq("domain", input.domain)
    .eq("enabled", true)
    .contains("event_types", [input.type]);
  if (input.websiteId) query = query.eq("website_id", input.websiteId);
  const { data: endpoints, error: endpointError } = await query;
  if (endpointError) throw endpointError;
  // Nothing subscribes, so there is nothing worth recording.
  if (!endpoints?.length) return { events: 0, queued: 0 };

  // One event row per owner. A domain can have several owners, and an event row
  // is what row-level security authorizes on, so a shared row would be readable
  // by every owner of the name. The payload is the same; the ownership is not.
  const byWebsite = new Map<string, string[]>();
  for (const endpoint of endpoints) {
    const websiteId = endpoint.website_id as string;
    byWebsite.set(websiteId, [...(byWebsite.get(websiteId) ?? []), endpoint.id as string]);
  }

  let events = 0;
  let queued = 0;
  // One owner's failure must not drop the owners iterated after them: the
  // single-insert version this replaced was all-or-nothing, so keep going and
  // only fail the call if no owner was recorded at all.
  let failure: unknown = null;
  for (const [websiteId, endpointIds] of byWebsite) {
    try {
      const { data: event, error } = await db
        .from("webhook_events")
        .insert({
          website_id: websiteId,
          domain: input.domain,
          type: input.type,
          payload: input.data,
          dedupe_key: input.dedupeKey ? truncate(input.dedupeKey, 300) : null,
          ...(input.createdAt ? { created_at: input.createdAt } : {}),
        })
        .select("id")
        .single();
      if (error) {
        // Already recorded for this owner; their other endpoints already have rows.
        if (error.code === UNIQUE_VIOLATION) continue;
        throw error;
      }
      events += 1;

      const { error: queueError } = await db.from("webhook_deliveries").insert(
        endpointIds.map((endpointId) => ({
          endpoint_id: endpointId,
          event_id: event.id as string,
          website_id: websiteId,
          domain: input.domain,
          event_type: input.type,
          attempt: 1,
          trigger_kind: "event" as const,
          status: "pending" as const,
        }))
      );
      if (queueError && queueError.code !== UNIQUE_VIOLATION) throw queueError;
      queued += endpointIds.length;
    } catch (error) {
      console.error(`Recording the ${input.type} webhook event for website ${websiteId} failed:`, error);
      failure ??= error;
    }
  }
  if (failure && events === 0) throw failure;
  return { events, queued };
}


/** Mark queued attempts cancelled, with the reason the owner sees in the log. */
export async function cancelPending(db: Db, endpointId: string, reason: Extract<WebhookErrorCode, "endpoint_changed" | "endpoint_disabled">): Promise<void> {
  const { error } = await db
    .from("webhook_deliveries")
    .update({ status: "cancelled", completed_at: new Date().toISOString(), error: ERROR_TEXT[reason] })
    .eq("endpoint_id", endpointId)
    .in("status", ["pending"]);
  if (error) throw error;
}


/**
 * Queue a manual resend of a failed attempt. It ignores the attempt cap, since
 * the owner asked for it, and schedules no automatic retries of its own.
 */
export async function queueManualRetry(
  db: Db,
  deliveryId: string,
  /**
   * The caller's verified website. Filtering here rather than only in the route
   * means a future caller cannot forget the check: the row simply isn't found.
   */
  websiteId: string
): Promise<{ ok: true; id: string } | { ok: false; error: "not_found" | "rate_limited" | "bad_request" }> {
  const { data: rowData, error } = await db
    .from("webhook_deliveries")
    .select("id, endpoint_id, event_id, website_id, domain, event_type, retry_of, attempt, status, created_at")
    .eq("id", deliveryId)
    .eq("website_id", websiteId)
    .maybeSingle();
  if (error) throw error;
  const row = rowData as (DeliveryRow & { status: string; created_at: string }) | null;
  if (!row || row.status !== "failed") return { ok: false, error: "not_found" };
  if (Date.now() - Date.parse(row.created_at) > 30 * 24 * 3_600_000) return { ok: false, error: "bad_request" };

  const { data: endpoint } = await db.from("webhook_endpoints").select("enabled").eq("id", row.endpoint_id).maybeSingle();
  if (!endpoint?.enabled) return { ok: false, error: "bad_request" };

  const tenMinutesAgo = new Date(Date.now() - 600_000).toISOString();
  const { count, error: countError } = await db
    .from("webhook_deliveries")
    .select("id", { count: "exact", head: true })
    .eq("endpoint_id", row.endpoint_id)
    .eq("trigger_kind", "manual")
    .gte("created_at", tenMinutesAgo);
  if (countError) throw countError;
  if ((count ?? 0) >= 10) return { ok: false, error: "rate_limited" };

  const root = row.retry_of ?? row.id;
  const { data: chain, error: chainError } = await db
    .from("webhook_deliveries")
    .select("attempt")
    .eq("endpoint_id", row.endpoint_id)
    .eq("event_id", row.event_id)
    .order("attempt", { ascending: false })
    .limit(1);
  if (chainError) throw chainError;
  const attempt = Math.min((chain?.[0]?.attempt ?? row.attempt) + 1, 50);

  const { data: inserted, error: insertError } = await db
    .from("webhook_deliveries")
    .insert({
      endpoint_id: row.endpoint_id,
      event_id: row.event_id,
      website_id: row.website_id,
      domain: row.domain,
      event_type: row.event_type,
      retry_of: root,
      attempt,
      trigger_kind: "manual" as const,
      status: "pending" as const,
    })
    .select("id")
    .single();
  if (insertError) {
    if (insertError.code === UNIQUE_VIOLATION) return { ok: false, error: "bad_request" };
    throw insertError;
  }
  return { ok: true, id: inserted.id as string };
}
