"use client";

import type { User } from "@supabase/supabase-js";
import { ArrowLeft, ArrowUp, AtSign, Check, Flag, Link2, MoreHorizontal, Sparkles, Trash2 } from "lucide-react";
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
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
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
import { AGENT_NAME, FOLLOW_UPS, groupMessages, mentionParts, mentionsAgent, parseBody, type Thread, type ThreadMessage } from "@/lib/discussions";
import { cn } from "@/lib/utils";

const POLL_MS = 5000;
const iconButton =
  "flex size-9 shrink-0 items-center justify-center rounded-xl text-neutral-400 transition-colors hover:bg-white/[0.06] hover:text-neutral-100 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 disabled:pointer-events-none disabled:opacity-40";

const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();
const dayAndTime = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const dayKey = (iso: string) => new Date(iso).toDateString();

// Each teammate's bubbles get their own color, in the order they joined the thread (yours stay emerald):
// the "Get Started" button's blue → emerald, then soft violet (unlike the first's blue-green), then brand
// blue, then cyan. The first two are bright, so their text is dark like yours.
const TEAMMATE_BUBBLES = [
  "bg-gradient-to-r from-blue-400 to-emerald-400 font-medium text-navy-950 shadow-lg shadow-emerald-500/10",
  "bg-violet-300 font-medium text-navy-950 shadow-lg shadow-violet-400/10",
  "bg-blue-500/20 ring-1 ring-inset ring-blue-400/30",
  "bg-cyan-500/15 ring-1 ring-inset ring-cyan-400/25",
];
/** "Today", "Yesterday", or "Thu, Dec 4" for the divider above each day's messages. */
function dayLabel(iso: string) {
  if (isToday(iso)) return "Today";
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (dayKey(iso) === yesterday.toDateString()) return "Yesterday";
  return new Date(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function DayDivider({ iso }: { iso: string }) {
  return (
    <div role="separator" aria-label={dayLabel(iso)} className="flex items-center gap-4 py-1">
      <span className="h-px flex-1 bg-white/[0.07]" />
      <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-500">{dayLabel(iso)}</span>
      <span className="h-px flex-1 bg-white/[0.07]" />
    </div>
  );
}

function Body({ text, mine }: { text: string; mine?: boolean }) {
  return (
    <>
      {mentionParts(text).map((part, i) =>
        part.mention ? (
          <span key={i} className={cn("rounded px-1 font-semibold", mine ? "bg-navy-950/20 text-white" : "bg-emerald-400/10 text-emerald-300")}>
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
  starterPhoto,
  canDelete,
  onBack,
  onChanged,
  onDeleted,
}: {
  thread: Thread;
  user: User;
  /** The starter's face, the same one as on the thread's row in the list. */
  starterPhoto: string;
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
  // Phones get a short placeholder: "Message <long title>" wrapped onto a second, cut-off line.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => setNarrow(!window.matchMedia("(min-width: 640px)").matches), []);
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

  /** Posts the draft, or a follow-up chip's question (the draft is kept then). */
  async function send(followUp?: string) {
    const parsed = parseBody(followUp ?? draft);
    if (!parsed.ok) return setError(parsed.error);
    setSending(true);
    setError(null);
    try {
      const sent = await postMessage(thread.id, user.id, parsed.value);
      setMessages((rows) => [...(rows ?? []), sent]);
      setSentCount((n) => n + 1);
      if (followUp === undefined) setDraft("");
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
  // Follow-up chips go under the agent's newest card only.
  const lastCard = (messages ?? []).findLast((m) => m.card)?.id;
  // Everyone who has posted here (the starter first), for the avatar stack in the header.
  const people = [...new Set([thread.created_by, ...(messages ?? []).filter((m) => m.author_kind === "user").map((m) => m.author_id)])].filter(
    (p): p is string => !!p
  );
  const agentJoined = (messages ?? []).some((m) => m.author_kind === "agent");
  const teammates = people.filter((p) => p !== user.id);
  const bubbleOf = (id: string | null) => TEAMMATE_BUBBLES[Math.max(0, teammates.indexOf(id ?? "")) % TEAMMATE_BUBBLES.length];

  return (
    <section data-testid="thread-view" aria-label={thread.title} className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-white/[0.06] bg-navy-900/30 px-4 py-3.5 md:px-6">
        <button type="button" onClick={onBack} aria-label="Back to threads" className={cn(iconButton, "-ml-1 md:hidden")}>
          <ArrowLeft className="size-[18px]" />
        </button>
        <PersonAvatar id={thread.created_by} user={user} src={starterPhoto} className="hidden size-11 shrink-0 md:flex" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[17px] font-semibold tracking-tight text-white">{thread.title}</h2>
          <p data-testid="thread-started" className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-neutral-400">
            <span className="truncate">{thread.domain}</span>
            {/* Phones keep one line: the site and the moment; "Started by" shows from sm up. */}
            <span aria-hidden className="hidden sm:inline">
              ·
            </span>
            <span className="hidden sm:inline">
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
        <div data-testid="thread-people" className="mr-2 hidden items-center gap-2 lg:flex">
          {/* Hovering (or focusing) a photo says who it is and what they did here. */}
          <TooltipProvider delayDuration={100}>
            <div className="flex items-center pr-2">
              {people.slice(0, 4).map((p) => {
                const name = p === user.id ? "You" : "Teammate";
                const role = p === thread.created_by ? "Started this thread" : "Replied";
                return (
                  <Tooltip key={p}>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={`${name}, ${role.toLowerCase()}`}
                        className="-mr-2 rounded-full transition duration-300 hover:z-10 hover:scale-110 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50"
                      >
                        <PersonAvatar
                          id={p}
                          user={user}
                          src={p === thread.created_by ? starterPhoto : undefined}
                          className="size-8 ring-2 ring-[#060b21]"
                        />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent
                      side="bottom"
                      sideOffset={8}
                      className="relative flex flex-col items-center bg-navy-950 px-4 py-2 shadow-xl animate-in fade-in-0 zoom-in-90 slide-in-from-top-1"
                    >
                      <span className="text-sm font-bold text-white">{name}</span>
                      <span className="text-xs font-normal text-neutral-300">{role}</span>
                      <span aria-hidden className="absolute inset-x-6 -bottom-px h-px bg-gradient-to-r from-transparent via-emerald-400 to-transparent" />
                    </TooltipContent>
                  </Tooltip>
                );
              })}
              {agentJoined && <AgentAvatar className="relative size-8 ring-2 ring-[#060b21]" />}
            </div>
          </TooltipProvider>
          <span className="whitespace-nowrap text-xs text-neutral-400">
            {people.length} {people.length === 1 ? "person" : "people"}
            {agentJoined ? " + agent" : ""}
          </span>
        </div>
        <button type="button" onClick={copyLink} aria-label="Copy link to thread" className={iconButton}>
          {copied ? <Check className="size-[18px] text-emerald-300" /> : <Link2 className="size-[18px]" />}
        </button>
        <span role="status" className="sr-only">
          {copied ? "Link copied" : ""}
        </span>
        {canDelete && (
          <DropdownMenu>
            <DropdownMenuTrigger aria-label="Thread options" className={iconButton}>
              <MoreHorizontal className="size-[18px]" />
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
        <div className="min-h-0 flex-1 px-4 py-5 md:px-6">
          {messages === null ? (
            <p className="text-sm text-neutral-500">Loading messages…</p>
          ) : (
            <p className="rounded-2xl border border-dashed border-white/10 p-4 text-sm text-neutral-400">
              No messages yet. Say what you noticed, or ask <span className="text-emerald-300">@{AGENT_NAME}</span> for the numbers.
            </p>
          )}
        </div>
      ) : (
        <MessageScrollerProvider autoScroll defaultScrollPosition="end">
          <MessageScroller className="flex-1">
            <MessageScrollerViewport className="px-4 py-5 [scrollbar-color:theme(colors.navy.700)_transparent] [scrollbar-width:thin] md:px-6">
              <MessageScrollerContent className="gap-4">
                {groupMessages(messages).map((group, i, groups) => {
                  const mine = group.author_kind === "user" && group.author_id === user.id;
                  const newDay = i === 0 || dayKey(groups[i - 1].at) !== dayKey(group.at);
                  return (
                    <MessageScrollerItem key={group.key} messageId={group.key}>
                      {newDay && <DayDivider iso={group.at} />}
                      <article
                        data-testid="message-group"
                        className={cn(
                          "flex gap-3 motion-safe:duration-300 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2",
                          newDay && "mt-4",
                          mine && "flex-row-reverse"
                        )}
                      >
                        {mine ? null : group.author_kind === "agent" ? (
                          <AgentAvatar className="size-10" />
                        ) : (
                          <PersonAvatar
                            id={group.author_id}
                            user={user}
                            src={group.author_id === thread.created_by ? starterPhoto : undefined}
                            className="size-10"
                          />
                        )}
                        <div className={cn("flex min-w-0 flex-1 flex-col gap-1", mine ? "items-end" : "items-start")}>
                          <p className={cn("flex items-baseline gap-2 px-1", mine && "flex-row-reverse")}>
                            {group.author_kind === "agent" ? (
                              <AgentName />
                            ) : (
                              <span className="text-sm font-semibold text-white">{mine ? "You" : "Teammate"}</span>
                            )}
                            <time dateTime={group.at} className="text-[11px] tabular-nums text-neutral-500">
                              {clock(group.at)}
                            </time>
                          </p>
                          {group.messages.map((m) => (
                            <div key={m.id} className={cn("flex w-full flex-col", mine ? "items-end" : "items-start")}>
                              <p
                                data-testid="message"
                                className={cn(
                                  "w-fit max-w-[min(36rem,85%)] whitespace-pre-wrap break-words px-4 py-2.5 text-[15px] leading-relaxed",
                                  mine
                                    ? "rounded-2xl rounded-tr-md bg-gradient-to-br from-emerald-400 to-emerald-500 font-medium text-navy-950 shadow-lg shadow-emerald-500/10"
                                    : m.author_kind === "agent"
                                      ? "rounded-2xl rounded-tl-md bg-emerald-400/[0.07] text-neutral-100 ring-1 ring-inset ring-emerald-400/15"
                                      : cn("rounded-2xl rounded-tl-md text-neutral-100", bubbleOf(m.author_id))
                                )}
                              >
                                <Body text={m.body} mine={mine || (m.author_kind === "user" && TEAMMATE_BUBBLES.indexOf(bubbleOf(m.author_id)) < 2)} />
                              </p>
                              {m.card && (
                                <div className="w-full max-w-xl">
                                  <LiveCard domain={thread.domain} card={m.card} />
                                </div>
                              )}
                              {m.id === lastCard && (
                                <div data-testid="follow-ups" className="mt-2 flex flex-wrap gap-2">
                                  {FOLLOW_UPS.map((f) => (
                                    <button
                                      key={f.focus}
                                      type="button"
                                      disabled={sending}
                                      onClick={() => send(`@${AGENT_NAME} ${f.question}`)}
                                      className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-400/10 px-3 py-1.5 text-[13px] leading-[18px] text-emerald-100 transition-colors hover:bg-emerald-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 disabled:opacity-50"
                                    >
                                      <Sparkles className="size-3.5 text-emerald-300" aria-hidden />
                                      {f.question}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </article>
                    </MessageScrollerItem>
                  );
                })}
                {agentWorking && (
                  <MessageScrollerItem messageId="agent-working">
                    <div data-testid="agent-working" className="flex items-end gap-3 motion-safe:animate-in motion-safe:fade-in">
                      <AgentAvatar working className="size-10" />
                      <div className="flex flex-col gap-1">
                        <span className="px-1 text-xs text-neutral-400">{AGENT_NAME} is looking at your data…</span>
                        {/* Typing bubble: three dots that bounce one after another. */}
                        <span aria-hidden className="flex w-fit items-center gap-1 rounded-2xl rounded-tl-md bg-emerald-400/[0.07] px-4 py-3 ring-1 ring-inset ring-emerald-400/15">
                          {[0, 150, 300].map((delay) => (
                            <span key={delay} className="size-1.5 rounded-full bg-emerald-300 motion-safe:animate-bounce" style={{ animationDelay: `${delay}ms` }} />
                          ))}
                        </span>
                      </div>
                    </div>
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
        className="px-4 pb-4 pt-2 md:px-6 md:pb-5"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {error && (
          <p role="alert" className="mb-2 px-1 text-sm text-red-300">
            {error}
          </p>
        )}
        <div className="flex items-end gap-1 rounded-2xl bg-navy-900/80 p-1.5 ring-1 ring-inset ring-white/[0.07] transition-shadow focus-within:ring-2 focus-within:ring-emerald-400/40">
          <button type="button" onClick={mention} disabled={sending} aria-label={`Mention @${AGENT_NAME}`} className={iconButton}>
            <AtSign className="size-[18px]" />
          </button>
          <label htmlFor="thread-message" className="sr-only">
            Message
          </label>
          <textarea
            id="thread-message"
            ref={inputRef}
            rows={1}
            value={draft}
            disabled={sending}
            placeholder={narrow ? "Message…" : `Message ${thread.title}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            className="block max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-1 py-2 text-[15px] leading-5 text-neutral-100 [field-sizing:content] placeholder:text-neutral-500 focus:outline-none disabled:cursor-not-allowed"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            aria-label="Send message"
            className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-400 text-navy-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-300 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200 disabled:bg-white/[0.08] disabled:text-neutral-500 disabled:shadow-none"
          >
            <ArrowUp className="size-[18px]" strokeWidth={2.5} />
          </button>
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
