import { ListFilter, type LucideIcon } from "lucide-react";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/site/skeleton";
import { Panel } from "@/components/site/panel";
import { compactNumber } from "@/lib/format";

/** Donut colors for the first rows; the rest share the last one. */
const SHARE_COLORS = ["#60a5fa", "#34d399", "#22d3ee", "#a78bfa", "#64748b"];
const shareColor = (index: number) => SHARE_COLORS[Math.min(index, SHARE_COLORS.length - 1)];

/** A ring split by each row's share of the total, with the total in the middle. */
function ShareDonut({ rows, total }: { rows: RankedRow[]; total: number }) {
  const radius = 34;
  const length = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <svg viewBox="0 0 88 88" className="size-24 shrink-0 -rotate-90" aria-hidden>
      <circle cx="44" cy="44" r={radius} fill="none" stroke="#0f172a" strokeWidth="10" />
      {rows.map((row, i) => {
        const part = (row.count / total) * length;
        const arc = (
          <circle
            key={row.key}
            cx="44"
            cy="44"
            r={radius}
            fill="none"
            stroke={shareColor(i)}
            strokeWidth="10"
            strokeDasharray={`${Math.max(part - 1.5, 0)} ${length}`}
            strokeDashoffset={-offset}
          />
        );
        offset += part;
        return arc;
      })}
      <text x="44" y="44" transform="rotate(90 44 44)" textAnchor="middle" dominantBaseline="central" className="fill-white text-[13px] font-bold">
        {compactNumber(total)}
      </text>
    </svg>
  );
}

export interface RankedRow {
  key: string;
  count: number;
  content: React.ReactNode;
  /** Extra per-row values, shown under the label on phones and as columns from `sm` up. */
  details?: { label: string; value: string; suffix?: string }[];
  /** Row buttons (edit, delete), shown on hover or focus from `sm` up and always on phones. */
  actions?: React.ReactNode;
  /** Makes the whole row a button, e.g. to filter the dashboard by this row. */
  select?: { label: string; onSelect: () => void };
}

/**
 * A scrollable "top N" card (top pages, sources, countries...). Each row gets a
 * bar behind it sized relative to the largest count.
 */
export function RankedList({
  title,
  icon: Icon,
  rows,
  action,
  header,
  empty,
  donut = false,
  loading = false,
}: {
  title: string;
  icon: LucideIcon;
  rows: RankedRow[];
  action?: React.ReactNode;
  /** Column names shown above the list, e.g. "URL" and "Clicks". */
  header?: { label: string; count: string };
  /** Shown instead of the list when there are no rows. */
  empty?: React.ReactNode;
  /** Adds a donut of each row's share above the list, for short lists like devices. */
  donut?: boolean;
  /** The period is changing: placeholder rows cover the list. */
  loading?: boolean;
}) {
  const largest = Math.max(1, ...rows.map((row) => row.count));
  const detailHeaders = rows[0]?.details?.map((d) => d.label);
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const showDonut = donut && total > 0;

  return (
    <Panel>
      <CardHeader className="pb-2 pt-4">
        <CardTitle className="flex items-center justify-between text-base text-neutral-300 md:text-lg">
          <span className="flex items-center gap-4">
            {title}
            {action}
          </span>
          <Icon className="h-6 w-6" />
        </CardTitle>
      </CardHeader>
      <CardContent className="relative p-0 pt-2">
        {loading && (
          <span aria-hidden className="absolute inset-x-4 bottom-0 top-2 z-10 space-y-2 overflow-hidden">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-8 rounded-md" />
            ))}
          </span>
        )}
        <div className={loading ? "invisible" : undefined}>
        {(header || detailHeaders) && rows.length > 0 && (
          <div aria-hidden className={`${header ? "flex" : "hidden sm:flex"} px-7 pb-1 text-xs font-medium text-neutral-500`}>
            <span className="flex-1">{header?.label}</span>
            <span className={detailHeaders ? "w-16 text-right" : "pl-3 text-right"}>{header?.count}</span>
            {detailHeaders?.map((label) => (
              <span key={label} className="hidden w-16 text-right sm:block">
                {label.split(" ")[0]}
              </span>
            ))}
            {rows.some((row) => row.actions) && <span className="ml-2 w-[60px]" />}
            {rows.some((row) => row.select) && <span className="ml-2 w-3.5" />}
          </div>
        )}
        {showDonut && (
          <div className="flex items-center gap-5 px-6 pb-3">
            <ShareDonut rows={rows} total={total} />
            <div className="min-w-0 text-sm">
              <p className="text-xs uppercase tracking-wide text-neutral-500">Top share</p>
              <div className="mt-1 truncate font-semibold text-white">{rows[0].content}</div>
              <p className="bg-gradient-to-r from-blue-300 to-emerald-300 bg-clip-text text-2xl font-bold text-transparent">
                {Math.round((rows[0].count / total) * 100)}%
              </p>
            </div>
          </div>
        )}
        {rows.length === 0 && empty ? (
          <div className="px-6 pb-8 pt-6 text-center text-sm text-neutral-400">{empty}</div>
        ) : (
          // Radix lays the viewport's child out as a table, which grows to fit a long label; block keeps truncation working.
          <ScrollArea className={`${showDonut ? "h-[220px]" : "h-[300px]"} [&>[data-radix-scroll-area-viewport]>div]:!block`}>
            <ul className="space-y-2 px-4 pb-4">
              {rows.map((row, index) => (
                <li
                  key={row.key}
                  className={`group relative flex items-center justify-between rounded-md bg-gradient-to-br from-blue-900/30 to-black/50 px-3 py-2 ${
                    row.select
                      ? "transition-colors duration-150 hover:from-blue-800/40 hover:to-navy-900/60 hover:ring-1 hover:ring-blue-400/40"
                      : ""
                  }`}
                >
                  {row.select && (
                    <button
                      type="button"
                      onClick={row.select.onSelect}
                      aria-label={row.select.label}
                      title={row.select.label}
                      className="absolute inset-0 z-20 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  )}
                  <span
                    aria-hidden
                    className="absolute inset-y-0 left-0 rounded-md bg-navy-800/50"
                    style={{ width: `${(row.count / largest) * 100}%` }}
                  />
                  {showDonut && (
                    <span aria-hidden className="relative z-10 mr-2 size-2 shrink-0 rounded-full" style={{ backgroundColor: shareColor(index) }} />
                  )}
                  <span className="relative z-10 min-w-0 flex-1 text-sm text-neutral-100">
                    {row.content}
                    {row.details && (
                      <span className="block text-xs text-neutral-400 sm:hidden">
                        {row.details.map((d) => (d.suffix ? `${d.value} ${d.suffix}` : d.value)).join(" · ")}
                      </span>
                    )}
                  </span>
                  <span
                    title={row.count.toLocaleString("en-US")}
                    className={`relative z-10 pl-3 text-sm text-white ${row.details ? "w-16 text-right" : ""}`}
                  >
                    {showDonut && <span className="mr-2 text-xs text-neutral-400">{Math.round((row.count / total) * 100)}%</span>}
                    {compactNumber(row.count)}
                  </span>
                  {row.details?.map((d) => (
                    <span key={d.label} title={d.label} className="relative z-10 hidden w-16 text-right text-xs text-neutral-400 sm:block">
                      {d.value}
                    </span>
                  ))}
                  {row.actions && (
                    // Hidden until hover/focus only where hovering is possible; always visible on touch screens.
                    <span className="relative z-10 ml-2 flex gap-1 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100">
                      {row.actions}
                    </span>
                  )}
                  {row.select && (
                    // Same visibility rule as the actions: on hover/focus where hovering is possible, always on touch screens.
                    <ListFilter
                      aria-hidden
                      className="relative z-10 ml-2 size-3.5 shrink-0 text-blue-300 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100"
                    />
                  )}
                </li>
              ))}
            </ul>
          </ScrollArea>
        )}
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-navy-950/50 to-transparent" />
      </CardContent>
    </Panel>
  );
}
