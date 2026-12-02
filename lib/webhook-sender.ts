// Server-only: one HTTPS attempt against an owner's endpoint.
//
// The save-time URL check isn't enough on its own, because DNS can change after
// a save. So every attempt resolves the host, refuses the whole attempt if any
// returned address is private, and then connects to one vetted address with the
// resolver pinned, so a second lookup can't answer differently (DNS rebinding).

import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest, type RequestOptions } from "node:https";
import { isPrivateAddress } from "@/lib/uptime";
import {
  MAX_EXCERPT_CHARS,
  MAX_RESPONSE_BYTES,
  parseRetryAfter,
  TIMEOUT_MS,
  validateUrl,
  type WebhookErrorCode,
} from "@/lib/webhooks";

const DNS_TIMEOUT_MS = 3_000;

export interface AttemptResult {
  ok: boolean;
  http_status: number | null;
  response_ms: number | null;
  response_excerpt: string | null;
  error: WebhookErrorCode | null;
  retryAfterMs: number | null;
}

/** Injectable so a test can prove the resolver is consulted exactly once. */
export type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;

const defaultResolver: Resolver = async (host) => {
  const addresses = await Promise.race([
    dnsLookup(host, { all: true }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(Object.assign(new Error("DNS timeout"), { code: "EAI_AGAIN" })), DNS_TIMEOUT_MS)
    ),
  ]);
  return addresses.map((a) => ({ address: a.address, family: a.family }));
};

/**
 * An e2e test needs a receiver it controls, and R3 forbids http and loopback.
 * This seam opens exactly that one hole, and only outside production: both the
 * env flag and a non-production environment are required.
 */
export function loopbackAllowed(): boolean {
  return (
    process.env.WEBHOOK_ALLOW_TEST_LOOPBACK === "1" &&
    process.env.NODE_ENV !== "production" &&
    !process.env.VERCEL_ENV
  );
}

function isTestLoopback(raw: string): boolean {
  if (!loopbackAllowed()) return false;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" && url.hostname === "127.0.0.1" && Boolean(url.port);
  } catch {
    return false;
  }
}

function mapError(err: unknown): WebhookErrorCode {
  const e = err as { name?: string; code?: string; cause?: { code?: string; name?: string } } | null;
  const name = e?.name ?? e?.cause?.name ?? "";
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  const code = e?.cause?.code ?? e?.code ?? "";
  if (code === "ABORT_ERR") return "timeout";
  if (["ENOTFOUND", "EAI_AGAIN", "ENODATA"].includes(code)) return "dns_failed";
  if (code === "ECONNREFUSED") return "connection_refused";
  if (code === "ECONNRESET" || code === "EPIPE") return "connection_reset";
  if (/CERT|TLS|SSL/.test(code)) return "tls_error";
  return "network_error";
}

/** Text only, control characters stripped, and never more than the stored cap. */
function excerpt(body: string): string | null {
  const cleaned = body.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").trim();
  return cleaned ? cleaned.slice(0, MAX_EXCERPT_CHARS) : null;
}

interface RawResponse {
  status: number;
  body: string;
  retryAfter: string | null;
}

function perform(options: RequestOptions, body: string, secure: boolean): Promise<RawResponse> {
  const send = secure ? httpsRequest : httpRequest;
  return new Promise<RawResponse>((resolve, reject) => {
    const req = send(options, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        // Read a little of the body for the owner's log, then stop: a receiver
        // streaming megabytes must not be able to hold the worker open.
        if (size < MAX_RESPONSE_BYTES) {
          chunks.push(chunk);
          size += chunk.length;
        }
        if (size >= MAX_RESPONSE_BYTES) {
          res.destroy();
        }
      });
      const finish = () =>
        resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).subarray(0, MAX_RESPONSE_BYTES).toString("utf8"),
          retryAfter: (res.headers["retry-after"] as string | undefined) ?? null,
        });
      res.on("end", finish);
      res.on("close", finish);
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(body);
  });
}

/**
 * One attempt. Never throws: every failure comes back as a code the caller
 * classifies into retryable or terminal.
 */
export async function sendAttempt(input: {
  url: string;
  body: string;
  headers: Record<string, string>;
  resolver?: Resolver;
  now?: number;
}): Promise<AttemptResult> {
  const failed = (error: WebhookErrorCode): AttemptResult => ({
    ok: false,
    http_status: null,
    response_ms: null,
    response_excerpt: null,
    error,
    retryAfterMs: null,
  });

  const testLoopback = isTestLoopback(input.url);
  if (!testLoopback && !validateUrl(input.url).ok) return failed("invalid_url");

  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return failed("invalid_url");
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  const literalFamily = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ? 4 : parsed.hostname.startsWith("[") ? 6 : null;

  let pinned: { address: string; family: number } | null = null;
  if (!testLoopback) {
    if (literalFamily) {
      // Already an IP: the save-time check covered it, re-check in case rules changed.
      if (isPrivateAddress(host)) return failed("blocked_address");
      pinned = { address: host, family: literalFamily };
    } else {
      let addresses: { address: string; family: number }[];
      try {
        addresses = await input.resolver?.(host) ?? (await defaultResolver(host));
      } catch (error) {
        return failed(mapError(error));
      }
      if (!addresses.length) return failed("dns_failed");
      // One private answer fails the whole attempt: a host that resolves to both
      // a public and a private address is exactly the rebinding case.
      if (addresses.some((a) => isPrivateAddress(a.address))) return failed("blocked_address");
      pinned = addresses[0];
    }
  }

  const started = performance.now();
  try {
    const options: RequestOptions = {
      method: "POST",
      host,
      port: parsed.port ? Number(parsed.port) : testLoopback ? 80 : 443,
      path: `${parsed.pathname}${parsed.search}`,
      headers: { ...input.headers, "Content-Length": String(Buffer.byteLength(input.body, "utf8")) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // TLS still verifies the hostname, so pinning the address doesn't weaken it.
      servername: literalFamily || testLoopback ? undefined : host,
    };
    if (pinned) {
      const { address, family } = pinned;
      // Hand back the address we already vetted, whichever shape the caller wants.
      type LookupCallback = (
        err: NodeJS.ErrnoException | null,
        addressOrResults: string | { address: string; family: number }[],
        family?: number
      ) => void;
      options.lookup = ((hostname: string, opts: { all?: boolean }, callback: LookupCallback) => {
        if (opts?.all) callback(null, [{ address, family }]);
        else callback(null, address, family);
      }) as RequestOptions["lookup"];
    }

    const response = await perform(options, input.body, !testLoopback);
    const elapsed = Math.round(performance.now() - started);
    const ok = response.status >= 200 && response.status <= 299;
    const redirect = response.status >= 300 && response.status <= 399;
    return {
      ok,
      http_status: response.status,
      response_ms: elapsed,
      response_excerpt: excerpt(response.body),
      // A 3xx carries its own reason, so the owner is told to save the final URL.
      error: redirect ? "redirect_not_followed" : null,
      retryAfterMs: parseRetryAfter(response.retryAfter, input.now ?? Date.now()),
    };
  } catch (error) {
    const elapsed = Math.round(performance.now() - started);
    return { ...failed(mapError(error)), response_ms: elapsed };
  }
}
