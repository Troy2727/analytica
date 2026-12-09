// Row shapes for the Supabase tables the app reads (see supabase/migrations).

import type { SharedMarker } from "@/lib/markers";

export interface Website {
  id: string;
  name: string; // the bare domain, e.g. "example.com"
  user_id: string;
  created_at: string;
  timezone?: string; // IANA zone for the Audience heatmap (migration 019); 'UTC' by default
}

/** One row per tracked page load (`page_views`). */
export interface PageView {
  id: string;
  domain: string;
  page: string;
  created_at: string;
  city?: string;
  region?: string;
  country?: string;
  country_code?: string | null; // ISO alpha-2 (migration 019); null on older rows the backfill missed
  operating_system?: string;
  device_type?: string;
  browser_name?: string;
  client_session_id?: string | null; // the tracking script's session id; null on rows from before it was sent
  screen_size?: string | null; // "1920x1080" (migration 034); null on older rows
  language?: string | null; // the browser's language tag, "en-US" (migration 034); null on older rows
}

/** One row per browser session (`visits`); `website_id` holds the domain. */
export interface Visit {
  session_id: string;
  event: "session_start" | "session_end" | "pageview";
  created_at: string;
  source: string | null;
  client_session_id?: string | null;
  // Where the visit came from (migration 032); null on older rows and before it.
  medium?: string | null;
  campaign?: string | null;
  referrer?: string | null;
  traffic_type?: string | null;
  visitor_id?: string | null; // the tracking script's visitor id (migration 038); null on older rows
}

/** Visible, focused time on one page view, sent in pieces (`page_engagement`). */
export interface Engagement {
  id: string;
  domain: string;
  page: string;
  client_session_id: string;
  engaged_ms: number;
  created_at: string;
}

export interface EventField {
  name: string;
  value: string;
  inline?: boolean;
}

/** A custom event sent to /api/events (`events`). */
export interface CustomEvent {
  id: string;
  event_name: string;
  website_id: string;
  message: string;
  created_at: string;
  fields?: EventField[];
  domain?: string;
}

/** The `users` row: API key and optional Discord ID for event DMs. */
export interface UserData {
  id: string;
  api: string;
  discord_id?: string;
}

/** Lighthouse results, stored as columns on `websites`. Times are in ms. */
export interface PerformanceMetrics {
  performance: number;
  accessibility: number;
  bestPractices: number;
  seo: number;
  firstContentfulPaint: number;
  largestContentfulPaint: number;
  timeToInteractive: number;
  totalBlockingTime: number;
  cumulativeLayoutShift: number;
  speedIndex: number;
}

/** A goal: tracked sessions that visit a page matching `pattern` (`goals`). */
export interface Goal {
  id: string;
  website_id: string;
  name: string;
  pattern: string; // normalized path, `*` as wildcard
  created_at: string;
}

/** A funnel: 2 to 8 page patterns visited in order within a session (`funnels`). */
export interface Funnel {
  id: string;
  website_id: string;
  name: string;
  steps: string[];
  created_at: string;
}

/** An outbound link click or file download, sent by the tracking script (`link_events`). */
export interface LinkEvent {
  id: string;
  domain: string;
  kind: "outbound" | "download";
  url: string; // origin + path, no query or fragment
  page: string | null;
  client_session_id: string | null;
  created_at: string;
}

/** Core Web Vitals measured in a visitor's browser for one page load (`web_vitals`). Null = not measured. */
export interface WebVital {
  id: string;
  domain: string;
  page: string;
  lcp_ms: number | null;
  inp_ms: number | null;
  cls: number | string | null; // NUMERIC: PostgREST may return it as a string
  fcp_ms: number | null;
  ttfb_ms: number | null;
  country: string | null;
  device_type: string | null;
  browser_name: string | null;
  client_session_id: string | null;
  created_at: string;
}

/** An uncaught error or unhandled promise rejection in a visitor's browser (`js_errors`). */
export interface JsError {
  id: string;
  domain: string;
  page: string;
  name: string; // "TypeError", "UnhandledRejection"...
  message: string;
  stack: string | null;
  file: string | null;
  line: number | null;
  col: number | null;
  country: string | null;
  operating_system: string | null;
  device_type: string | null;
  browser_name: string | null;
  client_session_id: string | null;
  created_at: string;
}

/** One 5-minute check of a site (`uptime_checks`). */
export interface UptimeCheck {
  checked_at: string;
  ok: boolean;
  status_code: number | null;
  response_ms: number | null;
  error: string | null;
}

/** A site's current monitoring status (`uptime_state`). */
export interface UptimeStateRow {
  domain: string;
  status: "up" | "down";
  consecutive_failures: number;
  since: string;
  last_checked_at: string;
}

export type Delivery = "sent" | "no_discord" | "failed" | "capped";

/** A status change (`uptime_events`). */
export interface UptimeEvent {
  id: string;
  status: "up" | "down";
  message: string;
  delivery: Exclude<Delivery, "capped"> | null;
  created_at: string;
}

/** A fired smart alert (`alert_events`). */
export interface AlertEvent {
  id: string;
  kind: "error_spike" | "new_error" | "poor_vital" | "traffic_drop" | "weekly_summary" | "budget_burn";
  key: string | null;
  title: string;
  detail: { summary?: string } & Record<string, unknown>;
  delivery: Delivery;
  created_at: string;
}

/** The events an endpoint can subscribe to. `webhook.test` is sent only by "Send test event". */
export type WebhookEventType =
  | "site_down"
  | "site_up"
  | "traffic_spike"
  | "error_burst"
  | "goal_completed"
  | "web_vital_degraded";

/** One registered receiver (`webhook_endpoints`). The secret itself never reaches the browser. */
export interface WebhookEndpoint {
  id: string;
  domain: string;
  name: string;
  url: string;
  event_types: WebhookEventType[];
  api_version: string;
  enabled: boolean;
  disabled_reason: "manual" | "consecutive_failures" | null;
  disabled_at: string | null;
  consecutive_failures: number;
  /** Last 4 characters of the signing secret, so a row can be identified. */
  secret_hint: string;
  secret_rotated_at: string;
  last_success_at: string | null;
  last_failure_at: string | null;
  created_at: string;
  updated_at: string;
}

/** One delivery attempt (`webhook_deliveries`). A retry is a new row, never an edit. */
export interface WebhookDelivery {
  id: string;
  endpoint_id: string;
  event_id: string;
  event_type: WebhookEventType | "webhook.test";
  /** The first attempt in this chain, or null on the first attempt itself. */
  retry_of: string | null;
  attempt: number;
  trigger_kind: "event" | "retry" | "manual" | "test";
  status: "pending" | "sending" | "delivered" | "failed" | "cancelled";
  scheduled_at: string;
  completed_at: string | null;
  http_status: number | null;
  response_ms: number | null;
  response_excerpt: string | null;
  error: string | null;
  created_at: string;
}

/**
 * What a public share link returns (`/api/share/<domain>/<token>`): one website's
 * traffic with ids removed, URLs without query strings, and session ids replaced
 * by labels that only mean something within one response.
 */
export interface SharedPayload {
  domain: string;
  timeframe: string;
  pageViews: Omit<PageView, "id" | "domain">[];
  visits: Pick<Visit, "created_at" | "source">[];
  engagement: Omit<Engagement, "id" | "domain">[];
  activeUsers: number;
  /** Chart markers: time, label and kind only. */
  markers: SharedMarker[];
  metrics: PerformanceMetrics | null;
}

/** A label and how many times it occurred, for the "top N" lists. */
export interface Tally {
  label: string;
  count: number;
}

export interface LocationTally extends Tally {
  city: string;
  region: string;
  country: string;
}
