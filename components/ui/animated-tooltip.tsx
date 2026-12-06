"use client";

import {
  AnimatePresence,
  motion,
  useMotionValue,
  useSpring,
  useTransform,
} from "framer-motion";
import { useState, type MouseEvent } from "react";

/**
 * Overlapping photos; hovering one springs up a card with the name and role that tilts with the cursor.
 * Adapted from Aceternity UI's Animated Tooltip: smaller photos for a header, and the card opens below.
 */
export function AnimatedTooltip({
  items,
}: {
  items: { id: string; name: string; designation: string; image: string }[];
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const spring = { stiffness: 100, damping: 5 };
  const x = useMotionValue(0);
  const rotate = useSpring(useTransform(x, [-100, 100], [-45, 45]), spring);
  const translateX = useSpring(useTransform(x, [-100, 100], [-50, 50]), spring);

  function onMouseMove(event: MouseEvent<HTMLImageElement>) {
    x.set(event.nativeEvent.offsetX - event.currentTarget.offsetWidth / 2);
  }

  return (
    <>
      {items.map((item) => (
        <div
          key={item.id}
          className="group relative -mr-2"
          onMouseEnter={() => setHovered(item.id)}
          onMouseLeave={() => setHovered(null)}
        >
          {/* Centers the card under the photo; the card's own transform is left to the springs. */}
          <div className="pointer-events-none absolute inset-x-0 top-full z-50 mt-2 flex justify-center">
            <AnimatePresence mode="popLayout">
              {hovered === item.id && (
                <motion.div
                  initial={{ opacity: 0, y: -20, scale: 0.6 }}
                  animate={{
                    opacity: 1,
                    y: 0,
                    scale: 1,
                    transition: { type: "spring", stiffness: 260, damping: 10 },
                  }}
                  exit={{ opacity: 0, y: -20, scale: 0.6 }}
                  style={{ translateX, rotate, whiteSpace: "nowrap" }}
                  className="relative flex flex-col items-center rounded-md bg-navy-950 px-4 py-2 text-xs shadow-xl ring-1 ring-white/10"
                >
                  <div className="absolute inset-x-10 -bottom-px z-30 h-px w-[20%] bg-gradient-to-r from-transparent via-emerald-500 to-transparent" />
                  <div className="absolute -bottom-px left-10 z-30 h-px w-[40%] bg-gradient-to-r from-transparent via-sky-500 to-transparent" />
                  <div className="relative z-30 text-sm font-bold text-white">
                    {item.name}
                  </div>
                  <div className="text-xs text-neutral-300">
                    {item.designation}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- remote portrait photos, same as the Avatar component */}
          <img
            onMouseMove={onMouseMove}
            src={item.image}
            alt={item.name}
            className="relative size-8 rounded-full object-cover object-top ring-2 ring-[#060b21] transition duration-500 group-hover:z-30 group-hover:scale-105"
          />
        </div>
      ))}
    </>
  );
}
