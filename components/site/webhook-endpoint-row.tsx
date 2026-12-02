"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Switch } from "@/components/site/switch";
import { callWebhookApi, errorText } from "@/lib/webhook-client";
import { DISABLE_AFTER, endpointState, EVENT_LABELS } from "@/lib/webhooks";
import type { WebhookEndpoint } from "@/types";

interface TestResult {
  status: "delivered" | "failed";
  http_status: number | null;
  response_ms: number | null;
  response_excerpt: string | null;
  error: string | null;
}

const PILL: Record<ReturnType<typeof endpointState>, { label: string; className: string }> = {
  active: { label: "Active", className: "bg-emerald-500/15 text-emerald-400" },
  failing: { label: "Failing", className: "bg-amber-500/15 text-amber-400" },
  disabled_manual: { label: "Disabled", className: "bg-navy-800/60 text-neutral-400" },
  disabled_auto: { label: "Disabled", className: "bg-red-500/15 text-red-400" },
};

function relativeTime(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/** The one-line explanation under an endpoint's name, which depends on its state. */
function statusLine(endpoint: WebhookEndpoint): string {
  switch (endpointState(endpoint)) {
    case "disabled_auto":
      return `Turned off after ${DISABLE_AFTER} failed events. Fix the endpoint, then turn it back on.`;
    case "disabled_manual":
      return "Turned off";
    case "failing":
      return `Last failure ${endpoint.last_failure_at ? relativeTime(endpoint.last_failure_at) : "recently"}. Disabled automatically after ${DISABLE_AFTER} failed events (${endpoint.consecutive_failures} so far).`;
    default:
      return endpoint.last_success_at ? `Last delivered ${relativeTime(endpoint.last_success_at)}` : "Nothing sent yet";
  }
}

interface RowProps {
  endpoint: WebhookEndpoint;
  onChanged: (endpoint: WebhookEndpoint) => void;
  onDeleted: (id: string) => void;
  onEdit: () => void;
  onTested: () => void;
}

export function WebhookEndpointRow({ endpoint, onChanged, onDeleted, onEdit, onTested }: RowProps) {
  const [toggling, setToggling] = useState(false);
  const [testing, setTesting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const state = endpointState(endpoint);
  const pill = PILL[state];

  const toggle = async () => {
    setToggling(true);
    setError(null);
    // Optimistic, with a rollback if the route refuses, like the alerts panel.
    const optimistic = { ...endpoint, enabled: !endpoint.enabled };
    onChanged(optimistic);
    const response = await callWebhookApi<{ endpoint: WebhookEndpoint }>(`/api/webhooks/${endpoint.id}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled: !endpoint.enabled }),
    });
    setToggling(false);
    if (!response.ok) {
      onChanged(endpoint);
      setError(errorText(response.error));
      return;
    }
    onChanged(response.data.endpoint);
  };

  const test = async () => {
    setTesting(true);
    setError(null);
    setResult(null);
    const response = await callWebhookApi<TestResult>(`/api/webhooks/${endpoint.id}/test`, { method: "POST" });
    setTesting(false);
    if (!response.ok) {
      setError(errorText(response.error));
      return;
    }
    setResult(response.data);
    onTested();
  };

  const remove = async () => {
    setDeleting(true);
    setError(null);
    // Deleting needs no validation, so it goes straight through RLS.
    const { supabase } = await import("@/lib/supabase");
    const { error: deleteError } = await supabase.from("webhook_endpoints").delete().eq("id", endpoint.id);
    setDeleting(false);
    if (deleteError) {
      setError("Couldn't delete the endpoint. Try again.");
      return;
    }
    onDeleted(endpoint.id);
  };

  return (
    <li
      className={`rounded-lg border bg-gradient-to-br from-blue-900/30 to-black/50 p-4 ${
        state === "disabled_auto" ? "border-red-500/40" : "border-blue-400/30"
      } ${state === "disabled_manual" ? "opacity-80" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-neutral-100 md:text-sm">{endpoint.name}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs ${pill.className}`}>{pill.label}</span>
        <Switch
          checked={endpoint.enabled}
          disabled={toggling}
          label={`${endpoint.enabled ? "Disable" : "Enable"} ${endpoint.name}`}
          onChange={toggle}
        />
      </div>

      <p className="mt-2 break-all font-mono text-xs text-neutral-400">{endpoint.url}</p>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {endpoint.event_types.map((type) => (
          <span key={type} className="rounded-full bg-navy-800/60 px-2 py-0.5 text-xs text-neutral-300">
            {EVENT_LABELS[type]}
          </span>
        ))}
      </div>

      <p className="mt-2 text-xs text-neutral-400 md:text-sm">{statusLine(endpoint)}</p>
      <p className="mt-1 text-xs text-neutral-500">Secret ends in {endpoint.secret_hint}</p>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={testing}
          onClick={test}
          className="h-10 border-navy-800 bg-navy-900/60 text-neutral-100 hover:bg-navy-950/40 hover:text-neutral-100"
        >
          {testing ? "Sending..." : "Send test event"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onEdit}
          className="h-10 border-navy-800 bg-navy-900/60 text-neutral-100 hover:bg-navy-950/40 hover:text-neutral-100"
        >
          Edit
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              className="h-10 border-red-500/40 bg-navy-900/60 text-red-400 hover:bg-red-500/10 hover:text-red-300"
            >
              {deleting ? "Deleting..." : "Delete"}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent className="border-navy-800 bg-navy-950">
            <AlertDialogHeader>
              <AlertDialogTitle>Delete endpoint?</AlertDialogTitle>
              <AlertDialogDescription>Its delivery history is removed too.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="border-navy-800 bg-navy-900/60 text-neutral-100">Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={remove} className="bg-red-500 text-white hover:bg-red-600">
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>

      <div aria-live="polite" className="mt-3 empty:mt-0">
        {error ? <p className="text-sm text-red-400">{error}</p> : null}
        {result ? (
          <div
            className={`rounded-lg p-3 ${
              result.status === "delivered" ? "border border-emerald-400/30 bg-emerald-500/10" : "border border-red-500/30 bg-red-500/10"
            }`}
          >
            <p className={`text-sm ${result.status === "delivered" ? "text-emerald-400" : "text-red-400"}`}>
              {result.status === "delivered"
                ? `Delivered, HTTP ${result.http_status}, ${result.response_ms} ms`
                : `Failed: ${result.error ?? "Unknown error"}`}
            </p>
            <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-navy-800 bg-black/40 p-2 text-xs text-neutral-300">
              {result.response_excerpt ?? "No response body"}
            </pre>
          </div>
        ) : null}
      </div>
    </li>
  );
}
