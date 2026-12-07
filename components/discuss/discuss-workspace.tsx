"use client";

import type { User } from "@supabase/supabase-js";
import { MessagesSquare } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { DiscussSidebar } from "@/components/discuss/discuss-sidebar";
import { threadPhoto } from "@/components/discuss/person-avatar";
import { ThreadView } from "@/components/discuss/thread-view";
import { Panel } from "@/components/site/panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { createThread, lastMessages, listThreads, unreadCounts } from "@/lib/discussions-client";
import { parseTitle, type Thread, type ThreadMessage, TITLE_MAX } from "@/lib/discussions";
import { isMissingTable } from "@/lib/supabase";
import { cn } from "@/lib/utils";

const DEMO_SITE = "analytica-phi.vercel.app";
// Its password is public: on the demo site it may read and post, but not delete.
const DEMO_ACCOUNT = "demo@example.com";
const inputClass = "border-navy-800 bg-navy-950/60 text-neutral-100 placeholder:text-neutral-600";
const glassButton = "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";

function NewThreadDialog({
  open,
  domains,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  domains: string[];
  onOpenChange: (open: boolean) => void;
  onCreated: (thread: Thread) => void;
}) {
  const [title, setTitle] = useState("");
  const [domain, setDomain] = useState(domains[0] ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setTitle("");
      setError(null);
      setDomain((d) => (domains.includes(d) ? d : (domains[0] ?? "")));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseTitle(title);
    if (!parsed.ok) return setError(parsed.error);
    setSaving(true);
    try {
      onCreated(await createThread({ domain, title: parsed.value }));
      onOpenChange(false);
    } catch {
      setError("Could not start the thread.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-16px)] max-w-md border-navy-800 bg-navy-900 text-neutral-100">
        <form onSubmit={submit} className="space-y-5" noValidate>
          <DialogHeader>
            <DialogTitle>New thread</DialogTitle>
          </DialogHeader>
          <div className="space-y-1">
            <label htmlFor="thread-title" className="text-sm font-medium">
              What&apos;s it about
            </label>
            <Input id="thread-title" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} placeholder="Why did signups drop on Tuesday?" className={inputClass} />
          </div>
          {domains.length > 1 && (
            <div className="space-y-1">
              <label htmlFor="thread-room" className="text-sm font-medium">
                Site
              </label>
              <select id="thread-room" value={domain} onChange={(e) => setDomain(e.target.value)} className={`h-9 w-full rounded-md border px-3 text-sm ${inputClass}`}>
                {domains.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-300">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className={glassButton} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving} className="bg-gradient-to-r from-blue-400 to-emerald-400 text-navy-950 hover:opacity-90">
              Start thread
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The team-chat layout: rooms and threads on the left, the open thread on the right.
 * On phones it's one column: the list, then the thread with a back button.
 */
export function DiscussWorkspace({
  user,
  domains,
  initialThreadId = null,
  className,
}: {
  user: User;
  /** The rooms: every site shown here. */
  domains: string[];
  initialThreadId?: string | null;
  className?: string;
}) {
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [last, setLast] = useState<Record<string, ThreadMessage>>({});
  const [selectedId, setSelectedId] = useState<string | null>(initialThreadId);
  const [creating, setCreating] = useState(false);
  const [missing, setMissing] = useState(false);
  const domainKey = domains.join("\n");

  // Loads can overlap (a marker's new thread reloads the list while the first load is out):
  // only the latest one may set the list, or an older answer hides the new thread.
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const call = ++latest.current;
    try {
      const [rows, counts] = await Promise.all([listThreads(domainKey ? domainKey.split("\n") : []), unreadCounts()]);
      if (call !== latest.current) return;
      setThreads(rows);
      setUnread(counts);
      // Previews are extra: without them the rows show what the thread is about.
      lastMessages(rows.map((t) => t.id))
        .then((byThread) => call === latest.current && setLast(byThread))
        .catch(() => undefined);
    } catch (error) {
      if (isMissingTable(error)) setMissing(true);
      setThreads((shown) => shown ?? []);
    }
  }, [domainKey]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // A thread opened by link may be newer than the loaded list (a marker's thread was just started): reload.
  useEffect(() => {
    setSelectedId(initialThreadId);
    if (initialThreadId) refresh();
  }, [initialThreadId, refresh]);

  // The URL carries the open thread, so a copied link opens it.
  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("thread", id);
    else url.searchParams.delete("thread");
    window.history.replaceState(null, "", url);
  }, []);

  // Every screen opens on the newest thread, with its message box: beside the list on desktop, alone on phones.
  // Phones do it once: after "Back to threads" they stay on the list. Desktop keeps the right side filled.
  // The updater sees a thread chosen in the same render (a marker's new thread), which `selectedId` here may not yet.
  const shownOne = useRef(false);
  useEffect(() => {
    if (selectedId) shownOne.current = true;
    if (selectedId || !threads?.length) return;
    if (shownOne.current && !window.matchMedia("(min-width: 768px)").matches) return;
    shownOne.current = true;
    setSelectedId((chosen) => chosen ?? threads[0].id);
  }, [threads, selectedId]);

  // Keep the open thread in the URL, however it was opened, so a copied link opens it.
  useEffect(() => {
    if (!selectedId) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("thread") === selectedId) return;
    url.searchParams.set("thread", selectedId);
    window.history.replaceState(null, "", url);
  }, [selectedId]);

  const selected = threads?.find((t) => t.id === selectedId) ?? null;
  const isDemo = user.email === DEMO_ACCOUNT;
  const canCreate = domains.length > 0;

  if (missing) {
    return (
      <Panel className={cn("p-6 text-sm text-neutral-400", className)}>Discussions aren&apos;t set up on this server yet (migration 029 hasn&apos;t been applied).</Panel>
    );
  }

  return (
    <Panel
      data-testid="discuss-workspace"
      className={cn(
        "grid h-[calc(100dvh-14rem)] min-h-[520px] grid-cols-1 overflow-hidden md:grid-cols-[320px_1fr] lg:grid-cols-[360px_1fr]",
        // Solid layers instead of the glass gradient: a lighter list beside a deeper conversation.
        "rounded-2xl bg-none bg-[#060b21] shadow-2xl shadow-black/40",
        className
      )}>
      <div className={cn("min-h-0 border-white/[0.06] md:block md:border-r", selected ? "hidden" : "block")}>
        {threads === null ? (
          <p className="p-4 text-sm text-neutral-500">Loading threads…</p>
        ) : (
          <DiscussSidebar
            domains={domains}
            threads={threads}
            unread={unread}
            last={last}
            selectedId={selectedId}
            onSelect={select}
            onNew={() => setCreating(true)}
            canCreate={canCreate}
            user={user}
          />
        )}
      </div>
      <div className={cn("min-h-0 md:block", selected ? "block" : "hidden")}>
        {selected ? (
          <ThreadView
            key={selected.id}
            thread={selected}
            user={user}
            starterPhoto={threadPhoto(selected, threads ?? [], user)}
            canDelete={!(isDemo && selected.domain === DEMO_SITE)}
            onBack={() => select(null)}
            onChanged={refresh}
            onDeleted={() => {
              select(null);
              refresh();
            }}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
            <span className="relative flex size-16 items-center justify-center rounded-3xl bg-gradient-to-br from-blue-500 to-emerald-400 shadow-2xl shadow-emerald-500/20">
              <MessagesSquare className="size-7 text-navy-950" aria-hidden />
            </span>
            <h2 className="text-lg font-semibold tracking-tight text-white">Pick a thread</h2>
            <p className="-mt-2 max-w-sm text-sm leading-relaxed text-neutral-400">
              Pick a thread, or start one. Mention <span className="text-emerald-300">@Analytica</span> in a message and it answers with live numbers for that moment.
            </p>
            {canCreate && (
              <Button onClick={() => setCreating(true)} className="bg-gradient-to-r from-blue-400 to-emerald-400 text-navy-950 hover:opacity-90">
                New thread
              </Button>
            )}
          </div>
        )}
      </div>
      <NewThreadDialog
        open={creating}
        domains={domains}
        onOpenChange={setCreating}
        onCreated={(thread) => {
          setThreads((rows) => [thread, ...(rows ?? [])]);
          select(thread.id);
        }}
      />
    </Panel>
  );
}
