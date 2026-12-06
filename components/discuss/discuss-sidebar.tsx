"use client";

import type { User } from "@supabase/supabase-js";
import { ChevronDown, Flag, PenSquare, Search } from "lucide-react";
import { useState } from "react";
import { AGENT_NAME, filterThreads, shortAgo, type Thread, type ThreadFilter, type ThreadMessage, totalUnread } from "@/lib/discussions";
import { PersonAvatar } from "@/components/discuss/person-avatar";
import { cn } from "@/lib/utils";

const FILTERS: { value: ThreadFilter; label: string }[] = [
  { value: "home", label: "Home" },
  { value: "recent", label: "Recent" },
  { value: "unread", label: "Unread" },
];

// Six different people for the thread rows, taken in turn down the list.
const ROW_PHOTOS = [
  "photo-1599566150163-29194dcaad36",
  "photo-1535713875002-d1d0cf377fde",
  "photo-1580489944761-15a19d654956",
  "photo-1438761681033-6461ffad8d80",
  "photo-1472099645785-5658abf4ff4e",
  "photo-1544725176-7c40e5a71c5e",
].map((p) => `https://images.unsplash.com/${p}?auto=format&fit=crop&w=160&h=160&q=80`);

const focusRing ="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50";

/** A room's badge: the site's first letter on the brand gradient. */
function RoomIcon({ domain }: { domain: string }) {
  return (
    <span
      aria-hidden
      className="flex size-4 shrink-0 items-center justify-center rounded bg-gradient-to-br from-blue-400 to-emerald-400 text-[9px] font-bold uppercase text-navy-950"
    >
      {domain.charAt(0)}
    </span>
  );
}

function Count({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span
      data-testid="unread-count"
      className="ml-auto min-w-[1.25rem] shrink-0 rounded-full bg-emerald-400 px-1.5 text-center text-[11px] font-bold leading-5 text-navy-950 shadow-[0_0_12px_-2px] shadow-emerald-400/60"
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}

function ThreadRow({
  thread,
  unread,
  selected,
  showRoom,
  preview,
  photo,
  user,
  onSelect,
}: {
  thread: Thread;
  unread: number;
  selected: boolean;
  showRoom: boolean;
  photo: string;
  preview?: string;
  user: User;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        data-testid="thread-row"
        aria-current={selected || undefined}
        onClick={onSelect}
        className={cn(
          "group relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-150",
          focusRing,
          selected
            ? "bg-gradient-to-r from-blue-500/25 via-emerald-500/10 to-transparent ring-1 ring-inset ring-emerald-400/20"
            : "hover:bg-blue-500/10"
        )}
      >
        {/* The open thread gets an emerald bar on its left edge. */}
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-emerald-400 transition-opacity duration-150",
            selected ? "opacity-100" : "opacity-0"
          )}
        />
        {/* A photo per row, so threads started by the same person still look different;
            a flag in the corner when it's about a moment on the chart. */}
        <span className="relative shrink-0">
          <PersonAvatar
            id={thread.created_by}
            src={photo}
            user={user}
            className={cn("size-11 transition-shadow", selected ? "ring-emerald-400/70" : "group-hover:ring-blue-400/50")}
          />
          {(thread.marker_id || thread.anchor_at) && (
            <span className="absolute -bottom-0.5 -right-0.5 flex size-[18px] items-center justify-center rounded-full bg-blue-500 ring-2 ring-navy-900">
              <Flag className="size-2.5 text-white" aria-hidden />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={cn("truncate text-[15px] leading-5", unread > 0 ? "font-semibold text-white" : "font-medium text-neutral-100")}>
              {thread.title}
            </span>
            <time
              dateTime={thread.last_message_at}
              className={cn("ml-auto shrink-0 text-[11px] tabular-nums", unread > 0 ? "font-medium text-emerald-300" : "text-neutral-500")}
            >
              {shortAgo(thread.last_message_at)}
            </time>
          </span>
          <span className="mt-0.5 flex items-center gap-2">
            <span className={cn("truncate text-[13px]", unread > 0 ? "text-neutral-300" : "text-neutral-500")}>
              {preview ?? (showRoom ? thread.domain : "")}
            </span>
            <Count n={unread} />
          </span>
        </span>
      </button>
    </li>
  );
}

/** Rooms (one per site) with their threads, a search box, Home / Recent / Unread filters and a "New thread" button. */
export function DiscussSidebar({
  domains,
  threads,
  unread,
  last = {},
  selectedId,
  onSelect,
  onNew,
  canCreate,
  user,
}: {
  domains: string[];
  threads: Thread[];
  unread: Record<string, number>;
  /** Each thread's newest message, for the preview line. */
  last?: Record<string, ThreadMessage>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  canCreate: boolean;
  user: User;
}) {
  const [filter, setFilter] = useState<ThreadFilter>("home");
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const needle = query.trim().toLowerCase();
  const shown = filterThreads(threads, unread, filter).filter((t) => !needle || t.title.toLowerCase().includes(needle));
  const unreadTotal = totalUnread(unread);
  const single = domains.length === 1;
  const rowPhoto = (t: Thread) => ROW_PHOTOS[shown.indexOf(t) % ROW_PHOTOS.length];
  const about = (t: Thread) =>
    t.anchor_at ? `About ${new Date(t.anchor_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : "General";
  /** "You: Seeing it on mobile too…", like a messenger's conversation list; falls back to what it's about. */
  const previewOf = (t: Thread, fallback?: string) => {
    const m = last[t.id];
    if (!m) return fallback;
    const who = m.author_kind === "agent" ? AGENT_NAME : m.author_id === user.id ? "You" : "Teammate";
    return `${who}: ${m.body.replace(/\s+/g, " ")}`;
  };

  return (
    <nav aria-label="Threads" className="flex h-full min-h-0 flex-col bg-navy-900/70">
      <div className="flex items-center justify-between px-5 pb-3 pt-5">
        <h2 className="text-xl font-semibold tracking-tight text-white">Threads</h2>
        {canCreate && (
          <button
            type="button"
            onClick={onNew}
            aria-label="New thread"
            className={cn(
              "flex size-9 items-center justify-center rounded-xl text-emerald-300 transition-colors hover:bg-emerald-400/10 hover:text-emerald-200 active:scale-95",
              focusRing
            )}
          >
            <PenSquare className="size-[18px]" />
          </button>
        )}
      </div>

      <div className="px-4">
        <label className="flex h-10 items-center gap-2.5 rounded-xl bg-navy-950/70 px-3 ring-1 ring-inset ring-white/[0.05] text-neutral-400 transition-colors focus-within:bg-white/[0.09] focus-within:ring-2 focus-within:ring-emerald-400/40">
          <Search className="size-4 shrink-0" aria-hidden />
          <span className="sr-only">Search threads</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search…"
            className="min-w-0 flex-1 bg-transparent text-sm text-neutral-100 placeholder:text-neutral-500 focus:outline-none"
          />
        </label>
      </div>

      <div role="tablist" aria-label="Show" className="mx-4 mt-3 flex gap-5 border-b border-white/[0.06] px-1">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="tab"
            aria-selected={filter === f.value}
            onClick={() => setFilter(f.value)}
            className={cn(
              "relative -mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 pb-2.5 pt-1 text-sm transition-colors",
              focusRing,
              filter === f.value ? "border-emerald-400 font-medium text-white" : "border-transparent text-neutral-500 hover:text-neutral-200"
            )}
          >
            {f.label}
            {f.value === "unread" && unreadTotal > 0 && (
              <span className="rounded-full bg-emerald-400/15 px-1.5 text-[11px] font-semibold leading-4 text-emerald-300">{unreadTotal}</span>
            )}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 pt-3 [scrollbar-color:theme(colors.navy.700)_transparent] [scrollbar-width:thin]">
        {threads.length === 0 ? (
          <p className="mx-2 rounded-xl border border-dashed border-white/10 p-4 text-sm text-neutral-400">
            Start a thread about a moment on your chart, or press <span className="text-neutral-200">Discuss</span> on a marker.
          </p>
        ) : shown.length === 0 && (filter !== "home" || needle) ? (
          <p className="mx-3 py-2 text-sm text-neutral-500">{needle ? "No threads match." : "You're all caught up."}</p>
        ) : filter !== "home" ? (
          <ul className="space-y-0.5">
            {shown.map((t) => (
              <ThreadRow
                key={t.id}
                thread={t}
                unread={unread[t.id] ?? 0}
                selected={t.id === selectedId}
                showRoom
                preview={previewOf(t)}
                photo={rowPhoto(t)}
                user={user}
                onSelect={() => onSelect(t.id)}
              />
            ))}
          </ul>
        ) : (
          domains.map((domain) => {
            const inRoom = shown.filter((t) => t.domain === domain);
            if (inRoom.length === 0 && (!single || needle)) return null;
            const roomUnread = inRoom.reduce((n, t) => n + (unread[t.id] ?? 0), 0);
            const open = !collapsed[domain];
            return (
              <section key={domain} data-testid="room" className="mb-3">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setCollapsed((c) => ({ ...c, [domain]: open }))}
                  className={cn("flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left hover:bg-blue-500/10", focusRing)}
                >
                  <RoomIcon domain={domain} />
                  <span className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">{domain}</span>
                  <ChevronDown className={cn("size-3.5 shrink-0 text-neutral-500 transition-transform", !open && "-rotate-90")} aria-hidden />
                  {!open && <Count n={roomUnread} />}
                </button>
                {open && (
                  <ul className="mt-1 space-y-0.5">
                    {inRoom.map((t) => (
                      <ThreadRow
                        key={t.id}
                        thread={t}
                        unread={unread[t.id] ?? 0}
                        selected={t.id === selectedId}
                        showRoom={false}
                        photo={rowPhoto(t)}
                        user={user}
                        preview={previewOf(t, about(t))}
                        onSelect={() => onSelect(t.id)}
                      />
                    ))}
                  </ul>
                )}
              </section>
            );
          })
        )}
      </div>
    </nav>
  );
}
