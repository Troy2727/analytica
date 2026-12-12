"use client";

import type { User } from "@supabase/supabase-js";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useId, useRef, useState } from "react";
import { AgentAvatar } from "@/components/discuss/agent-badge";
import { PersonAvatar } from "@/components/discuss/person-avatar";
import { AGENT_NAME } from "@/lib/discussions";

export type StackPerson = { id: string; name: string; role: string; src?: string };

const FACE = 32;
const spring = { type: "spring", stiffness: 300, damping: 17 } as const;
const glide = { type: "spring", stiffness: 300, damping: 35 } as const;

/**
 * The people in a thread (and the agent, once it joins) as overlapping photos. Hovering, focusing or
 * tapping one lifts it, and a single label below glides from face to face saying who it is and what
 * they did here. `step` is how far apart the 32px photos sit; a smaller one tucks them closer.
 */
export function PeopleStack({ people, user, agentJoined, step = 24 }: { people: StackPerson[]; user: User; agentJoined: boolean; step?: number }) {
  const [active, setActive] = useState<number | null>(null);
  const reduce = useReducedMotion();
  const tipId = useId();
  const faces: (StackPerson & { agent?: true })[] = agentJoined
    ? [...people, { id: "agent", name: AGENT_NAME, role: "Built-in agent", agent: true }]
    : people;
  const shown = active === null ? null : faces[active];
  const left = (active ?? 0) * step + FACE / 2;
  const root = useRef<HTMLDivElement>(null);
  // What pressed the face: a finger or pen toggles its label on the click that follows.
  const pressedBy = useRef<string | null>(null);
  const byTouch = () => pressedBy.current === "touch" || pressedBy.current === "pen";

  // A tap anywhere else puts the label away (iOS does not focus buttons, so blur alone is not enough).
  useEffect(() => {
    if (active === null) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setActive(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [active]);

  return (
    <div
      ref={root}
      className="relative flex items-center"
      style={{ paddingRight: FACE - step }}
      onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
    >
      {faces.map((p, i) => (
        <motion.button
          key={p.id}
          type="button"
          aria-label={`${p.name}, ${p.role.toLowerCase()}`}
          aria-describedby={active === i ? tipId : undefined}
          onPointerEnter={(e) => e.pointerType === "mouse" && setActive(i)}
          onPointerDown={(e) => {
            pressedBy.current = e.pointerType;
          }}
          onClick={() => {
            if (byTouch()) setActive(active === i ? null : i);
            pressedBy.current = null;
          }}
          // A tap focuses too, but its click does the toggling.
          onFocus={() => !byTouch() && setActive(i)}
          onBlur={() => setActive(null)}
          animate={{ y: active === i && !reduce ? "-25%" : 0 }}
          transition={spring}
          style={{ marginRight: step - FACE }}
          // Only a mouse brings a face to the front: after a tap it would cover the next one.
          className="relative touch-manipulation rounded-full [@media(hover:hover)]:hover:z-10 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50"
        >
          {p.agent ? (
            <AgentAvatar className="size-8 ring-2 ring-[#060b21]" />
          ) : (
            <PersonAvatar id={p.id} user={user} src={p.src} className="size-8 ring-2 ring-[#060b21]" />
          )}
        </motion.button>
      ))}
      <AnimatePresence>
        {shown && (
          <motion.div
            className="pointer-events-none absolute top-full z-50 mt-3"
            initial={{ left, opacity: 0, y: -4, scale: 0.9 }}
            animate={{ left, opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.9 }}
            transition={reduce ? { duration: 0 } : glide}
          >
            <div
              id={tipId}
              role="tooltip"
              className="relative flex -translate-x-1/2 flex-col items-center whitespace-nowrap rounded-md bg-navy-950 px-4 py-2 shadow-xl"
            >
              <span className="text-sm font-bold text-white">{shown.name}</span>
              <span className="text-xs font-normal text-neutral-300">{shown.role}</span>
              <span aria-hidden className="absolute inset-x-6 -bottom-px h-px bg-gradient-to-r from-transparent via-emerald-400 to-transparent" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
