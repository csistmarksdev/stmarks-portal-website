"use client";

import { MotionConfig } from "framer-motion";
import { useEffect, type ReactNode } from "react";

import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { startDeviceTierProbe } from "@/lib/device-tier";

/**
 * The switching message stays at least this long, so it can be read and its
 * icon seen through one cycle of its animation - a fast page would otherwise
 * take it down before either.
 */
const SWITCHING_MIN_MS = 1200;
/** ...and no longer than this, however slowly the page's images arrive. */
const SWITCHING_MAX_MS = 2500;
/** Matches the fade on `html[data-switching-out]::after` in globals.css. */
const SWITCHING_FADE_MS = 320;
/** How long after the last scroll event the page counts as at rest. */
const SCROLL_REST_MS = 150;

/**
 * Tells framer-motion itself about Simple mode.
 *
 * The animated sections ask `useReducedMotion` and render their still versions,
 * but some motion is framer's own - a menu opening, a panel entering - and
 * framer only reads the device setting. `reducedMotion="always"` makes it skip
 * every transform and layout animation, so Simple mode covers those too.
 */

export function MotionProvider({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();

  // Asks the GPU and watches the scrolling frame rate once the page is idle,
  // lowering the device tier if either says so (see `lib/device-tier.ts`).
  useEffect(() => startDeviceTierProbe(), []);

  /*
   * No hover while the page scrolls (`.scroll-shield`, globals.css).
   *
   * With the mouse resting and the page moving under it, every card that
   * passes beneath the cursor starts its hover - the lift, the photograph's
   * slow zoom, and a `box-shadow` transition that repaints the whole card on
   * every frame - and then reverses it as the card moves on. Measured on the
   * fellowship bento, that was well over half the style work of a wheel
   * scroll, and the one 130 ms stall in it. Hover returns the moment the page
   * comes to rest.
   *
   * A transparent shield over the content, under the header, shown while the
   * page moves: the cursor is over the shield, so nothing beneath it is
   * hovered. Not `pointer-events: none` on `main` - that is inherited, and
   * switching it restyled the whole page at the start and end of every
   * scroll. Toggling the shield restyles one element. Wheel events that land
   * on it still scroll the page.
   *
   * The window's own scroll only: an inner carousel's scroll does not reach
   * `window`, so a sideways wheel inside one is never redirected to the page.
   * Mouse devices only - a touch screen has no hover to suppress.
   */
  useEffect(() => {
    if (!window.matchMedia("(hover: hover)").matches) return;
    const shield = document.createElement("div");
    shield.className = "scroll-shield";
    shield.setAttribute("aria-hidden", "true");
    document.body.append(shield);

    let timer = 0;
    let up = false;
    const rest = () => {
      up = false;
      shield.style.display = "";
    };
    const onScroll = () => {
      if (!up) {
        up = true;
        shield.style.display = "block";
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(rest, SCROLL_REST_MS);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.clearTimeout(timer);
      shield.remove();
    };
  }, []);

  /*
   * Takes down the "Switching to ..." message on the page a mode switch
   * reloaded into - see `setSimpleMode` and `html[data-switching]` in
   * globals.css. Waits for the page to finish loading, so the reader is handed
   * a finished page rather than one still assembling under the fade.
   */
  useEffect(() => {
    const root = document.documentElement;
    if (!root.dataset.switching) return;

    const timers: number[] = [];
    const shownAt = performance.now();

    let hiding = false;
    const hide = () => {
      if (hiding) return;
      hiding = true;
      const wait = Math.max(0, SWITCHING_MIN_MS - (performance.now() - shownAt));
      timers.push(
        window.setTimeout(() => {
          root.dataset.switchingOut = "";
          timers.push(
            window.setTimeout(() => {
              delete root.dataset.switching;
              delete root.dataset.switchingTo;
              delete root.dataset.switchingOut;
            }, SWITCHING_FADE_MS),
          );
        }, wait),
      );
    };

    if (document.readyState === "complete") hide();
    else {
      window.addEventListener("load", hide, { once: true });
      timers.push(window.setTimeout(hide, SWITCHING_MAX_MS));
    }

    return () => {
      window.removeEventListener("load", hide);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);

  return (
    <MotionConfig reducedMotion={reduced ? "always" : "user"}>
      {children}
    </MotionConfig>
  );
}
