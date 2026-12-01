// Outbound webhooks: the pure parts, shared by the API routes, the dispatcher
// and the panel. No I/O and no node:crypto here, so a client component can
// import the labels without pulling server-only code into the browser bundle.
// Signing and encryption live in lib/webhook-crypto.ts.

import { isPrivateAddress } from "@/lib/uptime";
import type { WebhookDelivery, WebhookEndpoint, WebhookEventType } from "@/types";

/** Six attempts spread over about 8.5 hours (R25). */
export const MAX_ATTEMPTS = 6;
/** Events whose whole retry chain failed before an endpoint turns itself off. */
export const DISABLE_AFTER = 10;
export const TIMEOUT_MS = 10_000;
export const MAX_PAYLOAD_BYTES = 65_536;
export const MAX_ENDPOINTS = 5;
/** Receivers must reject a timestamp further than this from their own clock. */
export const SIGNATURE_TOLERANCE_S = 300;
/** How much of the receiver's response body is read, and how much of it is stored. */
export const MAX_RESPONSE_BYTES = 4_096;
export const MAX_EXCERPT_CHARS = 1_024;
export const API_VERSION = "1";
export const USER_AGENT = "AnalyticaWebhooks/1.0 (+https://analytica-phi.vercel.app)";

export const EVENT_TYPES = [
  "site_down",
  "site_up",
  "traffic_spike",
  "error_burst",
  "goal_completed",
  "web_vital_degraded",
] as const satisfies readonly WebhookEventType[];

/**
 * The types an owner can subscribe to today. `traffic_spike` and
 * `goal_completed` are in the schema and the type union so adding them later
 * needs no migration, but nothing on the server detects them yet: traffic
 * alerts only look for drops, and goals are computed in the browser. Offering
 * them now would mean a switch that silently never fires.
 */
export const AVAILABLE_EVENT_TYPES = [
  "site_down",
  "site_up",
  "error_burst",
  "web_vital_degraded",
] as const satisfies readonly WebhookEventType[];

/** The synthetic type "Send test event" uses. It can't be subscribed to. */
export const TEST_EVENT_TYPE = "webhook.test";

export const EVENT_LABELS: Record<WebhookEventType | typeof TEST_EVENT_TYPE, string> = {
  site_down: "Site down",
  site_up: "Site back up",
  traffic_spike: "Traffic spike",
  error_burst: "JavaScript error burst",
  goal_completed: "Goal completed",
  web_vital_degraded: "Web Vital degraded",
  "webhook.test": "Test event",
};

export const EVENT_DESCRIPTIONS: Record<WebhookEventType, string> = {
  site_down: "Your site stopped responding to our checks",
  site_up: "Your site started responding again",
  traffic_spike: "Page views jumped well above the previous window",
  error_burst: "A burst of JavaScript errors from real visitors",
  goal_completed: "One of your goals was completed",
  web_vital_degraded: "A Web Vital stayed in the poor range",
};

export const HEADERS = {
  id: "Analytica-Webhook-Id",
  timestamp: "Analytica-Webhook-Timestamp",
  signature: "Analytica-Webhook-Signature",
  event: "Analytica-Webhook-Event",
  attempt: "Analytica-Webhook-Attempt",
} as const;

/** Stable machine-readable reasons an attempt failed without an HTTP status. */
export type WebhookErrorCode =
  | "dns_failed"
  | "timeout"
  | "connection_refused"
  | "connection_reset"
  | "tls_error"
  | "network_error"
  | "blocked_address"
  | "invalid_url"
  | "redirect_not_followed"
  | "endpoint_changed"
  | "endpoint_disabled";

/** What the owner reads in the log and the test result, per error code. */
export const ERROR_TEXT: Record<WebhookErrorCode, string> = {
  dns_failed: "Couldn't resolve the host",
  timeout: `Timed out after ${TIMEOUT_MS / 1000} s`,
  connection_refused: "Connection refused",
  connection_reset: "Connection reset",
  tls_error: "TLS error",
  network_error: "Network error",
  blocked_address: "Address not allowed",
  invalid_url: "The address is no longer valid",
  redirect_not_followed: "Redirects aren't followed. Use the final URL.",
  endpoint_changed: "Cancelled: the endpoint's address changed",
  endpoint_disabled: "Cancelled: the endpoint was turned off",
};

const RETRYABLE_ERRORS = new Set<WebhookErrorCode>([
  "dns_failed",
  "timeout",
  "connection_refused",
  "connection_reset",
  "tls_error",
  "network_error",
]);

/** 408 and 425 and 429 mean "later", so they retry; every other 4xx is a refusal. */
const RETRYABLE_STATUSES = new Set([408, 425, 429]);

export type OutcomeClass = "delivered" | "retryable" | "terminal";

/**
 * A 5xx or a timeout says the receiver is unwell and we should ask again; a 4xx
 * says it understood and refused, so repeating it only makes noise on both ends.
 */
export function classifyOutcome(result: { http_status: number | null; error: WebhookErrorCode | null }): OutcomeClass {
  const { http_status: status, error } = result;
  if (status !== null) {
    if (status >= 200 && status <= 299) return "delivered";
    if (status >= 300 && status <= 399) return "terminal"; // redirects are never followed
    if (RETRYABLE_STATUSES.has(status)) return "retryable";
    if (status >= 500 && status <= 599) return "retryable";
    return "terminal";
  }
  if (error && RETRYABLE_ERRORS.has(error)) return "retryable";
  return "terminal";
}

/** Delay before attempt n+1, counted from when attempt n failed. */
const BACKOFF_MS = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000];
const MAX_BACKOFF_MS = 21_600_000;

/**
 * How long to wait before retrying, or null once the attempt cap is reached.
 * `random` is injectable so the jitter is testable.
 */
export function nextDelayMs(
  failedAttempt: number,
  retryAfterMs: number | null = null,
  random: () => number = Math.random
): number | null {
  if (failedAttempt >= MAX_ATTEMPTS || failedAttempt < 1) return null;
  const base = BACKOFF_MS[failedAttempt - 1];
  const jittered = Math.round(base * (0.9 + random() * 0.2));
  // A receiver asking for longer is honoured, but never past the 6-hour ceiling.
  if (retryAfterMs !== null && retryAfterMs > jittered) return Math.min(retryAfterMs, MAX_BACKOFF_MS);
  return jittered;
}

/** `Retry-After` is either whole seconds or an HTTP date. Anything else is ignored. */
export function parseRetryAfter(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return Math.min(Number(trimmed) * 1000, MAX_BACKOFF_MS);
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.min(at - now, MAX_BACKOFF_MS));
}

const BLOCKED_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home.arpa"];

export type ValidationError = "invalid_name" | "invalid_events" | "invalid_url";

/**
 * Save-time URL rules (R3). This is not the whole SSRF defence: DNS can change
 * after a save, so lib/webhook-sender.ts resolves and checks again on every send.
 */
export function validateUrl(raw: string): { ok: true; url: string } | { ok: false; error: "invalid_url" } {
  const bad = { ok: false, error: "invalid_url" } as const;
  if (typeof raw !== "string" || raw.length < 9 || raw.length > 2048) return bad;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return bad;
  }
  // Payloads carry site data and a signature that only means something over TLS.
  if (parsed.protocol !== "https:") return bad;
  if (parsed.username || parsed.password) return bad;
  if (parsed.hash) return bad;
  if (parsed.port) {
    const port = Number(parsed.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return bad;
  }
  const host = parsed.hostname.toLowerCase();
  if (!host) return bad;
  // URL keeps IPv6 literals in brackets.
  const literal = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  const isIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(literal);
  const isIpv6 = host.startsWith("[");
  if (isIpv4 || isIpv6) {
    if (isPrivateAddress(literal)) return bad;
  } else {
    // A name with no dot is internal by convention (and can't have a public certificate).
    if (!host.includes(".")) return bad;
    if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return bad;
    if (host.endsWith(".")) return bad;
  }
  if (parsed.href.length > 2048) return bad;
  return { ok: true, url: parsed.href };
}

/** The form the uniqueness index compares, so the same address can't be added twice. */
export function normalizeUrl(raw: string): string | null {
  const checked = validateUrl(raw);
  return checked.ok ? checked.url : null;
}

export interface EndpointInput {
  name: string;
  url: string;
  event_types: string[];
}

export function validateEndpointInput(
  input: Partial<EndpointInput>
): { ok: true; value: { name: string; url: string; event_types: WebhookEventType[] } } | { ok: false; error: ValidationError } {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 1 || name.length > 60) return { ok: false, error: "invalid_name" };

  const types = Array.isArray(input.event_types) ? input.event_types : [];
  const unique = [...new Set(types)];
  // Only the types something actually fires: a subscription to a type no
  // detector emits would look enabled and never deliver.
  const known = AVAILABLE_EVENT_TYPES as readonly string[];
  if (unique.length < 1 || unique.length > known.length || unique.some((t) => !known.includes(t))) {
    return { ok: false, error: "invalid_events" };
  }

  const url = validateUrl(typeof input.url === "string" ? input.url.trim() : "");
  if (!url.ok) return { ok: false, error: "invalid_url" };

  return { ok: true, value: { name, url: url.url, event_types: unique as WebhookEventType[] } };
}

/** Cut a string to `max` characters so one long message can't blow the payload cap. */
export function truncate(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max);
}

export type WebhookEventData =
  | { status: "down"; reason: string; since: string }
  | { status: "up"; downtime_ms: number; recovered_at: string }
  | { window_hours: number; page_views: number; previous_page_views: number; factor: number }
  | {
      window_minutes: number;
      occurrences: number;
      sessions: number;
      baseline_per_hour: number;
      top: { name: string; message: string } | null;
    }
  | { goal: { id: string; name: string; pattern: string }; conversions: number; window_start: string; window_end: string }
  | { metric: string; p75: number; samples: number; rating: "poor" }
  | { message: string; endpoint_id: string };

export interface WebhookEnvelope {
  id: string;
  object: "event";
  api_version: string;
  type: WebhookEventType | typeof TEST_EVENT_TYPE;
  created_at: string;
  test: boolean;
  site: { domain: string };
  data: WebhookEventData | Record<string, unknown>;
}

/**
 * The envelope, with its keys in a fixed order. The order matters because the
 * exact bytes we send are the bytes we sign.
 */
export function buildEnvelope(input: {
  eventId: string;
  type: WebhookEventType | typeof TEST_EVENT_TYPE;
  createdAt: string;
  domain: string;
  data: WebhookEventData | Record<string, unknown>;
}): WebhookEnvelope {
  return {
    id: input.eventId,
    object: "event",
    api_version: API_VERSION,
    type: input.type,
    created_at: input.createdAt,
    test: input.type === TEST_EVENT_TYPE,
    site: { domain: input.domain },
    data: input.data,
  };
}

/** Compact JSON: no insignificant whitespace, and byte-identical across calls. */
export function serializeEnvelope(envelope: WebhookEnvelope): string {
  return JSON.stringify(envelope);
}

/** `evt_` plus 32 hex characters, taken from a UUID so no extra entropy source is needed. */
export function eventIdFromUuid(uuid: string): string {
  return `evt_${uuid.replace(/-/g, "")}`;
}

export function isOverPayloadCap(body: string): boolean {
  return Buffer.byteLength(body, "utf8") > MAX_PAYLOAD_BYTES;
}

/** What the panel shows as an endpoint's state. */
export function endpointState(endpoint: Pick<WebhookEndpoint, "enabled" | "disabled_reason" | "consecutive_failures">):
  | "active"
  | "failing"
  | "disabled_manual"
  | "disabled_auto" {
  if (!endpoint.enabled) return endpoint.disabled_reason === "consecutive_failures" ? "disabled_auto" : "disabled_manual";
  return endpoint.consecutive_failures > 0 ? "failing" : "active";
}

/** Only a failed attempt can be resent, matching the "succeeded runs can't be retried" rule. */
export function canResend(delivery: Pick<WebhookDelivery, "status">): boolean {
  return delivery.status === "failed";
}
