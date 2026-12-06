"use client";

import type { User } from "@supabase/supabase-js";
import { ChevronDown, Flag, Plus } from "lucide-react";
import { useState } from "react";
import { filterThreads, shortAgo, type Thread, type ThreadFilter, totalUnread } from "@/lib/discussions";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

const FILTERS: { value: ThreadFilter; label: string }[] = [
  { value: "home", label: "Home" },
  { value: "recent", label: "Recent" },
  { value: "unread", label: "Unread" },
];

/** A room's badge: the site's first letter on the brand gradient. */
function RoomIcon({ domain }: { domain: string }) {
  return (
    <span
      aria-hidden
      className="flex size-5 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-blue-400/80 to-emerald-400/80 text-[11px] font-bold uppercase text-navy-950"
    >
      {domain.charAt(0)}
    </span>
  );
}

function Count({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span data-testid="unread-count" className="ml-auto min-w-5 rounded-full bg-emerald-400 px-1.5 text-center text-[11px] font-bold leading-5 text-navy-950">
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
  user,
  onSelect,
}: {
  thread: Thread;
  unread: number;
  selected: boolean;
  showRoom: boolean;
  preview?: string;
  user: User;
  onSelect: () => void;
}) {
  const mine = thread.created_by === user.id;
  const name = String(user.user_metadata?.full_name ?? "").split(" ")[0] || "You";
  return (
    <li>
      <button
        type="button"
        data-testid="thread-row"
        aria-current={selected || undefined}
        onClick={onSelect}
        className={cn(
          "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40",
          selected ? "bg-white/[0.07] ring-1 ring-white/10" : "hover:bg-white/[0.04]"
        )}
      >
        {/* Who started it; a flag in the corner when it's about a moment on the chart. */}
        <span className="relative mt-0.5 shrink-0">
          <Avatar className="size-7">
            {mine && <AvatarImage src={user.user_metadata?.avatar_url} alt="" />}
            <AvatarFallback className="bg-navy-800 text-xs text-neutral-200">{(mine ? name : "T").charAt(0)}</AvatarFallback>
          </Avatar>
          {(thread.marker_id || thread.anchor_at) && (
            <span className="absolute -bottom-1 -right-1 flex size-4 items-center justify-center rounded-full border border-navy-800 bg-navy-950">
              <Flag className="size-2.5 text-blue-300" aria-hidden />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={cn("truncate text-sm", unread > 0 ? "font-semibold text-white" : "font-medium text-neutral-200")}>{thread.title}</span>
            <time dateTime={thread.last_message_at} className="ml-auto shrink-0 text-[11px] text-neutral-500">
              {shortAgo(thread.last_message_at)}
            </time>
          </span>
          <span className="flex items-center gap-2">
            <span className="truncate text-xs text-neutral-500">{showRoom ? thread.domain : (preview ?? "")}</span>
            <Count n={unread} />
          </span>
        </span>
      </button>
    </li>
  );
}

/** Rooms (one per site) with their threads, Home / Recent / Unread filters and a "New thread" button. */
export function DiscussSidebar({
  domains,
  threads,
  unread,
  selectedId,
  onSelect,
  onNew,
  canCreate,
  user,
}: {
  domains: string[];
  threads: Thread[];
  unread: Record<string, number>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  canCreate: boolean;
  user: User;
}) {
  const [filter, setFilter] = useState<ThreadFilter>("home");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const shown = filterThreads(threads, unread, filter);
  const unreadTotal = totalUnread(unread);
  const single = domains.length === 1;

  return (
    <nav aria-label="Threads" className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <h2 className="text-lg font-semibold text-white">Discuss</h2>
        {canCreate && (
          <button
            type="button"
            onClick={onNew}
            aria-label="New thread"
            className="rounded-lg border border-navy-800 bg-navy-900/40 p-1.5 text-neutral-200 hover:bg-navy-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
          >
            <Plus className="size-4" />
          </button>
        )}
      </div>

      <div role="tablist" aria-label="Show" className="mx-4 mb-3 flex gap-1 overflow-x-auto rounded-xl border border-navy-800 bg-navy-950/40 p-1">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="tab"
            aria-selected={filter === f.value}
            onClick={() => setFilter(f.value)}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-sm transition-colors",
              filter === f.value ? "bg-gradient-to-r from-blue-500/80 to-emerald-500/80 font-medium text-white shadow" : "text-neutral-400 hover:text-neutral-100"
            )}
          >
            {f.label}
            {f.value === "unread" && unreadTotal > 0 && <span className="text-xs opacity-80">{unreadTotal}</span>}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {threads.length === 0 ? (
          <p className="mx-2 rounded-lg border border-dashed border-navy-800 p-4 text-sm text-neutral-400">
            Start a thread about a moment on your chart, or press <span className="text-neutral-200">Discuss</span> on a marker.
          </p>
        ) : filter !== "home" ? (
          shown.length === 0 ? (
            <p className="mx-2 p-2 text-sm text-neutral-500">You&apos;re all caught up.</p>
          ) : (
            <ul className="space-y-0.5">
              {shown.map((t) => (
                <ThreadRow key={t.id} thread={t} unread={unread[t.id] ?? 0} selected={t.id === selectedId} showRoom user={user} onSelect={() => onSelect(t.id)} />
              ))}
            </ul>
          )
        ) : (
          domains.map((domain) => {
            const inRoom = shown.filter((t) => t.domain === domain);
            if (inRoom.length === 0 && !single) return null;
            const roomUnread = inRoom.reduce((n, t) => n + (unread[t.id] ?? 0), 0);
            const open = !collapsed[domain];
            return (
              <section key={domain} data-testid="room" className="mb-2">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setCollapsed((c) => ({ ...c, [domain]: open }))}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
                >
                  <ChevronDown className={cn("size-3.5 text-neutral-500 transition-transform", !open && "-rotate-90")} aria-hidden />
                  <RoomIcon domain={domain} />
                  <span className="truncate text-sm font-medium text-neutral-200">{domain}</span>
                  {!open && <Count n={roomUnread} />}
                </button>
                {open && (
                  <ul className="mt-0.5 space-y-0.5 pl-2">
                    {inRoom.map((t) => (
                      <ThreadRow
                        key={t.id}
                        thread={t}
                        unread={unread[t.id] ?? 0}
                        selected={t.id === selectedId}
                        showRoom={false}
                        user={user}
                        preview={t.anchor_at ? `About ${new Date(t.anchor_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : "General"}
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
