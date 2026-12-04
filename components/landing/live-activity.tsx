"use client";

import { AlertTriangle, CreditCard, Eye, MousePointerClick, UserPlus, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import DotNumber from "@/components/landing/dot-matrix";

type Kind = "page_view" | "signup" | "purchase" | "click" | "error";

const KINDS: Record<Kind, { icon: LucideIcon; tint: string }> = {
  page_view: { icon: Eye, tint: "bg-blue-400/15 text-blue-300" },
  signup: { icon: UserPlus, tint: "bg-emerald-400/15 text-emerald-300" },
  purchase: { icon: CreditCard, tint: "bg-amber-400/15 text-amber-300" },
  click: { icon: MousePointerClick, tint: "bg-violet-400/15 text-violet-300" },
  error: { icon: AlertTriangle, tint: "bg-rose-400/15 text-rose-300" },
};

/** Sample traffic for an example site, played in a loop. */
const SAMPLES: { kind: Kind; detail: string; place: string }[] = [
  { kind: "page_view", detail: "/pricing", place: "Berlin, DE" },
  { kind: "signup", detail: "Pro plan", place: "New York, US" },
  { kind: "page_view", detail: "/blog/launch", place: "London, GB" },
  { kind: "click", detail: "Start free trial", place: "Toronto, CA" },
  { kind: "page_view", detail: "/", place: "São Paulo, BR" },
  { kind: "purchase", detail: "$49 · Pro", place: "Sydney, AU" },
  { kind: "page_view", detail: "/docs", place: "Tokyo, JP" },
  { kind: "error", detail: "Checkout timeout", place: "Paris, FR" },
  { kind: "page_view", detail: "/pricing", place: "Madrid, ES" },
];

const START_VIEWS = 12_480;
const SHOWN = 5; // rows in the stream
const EVERY = 2; // seconds between events

interface Row {
  id: number; // position in the endless sample loop
  at: number; // tick it arrived on
}

/** The rows on screen at the very first render: the five samples before #0, already a few seconds old. */
const INITIAL: Row[] = Array.from({ length: SHOWN }, (_, i) => ({ id: -1 - i, at: -(i * 3 + 1) }));

const sampleOf = (id: number) => SAMPLES[((id % SAMPLES.length) + SAMPLES.length) % SAMPLES.length];

/**
 * A live view of an example site: a dot-matrix page-view counter and a stream of
 * incoming events. One clock drives both, so every page_view bumps the counter.
 * Ticks only while on screen; holds still for reduced motion.
 */
export default function LiveActivity() {
  const ref = useRef<HTMLDivElement>(null);
  const [tick, setTick] = useState(0);
  const [rows, setRows] = useState(INITIAL);
  const [views, setViews] = useState(START_VIEWS);

  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    let t = 0;
    let next = 0;
    const step = () => {
      t += 1;
      setTick(t);
      if (t % EVERY === 0) {
        const id = next++;
        setRows((r) => [{ id, at: t }, ...r].slice(0, SHOWN));
        if (sampleOf(id).kind === "page_view") setViews((v) => v + 1);
      }
      // Views from visitors not shown in the stream
      if (t % 3 === 0) setViews((v) => v + 1);
    };
    const io = new IntersectionObserver(([entry]) => {
      clearInterval(timer);
      if (entry.isIntersecting) timer = setInterval(step, 1000);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      clearInterval(timer);
    };
  }, []);

  const online = 38 + (Math.floor(tick / 5) % 4);

  return (
    <div ref={ref} className="mx-auto mb-6 grid max-w-[1200px] gap-6 lg:grid-cols-5">
      <div className="relative flex flex-col justify-between gap-8 overflow-hidden rounded-2xl border border-blue-400/20 bg-gradient-to-br from-blue-900/20 to-black p-6 shadow-2xl shadow-blue-950/50 lg:col-span-2">
        <div className="flex items-center justify-between">
          <p className="text-sm text-slate-300">Page views today</p>
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-3 py-1 text-xs text-emerald-200">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 motion-safe:animate-pulse" />
            {online} online now
          </span>
        </div>
        <DotNumber value={views} />
        <p className="text-xs text-slate-500">Example site, sample data</p>
      </div>

      <div className="overflow-hidden rounded-2xl border border-blue-400/20 bg-gradient-to-br from-blue-900/20 to-black p-6 shadow-2xl shadow-blue-950/50 lg:col-span-3">
        <p className="mb-4 text-sm text-slate-300">Incoming events</p>
        <ul className="space-y-2">
          {rows.map(({ id, at }) => {
            const { kind, detail, place } = sampleOf(id);
            const { icon: Icon, tint } = KINDS[kind];
            const ago = tick - at;
            return (
              <li
                key={id}
                className="flex items-center gap-3 rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5 motion-safe:animate-stream-in"
              >
                <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${tint}`}>
                  <Icon className="size-4" />
                </span>
                <span className="font-mono text-sm text-white">{kind}</span>
                <span className="min-w-0 flex-1 truncate text-sm text-slate-400">{detail}</span>
                <span className="hidden text-sm text-slate-400 sm:inline">{place}</span>
                <span className="w-14 shrink-0 text-right text-xs tabular-nums text-slate-500">
                  {ago <= 0 ? "now" : `${ago}s ago`}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
