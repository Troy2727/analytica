"use client";

import { ArrowLeft, FileText, Globe2, MousePointerClick, Tag } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from "@/components/ui/carousel";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DocsLink } from "@/components/site/panel";
import { RankedList } from "@/components/site/ranked-list";
import ReportChart from "@/components/site/report-chart";
import ReportTable, { type Column } from "@/components/site/report-table";
import { TabLoading } from "@/components/site/skeleton";
import { type EventRows, useEventDetail, useEventsReport } from "@/hooks/useEventsReport";
import { countByEventName } from "@/lib/analytics";
import { type CountRow, type EventRow } from "@/lib/events-report";
import { compactNumber, longDate } from "@/lib/format";
import { isHourly } from "@/lib/timeframe";
import type { CustomEvent } from "@/types";

const section = "border-navy-800 bg-gradient-to-br from-blue-900/20 to-black shadow-lg";
const navButton = "static bg-navy-800 text-neutral-100 hover:bg-navy-700 hover:text-neutral-100";
const glass = "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";

const count = (v: number | null) => (v === null ? "—" : compactNumber(v));
const COLUMNS: Column<EventRow>[] = [
  { label: "Events", value: (r) => r.count, format: count, share: true },
  { label: "Visits", value: (r) => r.visits, format: count, share: true },
  { label: "Per visit", value: (r) => r.perVisit, format: (v) => (v === null ? "—" : v.toFixed(2)) },
];

const ranked = (rows: CountRow[]) => rows.map((r) => ({ key: r.key, count: r.count, content: <span className="truncate">{r.key}</span> }));

interface Props {
  events: CustomEvent[];
  domain: string;
  timeframe: string;
  asOf: number;
}

interface Period {
  domain: string;
  timeframe: string;
  asOf: number;
}

/** Events sent from the site's pages (a report per event name) and, apart, the events sent from the owner's server. */
export default function EventsTab({ events, domain, timeframe, asOf }: Props) {
  return (
    <div className="space-y-6">
      <PageEvents domain={domain} timeframe={timeframe} asOf={asOf} />
      <ServerEvents events={events} />
    </div>
  );
}

function Failed({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <Card className={section}>
      <CardContent className="flex flex-col items-center gap-4 p-8 text-center text-sm text-neutral-100">
        <p>{text}</p>
        <Button variant="outline" className={glass} onClick={onRetry}>
          Retry
        </Button>
      </CardContent>
    </Card>
  );
}

function PageEvents({ domain, timeframe, asOf }: Period) {
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { report, plotted, points, rows, error, retry } = useEventsReport({ domain, timeframe, asOf, chosen });

  if (!report) return error ? <Failed text="Events couldn't be loaded." onRetry={retry} /> : <TabLoading />;

  if (report.rows.length === 0) {
    return (
      <Card className={section}>
        <CardContent className="p-12 text-center">
          <p className="text-lg font-semibold text-neutral-100">No events from your pages yet</p>
          <p className="mx-auto mt-2 max-w-xl text-neutral-400">
            Call <code className="rounded bg-navy-900 px-1.5 py-0.5 text-sm text-emerald-200">your_tracking(&quot;signup&quot;, {"{ props: { plan: \"pro\" } }"})</code> from your
            site to count clicks, sign-ups or anything else. Learn more in the <DocsLink />.
          </p>
        </CardContent>
      </Card>
    );
  }

  const row = open ? report.rows.find((r) => r.name === open) : undefined;
  if (row) return <EventDetail row={row} domain={domain} timeframe={timeframe} asOf={asOf} rows={rows} onBack={() => setOpen(null)} />;

  return (
    <Card className={section}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl font-bold text-neutral-100">
          <MousePointerClick aria-hidden className="size-5 text-blue-300" />
          Sent from your pages
        </CardTitle>
        <p className="text-sm text-neutral-400">Events your site sends with your_tracking(). Open one to see its details.</p>
      </CardHeader>
      <CardContent className="space-y-6">
        <ReportChart points={points} keys={plotted} hourly={isHourly(timeframe)} unit="Events" highlight={highlight} onHighlight={setHighlight} />
        <ReportTable
          rows={report.rows}
          total={report.total}
          keyOf={(r) => r.name}
          keyLabel="Event"
          columns={COLUMNS}
          plotted={plotted}
          onPlotted={setChosen}
          onOpen={(r) => setOpen(r.name)}
          openLabel={(name) => `Open event ${name}`}
          noun="events"
        />
      </CardContent>
    </Card>
  );
}

function EventDetail({ row, rows, onBack, ...period }: Period & { row: EventRow; rows: EventRows | null; onBack: () => void }) {
  const { detail: report, error, retry } = useEventDetail({ ...period, name: row.name, rows });
  const names = report?.names ?? [];
  const [detail, setDetail] = useState<string | null>(null);
  const shownDetail = detail ?? names[0] ?? null;
  const values = useMemo(() => (report && shownDetail ? report.valuesOf(shownDetail) : []), [report, shownDetail]);
  const kpis = [
    { label: "Events", value: compactNumber(row.count) },
    { label: "Visits", value: compactNumber(row.visits) },
    { label: "Per visit", value: row.perVisit === null ? "—" : row.perVisit.toFixed(2) },
  ];

  return (
    <div className="space-y-6">
      <Card className={section}>
        <CardHeader className="flex flex-row flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" className={glass} onClick={onBack}>
            <ArrowLeft aria-hidden className="mr-1 size-4" />
            All events
          </Button>
          <CardTitle className="min-w-0 truncate text-xl font-bold text-neutral-100">{row.name}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-3 gap-3">
            {kpis.map((k) => (
              <div key={k.label} className="rounded-lg border border-navy-800 bg-navy-900/40 p-3 sm:p-4">
                <dt className="text-xs text-neutral-400">{k.label}</dt>
                <dd className="mt-1 text-xl font-bold tabular-nums text-white sm:text-2xl">{k.value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      {!report ? (
        error ? (
          <Failed text="This event's details couldn't be loaded." onRetry={retry} />
        ) : (
          <TabLoading />
        )
      ) : (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {shownDetail ? (
            <RankedList
              title="Details"
              icon={Tag}
              rows={ranked(values)}
              action={
                <Select value={shownDetail} onValueChange={setDetail}>
                  <SelectTrigger aria-label="Detail" className={`h-7 w-[150px] text-xs ${glass}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-56 border-navy-800 bg-navy-900 text-neutral-100">
                    {names.map((n) => (
                      <SelectItem key={n} value={n} className="focus:bg-navy-800 [&>span:last-child]:truncate">
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              }
            />
          ) : (
            <Card className={section}>
              <CardContent className="p-8 text-center text-sm text-neutral-400">
                This event was sent without details. Add them with <code className="text-emerald-200">{"{ props: { … } }"}</code>.
              </CardContent>
            </Card>
          )}
          <RankedList title="Countries" icon={Globe2} rows={ranked(report.countries)} />
          <RankedList title="Pages" icon={FileText} rows={ranked(report.pages)} />
        </div>
      )}
    </div>
  );
}

/** Events sent to the API from the owner's server: a count per name (click one to filter) and the log. */
function ServerEvents({ events }: { events: CustomEvent[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const counts = useMemo(() => Object.entries(countByEventName(events)), [events]);
  const shown = useMemo(
    () =>
      events
        .filter((e) => !selected || e.event_name === selected)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
    [events, selected]
  );

  if (counts.length === 0) {
    return (
      <Card className={section}>
        <CardContent className="p-8 text-center">
          <p className="font-semibold text-neutral-100">Nothing sent from your server yet</p>
          <p className="mt-2 text-sm text-neutral-400">
            Your backend can post events with a message and fields to the events API. Learn how in the <DocsLink />.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card className={`${section} overflow-hidden`}>
        <CardHeader className="pb-4">
          <CardTitle className="text-xl font-bold text-neutral-100">Sent from your server</CardTitle>
          <p className="text-sm text-neutral-400">
            Learn more in our <DocsLink />
          </p>
        </CardHeader>
        <CardContent className="px-4 pb-1">
          <Carousel opts={{ align: "start", loop: true }} className="w-full">
            <CarouselContent>
              {counts.map(([name, count]) => (
                <CarouselItem key={name} className="md:basis-1/2 lg:basis-1/3">
                  <button
                    type="button"
                    onClick={() => setSelected(name)}
                    className={`w-full rounded-lg border border-navy-800 bg-navy-900 p-6 text-left transition-colors duration-300 hover:bg-navy-700 ${
                      selected === name ? "shadow-lg ring-2 ring-neutral-400" : ""
                    }`}
                  >
                    <span className="block truncate text-sm font-semibold text-neutral-200 md:text-base">{name}</span>
                    <span className="mt-4 block text-2xl font-bold tracking-tight text-neutral-100 md:text-3xl lg:text-4xl">
                      {count}
                    </span>
                    <span className="mt-1 block text-xs text-neutral-400">Total Events</span>
                  </button>
                </CarouselItem>
              ))}
            </CarouselContent>
            <div className="mt-8 flex justify-end gap-2 p-1">
              <CarouselPrevious className={navButton} />
              <CarouselNext className={navButton} />
            </div>
          </Carousel>
        </CardContent>
      </Card>

      <Card className={section}>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-xl font-bold text-neutral-100">Server event log</CardTitle>
          {selected && (
            <Button
              onClick={() => setSelected(null)}
              variant="outline"
              size="sm"
              className="border-navy-700 bg-navy-800 text-neutral-100 hover:bg-navy-700 hover:text-neutral-50"
            >
              Show All
            </Button>
          )}
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-[500px]">
            <ul className="space-y-4">
              {shown.map((event) => (
                <li key={event.id} className="rounded-lg border border-navy-800 bg-navy-900 p-4">
                  <div className="mb-2 flex items-start justify-between">
                    <Badge variant="outline" className="border-emerald-500 bg-emerald-900 text-emerald-100">
                      {event.event_name}
                    </Badge>
                    <time className="text-xs text-neutral-400" dateTime={event.created_at}>
                      {longDate(event.created_at)}
                    </time>
                  </div>
                  <p className="mt-2 text-sm text-neutral-300">{event.message}</p>
                  {event.fields && event.fields.length > 0 && (
                    <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-navy-800 pt-3">
                      {event.fields.map((field, i) => (
                        <div key={i} className="space-y-1">
                          <dt className="text-xs font-medium text-neutral-400">{field.name}</dt>
                          <dd className="text-sm text-neutral-200">{field.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </li>
              ))}
            </ul>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  );
}
