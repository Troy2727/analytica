// Server only. Sending one due attempt and deciding what follows it: build the
// signed request, record the outcome, schedule a retry or end the chain, and the
// synchronous test send. Secrets live in webhook-secrets.ts, the queue in
// webhook-queue.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildWebhookDisabledEmbed } from "@/lib/alerts";
import { sendDiscordDm } from "@/lib/discord";
import { signatureHeader } from "@/lib/webhook-crypto";
import { cancelPending, UNIQUE_VIOLATION, type DeliveryRow } from "@/lib/webhook-queue";
import { signingSecrets } from "@/lib/webhook-secrets";
import { sendAttempt, type AttemptResult } from "@/lib/webhook-sender";
import {
  buildEnvelope,
  classifyOutcome,
  DISABLE_AFTER,
  ERROR_TEXT,
  eventIdFromUuid,
  HEADERS,
  isOverPayloadCap,
  nextDelayMs,
  serializeEnvelope,
  TEST_EVENT_TYPE,
  USER_AGENT,
} from "@/lib/webhooks";
import type { WebhookEventType } from "@/types";

type Db = SupabaseClient;

const CONCURRENCY = 10;

interface EndpointRow {
  id: string;
  website_id: string;
  domain: string;
  name: string;
  url: string;
  enabled: boolean;
  consecutive_failures: number;
}


interface EventRow {
  id: string;
  website_id: string;
  domain: string;
  type: string;
  payload: Record<string, unknown>;
  created_at: string;
}


function requestFor(input: {
  endpoint: EndpointRow;
  event: EventRow;
  attempt: number;
  secrets: string[];
  now: number;
}): { body: string; headers: Record<string, string> } {
  const envelope = buildEnvelope({
    eventId: eventIdFromUuid(input.event.id),
    type: input.event.type as WebhookEventType | typeof TEST_EVENT_TYPE,
    createdAt: input.event.created_at,
    domain: input.event.domain,
    data: input.event.payload,
  });
  const body = serializeEnvelope(envelope);
  const timestamp = Math.floor(input.now / 1000);
  return {
    body,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "User-Agent": USER_AGENT,
      [HEADERS.id]: envelope.id,
      [HEADERS.timestamp]: String(timestamp),
      [HEADERS.signature]: signatureHeader(input.secrets, timestamp, body),
      [HEADERS.event]: envelope.type,
      [HEADERS.attempt]: String(input.attempt),
    },
  };
}

async function writeResult(db: Db, deliveryId: string, result: AttemptResult, outcome: "delivered" | "failed"): Promise<void> {
  const { error } = await db
    .from("webhook_deliveries")
    .update({
      status: outcome,
      completed_at: new Date().toISOString(),
      http_status: result.http_status,
      response_ms: result.response_ms,
      response_excerpt: result.response_excerpt,
      error: result.error ? ERROR_TEXT[result.error] : result.http_status && outcome === "failed" ? `HTTP ${result.http_status}` : null,
    })
    .eq("id", deliveryId);
  if (error) throw error;
}

/**
 * Tell the owner once, after the endpoint row already says it is off. This DMs
 * directly rather than through alert-runner's `deliver`, because alert-runner
 * emits webhook events itself and importing it back would make a cycle. An
 * owner with no linked Discord sees only the in-app banner.
 */
async function notifyDisabled(db: Db, endpoint: EndpointRow, lastError: string): Promise<void> {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) return;
  const { data: websites, error } = await db.from("websites").select("user_id").eq("name", endpoint.domain);
  if (error || !websites?.length) return;
  const ids = [...new Set(websites.map((w) => w.user_id as string))];
  const { data: users } = await db.from("users").select("id, discord_id").in("id", ids);
  const embed = buildWebhookDisabledEmbed({
    domain: endpoint.domain,
    endpointName: endpoint.name,
    failures: DISABLE_AFTER,
    lastError,
    at: new Date().toISOString(),
  });
  for (const user of users ?? []) {
    if (!user.discord_id) continue;
    try {
      await sendDiscordDm(user.discord_id as string, embed, token);
    } catch (dmError) {
      console.error("Webhook disable DM failed:", dmError instanceof Error ? dmError.message : dmError);
    }
  }
}

/**
 * Close out one event's retry chain for one endpoint: move the failure counter,
 * and if that turned the endpoint off, say so exactly once.
 */
async function endChain(db: Db, endpoint: EndpointRow, success: boolean, lastError: string): Promise<boolean> {
  const { data, error } = await db.rpc("webhook_record_outcome", {
    p_endpoint: endpoint.id,
    p_success: success,
    p_threshold: DISABLE_AFTER,
  });
  if (error) throw error;
  const disabled = data === true;
  if (disabled) {
    await cancelPending(db, endpoint.id, "endpoint_disabled");
    try {
      await notifyDisabled(db, endpoint, lastError);
    } catch (notifyError) {
      console.error("Webhook disable notice failed:", notifyError);
    }
  }
  return disabled;
}


interface DispatchCounts {
  claimed: number;
  delivered: number;
  failed: number;
  retried: number;
  disabled: number;
}

/**
 * Send one claimed attempt and decide what follows it: another attempt, or the
 * end of the chain. A failed attempt is never edited afterwards; a retry is a
 * new row, so the log keeps every try.
 */
async function processDelivery(db: Db, delivery: DeliveryRow, counts: DispatchCounts, now: number): Promise<void> {
  const { data: endpointData, error: endpointError } = await db
    .from("webhook_endpoints")
    .select("id, website_id, domain, name, url, enabled, consecutive_failures")
    .eq("id", delivery.endpoint_id)
    .maybeSingle();
  if (endpointError) throw endpointError;
  const endpoint = endpointData as EndpointRow | null;
  if (!endpoint) return; // deleted while queued; its rows go with it

  if (!endpoint.enabled && delivery.trigger_kind !== "test") {
    await db
      .from("webhook_deliveries")
      .update({ status: "cancelled", completed_at: new Date().toISOString(), error: ERROR_TEXT.endpoint_disabled })
      .eq("id", delivery.id);
    return;
  }

  const { data: eventData, error: eventError } = await db
    .from("webhook_events")
    .select("id, website_id, domain, type, payload, created_at")
    .eq("id", delivery.event_id)
    .maybeSingle();
  if (eventError) throw eventError;
  const event = eventData as EventRow | null;
  if (!event) return;

  const secrets = await signingSecrets(db, endpoint.id);
  if (!secrets.length) {
    await writeResult(db, delivery.id, { ok: false, http_status: null, response_ms: null, response_excerpt: null, error: "invalid_url", retryAfterMs: null }, "failed");
    counts.failed++;
    return;
  }

  const { body, headers } = requestFor({ endpoint, event, attempt: delivery.attempt, secrets, now });
  if (isOverPayloadCap(body)) {
    // Truncation in the builders should prevent this; failing loudly beats sending garbage.
    await writeResult(db, delivery.id, { ok: false, http_status: null, response_ms: null, response_excerpt: null, error: "invalid_url", retryAfterMs: null }, "failed");
    counts.failed++;
    return;
  }

  const result = await sendAttempt({ url: endpoint.url, body, headers, now });
  const outcome = classifyOutcome(result);
  const errorText = result.error ? ERROR_TEXT[result.error] : result.http_status ? `HTTP ${result.http_status}` : "Network error";

  if (outcome === "delivered") {
    await writeResult(db, delivery.id, result, "delivered");
    counts.delivered++;
    // A test send proves the endpoint works but isn't live traffic, so it
    // neither clears nor adds to the failure count.
    if (delivery.trigger_kind !== "test") await endChain(db, endpoint, true, errorText);
    return;
  }

  await writeResult(db, delivery.id, result, "failed");
  counts.failed++;

  // Tests and manual resends are one-shot: the owner is watching and can retry.
  if (delivery.trigger_kind === "test" || delivery.trigger_kind === "manual") return;

  const delay = outcome === "retryable" ? nextDelayMs(delivery.attempt, result.retryAfterMs) : null;
  if (delay === null) {
    if (await endChain(db, endpoint, false, errorText)) counts.disabled++;
    return;
  }

  const { error: retryError } = await db.from("webhook_deliveries").insert({
    endpoint_id: delivery.endpoint_id,
    event_id: delivery.event_id,
    website_id: delivery.website_id,
    domain: delivery.domain,
    event_type: delivery.event_type,
    retry_of: delivery.retry_of ?? delivery.id,
    attempt: delivery.attempt + 1,
    trigger_kind: "retry" as const,
    status: "pending" as const,
    scheduled_at: new Date(now + delay).toISOString(),
  });
  if (retryError) {
    if (retryError.code !== UNIQUE_VIOLATION) throw retryError;
    return; // another worker already queued this attempt
  }
  counts.retried++;
}

/** Claim what is due and work through it until the time budget runs out. */
export async function dispatchDue(db: Db, deadline: number, limit = 50): Promise<DispatchCounts> {
  const counts: DispatchCounts = { claimed: 0, delivered: 0, failed: 0, retried: 0, disabled: 0 };
  const { data, error } = await db.rpc("claim_webhook_deliveries", { p_limit: limit });
  if (error) throw error;
  const claimed = (data ?? []) as DeliveryRow[];
  counts.claimed = claimed.length;

  let next = 0;
  const worker = async () => {
    while (next < claimed.length && Date.now() < deadline) {
      const delivery = claimed[next++];
      try {
        await processDelivery(db, delivery, counts, Date.now());
      } catch (workError) {
        // Leave the row in `sending`: the 2-minute stale lock hands it back.
        console.error(`Webhook delivery ${delivery.id} failed:`, workError);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, claimed.length) }, worker));
  return counts;
}

export interface TestResult {
  delivery_id: string;
  status: "delivered" | "failed";
  http_status: number | null;
  response_ms: number | null;
  response_excerpt: string | null;
  error: string | null;
}

/**
 * Send a synthetic event now and hand the result straight back, so an owner can
 * prove an endpoint works without waiting for a real outage. Works on a disabled
 * endpoint, so a fix can be checked before turning it back on.
 */
export async function sendTest(db: Db, endpoint: EndpointRow): Promise<TestResult> {
  const now = Date.now();
  const { data: event, error } = await db
    .from("webhook_events")
    .insert({
      website_id: endpoint.website_id,
      domain: endpoint.domain,
      type: TEST_EVENT_TYPE,
      payload: { message: "This is a test event from Analytica.", endpoint_id: endpoint.id },
    })
    .select("id, domain, type, payload, created_at")
    .single();
  if (error) throw error;

  const { data: delivery, error: deliveryError } = await db
    .from("webhook_deliveries")
    .insert({
      endpoint_id: endpoint.id,
      event_id: event.id as string,
      website_id: endpoint.website_id,
      domain: endpoint.domain,
      event_type: TEST_EVENT_TYPE,
      attempt: 1,
      trigger_kind: "test" as const,
      status: "sending" as const,
      started_at: new Date(now).toISOString(),
      locked_at: new Date(now).toISOString(),
    })
    .select("id")
    .single();
  if (deliveryError) throw deliveryError;

  const secrets = await signingSecrets(db, endpoint.id);
  const { body, headers } = requestFor({ endpoint, event: event as EventRow, attempt: 1, secrets, now });
  const result = await sendAttempt({ url: endpoint.url, body, headers, now });
  const outcome = classifyOutcome(result) === "delivered" ? "delivered" : "failed";
  await writeResult(db, delivery.id as string, result, outcome);

  return {
    delivery_id: delivery.id as string,
    status: outcome,
    http_status: result.http_status,
    response_ms: result.response_ms,
    response_excerpt: result.response_excerpt,
    error: result.error ? ERROR_TEXT[result.error] : outcome === "failed" && result.http_status ? `HTTP ${result.http_status}` : null,
  };
}
