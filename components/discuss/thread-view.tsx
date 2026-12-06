"use client";

import type { User } from "@supabase/supabase-js";
import { ArrowLeft, AtSign, Flag, Link2, MessagesSquare, MoreHorizontal, SendHorizontal, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AgentAvatar, AgentName } from "@/components/discuss/agent-badge";
import { LiveCard } from "@/components/discuss/live-card";
import { PersonAvatar } from "@/components/discuss/person-avatar";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@/components/ui/message-scroller";
import { askAgent, deleteThread, listMessages, markRead, postMessage } from "@/lib/discussions-client";
import { AGENT_NAME, groupMessages, mentionParts, mentionsAgent, parseBody, type Thread, type ThreadMessage } from "@/lib/discussions";
import { cn } from "@/lib/utils";

const POLL_MS = 5000;
const iconButton =
  "rounded-md p-1.5 text-neutral-400 hover:bg-navy-800 hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40";

const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();
const dayAndTime = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Body({ text }: { text: string }) {
  return (
    <>
      {mentionParts(text).map((part, i) =>
        part.mention ? (
          <span key={i} className="rounded bg-emerald-400/10 px-1 font-medium text-emerald-300 ring-1 ring-emerald-400/20">
            {part.text}
          </span>
        ) : (
          <span key={i}>{part.text}</span>
        )
      )}
    </>
  );
}

/** Inside the scroller: your own new message always brings the view down to it, even when you had scrolled back. */
function FollowOwnMessage({ sent }: { sent: number }) {
  const { scrollToEnd } = useMessageScroller();
  const last = useRef(sent);
  useEffect(() => {
    if (sent === last.current) return;
    last.current = sent;
    scrollToEnd();
  }, [sent, scrollToEnd]);
  return null;
}

/** One thread: who started it and when, the messages grouped by author, and the composer. New messages are polled. */
export function ThreadView({
  thread,
  user,
  canDelete,
  onBack,
  onChanged,
  onDeleted,
}: {
  thread: Thread;
  user: User;
  /** The demo site: anyone can sign in to it, so it can't be posted to. */
  /** False for the public demo account on the demo site: it may post there, not delete. */
  canDelete: boolean;
  onBack: () => void;
  /** A message was posted or read: the sidebar refreshes its order and unread counts. */
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const [messages, setMessages] = useState<ThreadMessage[] | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [agentWorking, setAgentWorking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sentCount, setSentCount] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const seen = useRef(0);

  const load = useCallback(async () => {
    try {
      const rows = await listMessages(thread.id);
      setMessages(rows);
      if (rows.length !== seen.current) {
        seen.current = rows.length;
        await markRead(thread.id, user.id).catch(() => undefined);
        onChanged();
      }
    } catch {
      setMessages((shown) => shown ?? []);
    }
  }, [thread.id, user.id, onChanged]);

  useEffect(() => {
    seen.current = 0;
    setMessages(null);
    setError(null);
    load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  async function send() {
    const parsed = parseBody(draft);
    if (!parsed.ok) return setError(parsed.error);
    setSending(true);
    setError(null);
    try {
      const sent = await postMessage(thread.id, user.id, parsed.value);
      setMessages((rows) => [...(rows ?? []), sent]);
      setSentCount((n) => n + 1);
      setDraft("");
      onChanged();
      if (mentionsAgent(parsed.value)) {
        setAgentWorking(true);
        const reply = await askAgent(thread.id);
        setAgentWorking(false);
        if (reply.ok) setMessages((rows) => [...(rows ?? []), reply.data]);
        else setError(`${AGENT_NAME} could not answer. Try again in a moment.`);
      }
      await load();
    } catch {
      setError("Could not send the message.");
    } finally {
      setSending(false);
      setAgentWorking(false);
    }
  }

  function mention() {
    const el = inputRef.current;
    const insert = `${draft && !/\s$/.test(draft) ? " " : ""}@${AGENT_NAME} `;
    setDraft(draft + insert);
    requestAnimationFrame(() => el?.focus());
  }

  async function copyLink() {
    const url = new URL(`/discuss?thread=${thread.id}`, window.location.origin).toString();
    await navigator.clipboard.writeText(url).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function remove() {
    try {
      await deleteThread(thread.id);
      onDeleted();
    } catch {
      setError("Could not delete the thread.");
    }
  }

  const starter = thread.created_by === user.id ? "You" : "a teammate";

  return (
    <section data-testid="thread-view" aria-label={thread.title} className="flex h-full min-h-0 flex-col">
      <header className="flex items-start gap-3 border-b border-navy-800 px-4 py-3">
        <button type="button" onClick={onBack} aria-label="Back to threads" className={cn(iconButton, "md:hidden")}>
          <ArrowLeft className="size-4" />
        </button>
        <span className="hidden size-9 shrink-0 items-center justify-center rounded-full border border-navy-800 bg-navy-950/60 md:flex">
          <MessagesSquare className="size-4 text-blue-300" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold text-white">{thread.title}</h2>
          <p data-testid="thread-started" className="flex flex-wrap items-center gap-x-1 text-xs text-neutral-400">
            <span className="truncate">{thread.domain}</span>
            <span aria-hidden>·</span>
            <span>
              Started by {starter} {isToday(thread.created_at) ? `at ${clock(thread.created_at)}` : `on ${dayAndTime(thread.created_at)}`}
            </span>
            {thread.anchor_at && (
              <>
                <span aria-hidden>·</span>
                <span className="inline-flex items-center gap-1 text-blue-300">
                  <Flag className="size-3" aria-hidden />
                  about {dayAndTime(thread.anchor_at)}
                </span>
              </>
            )}
          </p>
        </div>
        <button type="button" onClick={copyLink} aria-label="Copy link to thread" className={iconButton}>
          <Link2 className="size-4" />
        </button>
        <span role="status" className="sr-only">
          {copied ? "Link copied" : ""}
        </span>
        {canDelete && (
          <DropdownMenu>
            <DropdownMenuTrigger aria-label="Thread options" className={iconButton}>
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="border-navy-800 bg-navy-900 text-neutral-100">
              <DropdownMenuItem onClick={() => setConfirmDelete(true)} className="text-rose-300">
                <Trash2 className="mr-2 size-4" /> Delete thread
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>

      {messages === null || messages.length === 0 ? (
        <div className="min-h-0 flex-1 px-4 py-4">
          {messages === null ? (
            <p className="text-sm text-neutral-500">Loading messages…</p>
          ) : (
            <p className="rounded-lg border border-dashed border-navy-800 p-4 text-sm text-neutral-400">
              No messages yet. Say what you noticed, or ask <span className="text-emerald-300">@{AGENT_NAME}</span> for the numbers.
            </p>
          )}
        </div>
      ) : (
        <MessageScrollerProvider autoScroll defaultScrollPosition="end">
          <MessageScroller className="flex-1">
            <MessageScrollerViewport className="px-4 py-4">
              <MessageScrollerContent className="gap-5">
                {groupMessages(messages).map((group) => (
                  <MessageScrollerItem key={group.key} messageId={group.key}>
                    <article data-testid="message-group" className="flex gap-3">
                      {group.author_kind === "agent" ? (
                        <AgentAvatar />
                      ) : (
                        <PersonAvatar id={group.author_id} user={user} className="size-8" />
                      )}
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="flex items-baseline gap-2">
                          {group.author_kind === "agent" ? (
                            <AgentName />
                          ) : (
                            <span className="text-sm font-semibold text-white">{group.author_id === user.id ? "You" : "Teammate"}</span>
                          )}
                          <time dateTime={group.at} className="text-xs text-neutral-500">
                            {clock(group.at)}
                          </time>
                        </p>
                        {group.messages.map((m) => (
                          <div key={m.id}>
                            <p
                              data-testid="message"
                              className={cn(
                                "w-fit max-w-full whitespace-pre-wrap break-words rounded-2xl rounded-tl-sm px-3 py-2 text-sm text-neutral-100",
                                m.author_kind === "agent" ? "bg-emerald-400/5 ring-1 ring-emerald-400/15" : "bg-white/5 ring-1 ring-white/10"
                              )}
                            >
                              <Body text={m.body} />
                            </p>
                            {m.card && <LiveCard domain={thread.domain} card={m.card} />}
                          </div>
                        ))}
                      </div>
                    </article>
                  </MessageScrollerItem>
                ))}
                {agentWorking && (
                  <MessageScrollerItem messageId="agent-working">
                    <p data-testid="agent-working" className="flex items-center gap-3 text-sm text-neutral-400">
                      <AgentAvatar working />
                      {AGENT_NAME} is looking at your data…
                    </p>
                  </MessageScrollerItem>
                )}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton />
          </MessageScroller>
          <FollowOwnMessage sent={sentCount} />
        </MessageScrollerProvider>
      )}

      <form
        className="border-t border-navy-800 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {error && (
          <p role="alert" className="mb-2 text-sm text-red-300">
            {error}
          </p>
        )}
        <div className="rounded-xl border border-navy-800 bg-navy-950/60 focus-within:border-blue-400/40 focus-within:ring-1 focus-within:ring-blue-400/30">
          <label htmlFor="thread-message" className="sr-only">
            Message
          </label>
          <textarea
            id="thread-message"
            ref={inputRef}
            rows={2}
            value={draft}
            disabled={sending}
            placeholder="Message…"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            className="block w-full resize-none bg-transparent px-3 pt-2 text-sm text-neutral-100 placeholder:text-neutral-600 focus:outline-none disabled:cursor-not-allowed"
          />
          <div className="flex items-center justify-between px-2 pb-2">
            <button type="button" onClick={mention} disabled={sending} aria-label={`Mention @${AGENT_NAME}`} className={iconButton}>
              <AtSign className="size-4" />
            </button>
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              aria-label="Send message"
              className="inline-flex size-8 items-center justify-center rounded-lg bg-gradient-to-r from-blue-400 to-emerald-400 text-navy-950 transition-opacity hover:opacity-90 disabled:opacity-30"
            >
              <SendHorizontal className="size-4" />
            </button>
          </div>
        </div>
      </form>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent className="border-navy-800 bg-navy-900 text-neutral-100">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this thread?</AlertDialogTitle>
            <AlertDialogDescription>All its messages are deleted too. This can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-navy-800 bg-transparent">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={remove} className="bg-rose-500 text-white hover:bg-rose-500/90">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
