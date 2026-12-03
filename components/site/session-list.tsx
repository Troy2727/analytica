"use client";

import Image from "next/image";
import { browserIcon, deviceIcon } from "@/components/site/platform-icons";
import { flagUrl } from "@/lib/countries";
import { formatDuration } from "@/lib/format";
import { placeOf, type SessionSummary } from "@/lib/sessions";

const started = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Place({ session }: { session: SessionSummary }) {
  const place = placeOf(session);
  if (!place) return <span className="text-neutral-500">Unknown</span>;
  return (
    <span className="flex min-w-0 items-center gap-2">
      {session.country && (
        <Image src={flagUrl(session.country)} alt="" width={20} height={15} className="shrink-0 shadow-sm" loading="lazy" />
      )}
      <span className="truncate">{place}</span>
    </span>
  );
}

function Platform({ session }: { session: SessionSummary }) {
  return (
    <span className="flex items-center gap-1.5" title={[session.device, session.os, session.browser].filter(Boolean).join(" · ")}>
      {deviceIcon(session.device ?? "")}
      {browserIcon(session.browser ?? "")}
    </span>
  );
}

function Issues({ session }: { session: SessionSummary }) {
  if (!session.errors && !session.poorVitals) return <span className="text-neutral-600">—</span>;
  return (
    <span className="flex flex-wrap gap-1.5">
      {session.errors > 0 && (
        <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-xs text-rose-300">
          {session.errors} {session.errors === 1 ? "error" : "errors"}
        </span>
      )}
      {session.poorVitals > 0 && (
        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300">
          {session.poorVitals} slow {session.poorVitals === 1 ? "load" : "loads"}
        </span>
      )}
    </span>
  );
}

/** Sessions, newest first: a table on wide screens, cards on phones. Picking one opens its journey. */
export default function SessionList({ sessions, onOpen }: { sessions: SessionSummary[]; onOpen: (id: string) => void }) {
  return (
    <>
      <table className="hidden w-full table-fixed text-sm md:table">
        <thead>
          <tr className="border-b border-navy-800 text-left text-xs uppercase tracking-wide text-neutral-500">
            <th className="w-36 py-2 pr-3 font-medium">Started</th>
            <th className="w-16 py-2 pr-3 font-medium">Pages</th>
            <th className="w-24 py-2 pr-3 font-medium">Duration</th>
            <th className="py-2 pr-3 font-medium">Entry page</th>
            <th className="w-48 py-2 pr-3 font-medium">Place</th>
            <th className="w-20 py-2 pr-3 font-medium">Device</th>
            <th className="w-40 py-2 font-medium">Issues</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr
              key={s.id}
              data-testid="session-row"
              tabIndex={0}
              onClick={() => onOpen(s.id)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen(s.id))}
              aria-label={`Open the visit that started ${started(s.startedAt)}`}
              className="cursor-pointer border-b border-navy-900 text-neutral-200 hover:bg-navy-900/50 focus-visible:bg-navy-900/60 focus-visible:outline-none"
            >
              <td className="py-2.5 pr-3 text-neutral-300">{started(s.startedAt)}</td>
              <td className="py-2.5 pr-3 tabular-nums">{s.pages}</td>
              <td className="py-2.5 pr-3 tabular-nums">{formatDuration(s.duration)}</td>
              <td className="truncate py-2.5 pr-3 font-mono text-xs text-blue-300" title={s.paths[0]}>
                {s.paths[0]}
              </td>
              <td className="py-2.5 pr-3">
                <Place session={s} />
              </td>
              <td className="py-2.5 pr-3">
                <Platform session={s} />
              </td>
              <td className="py-2.5">
                <Issues session={s} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="space-y-2 md:hidden">
        {sessions.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              data-testid="session-card"
              onClick={() => onOpen(s.id)}
              className="w-full space-y-1.5 rounded-lg border border-navy-800 bg-navy-950/40 p-3 text-left text-sm text-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/40"
            >
              <span className="flex items-center justify-between gap-3">
                <span className="font-medium">{started(s.startedAt)}</span>
                <span className="text-xs tabular-nums text-neutral-400">
                  {s.pages} {s.pages === 1 ? "page" : "pages"} · {formatDuration(s.duration)}
                </span>
              </span>
              <span className="block truncate font-mono text-xs text-blue-300">{s.paths[0]}</span>
              <span className="flex items-center justify-between gap-3 text-xs text-neutral-400">
                <Place session={s} />
                <Platform session={s} />
              </span>
              {(s.errors > 0 || s.poorVitals > 0) && <Issues session={s} />}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
