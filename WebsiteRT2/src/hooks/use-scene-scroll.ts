"use client";

import { scroll, useMotionValue, type MotionValue } from "framer-motion";
import { useLayoutEffect, type RefObject } from "react";

/** The offsets this site's scenes use (see `lib/scroll-offsets`). */
type SceneOffset = [number, number] | [string, string];

/**
 * A scroll scene's progress through `target`, measured only while `active`.
 *
 * The same reading framer's `useScroll({ target, offset }).scrollYProgress`
 * gives - it is the same `scroll()` underneath, on the same JavaScript path,
 * since every offset here is one framer measures in script (see
 * `lib/scroll-offsets`). The difference is that it can be switched off.
 *
 * `useScroll` is a hook, so a scene calls it whether it is pinned or showing
 * its still version - and once called it registers a handler that walks the
 * target's `offsetParent` chain and reads its size on *every scroll frame*.
 * Ten scenes, two trackers each, on the single page: twenty-odd layout reads
 * per frame spent measuring scenes that, on the lite tier, reduced motion and
 * Simple mode, have nothing that moves. That was the lite tier's quiet cost -
 * it took the motion away but kept paying for all of it.
 *
 * Inactive, the value simply holds at `idle` and nothing is registered.
 */
export function useSceneScroll(
  target: RefObject<HTMLElement | null>,
  offset: SceneOffset,
  active: boolean,
  idle = 0,
): MotionValue<number> {
  const progress = useMotionValue(idle);
  // Offsets are fresh arrays per render (see `pinnedRange`); compare by value.
  const key = JSON.stringify(offset);

  useLayoutEffect(() => {
    const element = target.current;
    if (!active || !element) {
      progress.set(idle);
      return;
    }
    // Two parameters: framer's measured (`scrollInfo`) path, as `useScroll`.
    // The arity is what selects it, so the unused one stays.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const onScroll = (value: number, _info: unknown) => progress.set(value);
    return scroll(
      onScroll,
      {
        target: element,
        offset: JSON.parse(key) as SceneOffset,
        axis: "y",
      } as Parameters<typeof scroll>[1],
    );
  }, [active, target, key, idle, progress]);

  return progress;
}
