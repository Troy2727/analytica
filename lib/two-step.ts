// 2-step login: whether a session still owes the authenticator-app code.
// Pure, so the browser (useUser) and the server (resolveCaller) agree. The
// database enforces the same rule (migration 036, two_step_satisfied()).

interface Factor {
  factor_type?: string;
  status?: string;
}

/** The `aal` claim of a Supabase access token, or null if it can't be read. */
export function tokenLevel(accessToken: string): string | null {
  const part = accessToken.split(".")[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const aal = (JSON.parse(json) as { aal?: unknown }).aal;
    return typeof aal === "string" ? aal : null;
  } catch {
    return null;
  }
}

/** True when the account has a verified authenticator app and this session hasn't entered its code. */
export function needsCode(accessToken: string, factors: Factor[] | null | undefined): boolean {
  const verified = (factors ?? []).some((f) => f.status === "verified");
  return verified && tokenLevel(accessToken) !== "aal2";
}

/** A 6-digit code as typed: spaces and dashes dropped. Null if it isn't 6 digits. */
export function cleanCode(input: string): string | null {
  const code = input.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(code) ? code : null;
}
