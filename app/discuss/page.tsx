"use client";

import { useEffect, useState } from "react";
import { DiscussWorkspace } from "@/components/discuss/discuss-workspace";
import Loading from "@/components/loading";
import useUser from "@/hooks/useUser";
import { threadForMarker } from "@/lib/discussions-client";
import { supabase } from "@/lib/supabase";

/**
 * Every site's threads in one place. `?thread=<id>` opens a thread;
 * `?marker=<id>` (from a marker's "Discuss" button) opens or starts that marker's thread.
 */
export default function DiscussPage() {
  const { user } = useUser({ required: true });
  const [domains, setDomains] = useState<string[] | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    supabase
      .from("websites")
      .select("name")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true })
      .then(({ data }) => setDomains([...new Set((data ?? []).map((w) => w.name as string))]));
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const params = new URLSearchParams(window.location.search);
    const thread = params.get("thread");
    const markerId = params.get("marker");
    if (thread) setThreadId(thread);
    if (!markerId) return;
    (async () => {
      const { data: marker } = await supabase.from("markers").select("id, domain, label, at").eq("id", markerId).maybeSingle();
      if (!marker) return setNotice("That marker no longer exists.");
      try {
        const t = await threadForMarker(marker.domain as string, marker as { id: string; label: string; at: string });
        setThreadId(t.id);
        const url = new URL(window.location.href);
        url.searchParams.delete("marker");
        url.searchParams.set("thread", t.id);
        window.history.replaceState(null, "", url);
      } catch {
        setNotice(marker.domain === "analytica-phi.vercel.app" ? "The demo site is read-only: threads can't be started on it." : "Could not open a thread for that marker.");
      }
    })();
  }, [user]);

  if (!user || !domains) return <Loading text="Getting your threads..." />;

  return (
    <main className="min-h-screen px-4 py-4 sm:py-8">
      <div className="mx-auto max-w-7xl space-y-4">
        {/* Phones skip the intro: the panel has its own "Discuss" title and needs the height. */}
        <header className="hidden space-y-1 sm:block">
          <h1 className="text-xl font-bold tracking-tight text-white md:text-2xl">Discuss</h1>
          <p className="text-sm text-neutral-300">One room per site. Talk about a moment on the chart and ask @Analytica for the numbers.</p>
        </header>
        {notice && (
          <p role="status" className="rounded-lg border border-navy-800 bg-navy-900/40 px-3 py-2 text-sm text-neutral-300">
            {notice}
          </p>
        )}
        <DiscussWorkspace user={user} domains={domains} initialThreadId={threadId} />
      </div>
    </main>
  );
}
