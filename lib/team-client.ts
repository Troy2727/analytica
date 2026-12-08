// Browser side of teammates (lib/team.ts is server-only).

/** An invite token kept while its visitor signs in; the dashboard sends them back to it. */
export const PENDING_INVITE_KEY = "analytica:pending-invite";

const ERRORS: Record<string, string> = {
  invalid_email: "Enter a valid email address.",
  own_email: "That's your own address.",
  already_member: "That person is already a teammate.",
  team_full: "A site can have up to 20 teammates and pending invites.",
  demo_site: "The demo site can't invite teammates.",
  wrong_account: "This invite was sent to a different email address. Sign in with that address to accept it.",
  expired: "This invite has expired. Ask for a new one.",
  used: "This invite has already been used.",
  own_site: "You own this site already.",
  not_found: "This invite link isn't valid.",
  unauthorized: "Sign in again and retry.",
  network: "Couldn't reach Analytica. Check your connection and retry.",
};

export const teamErrorText = (code: string) => ERRORS[code] ?? "Something went wrong. Try again.";
