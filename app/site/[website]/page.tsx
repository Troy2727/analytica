"use client";

import { ArrowUpRightIcon, ChevronRight, RefreshCcw } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { DiscussWorkspace } from "@/components/discuss/discuss-workspace";
import Loading from "@/components/loading";
import AudienceTab from "@/components/site/audience-tab";
import CommandMenu from "@/components/site/command-menu";
import { DateRangePicker, daysText, type DateRangeValue } from "@/components/site/date-range-picker";
import DaySummary from "@/components/site/day-summary";
import ErrorsTab from "@/components/site/errors-tab";
import EventsTab from "@/components/site/events-tab";
import ExpectedTrafficPanel from "@/components/site/expected-traffic-panel";
import GeneralTab from "@/components/site/general-tab";
import KeywordsTab from "@/components/site/keywords-tab";
import PagesTab from "@/components/site/pages-tab";
import SourcesTab from "@/components/site/sources-tab";
import GoalsTab from "@/components/site/goals-tab";
import HealthTab from "@/components/site/health-tab";
import { Panel } from "@/components/site/panel";
import PerformanceTab from "@/components/site/performance-tab";
import SessionsTab from "@/components/site/sessions-tab";
import SettingsTab from "@/components/site/settings-tab";
import { TabLoading } from "@/components/site/skeleton";
import WaitingForData from "@/components/site/waiting-for-data";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import useComparison from "@/hooks/useComparison";
import useUser from "@/hooks/useUser";
import { hasImported } from "@/lib/imported";
import { getSiteData, getSiteRows, mergeRows, type RowTable, type SiteData, type SiteRows } from "@/lib/queries";
import { supabase } from "@/lib/supabase";
import { choiceFromUrl, choiceLabel, compareDaysOf, presetFor, resolveCompare, resolveTimeframe, writeChoiceToUrl } from "@/lib/date-range";
import { withinTimeframe } from "@/lib/timeframe";
import { cn } from "@/lib/utils";

const TABS = [
  { value: "general", label: "General" },
  { value: "sources", label: "Sources" },
  { value: "pages", label: "Pages" },
  { value: "keywords", label: "Keywords" },
  { value: "audience", label: "Audience" },
  { value: "sessions", label: "Sessions" },
  { value: "goals", label: "Goals" },
  { value: "performance", label: "Performance" },
  { value: "health", label: "Health" },
  { value: "errors", label: "Errors" },
  { value: "custom-events", label: "Events" },
  { value: "discuss", label: "Discuss" },
  { value: "settings", label: "Settings" },
];

/** Tabs a teammate (can view) doesn't get: they change settings or are the owner's own. */
const OWNER_TABS = new Set(["health", "discuss", "settings"]);
const VIEWER_TABS = TABS.filter((t) => !OWNER_TABS.has(t.value));

// Loads faster than this never show placeholders, so they don't flicker.
const PLACEHOLDER_DELAY_MS = 150;
/** Wait before a failed load is tried again. */
const RETRY_DELAY_MS = 1000;

// Tabs that list or regroup the period's raw rows, and the tables each reads: those load only when the tab is open.
// (Sources, Pages, Goals, Events' page events, Performance and Errors ask the database for their numbers themselves, and Sessions reads a page at a time.)
const TAB_TABLES: Record<string, readonly RowTable[]> = {
  "custom-events": ["events"],
};
const NO_ROWS: SiteRows = { pageViews: [], visits: [], events: [], browserEvents: [], engagement: [], linkEvents: [], webVitals: [], jsErrors: [] };

const glassControl = "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";

/** Analytics for one of the user's websites. Other users' domains bounce to the dashboard. */
export default function SitePage() {
  const domain = String(useParams().website);
  const router = useRouter();
  const { user } = useUser({ required: true });

  const [owned, setOwned] = useState<boolean | null>(null);
  const [websiteId, setWebsiteId] = useState<string | null>(null);
  const [isOwner, setIsOwner] = useState(false); // false: a teammate who can view
  const [timeframe, setTimeframe] = useState("0");
  const [zone, setZone] = useState("UTC");
  // The date range picker's choice for the period on screen (kept in the address).
  const [range, setRange] = useState<DateRangeValue>({ choice: { preset: "lifetime" }, compare: null });
  const compareWith = (range.compare && resolveCompare(range.compare, zone)) || "previous";
  const [data, setData] = useState<SiteData | null>(null);
  const [showDaySummary, setShowDaySummary] = useState(true);
  const [tab, setTab] = useState("general");
  // Back from Google's consent screen (/api/imports/google/callback): open Settings, where the import continues.
  const [importReturn, setImportReturn] = useState<string | null>(null);
  const [searchConsoleReturn, setSearchConsoleReturn] = useState<string | null>(null);
  // A copied thread link (?thread=<id>) opens the Discuss tab on that thread.
  const [threadId, setThreadId] = useState<string | null>(null);
  const comparison = useComparison(domain, timeframe, data?.asOf, compareWith);
  const prefetchPrevious = comparison.prefetch;
  // The period being loaded; "refresh" reloads the period on screen.
  const [loading, setLoading] = useState<{ range: string; label: string; next: DateRangeValue; kind: "period" | "refresh" } | null>(null);
  // Placeholders over the period's numbers, shown once a period change takes a moment.
  const [placeholders, setPlaceholders] = useState(false);
  const [loadError, setLoadError] = useState<{ range: string; label: string; next: DateRangeValue } | null>(null);
  const timeframeRef = useRef(timeframe);
  const tabRef = useRef(tab);
  useEffect(() => {
    tabRef.current = tab;
  }, [tab]);
  const requestRef = useRef(0);
  const placeholderTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [sessionId, setSessionId] = useState<string | null>(null);

  // The open session lives in the URL (?session=<id>), so a visit can be linked
  // and the back button closes it.
  useEffect(() => {
    const read = () => {
      const id = new URLSearchParams(window.location.search).get("session");
      setSessionId(id);
      if (id) setTab("sessions");
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  const openSession = useCallback((id: string | null) => {
    const url = new URL(window.location.href);
    if (id) {
      url.searchParams.set("session", id);
      window.history.pushState(null, "", url);
      setTab("sessions");
    } else {
      url.searchParams.delete("session");
      window.history.replaceState(null, "", url);
    }
    setSessionId(id);
  }, []);

  useEffect(() => {
    if (!user) return;
    // Your own site, or one you were invited to view (RLS returns only those).
    supabase
      .from("websites")
      .select("id, timezone, user_id")
      .eq("name", domain)
      .order("created_at", { ascending: true })
      .then(({ data: sites, error }) => {
        const site = sites?.find((s) => s.user_id === user.id) ?? sites?.[0];
        setOwned(Boolean(site) && !error);
        setIsOwner(site?.user_id === user.id);
        setWebsiteId(site?.id ?? null);
        if (site?.timezone) setZone(site.timezone);
        if (!site || error) router.push("/dashboard");
      });
  }, [user, domain, router]);

  // The page stays on screen while a period loads; only the latest request is applied.
  // `next`: the picker's choice that becomes the one on screen once the period loads.
  const load = useCallback(
    async (range: string, label: string, next: DateRangeValue, nextCompareWith: string) => {
      const request = ++requestRef.current;
      const kind = range === timeframeRef.current ? "refresh" : "period";
      const asOf = Date.now();
      setLoading({ range, label, next, kind });
      setLoadError(null);
      clearTimeout(placeholderTimer.current);
      if (kind === "period") placeholderTimer.current = setTimeout(() => setPlaceholders(true), PLACEHOLDER_DELAY_MS);
      else setPlaceholders(false);
      prefetchPrevious(range, asOf, nextCompareWith);
      try {
        const read = () => getSiteData(domain, range, asOf, TAB_TABLES[tabRef.current] ?? []);
        // One failed request (a database timeout, say) is tried again before it counts.
        const loaded = await read().catch(async (error) => {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          if (request !== requestRef.current) throw error;
          return read();
        });
        if (request !== requestRef.current) return;
        timeframeRef.current = range;
        setData(loaded);
        setTimeframe(range);
        setRange(next);
        window.history.replaceState(null, "", writeChoiceToUrl(new URL(window.location.href), next.choice, next.compare));
      } catch (error) {
        if (request !== requestRef.current) return;
        console.error("Loading site analytics failed:", error);
        setLoadError({ range, label, next });
      } finally {
        if (request === requestRef.current) {
          clearTimeout(placeholderTimer.current);
          setPlaceholders(false);
          setLoading(null);
        }
      }
    },
    [domain, prefetchPrevious]
  );

  useEffect(() => () => clearTimeout(placeholderTimer.current), []);

  // A tab was opened whose tables the period loaded without: read just those.
  const missing = data ? (TAB_TABLES[tab] ?? []).filter((table) => !data.rowTables.includes(table)) : [];
  const missingKey = data && missing.length ? `${data.asOf}:${missing.join(",")}` : null;
  const rowsRequest = useRef<string | null>(null);
  useEffect(() => {
    if (missingKey === null || rowsRequest.current === missingKey) return;
    rowsRequest.current = missingKey;
    const [asOf, list] = missingKey.split(":");
    const rowsAsOf = Number(asOf);
    const tables = list.split(",") as RowTable[];
    getSiteRows(domain, timeframe, rowsAsOf, tables).then(
      (rows) =>
        setData((shown) =>
          shown?.asOf === rowsAsOf
            ? { ...shown, rows: mergeRows(shown.rows ?? NO_ROWS, rows, tables), rowTables: [...new Set([...shown.rowTables, ...tables])] }
            : shown
        ),
      (error) => {
        console.error("Loading the period's rows failed:", error);
        rowsRequest.current = null;
        setLoadError({ range: timeframe, label: choiceLabel(range.choice), next: range });
      }
    );
  }, [domain, timeframe, missingKey, range]);

  // Shows a picked range: loads it, or only switches what it is compared with.
  const applyRange = useCallback(
    (next: DateRangeValue, now = Date.now()) => {
      const nextCompareWith = (next.compare && resolveCompare(next.compare, zone)) || "previous";
      if (next.compare) comparison.onSet(true);
      else if (comparison.enabled) comparison.onSet(false);
      const nextTimeframe = resolveTimeframe(next.choice, zone, now);
      if (nextTimeframe === timeframeRef.current && data) {
        setRange(next);
        window.history.replaceState(null, "", writeChoiceToUrl(new URL(window.location.href), next.choice, next.compare));
        return;
      }
      load(nextTimeframe, choiceLabel(next.choice), next, nextCompareWith);
    },
    [zone, comparison, data, load]
  );
  const refresh = () => load(resolveTimeframe(range.choice, zone), choiceLabel(range.choice), range, compareWith);

  // The first load: the range in the address (a shared link), else Lifetime.
  const started = useRef(false);
  useEffect(() => {
    if (!owned || started.current) return;
    started.current = true;
    const initial = choiceFromUrl(new URLSearchParams(window.location.search));
    if (initial.compare) comparison.onSet(true);
    load(resolveTimeframe(initial.choice, zone), choiceLabel(initial.choice), initial, (initial.compare && resolveCompare(initial.compare, zone)) || "previous");
  }, [owned, zone, comparison, load]);

  useEffect(() => {
    const thread = new URLSearchParams(window.location.search).get("thread");
    if (thread) {
      setThreadId(thread);
      setTab("discuss");
    }
  }, []);

  // The account menu's Discuss asks for the Discuss tab (?tab=discuss). The ask is removed from the
  // address once handled, so asking again after switching tabs works too.
  const askedTab = useSearchParams().get("tab");
  useEffect(() => {
    if (askedTab !== "discuss") return;
    setTab("discuss");
    const url = new URL(window.location.href);
    url.searchParams.delete("tab");
    window.history.replaceState(null, "", url);
  }, [askedTab]);

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("import");
    if (!result) return;
    setImportReturn(result);
    setTab("settings");
    const url = new URL(window.location.href);
    url.searchParams.delete("import");
    window.history.replaceState(null, "", url);
  }, []);

  // Back from connecting Search Console (?searchConsole=connected|denied|failed|no_site).
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("searchConsole");
    if (!result) return;
    setSearchConsoleReturn(result);
    setTab("keywords");
    const url = new URL(window.location.href);
    url.searchParams.delete("searchConsole");
    url.searchParams.delete("tab");
    window.history.replaceState(null, "", url);
  }, []);

  // A teammate asked for an owner-only tab (?tab=discuss, ?import=): show General instead.
  if (owned && !isOwner && OWNER_TABS.has(tab)) setTab("general");

  // The first load failed: say so. Shown empty, the site would look like it never had data.
  if (owned && !data && loadError) {
    return (
      <div className="mx-auto flex min-h-screen max-w-xl items-center justify-center p-4">
        <Panel role="alert" className="w-full">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-red-300">
            Could not load analytics for {domain}.
            <Button variant="outline" size="sm" className={glassControl} onClick={() => load(loadError.range, loadError.label, loadError.next, compareWith)}>
              Retry
            </Button>
          </CardContent>
        </Panel>
      </div>
    );
  }
  if (!owned || !data) return owned === false ? null : <Loading text="Getting your data..." />;
  // Null until loaded for a tab that needs them (never without an overview).
  const rows = data.rows;
  const anyRows = rows ?? NO_ROWS;
  // Whether the tab's tables have loaded.
  const ready = (tabName: string) => (TAB_TABLES[tabName] ?? []).every((table) => data.rowTables.includes(table));
  const totals = data.overview ?? { pageViews: anyRows.pageViews.length, visits: anyRows.visits.length };
  // Only a site with no traffic ever gets the install screen; an empty shorter
  // timeframe shows the General tab's "no analytics" message instead.
  if (totals.pageViews === 0 && timeframe === "0" && !hasImported(data.imported)) return <WaitingForData domain={domain} />;

  return (
    <div className="min-h-screen px-4 py-12">
      <div className="mx-auto max-w-7xl">
        {showDaySummary && (
          <DaySummary
            visits={{ recent: data.recent?.visits ?? withinTimeframe(anyRows.visits, "last 1 day").length, total: totals.visits }}
            pageViews={{ recent: data.recent?.pageViews ?? withinTimeframe(anyRows.pageViews, "last 1 day").length, total: totals.pageViews }}
            onClose={() => setShowDaySummary(false)}
          />
        )}

        <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h1 className="flex text-xl font-bold tracking-tight text-white md:text-2xl">
              Analytics for {domain}
              <Link href={`https://${domain}`} target="_blank" aria-label={`Open ${domain}`}>
                <ArrowUpRightIcon className="h-6 w-6 md:-mt-1 md:h-9 md:w-9" />
              </Link>
            </h1>
            <p className="text-sm text-neutral-100">Track your website performance and user engagement</p>
          </div>
          <div className="flex items-center gap-4">
            {user && (
              <CommandMenu
                userId={user.id}
                domain={domain}
                tabs={isOwner ? TABS : VIEWER_TABS}
                onTab={setTab}
                onTimeframe={(value) => applyRange({ choice: { preset: presetFor(value) }, compare: range.compare })}
                onRefresh={refresh}
              />
            )}
            <DateRangePicker
              value={loading?.next ?? range}
              zone={zone}
              timeframe={loading?.range ?? timeframe}
              label={loading?.label ?? choiceLabel(range.choice)}
              compareText={comparison.enabled && comparison.available ? daysText(compareDaysOf(timeframe, compareWith, zone, data.asOf)) : undefined}
              onApply={(next) => applyRange(next)}
              className="min-w-0 flex-1 sm:flex-none"
            />
            <Button
              onClick={refresh}
              disabled={loading?.kind === "refresh"}
              variant="outline"
              size="icon"
              className={`${glassControl} hover:text-white`}
            >
              <RefreshCcw className={cn("h-4 w-4", loading?.kind === "refresh" && "animate-spin motion-reduce:animate-none")} />
              <span className="sr-only">Refresh analytics</span>
            </Button>
          </div>
        </header>

        <p role="status" className="sr-only">
          {loading ? `Loading analytics for ${loading.label}` : ""}
        </p>
        {loadError && (
          <Panel role="alert" className="mb-4">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-red-300">
              Could not load analytics for {loadError.label}.
              <Button variant="outline" size="sm" className={glassControl} onClick={() => load(loadError.range, loadError.label, loadError.next, compareWith)}>
                Retry
              </Button>
            </CardContent>
          </Panel>
        )}

        <Tabs value={tab} onValueChange={setTab} className="w-full">
          <div className="relative">
          <TabsList className="mb-2 w-full justify-start overflow-x-auto border border-navy-900 bg-navy-900/30 p-1 backdrop-blur-sm">
            {(isOwner ? TABS : VIEWER_TABS).map((tab) => (
              <TabsTrigger
                key={tab.value}
                value={tab.value}
                className="min-w-fit flex-1 px-1.5 data-[state=active]:bg-navy-800 data-[state=active]:text-white"
              >
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
            {/* Phones can't fit every tab: a fade and arrow show the row scrolls. */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 right-0 mb-2 flex w-12 items-center justify-end rounded-r-md bg-gradient-to-l from-navy-950 via-navy-950/80 to-transparent pr-1.5 lg:hidden"
            >
              <ChevronRight className="size-4 text-blue-300" />
            </span>
          </div>
          <TabsContent aria-busy={loading?.kind === "period" || undefined} value="general">
            <GeneralTab
              domain={domain}
              overview={data.overview}
              pageViews={anyRows.pageViews}
              visits={anyRows.visits}
              engagement={anyRows.engagement}
              linkEvents={anyRows.linkEvents}
              timeframe={timeframe}
              comparison={comparison}
              asOf={data.asOf}
              loading={placeholders}
              imported={data.imported}
              markers={data.markers}
              onMarkersChange={isOwner ? (markers) => setData({ ...data, markers }) : undefined}
              belowChart={<ExpectedTrafficPanel domain={domain} />}
              onOpenSources={() => setTab("sources")}
              onOpenPages={() => setTab("pages")}
            />
          </TabsContent>
          <TabsContent aria-busy={loading?.kind === "period" || undefined} value="sources">
            {placeholders ? (
              <TabLoading />
            ) : (
              <SourcesTab
                domain={domain}
                timeframe={timeframe}
                asOf={data.asOf}
                websiteId={websiteId}
                onShowGeneral={() => setTab("general")}
              />
            )}
          </TabsContent>
          <TabsContent aria-busy={loading?.kind === "period" || undefined} value="pages">
            {placeholders ? (
              <TabLoading />
            ) : (
              <PagesTab
                domain={domain}
                timeframe={timeframe}
                asOf={data.asOf}
                websiteId={websiteId}
                onShowGeneral={() => setTab("general")}
              />
            )}
          </TabsContent>
          <TabsContent aria-busy={loading?.kind === "period" || undefined} value="keywords">
            {placeholders ? <TabLoading /> : <KeywordsTab domain={domain} timeframe={timeframe} asOf={data.asOf} returned={searchConsoleReturn} />}
          </TabsContent>
          <TabsContent aria-busy={loading?.kind === "period" || undefined} value="audience">
            {placeholders ? <TabLoading /> : websiteId && <AudienceTab domain={domain} websiteId={websiteId} timeframe={timeframe} asOf={data.asOf} />}
          </TabsContent>
          <TabsContent aria-busy={loading?.kind === "period" || undefined} value="sessions">
            {placeholders ? <TabLoading /> : <SessionsTab domain={domain} timeframe={timeframe} asOf={data.asOf} sessionId={sessionId} onOpen={openSession} />}
          </TabsContent>
          <TabsContent aria-busy={loading?.kind === "period" || undefined} value="goals">
            {placeholders ? (
              <TabLoading />
            ) : (
              websiteId && <GoalsTab websiteId={websiteId} domain={domain} timeframe={timeframe} asOf={data.asOf} readOnly={!isOwner} />
            )}
          </TabsContent>
          <TabsContent aria-busy={loading?.kind === "period" || undefined} value="performance">
            {placeholders ? <TabLoading /> : <PerformanceTab domain={domain} vitals={{ timeframe, asOf: data.asOf }} />}
          </TabsContent>
          {isOwner && (
            <TabsContent aria-busy={loading?.kind === "period" || undefined} value="health">
              <HealthTab domain={domain} />
            </TabsContent>
          )}
          <TabsContent aria-busy={loading?.kind === "period" || undefined} value="errors">
            {placeholders ? <TabLoading /> : <ErrorsTab domain={domain} timeframe={timeframe} asOf={data.asOf} onOpenSession={openSession} />}
          </TabsContent>
          <TabsContent aria-busy={loading?.kind === "period" || undefined} value="custom-events">
            {rows && ready("custom-events") ? (
              <EventsTab events={rows.events} domain={domain} timeframe={timeframe} asOf={data.asOf} />
            ) : (
              <TabLoading />
            )}
          </TabsContent>
          {isOwner && (
            <>
              <TabsContent value="discuss">{user && <DiscussWorkspace user={user} domains={[domain]} initialThreadId={threadId} />}</TabsContent>
              <TabsContent aria-busy={loading?.kind === "period" || undefined} value="settings">
                <SettingsTab domain={domain} importReturn={importReturn} />
              </TabsContent>
            </>
          )}
        </Tabs>
      </div>
    </div>
  );
}
