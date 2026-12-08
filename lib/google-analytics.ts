// Server-only: Google OAuth and the Analytics Admin / Data APIs, for importing
// history (lib/ga-import.ts). Read-only scope; tokens never leave the server.

import { type GaRow, GoogleApiError, type GoogleClient } from "@/lib/ga-import";

export const GA_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ADMIN_API = "https://analyticsadmin.googleapis.com/v1beta";
const DATA_API = "https://analyticsdata.googleapis.com/v1beta";
const TIMEOUT_MS = 25_000;

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}

/** The OAuth client from the environment, or null when importing isn't set up. */
export function googleConfig(): GoogleConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export const redirectUri = (origin: string) => `${origin}/api/imports/google/callback`;

/** Another product's consent (Search Console): its own scope and callback. */
export interface ConsentFor {
  scope: string;
  redirect: string;
}

export function consentUrl(config: GoogleConfig, origin: string, state: string, consentFor?: ConsentFor): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: consentFor?.redirect ?? redirectUri(origin),
    response_type: "code",
    scope: consentFor?.scope ?? GA_SCOPE,
    access_type: "offline", // a refresh token, so the import can run after the owner leaves
    prompt: "consent", // always hand out a refresh token, even on a second connection
    include_granted_scopes: "true",
    state,
  });
  return `${AUTH_URL}?${params}`;
}

/** Turn a failed response into the kind of error the worker acts on. */
function failure(status: number, body: unknown): GoogleApiError {
  const code = (body as { error?: string | { status?: string } } | null)?.error;
  const reason = typeof code === "string" ? code : code?.status ?? "";
  if (reason === "invalid_grant" || status === 401) return new GoogleApiError("revoked", `google ${status} ${reason}`);
  if (status === 429 || status >= 500 || reason === "RESOURCE_EXHAUSTED") return new GoogleApiError("retry", `google ${status} ${reason}`);
  if (status === 403 || status === 404) return new GoogleApiError("denied", `google ${status} ${reason}`);
  return new GoogleApiError("retry", `google ${status} ${reason}`);
}

export async function call<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new GoogleApiError("retry", "google unreachable");
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Judged by the status below.
  }
  if (!response.ok) throw failure(response.status, body);
  return body as T;
}

const form = (fields: Record<string, string>) => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields).toString(),
});

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
}

export async function exchangeCode(config: GoogleConfig, origin: string, code: string, redirect = redirectUri(origin)) {
  const t = await call<TokenResponse>(
    TOKEN_URL,
    form({ code, client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: redirect, grant_type: "authorization_code" })
  );
  if (!t.access_token || !t.refresh_token) throw new GoogleApiError("denied", "google gave no refresh token");
  return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export interface GaProperty {
  id: string; // digits only
  name: string;
  account: string;
}

/** Every GA4 property the token can see, account by account. */
export async function listProperties(accessToken: string): Promise<GaProperty[]> {
  const properties: GaProperty[] = [];
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    const query = new URLSearchParams({ pageSize: "200", ...(pageToken ? { pageToken } : {}) });
    const body = await call<{
      accountSummaries?: { displayName?: string; propertySummaries?: { property?: string; displayName?: string }[] }[];
      nextPageToken?: string;
    }>(`${ADMIN_API}/accountSummaries?${query}`, { headers: bearer(accessToken) });
    for (const account of body.accountSummaries ?? []) {
      for (const p of account.propertySummaries ?? []) {
        const id = p.property?.replace(/^properties\//, "") ?? "";
        if (/^\d{1,20}$/.test(id)) properties.push({ id, name: (p.displayName ?? id).slice(0, 200), account: (account.displayName ?? "").slice(0, 200) });
      }
    }
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }
  return properties;
}

/** A property's name and creation time. */
export async function getProperty(accessToken: string, propertyId: string): Promise<{ name: string; createTime: string }> {
  const body = await call<{ displayName?: string; createTime?: string }>(`${ADMIN_API}/properties/${propertyId}`, { headers: bearer(accessToken) });
  if (!body.createTime) throw new GoogleApiError("denied", "property without createTime");
  return { name: (body.displayName ?? propertyId).slice(0, 200), createTime: body.createTime };
}

export function googleClient(config: GoogleConfig): GoogleClient {
  return {
    async refresh(refreshToken) {
      const t = await call<TokenResponse>(
        TOKEN_URL,
        form({ refresh_token: refreshToken, client_id: config.clientId, client_secret: config.clientSecret, grant_type: "refresh_token" })
      );
      if (!t.access_token) throw new GoogleApiError("revoked", "google gave no access token");
      return { accessToken: t.access_token, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
    },
    async runReport(accessToken, propertyId, body) {
      const r = await call<{ rows?: GaRow[]; rowCount?: number }>(`${DATA_API}/properties/${propertyId}:runReport`, {
        method: "POST",
        headers: { ...bearer(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return { rows: r.rows ?? [], rowCount: r.rowCount ?? 0 };
    },
  };
}
