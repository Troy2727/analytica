// Server-only: one report's numbers for a period, from the 020 aggregate RPCs.
// Everything is counted in the database, so no 1000-row API cap applies.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReportData, ReportRow } from "@/lib/report-email";
import type { Frequency, Window } from "@/lib/report-schedule";
import type { VitalKey } from "@/lib/web-vitals";

const INCIDENT_LIMIT = 5;

export async function loadReportData(
  db: SupabaseClient,
  domain: string,
  frequency: Frequency,
  timezone: string,
  w: Window
): Promise<ReportData> {
  const range = { p_domain: domain, p_from: new Date(w.from).toISOString(), p_to: new Date(w.to).toISOString() };
  const [summary, vitals, uptime, incidents] = await Promise.all([
    db.rpc("report_period_summary", {
      ...range,
      p_prev_from: new Date(w.prevFrom).toISOString(),
      p_prev_to: new Date(w.prevTo).toISOString(),
    }),
    db.rpc("report_vitals", range),
    db.rpc("report_uptime", range),
    db.rpc("report_incidents", { ...range, p_limit: INCIDENT_LIMIT }),
  ]);
  for (const r of [summary, vitals, uptime, incidents]) if (r.error) throw r.error;

  const s = summary.data as Record<string, unknown>;
  const n = (key: string) => Number(s[key] ?? 0);
  const rows = (key: string) => ((s[key] as ReportRow[] | null) ?? []).map((r) => ({ label: String(r.label), count: Number(r.count) }));
  const up = ((uptime.data as { total: number; up: number }[] | null) ?? [])[0];
  const incidentRows = (incidents.data as { started_at: string; recovered_at: string | null; total: number }[] | null) ?? [];

  return {
    domain,
    frequency,
    timezone,
    ...w,
    views: n("views"),
    prevViews: n("prev_views"),
    visitors: n("visitors"),
    prevVisitors: n("prev_visitors"),
    topPages: rows("top_pages"),
    pagesTotal: n("pages_total"),
    topSources: rows("top_sources"),
    sourcesTotal: n("sources_total"),
    topCountries: rows("top_countries"),
    countriesTotal: n("countries_total"),
    vitals: ((vitals.data as { metric: VitalKey; samples: number; p75: number | null }[] | null) ?? [])
      .filter((v) => v.metric === "lcp" || v.metric === "inp" || v.metric === "cls")
      .map((v) => ({ key: v.metric, samples: Number(v.samples), p75: v.p75 === null ? null : Number(v.p75) })),
    uptime: { up: Number(up?.up ?? 0), total: Number(up?.total ?? 0) },
    incidents: incidentRows.map((i) => ({ startedAt: Date.parse(i.started_at), recoveredAt: i.recovered_at ? Date.parse(i.recovered_at) : null })),
    incidentsTotal: Number(incidentRows[0]?.total ?? 0),
  };
}

/** True when the period had no traffic and no uptime checks: what "skip if empty" skips. */
export const isEmptyReport = (d: ReportData) => d.views === 0 && d.uptime.total === 0;
