"use client";

import { Route, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Panel } from "@/components/site/panel";
import SessionDetail from "@/components/site/session-detail";
import SessionList from "@/components/site/session-list";
import { journeyOf, matchPage, SESSIONS_PER_PAGE, sessionSummaries, type SessionRows, withoutSession } from "@/lib/sessions";

const glassButton = "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";
const DEBOUNCE_MS = 300;

/**
 * Visits in the selected timeframe, one row per session, and the journey of
 * the one that is open. Owner only: share links don't get this tab.
 */
export default function SessionsTab({
  rows,
  sessionId,
  onOpen,
}: {
  rows: SessionRows;
  /** The open session (kept in the URL by the page), or null. */
  sessionId: string | null;
  onOpen: (id: string | null) => void;
}) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(SESSIONS_PER_PAGE);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(input);
      setLimit(SESSIONS_PER_PAGE);
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input]);

  const all = useMemo(() => sessionSummaries(rows), [rows]);
  const matching = useMemo(() => matchPage(all, query), [all, query]);
  const missing = useMemo(() => withoutSession(rows.pageViews), [rows.pageViews]);
  const open = sessionId ? (all.find((s) => s.id === sessionId) ?? null) : null;
  const events = useMemo(() => (open ? journeyOf(open.id, rows) : []), [open, rows]);

  return (
    <Panel>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base text-neutral-300 md:text-lg">
          <Route className="h-5 w-5" />
          Sessions
        </CardTitle>
        <CardDescription className="text-neutral-400">
          Every visit in this range, newest first. Open one to see its pages, clicks, page speed and errors in order.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <label className="relative block sm:w-80">
            <span className="sr-only">Only visits that viewed a page</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Visited a page, e.g. /pricing"
              className="h-9 w-full rounded-md border border-navy-800 bg-navy-950/60 pl-9 pr-3 text-sm text-neutral-100 placeholder:text-neutral-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
            />
          </label>
          <p className="text-sm text-neutral-400" data-testid="session-count">
            {matching.length} {matching.length === 1 ? "visit" : "visits"}
            {query && ` of ${all.length}`}
          </p>
        </div>

        {matching.length === 0 ? (
          <p className="rounded-lg border border-dashed border-navy-800 p-6 text-center text-sm text-neutral-400">
            {all.length === 0 ? "No visits with a session in this range yet." : "No visit viewed a page matching that."}
          </p>
        ) : (
          <SessionList sessions={matching.slice(0, limit)} onOpen={onOpen} />
        )}

        {matching.length > limit && (
          <div className="flex justify-center">
            <Button variant="outline" className={glassButton} onClick={() => setLimit(limit + SESSIONS_PER_PAGE)}>
              Load more ({matching.length - limit} left)
            </Button>
          </div>
        )}

        {missing > 0 && (
          <p className="text-xs text-neutral-500">
            {missing} older page {missing === 1 ? "view has" : "views have"} no session and {missing === 1 ? "isn't" : "aren't"} listed.
          </p>
        )}
      </CardContent>

      <SessionDetail key={open?.id ?? "closed"} session={open} events={events} onClose={() => onOpen(null)} />
    </Panel>
  );
}
