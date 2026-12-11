"use client";

import type { User } from "@supabase/supabase-js";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useId, useState } from "react";
import { AgentAvatar } from "@/components/discuss/agent-badge";
import { PersonAvatar } from "@/components/discuss/person-avatar";

export type StackPerson = { id: string; name: string; role: string; src?: string };

// Each photo is 32px and tucks 8px under the next, so their centers sit 24px apart.
const STEP = 24;
const HALF = 16;
const spring = { type: "spring", stiffness: 300, damping: 17 } as const;
const glide = { type: "spring", stiffness: 300, damping: 35 } as const;

/**
 * The people in a thread as overlapping photos. Hovering or focusing one lifts it, and a single
 * label below glides from face to face saying who it is and what they did here.
 */
export function PeopleStack({ people, user, agentJoined }: { people: StackPerson[]; user: User; agentJoined: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const reduce = useReducedMotion();
  const tipId = useId();
  const shown = active === null ? null : people[active];
  const left = (active ?? 0) * STEP + HALF;

  return (
    <div className="relative flex items-center pr-2" onMouseLeave={() => setActive(null)}>
      {people.map((p, i) => (
        <motion.button
          key={p.id}
          type="button"
          aria-label={`${p.name}, ${p.role.toLowerCase()}`}
          aria-describedby={active === i ? tipId : undefined}
          onMouseEnter={() => setActive(i)}
          onFocus={() => setActive(i)}
          onBlur={() => setActive(null)}
          animate={{ y: active === i && !reduce ? "-25%" : 0 }}
          transition={spring}
          className="relative -mr-2 rounded-full hover:z-10 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50"
        >
          <PersonAvatar id={p.id} user={user} src={p.src} className="size-8 ring-2 ring-[#060b21]" />
        </motion.button>
      ))}
      {agentJoined && <AgentAvatar className="relative size-8 ring-2 ring-[#060b21]" />}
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
