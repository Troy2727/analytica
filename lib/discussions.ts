// Discussions: threads about a site, its messages and the @Analytica agent (migration 029).
// Pure rules shared by the UI, the agent route and the tests; data calls live in discussions-client.ts.

export const TITLE_MAX = 120;
export const BODY_MAX = 4000;
export const AGENT_NAME = "Analytica";
/** Messages by the same author closer than this share one header. */
export const GROUP_GAP_MS = 5 * 60 * 1000;

export interface Thread {
  id: string;
  domain: string;
  title: string;
  anchor_at: string | null;
  marker_id: string | null;
  created_by: string;
  created_at: string;
  last_message_at: string;
}

/** What a follow-up question is about: the card answers it above its numbers. */
export type CardFocus = "sources" | "errors" | "compare";

/** What the agent's live card shows: a fixed window, or the last N hours at the moment it is drawn; `focus` when it answers a question. */
export type CardWindow = ({ from: string; to: string } | { hours: number }) & { focus?: CardFocus };

/** The chips under the agent's newest card: tapping one asks @Analytica that question. */
export const FOLLOW_UPS: { focus: CardFocus; question: string }[] = [
  { focus: "sources", question: "Where did visitors come from?" },
  { focus: "errors", question: "Any errors?" },
  { focus: "compare", question: "Compare with the day before" },
];

/** What a question to the agent is about, from its words; none of these: the usual card. */
export function agentFocus(body: string): CardFocus | undefined {
  if (/\b(sources?|came from|come from|referr\w*)\b/i.test(body)) return "sources";
  if (/\b(errors?|bugs?|crash\w*|uptime|downtime)\b/i.test(body)) return "errors";
  if (/\b(compare\w*|day before|yesterday)\b/i.test(body)) return "compare";
  return undefined;
}

export interface ThreadMessage {
  id: string;
  thread_id: string;
  author_kind: "user" | "agent";
  author_id: string | null;
  body: string;
  card: CardWindow | null;
  created_at: string;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseTitle(raw: unknown): Parsed<string> {
  const title = typeof raw === "string" ? raw.trim() : "";
  if (!title) return { ok: false, error: "Title is required." };
  if (title.length > TITLE_MAX) return { ok: false, error: `Title must be at most ${TITLE_MAX} characters.` };
  return { ok: true, value: title };
}

export function parseBody(raw: unknown): Parsed<string> {
  const body = typeof raw === "string" ? raw.trim() : "";
  if (!body) return { ok: false, error: "Write a message first." };
  if (body.length > BODY_MAX) return { ok: false, error: `Messages must be at most ${BODY_MAX} characters.` };
  return { ok: true, value: body };
}

/** The message asks the agent: "@Analytica" as a whole word, any case. */
export function mentionsAgent(body: string): boolean {
  return /(^|[^\w@])@analytica\b/i.test(body);
}

/** Split a body into text and @Analytica mentions, for highlighting. */
export function mentionParts(body: string): { text: string; mention: boolean }[] {
  const parts: { text: string; mention: boolean }[] = [];
  const re = /(^|[^\w@])(@analytica)\b/gi;
  let last = 0;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const start = m.index + m[1].length;
    if (start > last) parts.push({ text: body.slice(last, start), mention: false });
    parts.push({ text: m[2], mention: true });
    last = start + m[2].length;
  }
  if (last < body.length) parts.push({ text: body.slice(last), mention: false });
  return parts;
}

/** The window the agent reports on: 12 hours either side of the thread's moment, or the last 24 hours. */
export function agentCardFor(thread: Pick<Thread, "anchor_at">): CardWindow {
  if (!thread.anchor_at) return { hours: 24 };
  const at = Date.parse(thread.anchor_at);
  const half = 12 * 60 * 60 * 1000;
  return { from: new Date(at - half).toISOString(), to: new Date(at + half).toISOString() };
}

/**
 * The question the agent should answer: the newest user message that mentions
 * it, when the agent hasn't replied since. Messages must be oldest first.
 */
export function agentQuestion(messages: Pick<ThreadMessage, "author_kind" | "body">[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.author_kind === "agent") return null;
    if (mentionsAgent(m.body)) return m.body;
  }
  return null;
}

export function agentShouldReply(messages: Pick<ThreadMessage, "author_kind" | "body">[]): boolean {
  return agentQuestion(messages) !== null;
}

export interface MessageGroup {
  key: string;
  author_kind: ThreadMessage["author_kind"];
  author_id: string | null;
  at: string;
  messages: ThreadMessage[];
}

/** Consecutive messages by one author within GROUP_GAP_MS of each other share a header. */
export function groupMessages(messages: ThreadMessage[]): MessageGroup[] {
  const groups: MessageGroup[] = [];
  for (const m of messages) {
    const last = groups[groups.length - 1];
    const prev = last?.messages[last.messages.length - 1];
    if (
      last &&
      prev &&
      last.author_kind === m.author_kind &&
      last.author_id === m.author_id &&
      Date.parse(m.created_at) - Date.parse(prev.created_at) <= GROUP_GAP_MS &&
      !prev.card
    ) {
      last.messages.push(m);
    } else {
      groups.push({ key: m.id, author_kind: m.author_kind, author_id: m.author_id, at: m.created_at, messages: [m] });
    }
  }
  return groups;
}

export type ThreadFilter = "home" | "recent" | "unread";

/** Home: grouped by room in each room's order. Recent: every thread newest first. Unread: only threads with unread messages. */
export function filterThreads(threads: Thread[], unread: Record<string, number>, filter: ThreadFilter): Thread[] {
  const newest = [...threads].sort((a, b) => Date.parse(b.last_message_at) - Date.parse(a.last_message_at));
  if (filter === "unread") return newest.filter((t) => (unread[t.id] ?? 0) > 0);
  return newest;
}

export function totalUnread(unread: Record<string, number>): number {
  return Object.values(unread).reduce((sum, n) => sum + n, 0);
}

/** "now", "5m", "3h", "2d", then a short date. */
export function shortAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
