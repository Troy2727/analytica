"use client";

import { ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { SankeyChart } from "@/components/ui/dashboardcn-sankey-chart";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { compactNumber } from "@/lib/format";
import {
  FIRST_SHOWN,
  MAX_STEPS,
  MORE_STEP,
  pathPages,
  pathSteps,
  shownStep,
  visitPaths,
  type PathDirection,
} from "@/lib/paths-report";
import { cn } from "@/lib/utils";
import type { PageView } from "@/types";

const COLORS = ["#3B82F6", "#10B981"];
const MARK = "​"; // next pages get a zero-width mark, so a page can follow itself and names stay unique
const MAX_PAGES = 100; // pages offered in the picker

const segment = (active: boolean) =>
  cn(
    "h-7 rounded px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active ? "bg-navy-800 text-white" : "text-neutral-400 hover:text-white",
  );

const views = (n: number) =>
  `${compactNumber(n)} page ${n === 1 ? "view" : "views"}`;
const moreLabel = (pages: number) => `+${pages} more`;

interface Props {
  pageViews: PageView[];
  glass: string;
}

/**
 * Where visits go after a page (or came from before it), step by step. Each
 * step is a chart from the page opened in the step before to the pages after
 * it; opening a page adds the next step. Phones get the same steps as lists.
 */
export default function PathsView({ pageViews, glass }: Props) {
  const pages = useMemo(
    () => pathPages(pageViews).slice(0, MAX_PAGES),
    [pageViews],
  );
  const [direction, setDirection] = useState<PathDirection>("start");
  const [picked, setPicked] = useState<string | null>(null);
  const [skipRepeats, setSkipRepeats] = useState(true);
  const [opened, setOpened] = useState<string[]>([]);
  const [shown, setShown] = useState<number[]>([]); // pages shown per step, past FIRST_SHOWN after "+N more"

  const page = picked && pages.includes(picked) ? picked : (pages[0] ?? null);
  const paths = useMemo(
    () => visitPaths(pageViews, skipRepeats),
    [pageViews, skipRepeats],
  );
  const steps = useMemo(
    () => (page ? pathSteps(paths, page, direction, opened) : []),
    [paths, page, direction, opened],
  );

  const reset = () => {
    setOpened([]);
    setShown([]);
  };
  /** Open `key` at step `i` (1-based): later steps are replaced. */
  const open = (i: number, key: string) => {
    setOpened((o) => [...o.slice(0, i - 1), key]);
    setShown((s) => s.slice(0, i + 1));
  };
  const more = (i: number) =>
    setShown((s) =>
      Object.assign([...s], { [i]: (s[i] ?? FIRST_SHOWN) + MORE_STEP }),
    );

  const nextWord = direction === "start" ? "Next" : "Before";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div
          role="group"
          aria-label="Path direction"
          className="flex w-fit gap-1 rounded-md border border-navy-800 bg-navy-900/40 p-1"
        >
          {(["start", "end"] as const).map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={direction === d}
              onClick={() => {
                setDirection(d);
                reset();
              }}
              className={segment(direction === d)}
            >
              {d === "start" ? "Start page" : "End page"}
            </button>
          ))}
        </div>
        <Select
          value={page ?? undefined}
          onValueChange={(v) => {
            setPicked(v);
            reset();
          }}
        >
          <SelectTrigger
            aria-label={direction === "start" ? "Start page" : "End page"}
            className={`w-full sm:w-[260px] ${glass}`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-72 border-navy-800 bg-navy-900 text-neutral-100">
            {pages.map((p) => (
              <SelectItem key={p} value={p} className="focus:bg-navy-800">
                {p}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2">
          <Switch
            id="paths-skip-repeats"
            checked={skipRepeats}
            onCheckedChange={(on) => {
              setSkipRepeats(on);
              reset();
            }}
          />
          <Label
            htmlFor="paths-skip-repeats"
            className="text-sm text-neutral-300"
          >
            Skip repeats
          </Label>
        </div>
        {opened.length > 0 && (
          <button
            type="button"
            onClick={reset}
            className="text-sm text-blue-300 hover:text-blue-200"
          >
            Start over
          </button>
        )}
      </div>

      {steps.length <= 1 ? (
        <p className="py-8 text-center text-sm text-neutral-400">
          {direction === "start"
            ? "No visits went on from this page in this period."
            : "No visits reached this page from another page in this period."}
        </p>
      ) : (
        <>
          {/* Desktop: one chart per step */}
          <div
            className="hidden gap-4 overflow-x-auto pb-2 md:flex"
            data-testid="paths-charts"
          >
            {steps.slice(1).map((step, idx) => {
              const i = idx + 1;
              const view = shownStep(step, shown[i] ?? FIRST_SHOWN);
              const from = step.from!;
              const fromCount =
                steps[i - 1].nodes.find((n) => n.key === from)?.count ?? 0;
              const nodes = [
                { name: from },
                ...view.nodes.map((n) => ({ name: n.key + MARK })),
              ];
              // End page: earlier pages on the left, flowing into the page.
              const link = (other: string, value: number) =>
                direction === "start"
                  ? { source: from, target: other, value }
                  : { source: other, target: from, value };
              const links = view.nodes.map((n) => link(n.key + MARK, n.count));
              if (view.more) {
                nodes.push({ name: moreLabel(view.more.pages) });
                links.push(link(moreLabel(view.more.pages), view.more.count));
              }
              return (
                <section
                  key={`${i}-${from}`}
                  aria-label={`Step ${i}`}
                  className="w-[420px] shrink-0 rounded-lg border border-navy-800 bg-navy-900/30 p-3"
                  onClick={(e) => {
                    const label = (e.target as Element)
                      .closest("[data-slot=sankey-node]")
                      ?.querySelector("tspan")?.textContent;
                    if (!label || label === from) return;
                    if (view.more && label === moreLabel(view.more.pages))
                      more(i);
                    else if (i < MAX_STEPS) open(i, label.replace(MARK, ""));
                  }}
                >
                  <h3 className="text-sm font-semibold text-neutral-100">
                    Step {i}
                  </h3>
                  <p
                    className="mb-2 truncate text-xs text-neutral-500"
                    title={from}
                  >
                    {direction === "start" ? `After ${from}` : `Before ${from}`}{" "}
                    · {views(fromCount)}
                  </p>
                  <SankeyChart
                    nodes={nodes}
                    links={links}
                    colors={COLORS}
                    showShares={false}
                    valueFormatter={views}
                    className="h-64 cursor-pointer [&_[data-slot=sankey-node]]:cursor-pointer"
                  />
                </section>
              );
            })}
          </div>

          {/* Phones: ranked lists */}
          <div className="space-y-4 md:hidden" data-testid="paths-lists">
            {steps.slice(1).map((step, idx) => {
              const i = idx + 1;
              const view = shownStep(step, shown[i] ?? FIRST_SHOWN);
              const top = view.nodes[0]?.count ?? 1;
              return (
                <section
                  key={`${i}-${step.from}`}
                  aria-label={`Step ${i}`}
                  className="rounded-lg border border-navy-800 bg-navy-900/30 p-3"
                >
                  <h3 className="text-sm font-semibold text-neutral-100">
                    Step {i}
                  </h3>
                  <p className="mb-2 truncate text-xs text-neutral-500">
                    {direction === "start"
                      ? `After ${step.from}`
                      : `Before ${step.from}`}
                  </p>
                  <ul className="space-y-1">
                    {view.nodes.map((n) => {
                      const isOpen = opened[i - 1] === n.key;
                      return (
                        <li key={n.key}>
                          <button
                            type="button"
                            disabled={i >= MAX_STEPS}
                            aria-pressed={isOpen}
                            onClick={() => open(i, n.key)}
                            className={cn(
                              "relative flex w-full items-center gap-2 overflow-hidden rounded px-2 py-2 text-left text-sm",
                              isOpen
                                ? "bg-navy-800 text-white"
                                : "text-neutral-200 hover:bg-navy-800/60",
                            )}
                          >
                            <span
                              aria-hidden
                              className="absolute inset-y-0 left-0 bg-blue-500/15"
                              style={{ width: `${(n.count / top) * 100}%` }}
                            />
                            <span className="relative flex-1 truncate">
                              {n.key}
                            </span>
                            <span className="relative tabular-nums text-neutral-400">
                              {compactNumber(n.count)}
                            </span>
                            {i < MAX_STEPS && (
                              <ChevronRight
                                aria-hidden
                                className="relative size-4 text-neutral-500"
                              />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {view.more && (
                    <button
                      type="button"
                      onClick={() => more(i)}
                      className="mt-2 text-sm text-blue-300 hover:text-blue-200"
                    >
                      {moreLabel(view.more.pages)} · {views(view.more.count)}
                    </button>
                  )}
                  {i < MAX_STEPS && !opened[i - 1] && (
                    <p className="mt-2 text-xs text-neutral-500">
                      Tap a page to see the {nextWord.toLowerCase()} step.
                    </p>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
