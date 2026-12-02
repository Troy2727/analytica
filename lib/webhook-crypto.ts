// Server-only: signing secrets and the HMAC signature receivers verify.
// Secrets have to be reversible because HMAC needs the plaintext at send time,
// so they are encrypted with AES-256-GCM under WEBHOOK_SECRET_KEY rather than
// hashed. Plaintext exists only in memory, only while an attempt is built.

import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { SIGNATURE_TOLERANCE_S } from "@/lib/webhooks";

/** Thrown when WEBHOOK_SECRET_KEY is missing, so routes can answer `not_configured`. */
export class NotConfiguredError extends Error {
  constructor() {
    super("WEBHOOK_SECRET_KEY is not configured");
    this.name = "NotConfiguredError";
  }
}

const KEY_VERSION = "v1";

function key(): Buffer {
  const raw = process.env.WEBHOOK_SECRET_KEY;
  if (!raw) throw new NotConfiguredError();
  const bytes = Buffer.from(raw, "base64");
  if (bytes.length !== 32) throw new NotConfiguredError();
  return bytes;
}

/** True when signing is configured, so the panel can explain a missing setup. */
export function isSigningConfigured(): boolean {
  try {
    key();
    return true;
  } catch {
    return false;
  }
}

/** `whsec_` plus 32 random bytes in base64url. Shown to the owner exactly once. */
export function generateSecret(): string {
  return `whsec_${randomBytes(32).toString("base64url")}`;
}

/** The last 4 characters, stored in plain text so the UI can identify a secret. */
export function secretHint(secret: string): string {
  return secret.slice(-4);
}

export function encryptSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [KEY_VERSION, iv.toString("base64url"), tag.toString("base64url"), data.toString("base64url")].join(".");
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(".");
  if (parts.length !== 4 || parts[0] !== KEY_VERSION) throw new Error("Unrecognised secret format");
  const [, iv, tag, data] = parts;
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  // GCM verifies the tag in final(), so a tampered ciphertext throws here.
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

/**
 * The signed string is the timestamp, a period, then the raw body bytes. The
 * timestamp is inside the signature, so it can't be moved without breaking it.
 */
export function signedString(timestamp: number, body: string): string {
  return `${timestamp}.${body}`;
}

export function signPayload(secret: string, timestamp: number, body: string): string {
  return createHmac("sha256", secret).update(signedString(timestamp, body), "utf8").digest("hex");
}

/**
 * One `v1=` entry per currently valid secret, newest first. During a rotation
 * overlap there are two, so a receiver can switch without dropping events.
 */
export function signatureHeader(secrets: string[], timestamp: number, body: string): string {
  return secrets.map((secret) => `v1=${signPayload(secret, timestamp, body)}`).join(" ");
}

function equalHex(a: string, b: string): boolean {
  // timingSafeEqual throws on a length mismatch, and a wrong length is already public.
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

/**
 * The reference implementation of what a receiver should do. Used by the tests
 * and mirrored in the README's verification steps.
 */
export function verifySignature(input: {
  header: string | null;
  timestamp: string | null;
  body: string;
  secrets: string[];
  now?: number;
  toleranceS?: number;
}): boolean {
  const { header, timestamp, body, secrets } = input;
  if (!header || !timestamp) return false;
  if (!/^\d+$/.test(timestamp.trim())) return false;
  const sentAt = Number(timestamp.trim());
  const now = Math.floor((input.now ?? Date.now()) / 1000);
  const tolerance = input.toleranceS ?? SIGNATURE_TOLERANCE_S;
  if (Math.abs(now - sentAt) > tolerance) return false;

  // Unknown schemes are ignored, so a future v2 won't break a v1 verifier.
  const given = header.split(/\s+/).filter((entry) => entry.startsWith("v1="));
  if (!given.length) return false;
  return secrets.some((secret) => {
    const expected = signPayload(secret, sentAt, body);
    return given.some((entry) => equalHex(entry.slice(3), expected));
  });
}
