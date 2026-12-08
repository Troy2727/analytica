// Teammates: invite links and the checks around them. An invite's token is shown
// once (in the email and to the owner); only its SHA-256 is stored.

import { createHash, randomBytes } from "node:crypto";
import { simpleEmail } from "@/lib/email";

export const INVITE_DAYS = 7;
/** Teammates plus pending invites per site. */
export const MAX_TEAM = 20;

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** A lowercased address, or null when it doesn't look like one. */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

export const newToken = () => randomBytes(32).toString("base64url");
export const isToken = (value: unknown): value is string => typeof value === "string" && TOKEN.test(value);
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export const inviteExpiry = (now: number) => new Date(now + INVITE_DAYS * 86_400_000).toISOString();

export interface InviteRow {
  email: string;
  expires_at: string;
  accepted_at: string | null;
}

export type InviteCheck = "ok" | "expired" | "used" | "wrong_account";

/** Can the signed-in account (`email`) accept this invite now? */
export function checkInvite(invite: InviteRow, email: string | null | undefined, now: number): InviteCheck {
  if (invite.accepted_at) return "used";
  if (Date.parse(invite.expires_at) <= now) return "expired";
  if (!email || email.toLowerCase() !== invite.email) return "wrong_account";
  return "ok";
}

/** "a•••@example.com": enough to recognise the invited address without showing it. */
export function maskEmail(email: string): string {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 1)}•••@${domain}`;
}

export function inviteEmail({ owner, domain, link }: { owner: string; domain: string; link: string }) {
  return {
    subject: `${owner} invited you to view ${domain} on Analytica`,
    ...simpleEmail({
      heading: `You're invited to view ${domain}`,
      lines: [
        `${owner} added you as a teammate on Analytica. You'll be able to see every report for ${domain}.`,
        `The invite works for ${INVITE_DAYS} days. Sign in or create an account with this email address to accept it.`,
      ],
      button: { label: "Accept invite", url: link },
    }),
  };
}
