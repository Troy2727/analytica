"use client";

import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Panel } from "@/components/site/panel";
import ReportTable, { type Column } from "@/components/site/report-table";
import { Button } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { compactNumber } from "@/lib/format";
import { searchDays } from "@/lib/search-days";
import { callWebhookApi } from "@/lib/webhook-client";

const glass = "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";
const gradient = "bg-gradient-to-r from-blue-500 to-emerald-500 text-white hover:opacity-90";

type Show = "query" | "page";
const SHOWS: { value: Show; label: string; keyLabel: string; noun: string }[] = [
  { value: "query", label: "Search terms", keyLabel: "Search term", noun: "search terms" },
  { value: "page", label: "Landing pages", keyLabel: "Landing page", noun: "landing pages" },
];

interface Row {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number | null;
  position: number | null;
}

type Report =
  | { status: "not_connected" | "no_site" | "revoked"; canConnect: boolean }
  | { status: "ok"; canConnect: boolean; sample?: boolean; siteUrl: string; totals: Row; rows: Row[] };

const count = (v: number | null) => (v === null ? "—" : compactNumber(v));
const rate = (v: number | null) => (v === null ? "—" : `${Math.round(v * 1000) / 10}%`);
const position = (v: number | null) => (v === null ? "—" : (Math.round(v * 10) / 10).toFixed(1));

const COLUMNS: Column<Row>[] = [
  { label: "Clicks", value: (r) => r.clicks, format: count, share: true },
  { label: "Impressions", value: (r) => r.impressions, format: count, share: true },
  { label: "Click rate", value: (r) => r.ctr, format: rate },
  { label: "Avg. position", value: (r) => r.position, format: position },
];

const RETURN_TEXT: Record<string, { text: string; ok: boolean }> = {
  connected: { text: "Search Console is connected.", ok: true },
  denied: { text: "Google access wasn't given, so nothing was connected.", ok: false },
  failed: { text: "Connecting Search Console failed. Try again.", ok: false },
};

/** Organic Google search for the site, from the owner's Search Console: search terms and landing pages. */
export default function KeywordsTab({ domain, timeframe, asOf, returned }: { domain: string; timeframe: string; asOf: number; returned: string | null }) {
  const [show, setShow] = useState<Show>("query");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(returned ? RETURN_TEXT[returned] ?? null : null);
  const { start, end } = searchDays(timeframe, asOf);

  useEffect(() => {
    let live = true;
    setError(false);
    const query = new URLSearchParams({ domain, start, end, show });
    callWebhookApi<Report>(`/api/search-console/report?${query}`, { method: "GET" }).then((result) => {
      if (!live) return;
      if (result.ok) setReport(result.data);
      else setError(true);
    });
    return () => {
      live = false;
    };
  }, [domain, start, end, show]);

  const connect = async () => {
    setBusy(true);
    const result = await callWebhookApi<{ url: string }>("/api/search-console/start", { method: "POST", body: JSON.stringify({ domain }) });
    if (result.ok) window.location.assign(result.data.url);
    else {
      setBusy(false);
      setMessage({ text: "Couldn't start connecting Search Console. Try again.", ok: false });
    }
  };

  const disconnect = async () => {
    setBusy(true);
    const result = await callWebhookApi("/api/search-console/disconnect", { method: "POST", body: JSON.stringify({ domain }) });
    setBusy(false);
    if (result.ok) setReport((r) => (r ? { status: "not_connected", canConnect: r.canConnect } : r));
    setMessage(result.ok ? { text: "Search Console is disconnected.", ok: true } : { text: "Couldn't disconnect. Try again.", ok: false });
  };

  const current = SHOWS.find((s) => s.value === show)!;
  const connectButton = (label: string) =>
    report?.canConnect && (
      <Button type="button" onClick={connect} disabled={busy} className={gradient}>
        {label}
      </Button>
    );

  return (
    <Panel>
      <CardHeader className="pb-0">
        <CardTitle className="flex items-center gap-2 text-sm text-neutral-300 md:text-base lg:text-lg">
          <Search className="h-4 w-4 md:h-5 md:w-5" />
          Keywords
        </CardTitle>
        <CardDescription className="mt-2 text-neutral-400">What people searched on Google before they visited, from Google Search Console.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 p-4 sm:p-6">
        {message && (
          <p role="status" className={`text-sm ${message.ok ? "text-emerald-400" : "text-red-400"}`}>
            {message.text}
          </p>
        )}

        {error ? (
          <p className="text-sm text-red-400">Couldn&apos;t load keywords from Search Console. Refresh to try again.</p>
        ) : !report ? (
          <div className="space-y-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-navy-800/40" />
            ))}
          </div>
        ) : report.status === "ok" ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Select value={show} onValueChange={(v) => setShow(v as Show)}>
                <SelectTrigger aria-label="Show" className={`w-44 ${glass}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-navy-800 bg-navy-950 text-neutral-100">
                  {SHOWS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-neutral-500">
                {start} to {end} · Search Console data arrives 2–3 days late
              </p>
            </div>
            <ul aria-label="Search totals" className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {COLUMNS.map((c) => (
                <li key={c.label} className="rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-3">
                  <p className="text-xs text-neutral-400">{c.label}</p>
                  <p className="text-xl font-semibold tabular-nums text-neutral-100">{c.format(c.value(report.totals))}</p>
                </li>
              ))}
            </ul>
            <ReportTable rows={report.rows} total={report.totals} keyOf={(r) => r.key} keyLabel={current.keyLabel} columns={COLUMNS} noun={current.noun} />
            <p className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
              {report.sample ? "Sample search data for the demo account. Sign up and connect Search Console to see your own." : `From the Search Console property ${report.siteUrl}.`}
              {report.canConnect && (
                <button type="button" onClick={disconnect} disabled={busy} className="text-blue-300 underline-offset-2 hover:underline">
                  Disconnect
                </button>
              )}
            </p>
          </>
        ) : report.status === "no_site" ? (
          <div className="space-y-3 text-sm text-neutral-300">
            <p>The Google account you connected has no verified Search Console property for {domain}. Add and verify the site in Google Search Console, then connect again.</p>
            {connectButton("Connect again")}
          </div>
        ) : report.status === "revoked" ? (
          <div className="space-y-3 text-sm text-neutral-300">
            <p>Google access for Search Console was removed or has expired.</p>
            {report.canConnect ? connectButton("Reconnect Search Console") : <p className="text-neutral-400">Ask the site owner to reconnect it.</p>}
          </div>
        ) : report.canConnect ? (
          <div className="space-y-3 text-sm text-neutral-300">
            <p>Connect Google Search Console to see the search terms that bring people to {domain}, with their clicks, impressions, click rate and average position. Access is read-only.</p>
            {connectButton("Connect Search Console")}
          </div>
        ) : (
          <p className="text-sm text-neutral-400">Search Console isn&apos;t connected for {domain} yet. Only the site owner can connect it.</p>
        )}
      </CardContent>
    </Panel>
  );
}
