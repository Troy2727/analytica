"use client";

import { ArrowUpRightIcon, ChevronRight, RefreshCcw } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import Loading from "@/components/loading";
import AudienceTab from "@/components/site/audience-tab";
import CommandMenu from "@/components/site/command-menu";
import DaySummary from "@/components/site/day-summary";
import ErrorsTab from "@/components/site/errors-tab";
import EventsTab from "@/components/site/events-tab";
import ExpectedTrafficPanel from "@/components/site/expected-traffic-panel";
import GeneralTab from "@/components/site/general-tab";
import GoalsTab from "@/components/site/goals-tab";
import HealthTab from "@/components/site/health-tab";
import PerformanceTab from "@/components/site/performance-tab";
import SessionsTab from "@/components/site/sessions-tab";
import SettingsTab from "@/components/site/settings-tab";
import WaitingForData from "@/components/site/waiting-for-data";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import useComparison from "@/hooks/useComparison";
import useUser from "@/hooks/useUser";
import { hasImported } from "@/lib/imported";
import { getSiteData, type SiteData } from "@/lib/queries";
import { supabase } from "@/lib/supabase";
import { TIMEFRAMES, withinTimeframe } from "@/lib/timeframe";

const TABS = [
  { value: "general", label: "General" },
  { value: "audience", label: "Audience" },
  { value: "sessions", label: "Sessions" },
  { value: "goals", label: "Goals" },
  { value: "performance", label: "Performance" },
  { value: "health", label: "Health" },
  { value: "errors", label: "Errors" },
  { value: "custom-events", label: "Events" },
  { value: "settings", label: "Settings" },
];

const glassControl = "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";

/** Analytics for one of the user's websites. Other users' domains bounce to the dashboard. */
export default function SitePage() {
  const domain = String(useParams().website);
  const router = useRouter();
  const { user } = useUser({ required: true });

  const [owned, setOwned] = useState<boolean | null>(null);
  const [websiteId, setWebsiteId] = useState<string | null>(null);
  const [timeframe, setTimeframe] = useState("0");
  const [data, setData] = useState<SiteData | null>(null);
  const [showDaySummary, setShowDaySummary] = useState(true);
  const [tab, setTab] = useState("general");
  // Back from Google's consent screen (/api/imports/google/callback): open Settings, where the import continues.
  const [importReturn, setImportReturn] = useState<string | null>(null);
  const comparison = useComparison(domain, timeframe, data?.asOf);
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
    supabase
      .from("websites")
      .select("id")
      .eq("name", domain)
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data: site, error }) => {
        setOwned(Boolean(site) && !error);
        setWebsiteId(site?.id ?? null);
        if (!site || error) router.push("/dashboard");
      });
  }, [user, domain, router]);

  const load = useCallback(
    async (range: string) => {
      setData(null);
      try {
        setData(await getSiteData(domain, range));
        setTimeframe(range);
      } catch (error) {
        console.error("Loading site analytics failed:", error);
        setData({ pageViews: [], visits: [], events: [], engagement: [], linkEvents: [], webVitals: [], jsErrors: [], imported: null, markers: [], asOf: Date.now() });
      }
    },
    [domain]
  );

  useEffect(() => {
    if (owned) load("0");
  }, [owned, load]);

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("import");
    if (!result) return;
    setImportReturn(result);
    setTab("settings");
    const url = new URL(window.location.href);
    url.searchParams.delete("import");
    window.history.replaceState(null, "", url);
  }, []);

  if (!owned || !data) return owned === false ? null : <Loading text="Getting your data..." />;
  // Only a site with no traffic ever gets the install screen; an empty shorter
  // timeframe shows the General tab's "no analytics" message instead.
  if (data.pageViews.length === 0 && timeframe === "0" && !hasImported(data.imported)) return <WaitingForData domain={domain} />;

  return (
    <div className="min-h-screen px-4 py-12">
      <div className="mx-auto max-w-7xl">
        {showDaySummary && (
          <DaySummary
            visits={{ recent: withinTimeframe(data.visits, "last 1 day").length, total: data.visits.length }}
            pageViews={{ recent: withinTimeframe(data.pageViews, "last 1 day").length, total: data.pageViews.length }}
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
                tabs={TABS}
                onTab={setTab}
                onTimeframe={load}
                onRefresh={() => load(timeframe)}
              />
            )}
            <Select value={timeframe} onValueChange={load}>
              <SelectTrigger className={`w-[180px] ${glassControl}`}>
                <SelectValue placeholder="Select timeframe" />
              </SelectTrigger>
              <SelectContent className="border-navy-800 bg-navy-900 text-neutral-100">
                {TIMEFRAMES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button onClick={() => load(timeframe)} variant="outline" size="icon" className={`${glassControl} hover:text-white`}>
              <RefreshCcw className="h-4 w-4" />
              <span className="sr-only">Refresh analytics</span>
            </Button>
          </div>
        </header>

        <Tabs value={tab} onValueChange={setTab} className="w-full">
          <div className="relative">
          <TabsList className="mb-2 w-full justify-start overflow-x-auto border border-navy-900 bg-navy-900/30 p-1 backdrop-blur-sm">
            {TABS.map((tab) => (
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
          <TabsContent value="general">
            <GeneralTab
              domain={domain}
              pageViews={data.pageViews}
              visits={data.visits}
              engagement={data.engagement}
              linkEvents={data.linkEvents}
              timeframe={timeframe}
              comparison={comparison}
              imported={data.imported}
              markers={data.markers}
              onMarkersChange={(markers) => setData({ ...data, markers })}
              belowChart={<ExpectedTrafficPanel domain={domain} />}
            />
          </TabsContent>
          <TabsContent value="audience">
            {websiteId && <AudienceTab domain={domain} websiteId={websiteId} timeframe={timeframe} asOf={data.asOf} />}
          </TabsContent>
          <TabsContent value="sessions">
            <SessionsTab rows={data} sessionId={sessionId} onOpen={openSession} />
          </TabsContent>
          <TabsContent value="goals">
            {websiteId && <GoalsTab websiteId={websiteId} domain={domain} pageViews={data.pageViews} />}
          </TabsContent>
          <TabsContent value="performance">
            <PerformanceTab domain={domain} webVitals={data.webVitals} />
          </TabsContent>
          <TabsContent value="health">
            <HealthTab domain={domain} />
          </TabsContent>
          <TabsContent value="errors">
            <ErrorsTab errors={data.jsErrors} asOf={data.asOf} onOpenSession={openSession} />
          </TabsContent>
          <TabsContent value="custom-events">
            <EventsTab events={data.events} />
          </TabsContent>
          <TabsContent value="settings">
            <SettingsTab domain={domain} importReturn={importReturn} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
