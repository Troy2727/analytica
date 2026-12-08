"use client";

import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LINE_COLORS } from "@/components/site/report-chart";
import { cn } from "@/lib/utils";

export interface Column<R> {
  label: string;
  value: (row: R) => number | null;
  format: (value: number | null) => string;
  /** Show each row's share of the total under the value (counts only, not rates). */
  share?: boolean;
}

interface Props<R> {
  rows: R[];
  total: R;
  keyOf: (row: R) => string;
  keyLabel: string; // first column heading
  columns: Column<R>[];
  /** Rows drawn on the chart, in line order. Leave both out when there's no chart: no checkboxes. */
  plotted?: string[];
  onPlotted?: (keys: string[]) => void;
  /** Clicking a row's name: filter by it, or open its detail. Leave out when a row can't be opened. */
  onOpen?: (row: R) => void;
  openLabel?: (key: string) => string;
  noun: string; // "sources", "events": for the search box and the empty text
}

const MAX_PLOTTED = LINE_COLORS.length;
const PAGE_SIZES = [10, 25, 50];
const glass = "border-navy-800 bg-navy-900/20 text-neutral-100 backdrop-blur-sm hover:bg-navy-900/80";
const share = (part: number | null, whole: number | null) => (part !== null && whole ? `${Math.round((part / whole) * 1000) / 10}%` : null);

/**
 * A report table: a totals row, sortable columns, search, rows per page, and a
 * checkbox per row that puts it on the chart. Phones get one card per row that
 * opens to show every column.
 */
export default function ReportTable<R>({ rows, total, keyOf, keyLabel, columns, plotted = [], onPlotted, onOpen, openLabel, noun }: Props<R>) {
  const [sort, setSort] = useState<{ col: number; desc: boolean }>({ col: 0, desc: true });
  const [query, setQuery] = useState("");
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const found = q ? rows.filter((r) => keyOf(r).toLowerCase().includes(q)) : rows;
    const value = columns[sort.col].value;
    return [...found].sort((a, b) => {
      const d = (value(a) ?? -1) - (value(b) ?? -1);
      return (sort.desc ? -d : d) || keyOf(a).localeCompare(keyOf(b));
    });
  }, [rows, query, sort, columns, keyOf]);

  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const current = Math.min(page, pages - 1);
  const visible = shown.slice(current * pageSize, (current + 1) * pageSize);

  const toggle = (key: string) =>
    onPlotted?.(plotted.includes(key) ? plotted.filter((k) => k !== key) : plotted.length < MAX_PLOTTED ? [...plotted, key] : plotted);
  const sortBy = (col: number) => setSort((s) => ({ col, desc: s.col === col ? !s.desc : true }));
  const color = (key: string) => {
    const i = plotted.indexOf(key);
    return i < 0 ? undefined : LINE_COLORS[i % LINE_COLORS.length];
  };

  const name = (row: R) => {
    const key = keyOf(row);
    return onOpen ? (
      <button
        type="button"
        onClick={() => onOpen(row)}
        aria-label={openLabel?.(key)}
        className="truncate rounded-sm text-left text-blue-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {key}
      </button>
    ) : (
      <span className="truncate">{key}</span>
    );
  };

  const checkbox = (key: string) => onPlotted && (
    <input
      type="checkbox"
      checked={plotted.includes(key)}
      disabled={!plotted.includes(key) && plotted.length >= MAX_PLOTTED}
      onChange={() => toggle(key)}
      aria-label={`Show ${key} on chart`}
      className="size-4 shrink-0 cursor-pointer rounded border-navy-700 disabled:cursor-not-allowed disabled:opacity-40"
      style={{ accentColor: color(key) ?? "#60a5fa" }}
    />
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 sm:max-w-xs">
          <span className="sr-only">Search {noun}</span>
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-neutral-500" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
            placeholder={`Search ${noun}`}
            className="h-9 w-full rounded-md border border-navy-800 bg-navy-900/40 pl-8 pr-3 text-sm text-neutral-100 placeholder:text-neutral-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
        {onPlotted && (
          <p className="text-xs text-neutral-400">
            {plotted.length} of {MAX_PLOTTED} on chart
          </p>
        )}
      </div>

      {/* Tablets and up: the full table. */}
      <div className="hidden overflow-x-auto rounded-lg border border-navy-800 md:block">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-navy-900/60 text-xs text-neutral-400">
            <tr>
              {onPlotted && (
                <th scope="col" className="w-10 px-3 py-2">
                  <span className="sr-only">Show on chart</span>
                </th>
              )}
              <th scope="col" className="px-2 py-2 text-left font-medium">
                {keyLabel}
              </th>
              {columns.map((c, i) => (
                <th key={c.label} scope="col" aria-sort={sort.col === i ? (sort.desc ? "descending" : "ascending") : "none"} className="px-3 py-2 text-right font-medium">
                  <button type="button" onClick={() => sortBy(i)} className="ml-auto flex items-center gap-1 rounded-sm hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {sort.col === i && (sort.desc ? <ArrowDown aria-hidden className="size-3" /> : <ArrowUp aria-hidden className="size-3" />)}
                    {c.label}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-navy-800">
            <tr className="bg-navy-900/30 font-semibold text-neutral-100">
              {onPlotted && <td />}
              <th scope="row" className="px-2 py-2 text-left">
                Total
              </th>
              {columns.map((c) => (
                <td key={c.label} className="px-3 py-2 text-right tabular-nums">
                  {c.format(c.value(total))}
                  {c.share && <span className="block text-xs font-normal text-neutral-500">100% of total</span>}
                </td>
              ))}
            </tr>
            {visible.map((row) => {
              const key = keyOf(row);
              return (
                <tr key={key} className="text-neutral-300 hover:bg-navy-900/40">
                  {onPlotted && <td className="px-3 py-2">{checkbox(key)}</td>}
                  <th scope="row" className="max-w-[260px] px-2 py-2 text-left font-normal">
                    <span className="flex min-w-0 items-center gap-2">
                      {color(key) && <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color(key) }} />}
                      {name(row)}
                    </span>
                  </th>
                  {columns.map((c) => (
                    <td key={c.label} className="px-3 py-2 text-right tabular-nums">
                      {c.format(c.value(row))}
                      {c.share && <span className="block text-xs text-neutral-500">{share(c.value(row), c.value(total))}</span>}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Phones: one card per row; open it to see every column. */}
      <ul className="space-y-2 md:hidden">
        <li className="rounded-lg border border-navy-800 bg-navy-900/30 p-3">
          <p className="flex justify-between text-sm font-semibold text-neutral-100">
            <span>Total</span>
            <span className="tabular-nums">{columns[0].format(columns[0].value(total))}</span>
          </p>
        </li>
        {visible.map((row) => {
          const key = keyOf(row);
          const expanded = open === key;
          return (
            <li key={key} className="rounded-lg border border-navy-800 bg-navy-900/20 p-3">
              <div className="flex items-center gap-2 text-sm text-neutral-300">
                {checkbox(key)}
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  {color(key) && <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color(key) }} />}
                  {name(row)}
                </span>
                <span className="tabular-nums text-neutral-100">{columns[0].format(columns[0].value(row))}</span>
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={`${expanded ? "Hide" : "Show"} details for ${key}`}
                  onClick={() => setOpen(expanded ? null : key)}
                  className="rounded-sm p-1 text-neutral-400 hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronDown aria-hidden className={cn("size-4 transition-transform", expanded && "rotate-180")} />
                </button>
              </div>
              {expanded && (
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-navy-800 pt-3">
                  {columns.map((c) => (
                    <div key={c.label}>
                      <dt className="text-xs text-neutral-400">{c.label}</dt>
                      <dd className="text-sm tabular-nums text-neutral-100">
                        {c.format(c.value(row))}
                        {c.share && <span className="ml-1 text-xs text-neutral-500">({share(c.value(row), c.value(total))})</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          );
        })}
      </ul>

      {shown.length === 0 && <p className="py-6 text-center text-sm text-neutral-400">No {noun} match “{query.trim()}”.</p>}

      <div className="flex flex-wrap items-center justify-end gap-3 text-xs text-neutral-400">
        <span className="flex items-center gap-2">
          Rows per page
          <Select
            value={String(pageSize)}
            onValueChange={(v) => {
              setPageSize(Number(v));
              setPage(0);
            }}
          >
            <SelectTrigger aria-label="Rows per page" className={cn("h-8 w-[72px] text-xs", glass)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-navy-800 bg-navy-900 text-neutral-100">
              {PAGE_SIZES.map((n) => (
                <SelectItem key={n} value={String(n)} className="focus:bg-navy-800">
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </span>
        <span className="tabular-nums">
          {shown.length ? current * pageSize + 1 : 0}–{Math.min((current + 1) * pageSize, shown.length)} of {shown.length}
        </span>
        <span className="flex gap-1">
          <button type="button" aria-label="Previous page" disabled={current === 0} onClick={() => setPage(current - 1)} className={cn("rounded-md border p-1.5 disabled:opacity-40", glass)}>
            <ChevronLeft aria-hidden className="size-4" />
          </button>
          <button type="button" aria-label="Next page" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} className={cn("rounded-md border p-1.5 disabled:opacity-40", glass)}>
            <ChevronRight aria-hidden className="size-4" />
          </button>
        </span>
      </div>
    </div>
  );
}
