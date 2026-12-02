import { createHmac } from "node:crypto";
import { test, expect } from "@playwright/test";
import {
  decryptSecret,
  encryptSecret,
  generateSecret,
  secretHint,
  signatureHeader,
  signPayload,
  verifySignature,
} from "@/lib/webhook-crypto";
import { loopbackAllowed, sendAttempt } from "@/lib/webhook-sender";
import {
  AVAILABLE_EVENT_TYPES,
  buildEnvelope,
  classifyOutcome,
  isOverPayloadCap,
  MAX_ATTEMPTS,
  nextDelayMs,
  normalizeUrl,
  parseRetryAfter,
  serializeEnvelope,
  truncate,
  validateEndpointInput,
  validateUrl,
} from "@/lib/webhooks";

// Pure functions only: no page, no database, no network. The key is set here so
// the encryption round trip can run without a configured environment.
const TEST_KEY = Buffer.alloc(32, 7).toString("base64");

// --- A1: the signature is a plain HMAC over "<timestamp>.<body>" ---

test("the signature matches an independently computed HMAC", () => {
  // Built rather than written out: a fixed high-entropy literal reads like a
  // real credential to the repo's secret scanner, and any string signs the same.
  const secret = `whsec_${"a".repeat(43)}`;
  const timestamp = 1764547200;
  const body = '{"id":"evt_1","object":"event"}';

  const expected = createHmac("sha256", secret).update(`${timestamp}.${body}`, "utf8").digest("hex");
  expect(signPayload(secret, timestamp, body)).toBe(expected);
  expect(expected).toMatch(/^[0-9a-f]{64}$/);
  expect(signatureHeader([secret], timestamp, body)).toBe(`v1=${expected}`);
});

test("changing one byte of the body or the timestamp changes the signature", () => {
  const secret = generateSecret();
  const base = signPayload(secret, 1764547200, '{"a":1}');
  expect(signPayload(secret, 1764547200, '{"a":2}')).not.toBe(base);
  expect(signPayload(secret, 1764547201, '{"a":1}')).not.toBe(base);
});

test("a rotation overlap sends two entries, newest first", () => {
  const next = generateSecret();
  const previous = generateSecret();
  const header = signatureHeader([next, previous], 1764547200, "{}");
  const entries = header.split(" ");
  expect(entries).toHaveLength(2);
  expect(entries[0]).toBe(`v1=${signPayload(next, 1764547200, "{}")}`);
  expect(entries[1]).toBe(`v1=${signPayload(previous, 1764547200, "{}")}`);
});

// --- A2: verification, including the replay window ---

test("verification accepts a fresh signature and rejects a stale one", () => {
  const secret = generateSecret();
  const body = '{"hello":"world"}';
  const now = 1764547200_000;
  const sign = (at: number) => ({
    header: signatureHeader([secret], at, body),
    timestamp: String(at),
    body,
    secrets: [secret],
    now,
  });

  expect(verifySignature(sign(1764547200))).toBe(true);
  // 299 s inside the window passes; 301 s either side does not.
  expect(verifySignature(sign(1764547200 - 299))).toBe(true);
  expect(verifySignature(sign(1764547200 - 301))).toBe(false);
  expect(verifySignature(sign(1764547200 + 301))).toBe(false);
});

test("verification rejects a tampered body, a missing header and a wrong secret", () => {
  const secret = generateSecret();
  const now = 1764547200_000;
  const header = signatureHeader([secret], 1764547200, '{"amount":1}');
  const valid = { header, timestamp: "1764547200", secrets: [secret], now };

  expect(verifySignature({ ...valid, body: '{"amount":1}' })).toBe(true);
  expect(verifySignature({ ...valid, body: '{"amount":9}' })).toBe(false);
  expect(verifySignature({ ...valid, body: '{"amount":1}', header: null })).toBe(false);
  expect(verifySignature({ ...valid, body: '{"amount":1}', timestamp: null })).toBe(false);
  expect(verifySignature({ ...valid, body: '{"amount":1}', secrets: [generateSecret()] })).toBe(false);
});

test("verification accepts when only the second entry matches and ignores unknown schemes", () => {
  const mine = generateSecret();
  const theirs = generateSecret();
  const now = 1764547200_000;
  const header = `${signatureHeader([theirs], 1764547200, "{}")} ${signatureHeader([mine], 1764547200, "{}")}`;
  expect(verifySignature({ header, timestamp: "1764547200", body: "{}", secrets: [mine], now })).toBe(true);

  const future = `v2=deadbeef ${signatureHeader([mine], 1764547200, "{}")}`;
  expect(verifySignature({ header: future, timestamp: "1764547200", body: "{}", secrets: [mine], now })).toBe(true);
  // An unknown scheme on its own is not a match, and must not throw.
  expect(verifySignature({ header: "v2=deadbeef", timestamp: "1764547200", body: "{}", secrets: [mine], now })).toBe(false);
});

test("a signature of the wrong length is rejected without throwing", () => {
  const secret = generateSecret();
  const now = 1764547200_000;
  expect(verifySignature({ header: "v1=abc", timestamp: "1764547200", body: "{}", secrets: [secret], now })).toBe(false);
  expect(verifySignature({ header: "v1=", timestamp: "1764547200", body: "{}", secrets: [secret], now })).toBe(false);
  expect(verifySignature({ header: "v1=x", timestamp: "not-a-number", body: "{}", secrets: [secret], now })).toBe(false);
});

// --- A3: the URL rules ---

test("only public https addresses are accepted", () => {
  for (const url of [
    "https://example.com/hook",
    "https://hooks.example.co.uk:8443/a?b=1",
    "https://sub.domain.example.com/path/to/hook",
  ]) {
    expect(validateUrl(url).ok, url).toBe(true);
  }

  for (const url of [
    "http://example.com",
    "ftp://x.com",
    "https://localhost/x",
    "https://intranet/x",
    "https://a.internal/x",
    "https://a.lan/x",
    "https://a.home.arpa/x",
    "https://user:pw@example.com",
    "https://example.com#frag",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://169.254.169.254/latest",
    "https://10.0.0.5/",
    "https://192.168.1.1/",
    "https://[::ffff:127.0.0.1]/",
    "https://example.com:80/",
    "https://example.com:443x/",
    `https://example.com/${"a".repeat(2049)}`,
    "",
    "not a url",
  ]) {
    expect(validateUrl(url).ok, url).toBe(false);
  }
});

test("an explicit default port is accepted because the URL drops it", () => {
  const checked = validateUrl("https://example.com:443/hook");
  expect(checked.ok).toBe(true);
  expect(normalizeUrl("https://example.com:443/hook")).toBe("https://example.com/hook");
});

// --- A4: names and event lists ---

test("names and event lists are bounded", () => {
  const url = "https://example.com/hook";
  const events = ["site_down"];

  expect(validateEndpointInput({ name: "", url, event_types: events }).ok).toBe(false);
  expect(validateEndpointInput({ name: "a".repeat(61), url, event_types: events }).ok).toBe(false);
  expect(validateEndpointInput({ name: "a", url, event_types: events }).ok).toBe(true);
  expect(validateEndpointInput({ name: "a".repeat(60), url, event_types: events }).ok).toBe(true);

  expect(validateEndpointInput({ name: "ok", url, event_types: [] }).ok).toBe(false);
  expect(validateEndpointInput({ name: "ok", url, event_types: ["nope"] }).ok).toBe(false);
  // Detected server side since the signals evaluator landed, so subscribable.
  expect(validateEndpointInput({ name: "ok", url, event_types: ["traffic_spike"] }).ok).toBe(true);
  expect(validateEndpointInput({ name: "ok", url, event_types: ["goal_completed"] }).ok).toBe(true);
  // The synthetic test type is still never subscribable.
  expect(validateEndpointInput({ name: "ok", url, event_types: ["webhook.test"] }).ok).toBe(false);
  expect(validateEndpointInput({ name: "ok", url, event_types: [...AVAILABLE_EVENT_TYPES] }).ok).toBe(true);
});

test("a duplicated event type is collapsed rather than rejected", () => {
  const result = validateEndpointInput({
    name: "ok",
    url: "https://example.com/hook",
    event_types: ["site_down", "site_down"],
  });
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.value.event_types).toEqual(["site_down"]);
});

// --- A5: what retries and what doesn't ---

test("5xx and timeouts retry, other 4xx and redirects do not", () => {
  const of = (http_status: number | null, error: Parameters<typeof classifyOutcome>[0]["error"] = null) =>
    classifyOutcome({ http_status, error });

  for (const status of [200, 201, 204]) expect(of(status), String(status)).toBe("delivered");
  for (const status of [301, 302, 400, 401, 403, 404, 410, 413, 422]) expect(of(status), String(status)).toBe("terminal");
  for (const status of [408, 425, 429, 500, 502, 503]) expect(of(status), String(status)).toBe("retryable");

  expect(of(null, "timeout")).toBe("retryable");
  expect(of(null, "connection_reset")).toBe("retryable");
  expect(of(null, "dns_failed")).toBe("retryable");
  expect(of(null, "blocked_address")).toBe("terminal");
  expect(of(null, "redirect_not_followed")).toBe("terminal");
  expect(of(null, "endpoint_changed")).toBe("terminal");
});

// --- A6: the backoff schedule ---

test("the backoff schedule stays within ten percent of its steps and then stops", () => {
  const schedule = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000];
  for (const [index, base] of schedule.entries()) {
    const attempt = index + 1;
    for (const random of [0, 0.5, 0.999]) {
      const delay = nextDelayMs(attempt, null, () => random)!;
      expect(delay, `attempt ${attempt} random ${random}`).toBeGreaterThanOrEqual(Math.floor(base * 0.9));
      expect(delay, `attempt ${attempt} random ${random}`).toBeLessThanOrEqual(Math.ceil(base * 1.1));
    }
  }
  // Six attempts total, so there is nothing after the sixth.
  expect(nextDelayMs(MAX_ATTEMPTS)).toBeNull();
  expect(nextDelayMs(0)).toBeNull();
});

test("Retry-After wins when it asks for longer, and is capped at six hours", () => {
  // A receiver asking for 120 s on attempt 2 gets at least that.
  expect(nextDelayMs(2, 120_000, () => 0)!).toBeGreaterThanOrEqual(120_000);
  // A receiver asking for 11 days is held to the ceiling.
  expect(nextDelayMs(2, 999_999_000, () => 0)).toBe(21_600_000);
  // A shorter Retry-After does not shorten our own backoff.
  expect(nextDelayMs(3, 1_000, () => 0.5)).toBeGreaterThan(1_000);
});

test("Retry-After parses seconds and HTTP dates and ignores anything else", () => {
  const now = 1764547200_000;
  expect(parseRetryAfter("120", now)).toBe(120_000);
  expect(parseRetryAfter(" 30 ", now)).toBe(30_000);
  expect(parseRetryAfter(new Date(now + 90_000).toUTCString(), now)).toBeGreaterThanOrEqual(89_000);
  expect(parseRetryAfter("soon", now)).toBeNull();
  expect(parseRetryAfter(null, now)).toBeNull();
  // A date in the past means "now", never a negative wait.
  expect(parseRetryAfter(new Date(now - 90_000).toUTCString(), now)).toBe(0);
});

// --- A7/A8: the envelope ---

test("the envelope has its keys in a fixed order and serializes identically twice", () => {
  const envelope = buildEnvelope({
    eventId: "evt_0123456789abcdef0123456789abcdef",
    type: "site_down",
    createdAt: "2026-12-01T00:00:00.000Z",
    domain: "example.com",
    data: { status: "down", reason: "HTTP 503", since: "2026-12-01T00:00:00.000Z" },
  });

  expect(Object.keys(envelope)).toEqual(["id", "object", "api_version", "type", "created_at", "test", "site", "data"]);
  expect(envelope.object).toBe("event");
  expect(envelope.api_version).toBe("1");
  expect(envelope.test).toBe(false);
  expect(envelope.site).toEqual({ domain: "example.com" });

  const first = serializeEnvelope(envelope);
  expect(serializeEnvelope(envelope)).toBe(first);
  expect(first).not.toMatch(/\n|\s{2,}/);
});

test("only a test event is flagged as a test", () => {
  const test_ = buildEnvelope({
    eventId: "evt_1",
    type: "webhook.test",
    createdAt: "2026-12-01T00:00:00.000Z",
    domain: "example.com",
    data: { message: "This is a test event from Analytica.", endpoint_id: "abc" },
  });
  expect(test_.test).toBe(true);
  expect(test_.type).toBe("webhook.test");
});

test("a long error message is truncated and the payload cap holds", () => {
  expect(truncate("x".repeat(5000), 300)).toHaveLength(300);

  const envelope = buildEnvelope({
    eventId: "evt_1",
    type: "error_burst",
    createdAt: "2026-12-01T00:00:00.000Z",
    domain: "example.com",
    data: {
      window_minutes: 60,
      occurrences: 1,
      sessions: 1,
      baseline_per_hour: 0,
      top: { name: "Error", message: truncate("x".repeat(5000), 300) },
    },
  });
  expect(isOverPayloadCap(serializeEnvelope(envelope))).toBe(false);
  // A payload that really is oversized is still detected.
  expect(isOverPayloadCap(JSON.stringify({ big: "x".repeat(70_000) }))).toBe(true);
});

// --- A9: secret encryption ---

test("a secret survives a round trip and resists tampering", () => {
  const original = process.env.WEBHOOK_SECRET_KEY;
  process.env.WEBHOOK_SECRET_KEY = TEST_KEY;
  try {
    const secret = generateSecret();
    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(secretHint(secret)).toHaveLength(4);

    const ciphertext = encryptSecret(secret);
    expect(decryptSecret(ciphertext)).toBe(secret);
    // A random IV means the same secret never encrypts to the same bytes twice.
    expect(encryptSecret(secret)).not.toBe(ciphertext);

    const parts = ciphertext.split(".");
    const flipped = Buffer.from(parts[3], "base64url");
    flipped[0] ^= 0xff;
    parts[3] = flipped.toString("base64url");
    expect(() => decryptSecret(parts.join("."))).toThrow();

    process.env.WEBHOOK_SECRET_KEY = Buffer.alloc(32, 9).toString("base64");
    expect(() => decryptSecret(ciphertext)).toThrow();

    delete process.env.WEBHOOK_SECRET_KEY;
    expect(() => encryptSecret(secret)).toThrow(/not configured/i);
  } finally {
    if (original === undefined) delete process.env.WEBHOOK_SECRET_KEY;
    else process.env.WEBHOOK_SECRET_KEY = original;
  }
});

// --- A10: the address check happens before any socket opens ---

test("a host resolving to a private address is blocked, and the resolver is consulted once", async () => {
  let calls = 0;
  const result = await sendAttempt({
    url: "https://rebind.example.com/hook",
    body: "{}",
    headers: {},
    resolver: async () => {
      calls++;
      return [{ address: "127.0.0.1", family: 4 }];
    },
  });

  expect(result.ok).toBe(false);
  expect(result.error).toBe("blocked_address");
  expect(result.http_status).toBeNull();
  expect(calls).toBe(1);
});

test("one private answer among public ones blocks the whole attempt", async () => {
  const result = await sendAttempt({
    url: "https://mixed.example.com/hook",
    body: "{}",
    headers: {},
    resolver: async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.5", family: 4 },
    ],
  });
  expect(result.error).toBe("blocked_address");
});

test("a resolver that fails is a retryable DNS failure", async () => {
  const result = await sendAttempt({
    url: "https://gone.example.com/hook",
    body: "{}",
    headers: {},
    resolver: async () => {
      throw Object.assign(new Error("nope"), { code: "ENOTFOUND" });
    },
  });
  expect(result.error).toBe("dns_failed");
  expect(classifyOutcome({ http_status: null, error: result.error })).toBe("retryable");
});

test("an address literal that is private is refused without resolving", async () => {
  let calls = 0;
  const result = await sendAttempt({
    url: "https://10.0.0.5/hook",
    body: "{}",
    headers: {},
    resolver: async () => {
      calls++;
      return [{ address: "93.184.216.34", family: 4 }];
    },
  });
  // It never reaches the resolver: validateUrl rejects the literal first.
  expect(result.ok).toBe(false);
  expect(calls).toBe(0);
});

// --- A22: the loopback seam is only ever open outside production ---

test("the test loopback seam stays shut in production", () => {
  const env = { ...process.env };
  // NODE_ENV is typed read-only, but the seam's whole point is that it reacts
  // to the real environment, so the test sets it through the untyped record.
  const set = (name: string, value?: string) => {
    const bag = process.env as Record<string, string | undefined>;
    if (value === undefined) delete bag[name];
    else bag[name] = value;
  };

  try {
    set("WEBHOOK_ALLOW_TEST_LOOPBACK", "1");

    set("NODE_ENV", "development");
    set("VERCEL_ENV", undefined);
    expect(loopbackAllowed()).toBe(true);

    // Deployed anywhere on Vercel, even a preview, closes it.
    set("VERCEL_ENV", "preview");
    expect(loopbackAllowed()).toBe(false);

    set("VERCEL_ENV", undefined);
    set("NODE_ENV", "production");
    expect(loopbackAllowed()).toBe(false);

    set("NODE_ENV", "development");
    set("WEBHOOK_ALLOW_TEST_LOOPBACK", undefined);
    expect(loopbackAllowed()).toBe(false);
  } finally {
    process.env = env;
  }
});
