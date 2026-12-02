// Renders a scheduled report as an email: subject, preheader, HTML and plain
// text from one data object. Pure (no network, no React), so preview, send and
// tests share it.
//
// Email-safe on purpose: table layout, inline styles plus bgcolor, no images,
// SVG, scripts or external CSS; bars are table cells with a percentage width.
// Light theme, since mail clients mangle dark ones; the brand sits in the header.
// Paths and referrers are visitor-controlled, so every dynamic string goes
// through esc(), is truncated, and is never made into a link.

import { changeOf, formatChange } from "@/lib/compare";
import { formatUptime } from "@/lib/uptime";
import { formatVital, rate, VITALS, type VitalKey } from "@/lib/web-vitals";
import type { Frequency } from "@/lib/report-schedule";

export interface ReportRow {
  label: string;
  count: number;
}

export interface ReportData {
  domain: string;
  frequency: Frequency;
  timezone: string;
  from: number;
  to: number; // exclusive
  prevFrom: number;
  prevTo: number;
  views: number;
  prevViews: number;
  visitors: number;
  prevVisitors: number;
  topPages: ReportRow[];
  pagesTotal: number;
  topSources: ReportRow[];
  sourcesTotal: number;
  topCountries: ReportRow[];
  countriesTotal: number;
  vitals: { key: VitalKey; samples: number; p75: number | null }[];
  uptime: { up: number; total: number };
  incidents: { startedAt: number; recoveredAt: number | null }[];
  incidentsTotal: number;
}

export interface ReportLinks {
  dashboard: string;
  manage: string;
  unsubscribe: string;
}

export interface RenderedEmail {
  subject: string;
  preheader: string;
  html: string;
  text: string;
}

export const MIN_VITAL_SAMPLES = 20;
const LABEL_MAX = 40;

const C = {
  page: "#eef1f7",
  card: "#ffffff",
  border: "#dfe3ec",
  text: "#111827",
  muted: "#6b7280",
  header: "#0b1636",
  headerText: "#ffffff",
  accent: "#3b82f6",
  track: "#e5e7eb",
  good: "#047857",
  poor: "#b91c1c",
  needs: "#92400e",
};
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const truncate = (s: string, max = LABEL_MAX) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const num = (n: number) => n.toLocaleString("en-US");
const FREQUENCY_LABEL: Record<Frequency, string> = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };

/** "Mon 23 Nov – Sun 29 Nov 2026", "Mon 30 Nov 2026" or "November 2026", in the report's zone. */
export function periodText(frequency: Frequency, from: number, to: number, zone: string): string {
  const last = to - 1;
  if (frequency === "monthly") return new Intl.DateTimeFormat("en-GB", { timeZone: zone, month: "long", year: "numeric" }).format(new Date(from));
  const day = (at: number, year: boolean) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) })
      .format(new Date(at))
      .replace(",", "");
  return frequency === "daily" ? day(from, true) : `${day(from, false)} – ${day(last, true)}`;
}

const timeText = (at: number, zone: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })
    .format(new Date(at))
    .replace(",", "");

/** "▲ 12%", "▼ 5%", "– 0%"; null when there was no traffic in the previous period to compare with. */
function change(current: number, previous: number): { glyph: string; text: string; word: string; color: string } | null {
  if (previous === 0) return null;
  const c = changeOf("relative", current, previous) ?? 0;
  const size = formatChange(c, "relative");
  if (c > 0) return { glyph: "▲", text: size, word: `up ${size}`, color: C.good };
  if (c < 0) return { glyph: "▼", text: size, word: `down ${size}`, color: C.poor };
  return { glyph: "–", text: "0%", word: "no change", color: C.muted };
}

const RATING_TEXT = { good: "Good", "needs-improvement": "Needs work", poor: "Poor" } as const;

export function renderReportEmail(data: ReportData, links: ReportLinks): RenderedEmail {
  const z = data.timezone;
  const period = periodText(data.frequency, data.from, data.to, z);
  const previous = periodText(data.frequency, data.prevFrom, data.prevTo, z);
  const viewsChange = change(data.views, data.prevViews);
  const visitorsChange = change(data.visitors, data.prevVisitors);
  const uptime = formatUptime(data.uptime.up, data.uptime.total);
  const label = FREQUENCY_LABEL[data.frequency];

  const subject = `${data.domain}: ${num(data.views)} page views${viewsChange ? `, ${viewsChange.word}` : ""} (${label} report)`;
  const preheader = [
    data.topPages[0] ? `Top page ${truncate(data.topPages[0].label)}` : "No page views",
    uptime ? `uptime ${uptime}` : null,
  ]
    .filter(Boolean)
    .join(", ");

  const vitals = data.vitals.map((v) => {
    if (v.p75 === null || v.samples < MIN_VITAL_SAMPLES) return { name: VITALS[v.key].label, value: "Not enough data", rating: null };
    const r = rate(v.key, v.p75);
    return { name: VITALS[v.key].label, value: formatVital(v.key, v.p75), rating: r };
  });
  const incidents = data.incidents.map((i) => ({
    start: timeText(i.startedAt, z),
    duration: i.recoveredAt === null ? "ongoing" : durationText(i.recoveredAt - i.startedAt),
  }));
  const moreIncidents = Math.max(0, data.incidentsTotal - data.incidents.length);

  // ---------- HTML ----------
  const cell = (content: string, style = "") => `<td style="font-family:${FONT};${style}">${content}</td>`;
  const section = (title: string, body: string) =>
    `<tr><td style="padding:20px 24px 0 24px;font-family:${FONT}"><p style="margin:0 0 8px 0;font-size:13px;font-weight:600;color:${C.muted};text-transform:uppercase;letter-spacing:0.04em">${esc(title)}</p>${body}</td></tr>`;
  const tile = (name: string, value: number, prev: number, ch: ReturnType<typeof change>) =>
    `<td width="50%" valign="top" style="padding:16px;font-family:${FONT};border:1px solid ${C.border}" bgcolor="${C.card}">
      <p style="margin:0;font-size:14px;color:${C.muted}">${esc(name)}</p>
      <p style="margin:4px 0 0 0;font-size:28px;font-weight:700;color:${C.text}">${num(value)}</p>
      <p style="margin:4px 0 0 0;font-size:14px;color:${ch ? ch.color : C.muted}">${
        ch ? `${ch.glyph} ${esc(ch.text)} <span style="color:${C.muted}">vs ${num(prev)}</span>` : "No earlier data to compare"
      }</p></td>`;
  const list = (rows: ReportRow[], total: number) => {
    if (!rows.length) return `<p style="margin:0;font-size:14px;color:${C.muted}">Nothing recorded in this period</p>`;
    const max = rows[0].count || 1;
    const body = rows
      .map(
        (r) => `<tr>
          ${cell(esc(truncate(r.label)), `font-size:14px;color:${C.text};padding:6px 8px 2px 0;word-break:break-all`)}
          ${cell(num(r.count), `font-size:14px;color:${C.text};padding:6px 0 2px 8px;text-align:right;white-space:nowrap`)}
        </tr><tr><td colspan="2" style="padding:0 0 6px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          <td width="${Math.max(2, Math.round((100 * r.count) / max))}%" height="6" bgcolor="${C.accent}" style="background:${C.accent};font-size:0;line-height:0">&nbsp;</td>
          <td bgcolor="${C.track}" style="background:${C.track};font-size:0;line-height:0">&nbsp;</td>
        </tr></table></td></tr>`
      )
      .join("");
    const more = total > rows.length ? `<p style="margin:4px 0 0 0;font-size:13px;color:${C.muted}">+${num(total - rows.length)} more in the dashboard</p>` : "";
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${body}</table>${more}`;
  };
  const ratingColor = (r: (typeof vitals)[number]["rating"]) => (r === "good" ? C.good : r === "poor" ? C.poor : r ? C.needs : C.muted);
  const vitalsHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${vitals
    .map(
      (v) => `<tr>
        ${cell(esc(v.name), `font-size:14px;color:${C.text};padding:6px 0;border-bottom:1px solid ${C.border}`)}
        ${cell(esc(v.value), `font-size:14px;color:${C.text};padding:6px 8px;text-align:right;border-bottom:1px solid ${C.border}`)}
        ${cell(v.rating ? RATING_TEXT[v.rating] : "", `font-size:14px;font-weight:600;color:${ratingColor(v.rating)};padding:6px 0;text-align:right;border-bottom:1px solid ${C.border}`)}
      </tr>`
    )
    .join("")}</table>`;
  const uptimeHtml =
    (uptime
      ? `<p style="margin:0;font-size:14px;color:${C.text}"><strong style="font-size:20px">${esc(uptime)}</strong> uptime</p>`
      : `<p style="margin:0;font-size:14px;color:${C.muted}">No uptime checks in this period</p>`) +
    (incidents.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px">${incidents
          .map(
            (i) => `<tr>${cell(`Down ${esc(i.start)}`, `font-size:14px;color:${C.text};padding:4px 0`)}${cell(esc(i.duration), `font-size:14px;color:${C.muted};padding:4px 0;text-align:right`)}</tr>`
          )
          .join("")}</table>${moreIncidents ? `<p style="margin:4px 0 0 0;font-size:13px;color:${C.muted}">+${moreIncidents} more</p>` : ""}`
      : uptime
        ? `<p style="margin:4px 0 0 0;font-size:14px;color:${C.muted}">No downtime</p>`
        : "");

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.page}" bgcolor="${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;border:1px solid ${C.border}" bgcolor="${C.card}">
<tr><td bgcolor="${C.header}" style="background:${C.header};padding:20px 24px;font-family:${FONT}">
  <p style="margin:0;font-size:13px;font-weight:600;color:#93c5fd;letter-spacing:0.04em">ANALYTICA · ${esc(label.toUpperCase())} REPORT</p>
  <p style="margin:6px 0 0 0;font-size:22px;font-weight:700;color:${C.headerText};word-break:break-all">${esc(data.domain)}</p>
  <p style="margin:6px 0 0 0;font-size:14px;color:#cbd5e1">${esc(period)} <span style="color:#94a3b8">· compared with ${esc(previous)}</span></p>
</td></tr>
<tr><td style="padding:20px 24px 0 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
  ${tile("Visitors", data.visitors, data.prevVisitors, visitorsChange)}
  ${tile("Page views", data.views, data.prevViews, viewsChange)}
</tr></table></td></tr>
${section("Top pages", list(data.topPages, data.pagesTotal))}
${section("Top referrers", list(data.topSources, data.sourcesTotal))}
${section("Top countries", list(data.topCountries, data.countriesTotal))}
${section("Web Vitals (75th percentile)", vitalsHtml)}
${section("Uptime", uptimeHtml)}
<tr><td align="center" style="padding:28px 24px">
  <a href="${esc(links.dashboard)}" style="display:inline-block;background:${C.accent};color:#ffffff;font-family:${FONT};font-size:16px;font-weight:600;text-decoration:none;padding:13px 28px;border-radius:8px">Open dashboard</a>
</td></tr>
<tr><td style="padding:16px 24px 24px 24px;border-top:1px solid ${C.border};font-family:${FONT};font-size:13px;line-height:1.5;color:${C.muted}">
  You get this because the owner of ${esc(data.domain)} added you to its ${esc(label.toLowerCase())} Analytica report. Times are in ${esc(z)}.<br>
  <a href="${esc(links.manage)}" style="color:${C.muted}">Manage reports</a> · <a href="${esc(links.unsubscribe)}" style="color:${C.muted}">Unsubscribe</a>
</td></tr>
</table></td></tr></table>
</body></html>`;

  // ---------- plain text ----------
  const textList = (title: string, rows: ReportRow[], total: number) =>
    [
      title.toUpperCase(),
      ...(rows.length ? rows.map((r) => `  ${truncate(r.label)}  ${num(r.count)}`) : ["  Nothing recorded in this period"]),
      ...(total > rows.length ? [`  +${num(total - rows.length)} more in the dashboard`] : []),
      "",
    ].join("\n");
  const textChange = (ch: ReturnType<typeof change>, prev: number) => (ch ? ` (${ch.word} vs ${num(prev)})` : "");
  const text = [
    `${data.domain} – ${label} report`,
    `${period}, compared with ${previous}`,
    "",
    `Visitors: ${num(data.visitors)}${textChange(visitorsChange, data.prevVisitors)}`,
    `Page views: ${num(data.views)}${textChange(viewsChange, data.prevViews)}`,
    "",
    textList("Top pages", data.topPages, data.pagesTotal),
    textList("Top referrers", data.topSources, data.sourcesTotal),
    textList("Top countries", data.topCountries, data.countriesTotal),
    "WEB VITALS (75TH PERCENTILE)",
    ...vitals.map((v) => `  ${v.name}: ${v.value}${v.rating ? ` – ${RATING_TEXT[v.rating]}` : ""}`),
    "",
    "UPTIME",
    `  ${uptime ? `${uptime} uptime` : "No uptime checks in this period"}`,
    ...incidents.map((i) => `  Down ${i.start}, ${i.duration}`),
    ...(moreIncidents ? [`  +${moreIncidents} more`] : []),
    "",
    `Open dashboard: ${links.dashboard}`,
    `Manage reports: ${links.manage}`,
    `Unsubscribe: ${links.unsubscribe}`,
    `Times are in ${z}.`,
  ].join("\n");

  return { subject, preheader, html, text };
}

function durationText(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return rest ? `${hours} h ${rest} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}
