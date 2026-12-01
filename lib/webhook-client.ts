// Browser side: call the webhook routes with the signed-in user's access token.
// A bearer header rather than a cookie, so these routes have no CSRF surface.

import { supabase } from "@/lib/supabase";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

export async function callWebhookApi<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  const { data: session } = await supabase.auth.getSession();
  const token = session.session?.access_token;
  if (!token) return { ok: false, error: "unauthorized" };

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...init?.headers,
      },
    });
  } catch {
    return { ok: false, error: "network" };
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // An empty or non-JSON body is only a problem if the call also failed.
  }
  if (!response.ok) {
    const error = (body as { error?: string } | null)?.error;
    return { ok: false, error: error ?? "bad_request" };
  }
  return { ok: true, data: body as T };
}

/** What the owner reads for each error code a route can return. */
export const API_ERROR_TEXT: Record<string, string> = {
  invalid_url: "Use a public https:// address",
  invalid_name: "That name is already used on this site",
  invalid_events: "Pick at least one event",
  duplicate_url: "That address is already registered for this site",
  endpoint_limit: "You've reached the limit of 5 endpoints",
  rate_limited: "Too many tries. Give it a minute.",
  not_configured: "Webhook signing isn't configured on this server yet.",
  unauthorized: "Your session expired. Reload the page.",
  not_found: "That endpoint no longer exists.",
  network: "Couldn't reach the server. Try again.",
  bad_request: "Something went wrong. Try again.",
};

export const errorText = (code: string) => API_ERROR_TEXT[code] ?? API_ERROR_TEXT.bad_request;
