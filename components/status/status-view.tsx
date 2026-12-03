import { AlertTriangle, CheckCircle2, Clock, Globe } from "lucide-react";
import Link from "next/link";
import { Panel } from "@/components/site/panel";
import DayBars from "@/components/status/day-bars";
import { DAY_STYLE } from "@/components/status/day-style";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { type DayState, formatDowntime, monthOf, OUTAGE_HISTORY_DAYS, outageRange, sinceText, type StatusPayload } from "@/lib/status-page";
import { cn } from "@/lib/utils";

const BANNER = {
  up: { icon: CheckCircle2, box: "border-emerald-500/30 bg-emerald-500/10", icon_: "text-emerald-400" },
  down: { icon: AlertTriangle, box: "border-red-500/40 bg-red-500/10", icon_: "text-red-400" },
  unknown: { icon: Clock, box: "border-navy-800 bg-navy-900/40", icon_: "text-neutral-400" },
};

const CHIP = {
  up: { text: "Up", className: "bg-emerald-500/15 text-emerald-300" },
  down: { text: "Down", className: "bg-red-500/15 text-red-300" },
  unknown: { text: "Not checked", className: "bg-navy-800 text-neutral-300" },
};

const LEGEND: DayState[] = ["up", "short", "outage", "long", "none"];

/** The public status page: current state, day bars and past outages. */
export default function StatusView({ payload }: { payload: StatusPayload }) {
  const { domain, state, since, outages } = payload;
  const banner = BANNER[state];
  const months = outages.reduce<Map<string, typeof outages>>((acc, o) => {
    const key = monthOf(o.start);
    acc.set(key, [...(acc.get(key) ?? []), o]);
    return acc;
  }, new Map());

  return (
    <div className="min-h-screen px-4 py-12">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-white md:text-2xl">{domain} status</h1>
          <p className="text-sm text-neutral-400">Checked every 5 minutes by Analytica. Times are in UTC.</p>
        </header>

        <div data-testid="status-banner" data-state={state} className={cn("flex items-start gap-3 rounded-xl border p-4 md:items-center md:p-5", banner.box)}>
          <span className="relative mt-0.5 md:mt-0">
            <banner.icon aria-hidden className={cn("h-6 w-6", banner.icon_)} />
            {state === "down" && (
              <span aria-hidden className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-red-400 motion-safe:animate-ping" />
            )}
          </span>
          <div>
            <p className="font-semibold text-white md:text-lg">
              {state === "up" ? `${domain} is up` : state === "down" ? `${domain} is down` : "Not checked yet"}
            </p>
            <p className="text-sm text-neutral-300">
              {state === "unknown"
                ? "Results appear within 5 minutes of the first check."
                : since
                  ? `${state === "up" ? "Up" : "Down"} since ${sinceText(since)}`
                  : null}
            </p>
          </div>
        </div>

        <Panel>
          <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 pb-3">
            <CardTitle className="flex min-w-0 items-center gap-2 text-base text-neutral-100">
              <Globe aria-hidden className="h-4 w-4 shrink-0 text-blue-400" />
              <span>Website</span>
              <span className="truncate text-sm font-normal text-neutral-500">{domain}</span>
            </CardTitle>
            <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium", CHIP[state].className)}>{CHIP[state].text}</span>
          </CardHeader>
          <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
            <DayBars days={payload.days} uptime={payload.uptime} uptimePhone={payload.uptimePhone} />
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-500">
              <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Legend">
                {LEGEND.map((s) => (
                  <li key={s} className="flex items-center gap-1.5">
                    <span aria-hidden className={cn("h-2.5 w-2.5 rounded-[2px]", DAY_STYLE[s].bar)} />
                    {DAY_STYLE[s].label}
                  </li>
                ))}
              </ul>
              {payload.avgMs !== null && (
                <span data-testid="avg-response">Average response {Math.round(payload.avgMs)} ms (24 h)</span>
              )}
            </div>
          </CardContent>
        </Panel>

        <Panel>
          <CardHeader className="pb-2">
            <CardTitle className="text-base text-neutral-100">Past outages</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
            {outages.length === 0 ? (
              <p className="text-sm text-neutral-400">No outages in the last {OUTAGE_HISTORY_DAYS} days.</p>
            ) : (
              <div className="space-y-5">
                {[...months].map(([month, list]) => (
                  <section key={month}>
                    <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">{month}</h2>
                    <ul className="divide-y divide-navy-800 rounded-lg border border-navy-800">
                      {list.map((o) => (
                        <li key={o.start} data-testid="outage" className="flex flex-wrap items-center justify-between gap-2 p-3">
                          <span className="flex items-center gap-2 text-sm font-medium text-neutral-100">
                            {o.end ? `Down for ${formatDowntime(o.durationS)}` : `Down for ${formatDowntime(o.durationS)} so far`}
                            {!o.end && <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-medium text-red-300">Ongoing</span>}
                          </span>
                          <span className="text-xs text-neutral-400">{outageRange(o)}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </CardContent>
        </Panel>

        <p className="text-center text-xs text-neutral-500">
          Status page by{" "}
          <Link href="/" className="text-neutral-300 hover:text-white">
            Analytica
          </Link>
        </p>
      </div>
    </div>
  );
}
