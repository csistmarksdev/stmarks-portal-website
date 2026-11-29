"use client";

import Lenis from "lenis";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";

import { usePathname } from "@/i18n/navigation";
import { TIER_EVENT, isLiteMode, isMotionReduced } from "@/lib/motion-preference";

interface LenisContextValue {
  /**
   * Sends the page back to the very top, through Lenis when it is driving.
   *
   * Calling `window.scrollTo` directly would set the native offset behind
   * Lenis's back; Lenis would keep its own target and drag the page straight
   * back on the next wheel tick. Routing through the instance keeps one owner
   * of the scroll position.
   */
  scrollToTop: () => void;
  /**
   * Scrolls to an element by fragment (`"#about"` or `"about"`).
   *
   * Content clears the fixed header; a chapter that opens on a full-bleed hero
   * lands flush against the top of the viewport, because that is where it
   * belongs. Returns false when nothing on the page carries that id, so the
   * caller can let the browser have the click instead.
   */
  scrollToHash: (hash: string, options?: { immediate?: boolean }) => boolean;
}

const LenisContext = createContext<LenisContextValue | null>(null);

/** True until the document's first route arrival has been handled. */
let isFirstArrival = true;

/*
 * Where the reader was, per page, for Back and Forward.
 *
 * The layout turns the browser's own scroll restoration off (see
 * `SCROLL_RESTORATION_BOOTSTRAP`) and every arrival without a fragment starts
 * at the top - right for a new visit or a reload, wrong for Back: opening a
 * fellowship, an album or a sermon and coming back put the reader at the very
 * top of a ~100,000px page, with the cinematic opening to scroll through again.
 * So the offset is written down as the reader leaves a page, and read back when
 * Back or Forward returns to it.
 */
const SCROLL_STORE = "scroll-positions";

/** The path of the page the reader last left by a link - see `BackLink`. */
export const PREVIOUS_PAGE = "previous-page";

function pageKey(): string {
  return window.location.pathname + window.location.search;
}

function rememberScroll(): void {
  try {
    const store = JSON.parse(sessionStorage.getItem(SCROLL_STORE) ?? "{}") as Record<string, number>;
    store[pageKey()] = Math.round(window.scrollY);
    sessionStorage.setItem(SCROLL_STORE, JSON.stringify(store));
  } catch {
    /* private mode - Back starts at the top, as before */
  }
}

function rememberedScroll(): number | null {
  try {
    const store = JSON.parse(sessionStorage.getItem(SCROLL_STORE) ?? "{}") as Record<string, number>;
    const top = store[pageKey()];
    return typeof top === "number" && top > 0 ? top : null;
  } catch {
    return null;
  }
}

/** When the last Back / Forward happened - the next route arrival is that one. */
let poppedAt = -Infinity;
/** A document opened by Back / Forward from another site or after a full load. */
let arrivedByHistory = false;

/** Breathing room between the header's underside and the section it lands on. */
const ANCHOR_GAP = 16;

/**
 * How far down the viewport an anchored section has to start.
 *
 * Measured rather than read from `--header-height`, because the header is a
 * floating pill with its own padding above it - the custom property is the bar,
 * not the space the bar occupies. Falls back to the property when the header is
 * not in the document, which is the chrome-less error boundary's case.
 */
function headerOffset(): number {
  const header = document.querySelector<HTMLElement>("[data-site-header]");

  if (header) return header.getBoundingClientRect().height + ANCHOR_GAP;

  const declared = getComputedStyle(document.documentElement).getPropertyValue(
    "--header-height",
  );

  return (parseFloat(declared) || 3.75) * 16 + ANCHOR_GAP;
}

/**
 * Whether an anchor target opens with a full-bleed hero.
 *
 * Walks the first-element-child chain rather than searching the subtree: every
 * chapter *contains* a hero, but only a chapter whose very first thing is one
 * should be scrolled flush. `#history` sits inside the About chapter and must
 * still clear the bar; `#about` is the chapter itself and must not.
 *
 * The chain is two or three deep - `#about` to the pinned hero's outer block to
 * its `<section data-hero-frame>` - and terminates on its own at a leaf, so the
 * cap is only there to keep a malformed tree from walking a long list.
 */
function opensWithHero(target: Element): boolean {
  let node: Element | null = target;

  for (let depth = 0; node && depth < 6; depth += 1) {
    if (node.matches("[data-hero-frame]")) return true;
    node = node.firstElementChild;
  }

  return false;
}

/** Where the window has to be for `target` to sit at its landing position. */
function landingTop(target: Element): number {
  const offset = opensWithHero(target) ? 0 : -headerOffset();
  return target.getBoundingClientRect().top + window.scrollY + offset;
}

/**
 * Whether the page is on `target` now: its top within 2px of where it should
 * land, or as close as the page can bring it (a target too near the end of the
 * document to reach the aim is as far as it goes with the page at the bottom).
 */
function isOnTarget(target: Element): boolean {
  const aim = opensWithHero(target) ? 0 : headerOffset();
  const top = target.getBoundingClientRect().top;
  const atBottom =
    window.scrollY >=
    document.documentElement.scrollHeight - window.innerHeight - 2;

  return Math.abs(top - aim) <= 2 || (atBottom && top > aim);
}

/** Frames a corrected landing has to hold before the correction stops. */
const HOLD_FRAMES = 6;
/** Ceiling on one correction, in frames - about two seconds. */
const HOLD_MAX_FRAMES = 120;

/**
 * Keeps the page on `target` for a moment after a scroll to it has finished,
 * correcting with instant jumps while the layout is still moving (F-020).
 *
 * The aim of a smooth anchor scroll is taken once, before the scroll starts,
 * and the page does not hold still while it runs: pinned chapters change
 * height as they pass through the viewport, and lazily laid-out blocks above
 * the target take their real height only when they are scrolled past. So the
 * scroll arrived exactly where it had been told to go and the section had
 * moved on - `#service-timings` was being reached 871px short. This measures
 * again once the scroll is done and every frame after, until the target has
 * stayed put for a few frames. Any input from the reader ends it at once.
 *
 * Returns the cancel.
 */
function holdOnTarget(target: Element): () => void {
  let frame = 0;
  let frames = 0;
  let stable = 0;
  let cancelled = false;

  const opts = { passive: true } as const;

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    cancelAnimationFrame(frame);
    window.removeEventListener("wheel", cancel);
    window.removeEventListener("touchstart", cancel);
    window.removeEventListener("keydown", cancel);
  };

  const tick = () => {
    if (cancelled || !target.isConnected) return cancel();

    if (isOnTarget(target)) {
      if (++stable >= HOLD_FRAMES) return cancel();
    } else {
      stable = 0;
      window.scrollTo({ top: landingTop(target), behavior: "instant" });
    }

    if (++frames > HOLD_MAX_FRAMES) return cancel();
    frame = requestAnimationFrame(tick);
  };

  window.addEventListener("wheel", cancel, opts);
  window.addEventListener("touchstart", cancel, opts);
  window.addEventListener("keydown", cancel, opts);
  frame = requestAnimationFrame(tick);

  return cancel;
}

/**
 * How many times a smooth scroll is re-aimed at a target that moved while it
 * ran, before the rest is left to `holdOnTarget`'s instant corrections. One
 * re-aim covers the usual case (the page grew once, above the target) with an
 * animation rather than a jump; the cap stops a page that keeps growing from
 * chaining smooth scrolls indefinitely.
 */
const SMOOTH_REAIMS = 2;

/**
 * Smooth scrolling, and the site's anchor navigation.
 *
 * Lenis drives `window.scrollY` itself, so the cinematic hero's scroll
 * listener keeps working unchanged - it still reads real scroll positions.
 *
 * Disabled entirely when the user prefers reduced motion, on the lite device
 * tier (an emulated scroll costs a main-thread frame that a weak machine needs
 * for the page itself), and on touch devices, where native momentum scrolling
 * feels better than an emulated one.
 *
 * It also owns fragment navigation, and has to: the site is one page, so the
 * menu is now a list of anchors, and a native anchor jump sets the scroll
 * offset behind Lenis's back exactly the way `window.scrollTo` would. The page
 * would land on the right section and then be dragged back to wherever Lenis
 * still believed it was on the next wheel tick. Every same-document fragment
 * link is therefore taken here and handed to `lenis.scrollTo`, with the header
 * height subtracted so a heading does not open underneath it - see
 * `opensWithHero` for the one kind of target that is scrolled flush instead.
 */
export function LenisProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  // Null whenever Lenis is not driving - before mount, and for the whole
  // session under reduced motion.
  const lenisRef = useRef<Lenis | null>(null);

  /** Cancels the landing correction of the previous anchor scroll, if any. */
  const cancelLandingRef = useRef<() => void>(() => {});

  const scrollToHash = useCallback(
    (hash: string, options?: { immediate?: boolean }) => {
      const id = decodeURIComponent(hash.replace(/^#/, ""));
      if (!id) return false;

      const target = document.getElementById(id);
      if (!target) return false;

      /*
       * A chapter that opens on a hero is scrolled flush; everything else
       * clears the bar.
       *
       * The offset exists so a heading does not land underneath the floating
       * header. A full-bleed hero is the one thing that *wants* to be
       * underneath it - it is a screen of dark photography and the bar is drawn
       * to float over exactly that. Offsetting it left the hero starting a
       * header's height down the screen, which had two costs. It looked wrong:
       * a full-screen photograph with a sliver of the previous section still
       * showing above it. And it broke the header, which decides whether to
       * open out by watching the band between the top of the viewport and its
       * own underside - the hero landed a pixel or two below that band, so the
       * bar stayed a compact pill over a screen filled with photography, and
       * which side of the boundary it fell on varied with rounding. That is the
       * "sometimes" in the bug: the same click behaved differently at different
       * widths.
       */
      const offset = opensWithHero(target) ? 0 : -headerOffset();
      const lenis = lenisRef.current;

      /*
       * A number, not the element. Given an element, Lenis subtracts the
       * target's own `scroll-margin-top` - and `globals.css` gives every
       * `main [id]` one the height of the header - on top of the offset worked
       * out above. Every anchor was offset twice: hero chapters landed ~100px
       * down instead of flush (the very sliver, and the compact bar over a
       * photograph, described above), and content anchors stopped a
       * header-height further down than intended.
       */
      const top = target.getBoundingClientRect().top + window.scrollY + offset;

      /*
       * Instant jumps go to the window directly, never through Lenis.
       *
       * Two ways the old route lost them. Before Lenis exists - the first
       * frames of a page opened at `/#events` - this fell through to a
       * `behavior: "auto"` scroll, and `auto` defers to the stylesheet's
       * `scroll-behavior: smooth` (only Lenis's own class turns that off), so
       * an "instant" jump became a slow animation the settle loop kept
       * restarting. And once Lenis existed, its `scrollTo` returns early for a
       * target equal to the one it already holds, even when the page is
       * somewhere else entirely - so every re-aim after that was dropped. The
       * page stuck thousands of pixels short. Lenis follows native scrolling
       * by itself, so a plain instant jump keeps it in step.
       */
      // A new anchor scroll supersedes whatever the last one was correcting.
      cancelLandingRef.current();

      if (options?.immediate || !lenis) {
        window.scrollTo({ top, behavior: "instant" });

        /*
         * `immediate` is the arrival settle loop below, which does its own
         * re-measuring every frame. Anything else - a menu tap on a touch
         * device, where Lenis is off - lands once and is then held on the
         * target while the page settles around it (F-020).
         */
        if (!options?.immediate) {
          cancelLandingRef.current = holdOnTarget(target);
        }
        return true;
      }

      /*
       * Re-measure before aiming, and this is not defensive - it is the whole
       * reason cross-page anchors were broken.
       *
       * Lenis caches the document's scroll limit and only recomputes it on its
       * own resize observation. Arriving here from an archive page means
       * coming from a ~3,400px document to a ~65,000px one in a client-side
       * navigation, and Lenis is still holding the old limit at the moment
       * this runs. `scrollTo` clamps to that limit, so a request for y=44,549
       * silently became y≈2,379 - the old page's maximum scroll - and the
       * reader landed inside the cinematic hero wondering why the anchor had
       * been ignored. Nothing errored; the number was simply cut down.
       *
       * `resize()` is cheap and idempotent, and it is the one call that makes
       * the target reachable.
       */
      lenis.resize();

      /*
       * And measure again when it arrives (F-020). The target can move while
       * the animation runs, so on completion this checks the page really is on
       * it: if not, re-aim smoothly from where it is (a short second leg
       * rather than a jump), and once that budget is spent, or the landing is
       * right, hand over to `holdOnTarget` for the final few pixels and for
       * any growth that is still to come.
       */
      let reaims = 0;
      let superseded = false;
      cancelLandingRef.current = () => {
        superseded = true;
      };

      const aim = (to: number) => {
        lenis.scrollTo(to, {
          onComplete: () => {
            if (superseded || !target.isConnected) return;

            if (!isOnTarget(target) && reaims < SMOOTH_REAIMS) {
              reaims += 1;
              lenis.resize();
              aim(landingTop(target));
              return;
            }

            cancelLandingRef.current = holdOnTarget(target);
          },
        });
      };

      aim(top);

      return true;
    },
    [],
  );

  /*
   * Arriving on a route.
   *
   * With a fragment - from an archive page, from a bookmark, from a redirected
   * old path like `/about` - the page has to open at that section rather than
   * at the top.
   *
   * The hard part is not finding the target, it is that **the target moves
   * after it is found**. This document is ~65,000px tall and almost all of it
   * is above the fold: the cinematic hero alone reserves eight viewports, and
   * every chapter opens on a full-bleed hero whose images settle over the first
   * second. The previous version scrolled on the first frame the element
   * existed and stopped there, which meant a click on "Back to Gallery" landed
   * at y≈2,400 while `#gallery` was still 42,000px further down - measurably,
   * not theoretically. It looked like the anchor was being ignored; it was
   * being honoured against a page that had not finished growing.
   *
   * So this does not aim once. It re-aims every frame the target's *absolute*
   * offset changes, and stops only once that offset has held still for a few
   * consecutive frames - the layout having settled, rather than a timer having
   * expired. Absolute offset (`rect.top + scrollY`) is the right thing to watch
   * because scrolling changes `rect.top` but not the sum, so the loop measures
   * the page moving rather than its own effect on it.
   *
   * It also yields immediately to the reader. If a wheel, a touch or an arrow
   * key arrives mid-settle, the person has decided where they want to be and
   * this stops competing with them.
   */
  useEffect(() => {
    /*
     * A reload starts at the top, even with a fragment in the address.
     *
     * Choosing a chapter from the menu writes its fragment into the address
     * (`pushState` below), so after any menu click a reload read as "take me
     * to #events" - and the site opened mid-page, with the cinematic opening
     * skipped, every time the reader refreshed. A reload means "start again".
     * The fragment is dropped from the address too, so the next reload does
     * not repeat it. Only the document's first arrival is a reload: later
     * client-side arrivals (from an archive page to `/#gallery`) keep their
     * fragment and land on it as before.
     */
    if (isFirstArrival) {
      isFirstArrival = false;
      const entry = performance.getEntriesByType("navigation")[0] as
        | PerformanceNavigationTiming
        | undefined;

      if (entry?.type === "reload" && window.location.hash) {
        window.history.replaceState(
          window.history.state,
          "",
          window.location.pathname + window.location.search,
        );
      }
      arrivedByHistory = entry?.type === "back_forward";
    }

    /*
     * Back or Forward to a page the reader had scrolled: put them back where
     * they were - ahead of any fragment, which only says where they *first*
     * went on this page, not where they had got to.
     *
     * Held rather than set once, for the reason the fragment arrival below is:
     * the page is still growing for the first second or so (hero images,
     * pinned chapters), and an offset set before it is long enough is clamped
     * short. So it is re-applied every frame until the page is long enough and
     * the offset has held for a few frames - or the reader takes over.
     */
    const byHistory = arrivedByHistory || performance.now() - poppedAt < 2000;
    arrivedByHistory = false;
    poppedAt = -Infinity;
    const restoreTo = byHistory ? rememberedScroll() : null;

    if (restoreTo !== null) {
      let frame = 0;
      let frames = 0;
      let held = 0;
      let cancelled = false;

      const stop = () => {
        cancelled = true;
        cancelAnimationFrame(frame);
      };

      const hold = () => {
        if (cancelled) return;
        const reachable =
          document.documentElement.scrollHeight - window.innerHeight >= restoreTo - 2;

        if (Math.abs(window.scrollY - restoreTo) > 2) {
          held = 0;
          window.scrollTo({ top: restoreTo, behavior: "instant" });
        } else if (reachable && ++held >= 10) {
          lenisRef.current?.resize();
          return;
        }

        // About ten seconds, so a slow phone's page still finishes growing.
        if (++frames > 600) return;
        frame = requestAnimationFrame(hold);
      };

      hold();

      const opts = { passive: true } as const;
      window.addEventListener("wheel", stop, opts);
      window.addEventListener("touchstart", stop, opts);
      window.addEventListener("keydown", stop, opts);

      return () => {
        stop();
        window.removeEventListener("wheel", stop);
        window.removeEventListener("touchstart", stop);
        window.removeEventListener("keydown", stop);
      };
    }

    const hash = window.location.hash;

    if (!hash) {
      /*
       * The window itself, not only Lenis. On the first visit this effect
       * runs before the one below has created Lenis, so `lenisRef` is still
       * empty and the old Lenis-only call did nothing - the page opened
       * wherever the browser had restored it to. "instant", because "auto"
       * would defer to the stylesheet's `scroll-behavior: smooth` and animate
       * the reader up through the whole page. The splash covers the jump.
       */
      window.scrollTo({ top: 0, behavior: "instant" });
      lenisRef.current?.scrollTo(0, { immediate: true });
      return;
    }

    /** Frames the target must hold still before the layout counts as settled. */
    const SETTLED_FRAMES = 8;
    /**
     * Ceiling on the whole exercise, in frames - roughly ten seconds, so a slow
     * phone still has its page finish growing inside it. Any input from the
     * reader ends it sooner (see below).
     */
    const MAX_FRAMES = 600;

    const id = decodeURIComponent(hash.replace(/^#/, ""));

    let frame = 0;
    let frames = 0;
    let stable = 0;
    let lastTop: number | null = null;
    let cancelled = false;

    const stop = () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };

    /** How long after arrival a change in the page's size still re-aims. */
    const REAIM_WINDOW_MS = 10_000;

    const settle = () => {
      if (cancelled) return;

      const target = document.getElementById(id);

      if (target) {
        const rect = target.getBoundingClientRect();
        const top = Math.round(rect.top + window.scrollY);

        /*
         * Settled means the target has stopped moving *and the page is
         * actually on it* - judged by where the target sits in the viewport,
         * not only by whether it has moved. An aim can land short when the
         * page is not yet long enough to scroll that far (the browser clamps
         * it), and growth *below* the target never moves it.
         */
        const aim = opensWithHero(target) ? 0 : headerOffset();
        // A target too near the end of the page to reach the aim is as far as
        // it will ever go once the page is scrolled to the bottom.
        const atBottom =
          window.scrollY >=
          document.documentElement.scrollHeight - window.innerHeight - 2;
        const arrived =
          Math.abs(rect.top - aim) <= 2 || (atBottom && rect.top > aim);

        if (lastTop === null || Math.abs(top - lastTop) > 1 || !arrived) {
          lastTop = top;
          stable = 0;
          scrollToHash(hash, { immediate: true });
        } else if (++stable >= SETTLED_FRAMES) {
          running = false;
          return;
        }
      }

      if (++frames > MAX_FRAMES) {
        running = false;
        return;
      }
      frame = requestAnimationFrame(settle);
    };

    /*
     * And it wakes again if the page grows after it has settled.
     *
     * Settling is judged over a few frames, and a page can stay still that
     * long and then change: the committee carousel used to take its height
     * ~600ms after load, pushing every chapter below it ~4,600px down, so
     * `/#events` aimed, settled, and was then left 4,569px short of a section
     * that had moved away. Any change in the page's size within the window
     * re-aims - until the reader takes over, or the window closes.
     */
    let running = true;
    const deadline = performance.now() + REAIM_WINDOW_MS;
    const reaim = () => {
      if (cancelled || running || performance.now() > deadline) return;
      running = true;
      stable = 0;
      frames = 0;
      frame = requestAnimationFrame(settle);
    };
    const growth = new ResizeObserver(reaim);
    growth.observe(document.body);

    settle();

    // Any deliberate scroll input ends the settle - the reader wins.
    const opts = { passive: true } as const;
    window.addEventListener("wheel", stop, opts);
    window.addEventListener("touchstart", stop, opts);
    window.addEventListener("keydown", stop, opts);

    return () => {
      stop();
      growth.disconnect();
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
  }, [pathname, scrollToHash]);

  /*
   * Same-document fragment links, taken before the router sees them.
   *
   * Capture phase and `preventDefault`: Next's `Link` bails out of its own
   * handler when the event is already defaulted, so one listener covers the
   * menu, the footer, the cards' "view all" links and any bare anchor alike -
   * none of them needs to know Lenis exists.
   *
   * The address bar is updated with `pushState` rather than by letting the
   * browser navigate, so Back returns to the previous section and the URL is
   * still something a reader can copy.
   */
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const target = event.target as Element | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;

      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;

      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (!url.hash) return;

      // A fragment on *another* page is a real navigation; the effect above
      // catches it on arrival instead.
      if (url.pathname !== window.location.pathname) return;
      if (url.search !== window.location.search) return;

      if (!scrollToHash(url.hash)) return;

      event.preventDefault();

      if (url.hash !== window.location.hash) {
        window.history.pushState(null, "", url.hash);
      }
    };

    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [scrollToHash]);

  // A landing correction must not outlive the provider.
  useEffect(() => () => cancelLandingRef.current(), []);

  /*
   * Writing the position down as the reader leaves.
   *
   * On the click that leaves the page (capture phase, before the router has
   * changed anything - by the time a new route renders, the old offset is
   * gone), and when the tab is hidden or closed. Back / Forward is noted here
   * too, so the arrival effect above knows to restore.
   */
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      rememberScroll();
      // A back link reads the record below itself, after this listener has
      // run (capture phase), and may turn into a history Back - leave both.
      if (anchor.hasAttribute("data-back-link")) return;
      // A click is a new navigation, never a Back - forget a recent pop.
      poppedAt = -Infinity;
      // Which page this was, for `BackLink` on the page being opened.
      try {
        sessionStorage.setItem(PREVIOUS_PAGE, window.location.pathname);
      } catch {
        /* ignore */
      }
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") rememberScroll();
    };
    const onPop = () => {
      poppedAt = performance.now();
    };

    document.addEventListener("click", onClick, true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", rememberScroll);
    window.addEventListener("popstate", onPop);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", rememberScroll);
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  /* Back and forward between sections, which move the fragment without a
     click and so never reach the handler above. */
  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash) scrollToHash(window.location.hash);
    };

    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [scrollToHash]);

  useEffect(() => {
    /*
     * Native scrolling whenever Lenis would cost more than it gives: the
     * device setting, the site's Simple mode, the lite device tier (Lenis
     * re-sets the scroll position on every frame - the largest single
     * main-thread cost of a scroll in the full tier's profile), and any
     * touch-first device. On a phone or tablet Lenis never smoothed anything -
     * touch scrolling stays native (`syncTouch: false`) - yet its frame loop
     * ran sixty times a second for as long as the page was open, which is
     * battery spent on nothing.
     *
     * Where it does run, its frame loop sleeps whenever nothing is scrolling
     * and wakes on the next wheel, key, pointer or scroll event (or a
     * `scrollTo` from this provider), so an idle page costs nothing.
     *
     * Started and stopped again whenever the hardware profiler changes the
     * tier mid-visit (`TIER_EVENT`), in either direction.
     */
    let lenis: Lenis | null = null;
    let frame = 0;
    let stillFrames = 0;

    const touchFirst = () =>
      window.matchMedia("(hover: none) and (pointer: coarse)").matches;

    const raf = (time: number) => {
      frame = 0;
      if (!lenis) return;
      lenis.raf(time);
      // Half a second without movement: sleep until something wakes it.
      stillFrames = lenis.isScrolling ? 0 : stillFrames + 1;
      if (stillFrames < 30) frame = requestAnimationFrame(raf);
    };

    const wake = () => {
      stillFrames = 0;
      if (lenis && !frame) frame = requestAnimationFrame(raf);
    };

    const WAKE_EVENTS = ["wheel", "keydown", "pointerdown", "scroll"] as const;

    const start = () => {
      if (lenis || isMotionReduced() || isLiteMode() || touchFirst()) return;
      const instance = new Lenis({
        duration: 1.05,
        easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        smoothWheel: true,
        // Native scrolling on touch; emulated momentum feels wrong on mobile.
        syncTouch: false,
      });
      // A programmatic scroll has to wake the loop too, or it would wait
      // for the reader's next input to start moving.
      const scrollTo = instance.scrollTo.bind(instance);
      instance.scrollTo = (...args: Parameters<Lenis["scrollTo"]>) => {
        wake();
        return scrollTo(...args);
      };
      lenis = instance;
      lenisRef.current = instance;
      for (const type of WAKE_EVENTS) {
        window.addEventListener(type, wake, { passive: true, capture: true });
      }
      wake();
    };

    const stop = () => {
      if (!lenis) return;
      cancelAnimationFrame(frame);
      frame = 0;
      for (const type of WAKE_EVENTS) {
        window.removeEventListener(type, wake, { capture: true });
      }
      lenis.destroy();
      if (lenisRef.current === lenis) lenisRef.current = null;
      lenis = null;
    };

    const onTierChange = () => (isLiteMode() ? stop() : start());

    start();
    window.addEventListener(TIER_EVENT, onTierChange);

    return () => {
      window.removeEventListener(TIER_EVENT, onTierChange);
      stop();
    };
  }, []);

  const scrollToTop = useCallback(() => {
    const lenis = lenisRef.current;

    if (lenis) {
      lenis.scrollTo(0);
      return;
    }

    // No Lenis means the reader asked for reduced motion, so an instant jump
    // is the correct behaviour rather than a fallback.
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  const value = useMemo<LenisContextValue>(
    () => ({ scrollToTop, scrollToHash }),
    [scrollToTop, scrollToHash],
  );

  return (
    <LenisContext.Provider value={value}>{children}</LenisContext.Provider>
  );
}

export function useLenis(): LenisContextValue {
  const context = useContext(LenisContext);

  if (!context) {
    throw new Error("useLenis must be used within a LenisProvider");
  }

  return context;
}
