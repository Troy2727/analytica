"use client";

import { History, Trash2 } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Panel } from "@/components/site/panel";
import { MAX_IMPORTS_PER_SITE } from "@/lib/ga-import";
import { isMissingTable, supabase } from "@/lib/supabase";
import { callWebhookApi } from "@/lib/webhook-client";

interface ImportItem {
  id: string;
  status: "connecting" | "queued" | "running" | "done" | "failed";
  property_id: string | null;
  property_name: string | null;
  range_start: string | null;
  range_end: string | null;
  step: number;
  steps: number | null;
  page_views: number;
  error: string | null;
}

interface Property {
  id: string;
  name: string;
  account: string;
}

const POLL_MS = 5000;

const ERROR_TEXT: Record<string, string> = {
  not_configured: "Importing isn't set up on this server yet.",
  demo_account: "Importing isn't available on the demo site.",
  import_running: "An import is already in progress for this site.",
  import_limit: `This site already has ${MAX_IMPORTS_PER_SITE} imports. Delete one to add another.`,
  nothing_to_import: "Analytica already has data from the day this property started, so there's nothing to import.",
  google_revoked: "Google access was removed. Connect Google again.",
  google_denied: "Google refused access to that property.",
  google_busy: "Google is busy right now. Try again in a minute.",
  unauthorized: "Your session expired. Reload the page.",
  not_found: "That import no longer exists. Connect Google again.",
  network: "Couldn't reach the server. Try again.",
  bad_request: "Something went wrong. Try again.",
};
const errorText = (code: string) => ERROR_TEXT[code] ?? ERROR_TEXT.bad_request;

const RETURN_TEXT: Record<string, string> = {
  denied: "Google access wasn't granted, so nothing was imported.",
  failed: "Connecting to Google didn't work. Try again.",
};

const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

const STATUS: Record<ImportItem["status"], { label: string; className: string }> = {
  connecting: { label: "Connecting", className: "bg-navy-800 text-neutral-300" },
  queued: { label: "Queued", className: "bg-blue-500/15 text-blue-300" },
  running: { label: "Importing", className: "bg-blue-500/15 text-blue-300" },
  done: { label: "Done", className: "bg-emerald-500/15 text-emerald-300" },
  failed: { label: "Failed", className: "bg-red-500/15 text-red-300" },
};

const primary =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-400 to-emerald-400 px-4 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50";
const secondary =
  "inline-flex h-10 items-center justify-center rounded-xl border border-navy-800 bg-navy-900/60 px-4 text-sm text-neutral-100 hover:bg-navy-800 disabled:opacity-50";

/** Pick which GA4 property a freshly connected import should copy. */
function PropertyPicker({ item, onStarted, onCancel }: { item: ImportItem; onStarted: () => void; onCancel: () => void }) {
  const [properties, setProperties] = useState<Property[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    callWebhookApi<{ properties: Property[] }>(`/api/imports/${item.id}/properties`).then((result) => {
      if (!result.ok) {
        setError(errorText(result.error));
        setProperties([]);
        return;
      }
      setProperties(result.data.properties);
      setChosen(result.data.properties[0]?.id ?? "");
    });
  }, [item.id]);

  const start = async () => {
    setBusy(true);
    setError(null);
    const result = await callWebhookApi(`/api/imports/${item.id}/start`, { method: "POST", body: JSON.stringify({ property_id: chosen }) });
    setBusy(false);
    if (result.ok) onStarted();
    else setError(errorText(result.error));
  };

  return (
    <div data-testid="import-picker" className="space-y-4 rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-4">
      <p className="text-sm text-neutral-200">Google is connected. Choose the Google Analytics 4 property to import.</p>
      {properties === null ? (
        <div className="h-10 animate-pulse rounded-lg bg-navy-800/40 motion-reduce:animate-none" />
      ) : properties.length ? (
        <label className="block space-y-1.5 text-sm text-neutral-300">
          <span>Property</span>
          <select
            value={chosen}
            onChange={(e) => setChosen(e.target.value)}
            className="h-10 w-full rounded-lg border border-navy-800 bg-navy-950 px-3 text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
          >
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {p.id}
                {p.account ? ` (${p.account})` : ""}
              </option>
            ))}
          </select>
        </label>
      ) : !error ? (
        <p className="text-sm text-neutral-400">This Google account can&apos;t see any Google Analytics 4 property.</p>
      ) : null}
      <p className="text-xs text-neutral-500">
        Analytica copies daily totals from the day the property was created up to the day before this site&apos;s first
        visit in Analytica, so no day is counted twice.
      </p>
      {error ? <p className="text-sm text-red-400">{error}</p> : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" className={primary} disabled={busy || !chosen} onClick={start}>
          {busy ? "Starting..." : "Start import"}
        </button>
        <button type="button" className={secondary} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function ImportRow({ item, onDelete }: { item: ImportItem; onDelete: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const status = STATUS[item.status];
  const active = item.status === "queued" || item.status === "running";
  const percent = item.steps ? Math.min(100, Math.round((item.step / item.steps) * 100)) : 0;

  return (
    <li data-testid="import-row" className="space-y-3 rounded-lg border border-navy-800 bg-navy-950/40 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="truncate text-sm font-medium text-neutral-100">
            {item.property_name ?? "Google Analytics"} <span className="font-normal text-neutral-500">· {item.property_id}</span>
          </p>
          <p className="text-xs text-neutral-400">
            {item.range_start && item.range_end ? `${day(item.range_start)} – ${day(item.range_end)}` : "Range not set"}
            {item.page_views ? ` · ${item.page_views.toLocaleString("en-US")} page views` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${status.className}`}>{status.label}</span>
          {confirming ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await onDelete();
                  setBusy(false);
                  setConfirming(false);
                }}
                className="rounded-md bg-red-500/15 px-2.5 py-1 text-xs font-medium text-red-300 hover:bg-red-500/25 disabled:opacity-50"
              >
                {active ? "Stop and delete" : "Delete"}
              </button>
              <button type="button" onClick={() => setConfirming(false)} className="rounded-md px-2.5 py-1 text-xs text-neutral-400 hover:text-neutral-100">
                Keep
              </button>
            </>
          ) : (
            <button
              type="button"
              aria-label={`Delete the import of ${item.property_name ?? item.property_id}`}
              onClick={() => setConfirming(true)}
              className="rounded-md p-1.5 text-neutral-400 hover:bg-navy-800 hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      {active ? (
        <div className="space-y-1.5">
          <div
            role="progressbar"
            aria-label="Import progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-2 overflow-hidden rounded-full bg-navy-800"
          >
            <div className="h-full rounded-full bg-gradient-to-r from-blue-400 to-emerald-400 transition-all" style={{ width: `${percent}%` }} />
          </div>
          <p className="text-xs text-neutral-500">{percent}% · You can close this page; the import keeps going.</p>
        </div>
      ) : null}
      {item.status === "failed" && item.error ? <p className="text-xs text-red-400">{item.error}</p> : null}
      {confirming ? <p className="text-xs text-neutral-400">Deleting removes everything this import brought in. Your own Analytica data stays.</p> : null}
    </li>
  );
}

/** Settings → Import history: bring a site's Google Analytics 4 history into its dashboard. */
export default function ImportPanel({ domain, importReturn }: { domain: string; importReturn?: string | null }) {
  const [config, setConfig] = useState<{ configured: boolean; demo: boolean } | null>(null);
  const [items, setItems] = useState<ImportItem[] | null>(null);
  const [notSetUp, setNotSetUp] = useState(false);
  const [error, setError] = useState<string | null>(importReturn ? (RETURN_TEXT[importReturn] ?? null) : null);
  const [connecting, setConnecting] = useState(false);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from("imports")
      .select("id, status, property_id, property_name, range_start, range_end, step, steps, page_views, error")
      .eq("domain", domain)
      .order("created_at", { ascending: true });
    if (loadError) {
      if (isMissingTable(loadError)) setNotSetUp(true);
      else setError(ERROR_TEXT.bad_request);
      setItems([]);
      return;
    }
    setItems((data ?? []) as ImportItem[]);
  }, [domain]);

  useEffect(() => {
    callWebhookApi<{ configured: boolean; demo: boolean }>("/api/imports/config").then((result) =>
      setConfig(result.ok ? result.data : { configured: false, demo: false })
    );
    load();
  }, [load]);

  const active = (items ?? []).some((item) => item.status === "queued" || item.status === "running");
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [active, load]);

  const connect = async () => {
    setConnecting(true);
    setError(null);
    const result = await callWebhookApi<{ url: string }>("/api/imports/google/start", { method: "POST", body: JSON.stringify({ domain }) });
    if (result.ok) {
      window.location.assign(result.data.url);
      return;
    }
    setConnecting(false);
    setError(errorText(result.error));
  };

  const remove = async (id: string) => {
    const result = await callWebhookApi(`/api/imports/${id}`, { method: "DELETE" });
    if (!result.ok) setError(errorText(result.error));
    await load();
  };

  const pending = (items ?? []).find((item) => item.status === "connecting");
  const listed = (items ?? []).filter((item) => item.status !== "connecting");
  const canConnect = config?.configured && !config.demo && !notSetUp && !active && !pending && listed.length < MAX_IMPORTS_PER_SITE;

  return (
    <Panel data-testid="import-panel" aria-busy={items === null || config === null}>
      <CardHeader className="flex-col gap-3 border-b border-navy-800 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-xl font-bold text-white">
            <History className="size-5 text-emerald-400" />
            Import history
          </CardTitle>
          <CardDescription className="text-neutral-400">Bring your Google Analytics 4 history into this dashboard</CardDescription>
        </div>
        {canConnect && listed.length ? (
          <button type="button" className={`${primary} w-full sm:w-auto`} disabled={connecting} onClick={connect}>
            <Image src="/google.svg" alt="" width={16} height={16} className="rounded-full bg-white p-0.5" />
            {connecting ? "Opening Google..." : "Import another property"}
          </button>
        ) : null}
      </CardHeader>

      <CardContent className="space-y-4 p-4 sm:p-6">
        {error ? <p className="text-sm text-red-400">{error}</p> : null}
        {items === null || config === null ? (
          <div className="h-16 animate-pulse rounded-lg bg-navy-800/40 motion-reduce:animate-none" />
        ) : notSetUp || !config.configured ? (
          <p className="text-sm text-neutral-500">Importing isn&apos;t set up on this server yet.</p>
        ) : config.demo ? (
          <p className="text-sm text-neutral-500">Importing isn&apos;t available on the demo site.</p>
        ) : (
          <>
            {pending ? <PropertyPicker item={pending} onStarted={load} onCancel={() => remove(pending.id)} /> : null}
            {!pending && listed.length === 0 ? (
              <div className="rounded-lg border border-dashed border-navy-800 p-6 text-center">
                <p className="text-sm text-neutral-400">
                  Moving from Google Analytics? Connect Google and pick a property: Analytica copies its daily totals so
                  your charts start years back, not today. Analytica only reads your data and keeps no access afterwards.
                </p>
                <button type="button" className={`${primary} mt-4`} disabled={connecting} onClick={connect}>
                  <Image src="/google.svg" alt="" width={16} height={16} className="rounded-full bg-white p-0.5" />
                  {connecting ? "Opening Google..." : "Connect Google Analytics"}
                </button>
              </div>
            ) : null}
            {listed.length ? (
              <ul className="space-y-3">
                {listed.map((item) => (
                  <ImportRow key={item.id} item={item} onDelete={() => remove(item.id)} />
                ))}
              </ul>
            ) : null}
          </>
        )}
      </CardContent>
    </Panel>
  );
}
