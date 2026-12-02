"use client";

import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { callWebhookApi, errorText } from "@/lib/webhook-client";
import { supabase } from "@/lib/supabase";
import { canResend, EVENT_LABELS, MAX_ATTEMPTS } from "@/lib/webhooks";
import type { WebhookDelivery, WebhookEndpoint } from "@/types";

const PAGE = 20;
/** Only while something is actually in flight; otherwise the list loads on demand. */
const POLL_MS = 30_000;

type StatusFilter = "all" | "delivered" | "failed";

const PILL: Record<WebhookDelivery["status"], { label: string; className: string }> = {
  delivered: { label: "Delivered", className: "bg-emerald-500/15 text-emerald-400" },
  failed: { label: "Failed", className: "bg-red-500/15 text-red-400" },
  pending: { label: "Retrying", className: "bg-amber-500/15 text-amber-400" },
  sending: { label: "Sending", className: "bg-amber-500/15 text-amber-400" },
  cancelled: { label: "Cancelled", className: "bg-navy-800/60 text-neutral-400" },
};

function dateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function DeliveryRow({
  delivery,
  endpointName,
  onResent,
}: {
  delivery: WebhookDelivery;
  endpointName: string;
  onResent: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pill = PILL[delivery.status];

  const resend = async () => {
    setResending(true);
    setError(null);
    const result = await callWebhookApi(`/api/webhooks/deliveries/${delivery.id}/retry`, { method: "POST" });
    setResending(false);
    if (!result.ok) {
      setError(errorText(result.error));
      return;
    }
    onResent();
  };

  const outcome =
    delivery.status === "delivered" && delivery.http_status
      ? `HTTP ${delivery.http_status} · ${delivery.response_ms} ms`
      : delivery.error ?? "";

  return (
    <li className="px-3 py-3">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-4">
        <span className={`w-fit rounded-full px-2 py-0.5 text-xs sm:w-20 sm:text-center ${pill.className}`}>{pill.label}</span>
        <span className="text-xs text-neutral-400 sm:w-44">{dateTime(delivery.created_at)}</span>
        <span className="min-w-0 flex-1 break-words text-xs text-neutral-100 md:text-sm">
          {EVENT_LABELS[delivery.event_type] ?? delivery.event_type} <span className="text-neutral-400">{endpointName}</span>
          {delivery.trigger_kind === "test" ? (
            <span className="ml-1.5 rounded-full bg-navy-800/60 px-2 py-0.5 text-xs text-neutral-400">Test</span>
          ) : null}
          {delivery.trigger_kind === "manual" ? (
            <span className="ml-1.5 rounded-full bg-navy-800/60 px-2 py-0.5 text-xs text-neutral-400">Manual</span>
          ) : null}
        </span>
        <span className="text-xs text-neutral-500">{outcome}</span>
        <span className="text-xs text-neutral-500">
          {delivery.trigger_kind === "manual" ? `Attempt ${delivery.attempt}, manual` : `Attempt ${delivery.attempt} of ${MAX_ATTEMPTS}`}
        </span>
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? "Hide details" : "Show details"}
          onClick={() => setOpen(!open)}
          className="flex size-10 shrink-0 items-center justify-center rounded-lg text-neutral-400 hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          <ChevronDown className={`size-4 transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
        </button>
      </div>

      {open ? (
        <div className="mt-3 space-y-2 border-t border-navy-800 pt-3">
          {delivery.retry_of ? <p className="text-xs text-neutral-400">Retry of an earlier attempt</p> : null}
          <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-navy-800 bg-black/40 p-2 text-xs text-neutral-300">
            {delivery.response_excerpt ?? delivery.error ?? "No response body"}
          </pre>
          <p className="break-all font-mono text-xs text-neutral-500">{delivery.event_id}</p>
          {canResend(delivery) ? (
            <Button
              type="button"
              variant="outline"
              disabled={resending}
              onClick={resend}
              className="h-10 border-navy-800 bg-navy-900/60 text-neutral-100 hover:bg-navy-950/40 hover:text-neutral-100"
            >
              {resending ? "Sending..." : "Resend"}
            </Button>
          ) : null}
          {error ? <p className="text-sm text-red-400">{error}</p> : null}
        </div>
      ) : null}
    </li>
  );
}

/** The per-site delivery log: one row per endpoint per event per attempt. */
export function WebhookDeliveries({
  domain,
  endpoints,
  reloadKey,
}: {
  domain: string;
  endpoints: WebhookEndpoint[];
  reloadKey: number;
}) {
  const [rows, setRows] = useState<WebhookDelivery[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [endpointFilter, setEndpointFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [loadError, setLoadError] = useState(false);
  const inFlight = useRef(false);

  const load = useCallback(
    async (offset: number) => {
      let query = supabase
        .from("webhook_deliveries")
        .select(
          "id, endpoint_id, event_id, event_type, retry_of, attempt, trigger_kind, status, scheduled_at, completed_at, http_status, response_ms, response_excerpt, error, created_at"
        )
        .eq("domain", domain);
      if (endpointFilter !== "all") query = query.eq("endpoint_id", endpointFilter);
      if (statusFilter === "delivered") query = query.eq("status", "delivered");
      if (statusFilter === "failed") query = query.in("status", ["failed", "cancelled"]);

      const { data, error } = await query
        .order("created_at", { ascending: false })
        .order("attempt", { ascending: false })
        .range(offset, offset + PAGE - 1);
      if (error) throw error;
      const page = (data ?? []) as WebhookDelivery[];
      setRows((current) => (offset === 0 ? page : [...current, ...page]));
      setHasMore(page.length === PAGE);
    },
    [domain, endpointFilter, statusFilter]
  );

  useEffect(() => {
    setLoading(true);
    load(0)
      .then(() => setLoadError(false))
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, [load, reloadKey]);

  // Poll only while an attempt is actually queued or in flight, and only when
  // the tab is visible: a quiet log shouldn't cost anyone requests.
  useEffect(() => {
    const waiting = rows.some((row) => row.status === "pending" || row.status === "sending");
    if (!waiting) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible" || inFlight.current) return;
      inFlight.current = true;
      load(0)
        .catch(() => {})
        .finally(() => {
          inFlight.current = false;
        });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [rows, load]);

  const nameOf = (id: string) => endpoints.find((e) => e.id === id)?.name ?? "Removed endpoint";

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium text-neutral-300">Deliveries</h3>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <select
          aria-label="Filter by endpoint"
          value={endpointFilter}
          onChange={(e) => setEndpointFilter(e.target.value)}
          className="h-10 rounded-lg border border-navy-800 bg-navy-900/60 px-3 text-sm text-neutral-100"
        >
          <option value="all">All endpoints</option>
          {endpoints.map((endpoint) => (
            <option key={endpoint.id} value={endpoint.id}>
              {endpoint.name}
            </option>
          ))}
        </select>
        <div className="flex gap-1 rounded-lg border border-navy-800 p-1">
          {(["all", "delivered", "failed"] as StatusFilter[]).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={statusFilter === value}
              onClick={() => setStatusFilter(value)}
              className={`h-8 rounded-md px-3 text-xs capitalize ${
                statusFilter === value ? "bg-navy-800 text-neutral-100" : "text-neutral-400 hover:text-neutral-100"
              }`}
            >
              {value}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 animate-pulse rounded-lg bg-navy-800/40 motion-reduce:animate-none" />
          ))}
        </div>
      ) : loadError ? (
        <p className="text-sm text-red-400">Couldn&apos;t load deliveries. Refresh to try again.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-neutral-500">
          {endpointFilter === "all" && statusFilter === "all"
            ? "No deliveries yet. Events appear here as they're sent."
            : "No deliveries match these filters."}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-navy-800 rounded-lg border border-navy-800">
            {rows.map((row) => (
              <DeliveryRow key={row.id} delivery={row} endpointName={nameOf(row.endpoint_id)} onResent={() => load(0)} />
            ))}
          </ul>
          {hasMore ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => load(rows.length)}
              className="h-10 border-navy-800 bg-navy-900/60 text-neutral-100 hover:bg-navy-950/40 hover:text-neutral-100"
            >
              Load more
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}
