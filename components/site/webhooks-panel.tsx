"use client";

import { Webhook } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DocsLink, Panel } from "@/components/site/panel";
import { WebhookDeliveries } from "@/components/site/webhook-deliveries";
import { SecretReveal, WebhookEndpointForm } from "@/components/site/webhook-endpoint-form";
import { WebhookEndpointRow } from "@/components/site/webhook-endpoint-row";
import { isMissingTable, supabase } from "@/lib/supabase";
import { MAX_ENDPOINTS } from "@/lib/webhooks";
import type { WebhookEndpoint } from "@/types";

/** Registered receivers for one site, plus the log of what we sent them. */
export default function WebhooksPanel({ domain }: { domain: string }) {
  const [endpoints, setEndpoints] = useState<WebhookEndpoint[] | null>(null);
  const [notSetUp, setNotSetUp] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<WebhookEndpoint | null>(null);
  const [revealed, setRevealed] = useState<{ secret: string; rotated: boolean } | null>(null);
  const [logKey, setLogKey] = useState(0);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("webhook_endpoints")
      .select(
        "id, domain, name, url, event_types, api_version, enabled, disabled_reason, disabled_at, consecutive_failures, secret_hint, secret_rotated_at, last_success_at, last_failure_at, created_at, updated_at"
      )
      .eq("domain", domain)
      .order("created_at", { ascending: true });
    if (error) throw error;
    setEndpoints((data ?? []) as WebhookEndpoint[]);
  }, [domain]);

  useEffect(() => {
    load().catch((error) => {
      if (isMissingTable(error)) setNotSetUp(true);
      else setLoadError(true);
      setEndpoints([]);
    });
  }, [load]);

  const refreshLog = () => setLogKey((key) => key + 1);

  const atLimit = (endpoints?.length ?? 0) >= MAX_ENDPOINTS;
  const autoDisabled = (endpoints ?? []).filter((e) => e.disabled_reason === "consecutive_failures" && !e.enabled);

  return (
    <Panel aria-busy={endpoints === null}>
      <CardHeader className="flex-col gap-3 border-b border-navy-800 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-xl font-bold text-white">
            <Webhook className="size-5 text-blue-400" />
            Webhooks
          </CardTitle>
          <CardDescription className="text-neutral-400">Send signed events to your own server</CardDescription>
        </div>
        {!notSetUp ? (
          <button
            type="button"
            disabled={atLimit || adding}
            title={atLimit ? `You've reached the limit of ${MAX_ENDPOINTS} endpoints` : undefined}
            onClick={() => {
              setEditing(null);
              setAdding(true);
            }}
            className="h-10 w-full rounded-xl bg-gradient-to-r from-blue-400 to-emerald-400 px-4 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50 sm:w-auto"
          >
            Add endpoint
          </button>
        ) : null}
      </CardHeader>

      <CardContent className="space-y-6 p-4 sm:p-6">
        {notSetUp ? (
          <p className="text-sm text-neutral-500">
            Webhooks aren&apos;t set up on this server yet. See the <DocsLink />.
          </p>
        ) : loadError ? (
          <p className="text-sm text-red-400">Couldn&apos;t load webhooks. Refresh to try again.</p>
        ) : endpoints === null ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-lg bg-navy-800/40 motion-reduce:animate-none" />
            ))}
          </div>
        ) : (
          <>
            {autoDisabled.length ? (
              <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-4">
                <p className="text-sm text-red-400">
                  {autoDisabled.length === 1
                    ? `"${autoDisabled[0].name}" was turned off after too many failed events.`
                    : `${autoDisabled.length} endpoints were turned off after too many failed events.`}{" "}
                  Fix the endpoint, then turn it back on.
                </p>
              </div>
            ) : null}

            {revealed ? (
              <SecretReveal secret={revealed.secret} rotated={revealed.rotated} onDismiss={() => setRevealed(null)} />
            ) : null}

            {adding || editing ? (
              <WebhookEndpointForm
                domain={domain}
                endpoint={editing ?? undefined}
                onCancel={() => {
                  setAdding(false);
                  setEditing(null);
                }}
                onSaved={(endpoint, secret) => {
                  setAdding(false);
                  setEditing(null);
                  if (secret) setRevealed({ secret, rotated: false });
                  setEndpoints((current) => {
                    const rest = (current ?? []).filter((e) => e.id !== endpoint.id);
                    return [...rest, endpoint].sort((a, b) => a.created_at.localeCompare(b.created_at));
                  });
                }}
                onRotated={(secret) => {
                  setRevealed({ secret, rotated: true });
                  load().catch(() => setLoadError(true));
                }}
              />
            ) : null}

            {endpoints.length === 0 && !adding ? (
              <div className="rounded-lg border border-dashed border-navy-800 p-6 text-center">
                <p className="text-sm text-neutral-500">
                  No endpoints yet. Add one to get signed events sent to your own server.
                </p>
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="mt-3 h-10 rounded-xl bg-gradient-to-r from-blue-400 to-emerald-400 px-4 text-sm font-medium text-white hover:opacity-90"
                >
                  Add endpoint
                </button>
                <p className="mt-3 text-xs text-neutral-500">
                  <DocsLink>How to verify signatures</DocsLink>
                </p>
              </div>
            ) : null}

            {endpoints.length ? (
              <ul className="space-y-3">
                {endpoints.map((endpoint) => (
                  <WebhookEndpointRow
                    key={endpoint.id}
                    endpoint={endpoint}
                    onEdit={() => {
                      setAdding(false);
                      setEditing(endpoint);
                    }}
                    onChanged={(next) =>
                      setEndpoints((current) => (current ?? []).map((e) => (e.id === next.id ? next : e)))
                    }
                    onDeleted={(id) => {
                      setEndpoints((current) => (current ?? []).filter((e) => e.id !== id));
                      refreshLog();
                    }}
                    onTested={refreshLog}
                  />
                ))}
              </ul>
            ) : null}

            {/* Nothing to show until an endpoint exists, so the log stays hidden. */}
            {endpoints.length ? <WebhookDeliveries domain={domain} endpoints={endpoints} reloadKey={logKey} /> : null}
          </>
        )}
      </CardContent>
    </Panel>
  );
}
