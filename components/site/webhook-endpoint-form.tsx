"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { callWebhookApi, errorText } from "@/lib/webhook-client";
import { AVAILABLE_EVENT_TYPES, EVENT_DESCRIPTIONS, EVENT_LABELS } from "@/lib/webhooks";
import type { WebhookEndpoint, WebhookEventType } from "@/types";

/** Shown once after a create or a rotate. The secret is never fetchable again. */
export function SecretReveal({ secret, rotated, onDismiss }: { secret: string; rotated: boolean; onDismiss: () => void }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard permission: let them select it themselves.
      setManual(true);
    }
  };

  return (
    <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-4">
      <h4 className="text-sm font-medium text-neutral-100">Copy your signing secret now</h4>
      <p className="mt-1 text-xs text-neutral-400 md:text-sm">
        We show it once. Use it to verify that requests really come from Analytica.
        {rotated ? " The old secret keeps working for 24 hours." : ""}
      </p>
      <p className="mt-3 break-all rounded-lg border border-navy-800 bg-black/40 p-3 font-mono text-sm text-neutral-100">{secret}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={copy}
          className="h-10 border-navy-800 bg-navy-900/60 text-neutral-100 hover:bg-navy-950/40 hover:text-neutral-100"
        >
          {copied ? "Copied" : "Copy"}
        </Button>
        <button
          type="button"
          onClick={onDismiss}
          className="h-10 rounded-xl bg-gradient-to-r from-blue-400 to-emerald-400 px-4 text-sm font-medium text-white hover:opacity-90"
        >
          I&apos;ve saved it
        </button>
      </div>
      <p aria-live="polite" className="mt-2 text-xs text-neutral-400">
        {copied ? "Secret copied to the clipboard." : manual ? "Press Ctrl+C to copy the selected text." : ""}
      </p>
    </div>
  );
}

interface FormProps {
  domain: string;
  endpoint?: WebhookEndpoint;
  onSaved: (endpoint: WebhookEndpoint, secret?: string) => void;
  onCancel: () => void;
  onRotated: (secret: string) => void;
}

/** Create or edit one endpoint. Single column at every width. */
export function WebhookEndpointForm({ domain, endpoint, onSaved, onCancel, onRotated }: FormProps) {
  const editing = Boolean(endpoint);
  const [name, setName] = useState(endpoint?.name ?? "");
  const [url, setUrl] = useState(endpoint?.url ?? "");
  const [events, setEvents] = useState<WebhookEventType[]>(
    endpoint?.event_types ?? [...AVAILABLE_EVENT_TYPES]
  );
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (type: WebhookEventType) =>
    setEvents((current) => (current.includes(type) ? current.filter((t) => t !== type) : [...current, type]));

  const save = async () => {
    setSaving(true);
    setError(null);
    const body = editing ? { name, url, event_types: events } : { domain, name, url, event_types: events };
    const result = await callWebhookApi<{ endpoint: WebhookEndpoint; secret?: string }>(
      editing ? `/api/webhooks/${endpoint!.id}` : "/api/webhooks",
      { method: editing ? "PATCH" : "POST", body: JSON.stringify(body) }
    );
    setSaving(false);
    if (!result.ok) {
      setError(errorText(result.error));
      return;
    }
    onSaved(result.data.endpoint, result.data.secret);
  };

  const rotate = async () => {
    setRotating(true);
    setError(null);
    const result = await callWebhookApi<{ secret: string }>(`/api/webhooks/${endpoint!.id}/rotate-secret`, { method: "POST" });
    setRotating(false);
    if (!result.ok) {
      setError(errorText(result.error));
      return;
    }
    onRotated(result.data.secret);
  };

  return (
    <div className="space-y-4 rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-4">
      <div className="space-y-2">
        <label htmlFor="webhook-name" className="block text-sm font-medium text-neutral-300">
          Name
        </label>
        <Input
          id="webhook-name"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          placeholder="My server"
          className="h-10"
        />
      </div>

      <div className="space-y-2">
        <label htmlFor="webhook-url" className="block text-sm font-medium text-neutral-300">
          URL
        </label>
        <Input
          id="webhook-url"
          value={url}
          maxLength={2048}
          inputMode="url"
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com/analytica-hook"
          className="h-10 font-mono text-xs md:text-sm"
        />
        <p className="text-xs text-neutral-500">Must be a public https address. We never follow redirects, so save the final URL.</p>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-neutral-300">Events</legend>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {AVAILABLE_EVENT_TYPES.map((type) => (
            <label
              key={type}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-navy-800 p-2.5 hover:bg-navy-900/40"
            >
              <input
                type="checkbox"
                checked={events.includes(type)}
                onChange={() => toggle(type)}
                className="mt-0.5 size-4 shrink-0 accent-blue-400"
              />
              <span className="min-w-0">
                <span className="block text-xs font-medium text-neutral-100 md:text-sm">{EVENT_LABELS[type]}</span>
                <span className="block text-xs text-neutral-400">{EVENT_DESCRIPTIONS[type]}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        {editing ? (
          <Button
            type="button"
            variant="outline"
            disabled={rotating}
            onClick={rotate}
            className="h-10 border-navy-800 bg-navy-900/60 text-neutral-100 hover:bg-navy-950/40 hover:text-neutral-100 sm:mr-auto"
          >
            {rotating ? "Rotating..." : "Rotate secret"}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          className="h-10 border-navy-800 bg-navy-900/60 text-neutral-100 hover:bg-navy-950/40 hover:text-neutral-100"
        >
          Cancel
        </Button>
        <button
          type="button"
          disabled={saving}
          onClick={save}
          className="h-10 rounded-xl bg-gradient-to-r from-blue-400 to-emerald-400 px-4 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
        >
          {saving ? "Saving..." : editing ? "Save changes" : "Add endpoint"}
        </button>
      </div>
    </div>
  );
}
