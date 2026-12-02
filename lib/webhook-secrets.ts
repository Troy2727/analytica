// Server only. The lifecycle of an endpoint's signing secret: which secrets may
// sign right now, the first one, and rotation. Split out of webhook-dispatch.ts
// as pure code motion; the plaintext still exists only in memory, and only the
// service-role client can read the ciphertext.

import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, encryptSecret, generateSecret, secretHint } from "@/lib/webhook-crypto";

type Db = SupabaseClient;

/**
 * The secrets that may sign right now: the current one, plus the previous one
 * while its rotation overlap lasts, so a receiver can switch without dropping events.
 */
export async function signingSecrets(db: Db, endpointId: string): Promise<string[]> {
  const { data, error } = await db
    .from("webhook_endpoint_secrets")
    .select("secret_ciphertext, previous_ciphertext, previous_expires_at")
    .eq("endpoint_id", endpointId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return [];
  const secrets = [decryptSecret(data.secret_ciphertext as string)];
  const expires = data.previous_expires_at as string | null;
  if (data.previous_ciphertext && expires && Date.parse(expires) > Date.now()) {
    secrets.push(decryptSecret(data.previous_ciphertext as string));
  }
  return secrets;
}


/**
 * Store an endpoint's first secret. The caller generates it so it can fail on a
 * missing key before an endpoint row exists.
 */
export async function createSecret(db: Db, endpointId: string, secret: string = generateSecret()): Promise<string> {
  const { error } = await db.from("webhook_endpoint_secrets").insert({
    endpoint_id: endpointId,
    secret_ciphertext: encryptSecret(secret),
  });
  if (error) throw error;
  return secret;
}

/** Rotate, keeping the old secret valid for 24 hours. Returns the new plaintext. */
export async function rotateSecret(db: Db, endpointId: string): Promise<string> {
  const { data, error } = await db
    .from("webhook_endpoint_secrets")
    .select("secret_ciphertext")
    .eq("endpoint_id", endpointId)
    .maybeSingle();
  if (error) throw error;
  const secret = generateSecret();
  const overlapUntil = new Date(Date.now() + 24 * 3_600_000).toISOString();
  const { error: writeError } = await db
    .from("webhook_endpoint_secrets")
    .upsert(
      {
        endpoint_id: endpointId,
        secret_ciphertext: encryptSecret(secret),
        // Rotating again inside the window discards the older of the two.
        previous_ciphertext: data?.secret_ciphertext ?? null,
        previous_expires_at: data?.secret_ciphertext ? overlapUntil : null,
      },
      { onConflict: "endpoint_id" }
    );
  if (writeError) throw writeError;
  const { error: hintError } = await db
    .from("webhook_endpoints")
    .update({ secret_hint: secretHint(secret), secret_rotated_at: new Date().toISOString() })
    .eq("id", endpointId);
  if (hintError) throw hintError;
  return secret;
}
