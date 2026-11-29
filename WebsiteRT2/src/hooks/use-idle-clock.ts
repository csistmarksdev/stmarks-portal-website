"use client";

import type { MotionValue } from "framer-motion";
import { useEffect, useRef } from "react";

/**
 * The scroll scenes' idle drift: advances `clock` by `speed` passes a second,
 * by elapsed time (the same drift at 60 Hz and 120 Hz), for as long as
 * `active` - and runs no frame loop at all otherwise.
 *
 * This replaces framer-motion's `useAnimationFrame`, which every scene used
 * with an early `return` when off screen. That hook keeps framer's frame loop
 * ticking for as long as the component is mounted, whether its callback does
 * anything or not - so the nine scenes on the single page kept the main thread
 * waking sixty times a second for the whole visit, on every tier including
 * Simple mode, and on a phone left open on the page that was battery spent on
 * scenes nobody could see.
 *
 * `gate`, when given, is checked every frame - for the scenes that also wait
 * for their pin to start (`scrollYProgress > 0`).
 */

/** Framer's own cap on a frame's delta, kept so the drift matches exactly. */
const MAX_DELTA_MS = 40;

export function useIdleClock(
  clock: MotionValue<number>,
  active: boolean,
  speed: number,
  gate?: () => boolean,
): void {
  const gateRef = useRef(gate);
  useEffect(() => {
    gateRef.current = gate;
  });

  useEffect(() => {
    if (!active) return;

    let frame = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const delta = Math.min(now - last, MAX_DELTA_MS);
      last = now;
      if (!gateRef.current || gateRef.current()) {
        clock.set(clock.get() + (delta / 1000) * speed);
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, clock, speed]);
}
