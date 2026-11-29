"use client";

import { useSyncExternalStore } from "react";

import {
  TIER_EVENT,
  isLiteMode,
  isMotionReduced,
  isSimpleMode,
  subscribeMotion,
} from "@/lib/motion-preference";

/**
 * Whether to render the still version of something: true under the device's
 * `prefers-reduced-motion` *or* the site's own Simple mode.
 *
 * The drop-in for framer-motion's `useReducedMotion`, which only knows about
 * the device - every animated component asks this instead, so the site switch
 * reaches all of them.
 *
 * `false` on the server and during hydration, so the markup always matches;
 * the still version takes over on the first client render after.
 */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeMotion, isMotionReduced, () => false);
}

/** Whether the site's own Simple mode switch is on (not the device setting). */
export function useSimpleMode(): boolean {
  return useSyncExternalStore(subscribeMotion, isSimpleMode, () => false);
}

/**
 * Whether a scroll scene should render its still version.
 *
 * The scroll scenes - the leadership and fellowship constellations, the nave
 * light, the falling pages, the passing flame, the sermon wave, the gallery
 * wall, the opening doors, the bulletin stack, and the parallax and
 * horizontal-scroll effects - are the heaviest things on
 * the page after the hero: dozens of SVG and DOM layers re-positioned on every
 * scroll frame, pinned for screens at a time. So on the lite device tier they
 * give way to the same still version reduced motion and Simple mode get, while
 * the rest of the site keeps its lighter animation.
 *
 * Live: when the hardware profiler lowers a visit to lite after it has started
 * (`TIER_EVENT`), the scenes switch over then and there.
 */
export function useStillScene(): boolean {
  return useSyncExternalStore(subscribeStill, isStillScene, () => false);
}

/**
 * Whether this visit is on the lite device tier (and not in Simple mode).
 *
 * For the light animations the lite tier keeps, but in a cheaper form - the
 * reveals fade without their slide there, see `Reveal`. Live, like
 * `useStillScene`. `false` on the server and during hydration.
 */
export function useLiteTier(): boolean {
  return useSyncExternalStore(subscribeStill, isLiteMode, () => false);
}

function isStillScene(): boolean {
  return isMotionReduced() || isLiteMode();
}

function subscribeStill(onChange: () => void): () => void {
  const unsubscribe = subscribeMotion(onChange);
  window.addEventListener(TIER_EVENT, onChange);
  return () => {
    unsubscribe();
    window.removeEventListener(TIER_EVENT, onChange);
  };
}
