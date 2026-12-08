// Smart alerts: the rules /api/monitor evaluates on each site's own analytics
// (error spikes, new error types, poor real-user Web Vitals, traffic below its
// normal range, health-target budget burn),
// their cooldowns, and the Discord messages for alerts and uptime changes.
// Pure: no database or network access here.

import type { APIEmbed, APIEmbedField } from "discord-api-types/v10";
import { formatBudget, formatBurn, formatMinutes, formatTarget, KINDS, type BurnLevel, type HealthKind } from "@/lib/health-targets";
import { formatDuration } from "@/lib/uptime";
import { formatVital, percentile, rate, valuesOf, VITALS, type VitalKey } from "@/lib/web-vitals";
import type { AlertEvent, WebVital } from "@/types";

export type AlertKind = AlertEvent["kind"];

export interface AlertSettings {
  uptime_alerts: boolean;
  error_alerts: boolean;
  vitals_alerts: boolean;
  traffic_alerts: boolean;
  weekly_summary: boolean;
  email_alerts: boolean; // also email alerts to the owner (migration 035)
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  uptime_alerts: true,
  error_alerts: true,
  vitals_alerts: true,
  traffic_alerts: true,
  weekly_summary: true,
  email_alerts: true,
};

const HOUR = 3_600_000;

/** Every number the rules use. Starting values, to be tuned once there is alert history. */
export const THRESHOLDS = {
  spike: { minCount: 10, minSessions: 3, factor: 3, windowMs: HOUR, baselineHours: 24 },
  newError: { minCount: 2, lookbackMs: 7 * 24 * HOUR, maxListed: 5 },
  vitals: { bucketMs: 2 * HOUR, buckets: 3, minSamplesPerBucket: 5 },
  // Used by the traffic_spike webhook signal; the drop alert lives in lib/traffic-forecast.ts.
  traffic: { windowMs: 6 * HOUR, minPrevious: 50, spikeFactor: 3 },
  cooldownMs: { spike: 6 * HOUR, newErrorFingerprint: 7 * 24 * HOUR, newErrorPerSite: HOUR, vital: 24 * HOUR, traffic: 24 * HOUR },
  dailyCap: 10,
} as const;

/** The site's toggles; anything not stored is on. */
export function resolveSettings(row: Partial<AlertSettings> | null): AlertSettings {
  const settings = { ...DEFAULT_ALERT_SETTINGS };
  for (const key of Object.keys(settings) as (keyof AlertSettings)[]) {
    if (typeof row?.[key] === "boolean") settings[key] = row[key] as boolean;
  }
  return settings;
}

// --- Errors ---

/** Identifies an error type: ids and numbers replaced, so "chunk 123 failed" and "chunk 456 failed" match. */
export function errorFingerprint(name: string, message: string): string {
  return `${name}: ${message}`
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>")
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/g, "<id>")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

export interface ErrorGroupCount {
  name: string;
  message: string;
  occurrences: number;
  sessions: number;
}
export interface FingerprintGroup extends ErrorGroupCount {
  fingerprint: string;
}

/** Name+message groups merged by fingerprint; name and message come from the most frequent member. */
export function fingerprintGroups(groups: ErrorGroupCount[]): FingerprintGroup[] {
  const merged = new Map<string, FingerprintGroup & { top: number }>();
  for (const g of groups) {
    const fingerprint = errorFingerprint(g.name, g.message);
    const current = merged.get(fingerprint);
    if (!current) {
      merged.set(fingerprint, { ...g, fingerprint, top: g.occurrences });
      continue;
    }
    current.occurrences += g.occurrences;
    current.sessions += g.sessions;
    if (g.occurrences > current.top) Object.assign(current, { name: g.name, message: g.message, top: g.occurrences });
  }
  return [...merged.values()]
    .map((g) => ({ fingerprint: g.fingerprint, name: g.name, message: g.message, occurrences: g.occurrences, sessions: g.sessions }))
    .sort((a, b) => b.occurrences - a.occurrences);
}

/** Last hour vs the hourly average of the 24 h before it, with absolute minimums. */
export function detectErrorSpike(current: { occurrences: number; sessions: number }, baselineOccurrences24h: number) {
  const { minCount, minSessions, factor, baselineHours } = THRESHOLDS.spike;
  const baselinePerHour = baselineOccurrences24h / baselineHours;
  const ratio = current.occurrences / Math.max(baselinePerHour, 1);
  return {
    fire: current.occurrences >= minCount && current.sessions >= minSessions && ratio >= factor,
    occurrences: current.occurrences,
    baselinePerHour,
    ratio,
  };
}

/** Error types seen at least twice in the last hour and never in the previous 7 days, most frequent first. */
export function detectNewErrors(current: FingerprintGroup[], known: Set<string>): FingerprintGroup[] {
  return current
    .filter((g) => g.occurrences >= THRESHOLDS.newError.minCount && !known.has(g.fingerprint))
    .sort((a, b) => b.occurrences - a.occurrences);
}

// --- Web Vitals ---

/**
 * Poor only when each of the last three 2-hour buckets has enough samples and a
 * poor 75th percentile, so one slow burst doesn't fire it.
 */
export function detectPoorVitals(rows: WebVital[], key: VitalKey, now: number) {
  const { bucketMs, buckets, minSamplesPerBucket } = THRESHOLDS.vitals;
  const start = now - bucketMs * buckets;
  const inWindow = rows.filter((r) => {
    const at = Date.parse(r.created_at);
    return at >= start && at <= now;
  });
  const bucketValues = Array.from({ length: buckets }, (_, i) =>
    valuesOf(
      inWindow.filter((r) => {
        const at = Date.parse(r.created_at);
        return at >= start + i * bucketMs && (i === buckets - 1 ? at <= now : at < start + (i + 1) * bucketMs);
      }),
      key
    )
  );
  const bucketP75s = bucketValues.map((values) => percentile(values, 75));
  const all = valuesOf(inWindow, key);
  const fire = bucketValues.every(
    (values, i) => values.length >= minSamplesPerBucket && bucketP75s[i] !== null && rate(key, bucketP75s[i]!) === "poor"
  );
  return { fire, p75: percentile(all, 75), samples: all.length, bucketP75s };
}

// --- Cooldowns ---

export function isCoolingDown(lastFiredAt: string | null, cooldownMs: number, now: number): boolean {
  return lastFiredAt !== null && now - Date.parse(lastFiredAt) < cooldownMs;
}

/** True when the site already had the daily maximum of smart alerts (weekly summaries don't count). */
export function countsAgainstCap(events: { created_at: string; kind: AlertKind }[], now: number): boolean {
  const recent = events.filter((e) => e.kind !== "weekly_summary" && now - Date.parse(e.created_at) < 24 * HOUR);
  return recent.length >= THRESHOLDS.dailyCap;
}

// --- Discord messages ---

const COLORS = { down: 0xef4444, up: 0x10b981, warning: 0xf59e0b, info: 0x3b82f6 };

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const field = (name: string, value: string, inline = true): APIEmbedField => ({
  name: cut(name, 256),
  value: cut(value || "—", 1024),
  inline,
});
const embed = (title: string, description: string, color: number, at: string, fields: APIEmbedField[], footer?: string): APIEmbed => ({
  title: cut(title, 256),
  description: cut(description, 4096),
  color,
  timestamp: at,
  fields: fields.slice(0, 25),
  ...(footer ? { footer: { text: cut(footer, 2048) } } : {}),
});
/** Error text comes from visitors' browsers: escape Discord markdown so it can't render links or formatting. */
const escapeMarkdown = (text: string) => text.replace(/[\\*_~`|>[\]()#-]/g, "\\$&");
/** Plain text for the history list in the dashboard. */
const plainErrorLabel = (g: { name: string; message: string }) => cut(`${g.name}: ${g.message}`, 200);
/** Escaped text for Discord embeds. */
const errorLabel = (g: { name: string; message: string }) => cut(escapeMarkdown(`${g.name}: ${g.message}`), 200);
const timeOf = (at: string) => new Date(at).toUTCString().replace(" GMT", " UTC");

export function buildDownEmbed(ctx: { domain: string; message: string; at: string }): APIEmbed {
  return embed(`Site down: ${ctx.domain}`, "We couldn't reach your site on two checks in a row.", COLORS.down, ctx.at, [
    field("Domain", ctx.domain),
    field("Reason", ctx.message),
    field("Down since", timeOf(ctx.at)),
  ]);
}

export function buildUpEmbed(ctx: { domain: string; downtimeMs: number; at: string }): APIEmbed {
  return embed(`Back up: ${ctx.domain}`, "Your site is responding again.", COLORS.up, ctx.at, [
    field("Domain", ctx.domain),
    field("Downtime", formatDuration(ctx.downtimeMs)),
    field("Recovered at", timeOf(ctx.at)),
  ]);
}

/**
 * An endpoint turned itself off after too many failed events. The endpoint name
 * and the error text are the owner's own, but they still go through the markdown
 * escape so a crafted name can't render links in the DM.
 */
export function buildWebhookDisabledEmbed(ctx: {
  domain: string;
  endpointName: string;
  failures: number;
  lastError: string;
  at: string;
}): APIEmbed {
  return embed(
    `Webhook turned off: ${ctx.domain}`,
    `We stopped sending to this endpoint after ${ctx.failures} failed events.`,
    COLORS.down,
    ctx.at,
    [
      field("Domain", ctx.domain),
      field("Endpoint", cut(escapeMarkdown(ctx.endpointName), 100)),
      field("Last error", cut(escapeMarkdown(ctx.lastError), 200)),
      field("Turn it back on", "Fix the endpoint, then re-enable it in Settings.", false),
    ]
  );
}

export type AlertInput =
  | { kind: "error_spike"; domain: string; occurrences: number; baselinePerHour: number; sessions: number; top: { name: string; message: string } | null }
  | { kind: "new_error"; domain: string; groups: FingerprintGroup[] }
  | { kind: "poor_vital"; domain: string; key: VitalKey; p75: number; samples: number; worst: number | null }
  | { kind: "traffic_drop"; domain: string; actual: number; expected: number; lower: number; upper: number; hours: number }
  | {
      kind: "budget_burn";
      domain: string;
      targetKind: HealthKind;
      level: BurnLevel;
      target: number;
      windowDays: number;
      burn: number;
      remaining: number | null;
    };

const BURN_WINDOW: Record<BurnLevel, string> = { fast: "last hour", slow: "last 6 hours" };

/** One line for the alert history list. */
export function alertSummary(input: AlertInput): string {
  switch (input.kind) {
    case "error_spike":
      return `${input.occurrences} errors in the last hour (usually ${input.baselinePerHour.toFixed(1)} per hour)`;
    case "new_error":
      return input.groups.length === 1
        ? plainErrorLabel(input.groups[0])
        : `${input.groups.length} new error types, e.g. ${plainErrorLabel(input.groups[0])}`;
    case "poor_vital":
      return `${VITALS[input.key].label} p75 ${formatVital(input.key, input.p75)} over 6 h (poor above ${formatVital(input.key, VITALS[input.key].poor)})`;
    case "traffic_drop":
      return `${input.actual} page views in ${input.hours} h; expected about ${input.expected} (normal ${input.lower}–${input.upper})`;
    case "budget_burn":
      return `${KINDS[input.targetKind].label} budget burning ${formatBurn(input.burn)} too fast (${BURN_WINDOW[input.level]}); ${formatBudget(input.remaining)} left`;
  }
}

export function alertTitle(input: AlertInput): string {
  switch (input.kind) {
    case "error_spike":
      return `Error spike on ${input.domain}`;
    case "new_error":
      return `New error type on ${input.domain}`;
    case "poor_vital":
      return `${VITALS[input.key].label} is poor on ${input.domain}`;
    case "traffic_drop":
      return `Traffic below normal on ${input.domain}`;
    case "budget_burn":
      return `${KINDS[input.targetKind].label} target at risk on ${input.domain}`;
  }
}

export function buildAlertEmbed(input: AlertInput, at: string): APIEmbed {
  const domain = field("Domain", input.domain);
  const title = alertTitle(input);
  switch (input.kind) {
    case "error_spike":
      return embed(title, "JavaScript errors jumped in the last hour.", COLORS.warning, at, [
        domain,
        field("Errors (last hour)", String(input.occurrences)),
        field("Usual per hour", input.baselinePerHour.toFixed(1)),
        field("Affected sessions", String(input.sessions)),
        ...(input.top ? [field("Most common", errorLabel(input.top), false)] : []),
      ]);
    case "new_error": {
      const listed = input.groups.slice(0, THRESHOLDS.newError.maxListed);
      const more = input.groups.length - listed.length;
      return embed(
        title,
        "We haven't seen these errors on this site in the past 7 days.",
        COLORS.warning,
        at,
        [domain, ...listed.map((g) => field(errorLabel(g), `${g.occurrences} occurrences, ${g.sessions} sessions`, false))],
        more > 0 ? `+${more} more` : undefined
      );
    }
    case "poor_vital":
      return embed(title, "Your 75th percentile stayed in the poor range for 6 hours.", COLORS.warning, at, [
        domain,
        field("Metric", `${VITALS[input.key].label} ${formatVital(input.key, input.p75)}`),
        field("Poor above", formatVital(input.key, VITALS[input.key].poor)),
        field("Samples (6 h)", String(input.samples)),
        field("Worst 2 h", formatVital(input.key, input.worst)),
      ]);
    case "traffic_drop":
      return embed(title, "Page views are below the range we expect for this time of day and week.", COLORS.info, at, [
        domain,
        field(`Last ${input.hours} h`, String(input.actual)),
        field("Expected", `about ${input.expected}`),
        field("Normal range", `${input.lower}–${input.upper}`),
      ]);
    case "budget_burn":
      return embed(
        title,
        `The room for failure is being used up ${formatBurn(input.burn)} faster than the target allows.`,
        input.level === "fast" ? COLORS.down : COLORS.warning,
        at,
        [
          domain,
          field("Target", `${formatTarget(input.target)} over ${input.windowDays} d`),
          field("Budget left", formatBudget(input.remaining)),
          field(`Burn rate (${BURN_WINDOW[input.level]})`, formatBurn(input.burn)),
          ...(input.remaining !== null && input.remaining > 0
            ? [field("Gone at this pace in", formatMinutes((input.remaining * input.windowDays * 1440) / input.burn))]
            : []),
        ]
      );
  }
}

export interface WeeklySiteSummary {
  domain: string;
  views: number;
  viewsChange: number | null;
  uptime: string | null; // "99.9%"
  incidents: number;
  errors: number;
  newErrorAlerts: number;
  vitals: string[]; // e.g. "LCP 2.10 s"
  alerts: number;
}

const MAX_WEEKLY_SITES = 8;

export function buildWeeklyEmbed(sites: WeeklySiteSummary[], at: string): APIEmbed {
  const listed = sites.slice(0, MAX_WEEKLY_SITES);
  const more = sites.length - listed.length;
  const fields = listed.map((s) => {
    const change = s.viewsChange === null ? "" : ` (${s.viewsChange > 0 ? "+" : ""}${s.viewsChange}%)`;
    const lines = [
      `Views: ${s.views}${change}`,
      `Uptime: ${s.uptime ?? "—"}${s.incidents ? `, ${s.incidents} incident${s.incidents === 1 ? "" : "s"}` : ""}`,
      `JS errors: ${s.errors}${s.newErrorAlerts ? ` (${s.newErrorAlerts} new type alert${s.newErrorAlerts === 1 ? "" : "s"})` : ""}`,
      ...(s.vitals.length ? [`Web Vitals p75: ${s.vitals.join(", ")}`] : []),
      `Alerts: ${s.alerts}`,
    ];
    return field(s.domain, lines.join("\n"), false);
  });
  return embed("Your week on Analytica", "Last 7 days compared with the 7 before.", COLORS.info, at, fields, more > 0 ? `+${more} more sites` : undefined);
}
