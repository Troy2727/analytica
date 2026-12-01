"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DocsLink, Panel } from "@/components/site/panel";
import { resolveSettings, type AlertSettings } from "@/lib/alerts";
import { isMissingTable, supabase } from "@/lib/supabase";
import type { AlertEvent } from "@/types";

const PAGE = 20;

const TOGGLES: { key: keyof AlertSettings; title: string; description: string }[] = [
  { key: "uptime_alerts", title: "Downtime", description: "Message me when the site goes down and when it recovers" },
  { key: "error_alerts", title: "JavaScript errors", description: "A spike in errors, or an error type we haven't seen before" },
  { key: "vitals_alerts", title: "Web Vitals", description: "Real-user LCP, INP, CLS, FCP or TTFB stay in the poor range for 6 hours" },
  { key: "traffic_alerts", title: "Traffic", description: "Page views drop by half or more compared with the same time last week" },
  { key: "weekly_summary", title: "Weekly summary", description: "A recap of every site every Monday" },
];

const KIND_LABEL: Record<AlertEvent["kind"], string> = {
  error_spike: "Error spike",
  new_error: "New error",
  poor_vital: "Web Vitals",
  traffic_drop: "Traffic",
  weekly_summary: "Weekly",
};

const DELIVERY: Record<AlertEvent["delivery"], { label: string; className: string }> = {
  sent: { label: "Sent", className: "bg-emerald-500/15 text-emerald-400" },
  no_discord: { label: "Not delivered", className: "bg-navy-800/60 text-neutral-400" },
  failed: { label: "Failed", className: "bg-red-500/15 text-red-400" },
  capped: { label: "Limited", className: "bg-navy-800/60 text-neutral-400" },
};

function relativeTime(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

function Switch({ checked, disabled, label, onChange }: { checked: boolean; disabled: boolean; label: string; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-50 ${
        checked ? "bg-gradient-to-r from-blue-400 to-emerald-400" : "bg-navy-800"
      }`}
    >
      <span
        aria-hidden
        className={`inline-block size-5 rounded-full bg-white shadow transition-transform duration-150 ${checked ? "translate-x-5" : "translate-x-0.5"}`}
      />
    </button>
  );
}

/** Per-site alert switches (all on by default) and the history of fired alerts. */
export default function AlertsPanel({ domain }: { domain: string }) {
  const [settings, setSettings] = useState<AlertSettings | null>(null);
  const [saving, setSaving] = useState<keyof AlertSettings | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [hasDiscord, setHasDiscord] = useState(true);
  const [events, setEvents] = useState<AlertEvent[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [notSetUp, setNotSetUp] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const loadEvents = useCallback(
    async (offset: number) => {
      const { data, error } = await supabase
        .from("alert_events")
        .select("id, kind, key, title, detail, delivery, created_at")
        .eq("domain", domain)
        .order("created_at", { ascending: false })
        .range(offset, offset + PAGE - 1);
      if (error) throw error;
      const rows = (data ?? []) as AlertEvent[];
      setEvents((current) => (offset === 0 ? rows : [...current, ...rows]));
      setHasMore(rows.length === PAGE);
    },
    [domain]
  );

  useEffect(() => {
    (async () => {
      try {
        const [{ data: row, error }, { data: auth }] = await Promise.all([
          supabase.from("alert_settings").select("*").eq("domain", domain).maybeSingle(),
          supabase.auth.getUser(),
        ]);
        if (error) throw error;
        setSettings(resolveSettings(row));
        if (auth.user) {
          const { data: account } = await supabase.from("users").select("discord_id").eq("id", auth.user.id).maybeSingle();
          setHasDiscord(Boolean(account?.discord_id));
        }
        await loadEvents(0);
      } catch (error) {
        if (isMissingTable(error)) setNotSetUp(true);
        else {
          console.error("Loading alerts failed:", error);
          setLoadError(true);
        }
      }
    })();
  }, [domain, loadEvents]);

  async function toggle(key: keyof AlertSettings) {
    if (!settings || saving) return;
    const previous = settings;
    const next = { ...settings, [key]: !settings[key] };
    setSettings(next);
    setSaving(key);
    setSaveError(null);
    const { error } = await supabase
      .from("alert_settings")
      .upsert({ domain, ...next, updated_at: new Date().toISOString() }, { onConflict: "domain" });
    if (error) {
      console.error("Saving alert setting failed:", error);
      setSettings(previous);
      setSaveError("Couldn't save that change. Please try again.");
    }
    setSaving(null);
  }

  return (
    <Panel>
      <CardHeader className="pb-0">
        <CardTitle className="flex items-center gap-2 text-sm text-neutral-300 md:text-base lg:text-lg">
          <Bell className="h-4 w-4 md:h-5 md:w-5" />
          Alerts
        </CardTitle>
        <CardDescription className="mt-2 text-neutral-400">
          Get a Discord message when something needs your attention. All alerts are on by default.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6 p-4 sm:p-6">
        {notSetUp ? (
          <p className="text-sm text-neutral-400">
            Alerts aren&apos;t set up on this server yet. See the <DocsLink />.
          </p>
        ) : loadError ? (
          <p className="text-sm text-red-400">Couldn&apos;t load alert settings. Refresh to try again.</p>
        ) : !settings ? (
          <div className="space-y-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-lg bg-navy-800/40" />
            ))}
          </div>
        ) : (
          <>
            {!hasDiscord && (
              <div className="flex flex-col gap-3 rounded-lg border border-amber-400/30 bg-amber-400/10 p-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-amber-200">
                  Add your Discord ID to receive alerts. Until then they&apos;re only listed in the history below.
                </p>
                <Link
                  href="/settings"
                  className="w-fit shrink-0 rounded-xl bg-gradient-to-r from-blue-400 to-emerald-400 px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                >
                  Open settings
                </Link>
              </div>
            )}

            <ul className="space-y-3">
              {TOGGLES.map(({ key, title, description }) => (
                <li
                  key={key}
                  className="flex items-center justify-between gap-4 rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-4"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-xs font-medium text-neutral-100 md:text-sm">{title}</p>
                    <p className="text-xs text-neutral-400 md:text-sm">{description}</p>
                  </div>
                  <Switch
                    checked={settings[key]}
                    disabled={saving !== null}
                    label={title}
                    onChange={() => toggle(key)}
                  />
                </li>
              ))}
            </ul>
            {saveError && <p className="text-sm text-red-400">{saveError}</p>}

            <div>
              <h3 className="mb-2 text-sm font-medium text-neutral-300">History</h3>
              {events.length === 0 ? (
                <p className="text-sm text-neutral-500">No alerts yet. We&apos;ll list them here when one fires.</p>
              ) : (
                <ul className="divide-y divide-navy-800 rounded-lg border border-navy-800">
                  {events.map((event) => (
                    <li key={event.id} className="min-w-0 space-y-1 p-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-xs font-medium text-blue-300">
                          {KIND_LABEL[event.kind]}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-xs ${DELIVERY[event.delivery].className}`}>
                          {DELIVERY[event.delivery].label}
                        </span>
                        <span className="text-xs text-neutral-500" title={new Date(event.created_at).toLocaleString()}>
                          {relativeTime(event.created_at)}
                        </span>
                      </div>
                      <p className="break-words font-medium text-neutral-200">{event.title}</p>
                      {event.detail?.summary && <p className="break-words text-neutral-400">{event.detail.summary}</p>}
                    </li>
                  ))}
                </ul>
              )}
              {hasMore && (
                <button
                  type="button"
                  onClick={() => loadEvents(events.length).catch((error) => console.error("Loading more alerts failed:", error))}
                  className="mt-3 rounded-md border border-navy-800 bg-navy-900/60 px-3 py-1.5 text-sm text-neutral-100 hover:bg-navy-950/40"
                >
                  Show more
                </button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Panel>
  );
}
