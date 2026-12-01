"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useMediaQuery } from "@/hooks/use-media-query";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { TIER_EVENT, isLiteMode, isMotionReduced } from "@/lib/motion-preference";

type Drawable = HTMLImageElement | ImageBitmap;

export type DrawFrame = (
  ctx: CanvasRenderingContext2D,
  source: Drawable,
  canvasWidth: number,
  canvasHeight: number,
) => void;

export interface FrameSet {
  /** URL for a 1-indexed frame. */
  src: (index: number) => string;
  /** Ceiling on the canvas's device pixel ratio for this set. */
  maxDpr: number;
  /**
   * Frames kept decoded ahead of the reader, in the direction of travel. More
   * rides out a faster swipe; each costs width x height x 4 bytes of memory,
   * so a set of small frames can afford a longer reach than a set of large.
   */
  decodeAhead: number;
}

/**
 * Closes evicted bitmaps when the main thread is idle rather than inside the
 * scroll frame that evicted them. Profiled, `ImageBitmap.close()` was the
 * largest single cost of scrolling the hero on every tier - ~450 ms in ten
 * seconds of scrolling - because it releases GPU memory synchronously, and it
 * was landing in exactly the frames the reader was watching.
 */
const retiring: ImageBitmap[] = [];
let retireScheduled = false;

/**
 * A few at a time, inside whatever idle time the frame has left. Closing the
 * whole queue at once when the idle callback timed out - which on a busy
 * device it always does mid-scroll - just moved the cost into one bigger
 * stall.
 */
function flushRetiring(deadline?: IdleDeadline): void {
  retireScheduled = false;
  let closed = 0;
  while (retiring.length) {
    const roomy = deadline ? deadline.timeRemaining() > 1 : false;
    if (!roomy && closed >= 2) break;
    retiring.shift()?.close();
    closed++;
  }
  if (retiring.length) scheduleRetire();
}

function scheduleRetire(): void {
  if (retireScheduled) return;
  retireScheduled = true;
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(flushRetiring, { timeout: 250 });
  } else {
    setTimeout(() => flushRetiring(), 100);
  }
}

function retire(bitmap: ImageBitmap): void {
  retiring.push(bitmap);
  scheduleRetire();
}

export interface UseFrameSequenceOptions {
  frameCount: number;
  /** The full-size set, for desktops and landscape screens. */
  desktop: FrameSet;
  /** The reduced set, used while `mobileQuery` matches. */
  mobile: FrameSet;
  mobileQuery: string;
  draw: DrawFrame;
  /** 1-indexed frame shown, alone, under reduced motion. */
  stillFrame: number;
  /** False holds off every request until the section is near. */
  enabled?: boolean;
  stillPriority?: "high" | "low";
}

/** How many frames must arrive before the canvas is shown. */
const INITIAL_FRAMES = 12;

/**
 * Frames kept decoded in the direction of travel, and behind it.
 *
 * This window is what keeps scrubbing smooth, and *how* it is filled matters
 * more than its size.
 *
 * Drawing an `<img>` to a canvas decodes the JPEG synchronously on the main
 * thread whenever the browser has not kept its pixels - and across 300 frames
 * a phone keeps very few - so nearly every frame change on a scroll paid for a
 * full decode inside that scroll's own animation frame. The obvious fix,
 * `createImageBitmap(img)`, is no fix at all: profiled, Chromium decodes an
 * `<img>` source *synchronously* too, and it was 60% of the hero's main-thread
 * time on its own.
 *
 * What is genuinely decoded off the main thread is a **Blob**. So frames are
 * fetched as compressed blobs (a few tens of KB each - cheap to hold all of
 * them) and only the ones near the reader are turned into bitmaps, on the
 * browser's decode threads. Drawing a bitmap is a plain copy. Bitmaps that fall
 * out of the window are closed, so memory stays flat whatever the length.
 */
const DECODE_BEHIND = 6;

/**
 * The lite tier's share of a set's `decodeAhead`.
 *
 * Lite already fetches every second frame, so the same window in frame
 * numbers holds half the bitmaps; this narrows it further. Each mobile hero
 * frame is ~2.4 MB decoded and each desktop one ~8 MB, so on full the two
 * sequences together keep well over 100 MB of bitmaps resident - more than a
 * 4 GB phone can give one tab without the browser starting to evict tiles and
 * throttle, which is exactly the slowdown lite exists to avoid.
 */
const LITE_DECODE_SHARE = 0.6;

const decodeAheadFor = (set: FrameSet) =>
  isLiteMode()
    ? Math.max(4, Math.ceil(set.decodeAhead * LITE_DECODE_SHARE))
    : set.decodeAhead;

/**
 * How far off-screen the sequence may be before its decoded frames are let go.
 * One screen either side: far enough that coming back finds them decoded again
 * before the canvas is in view.
 */
const RESIDENT_MARGIN = "100% 0px 100% 0px";

/** Frame downloads in flight at once. */
const FETCH_CONCURRENCY = 6;

/**
 * Coarse-to-fine loading: every `KEYFRAME_STRIDE`th frame across the whole
 * sequence is fetched first, immediately, and only then the frames between.
 *
 * Measured on a 390px phone at 9 Mbps, frame-order loading had 24 of 300
 * frames by the time a reader could scroll; the frame the scroll position
 * needed was missing at 42 of 50 checkpoints and the canvas jumped by up to
 * 41 frames. With keyframes first, a fast early scroll always has a frame
 * within a few of the one it wants: the sequence plays at a lower frame rate
 * while the rest arrive, instead of freezing and then skipping.
 */
const KEYFRAME_STRIDE = 6;

/** Tries per frame before it is given up on. */
const FETCH_ATTEMPTS = 3;

const wait = (ms: number) =>
  new Promise<void>((resolve) => window.setTimeout(resolve, ms));

const supportsBitmaps = () => typeof createImageBitmap === "function";

/**
 * Plays a scroll-scrubbed image sequence into a canvas.
 *
 * The caller owns progress: it measures its own section and calls `setFrame`
 * with a 0-based index. Everything about getting that frame onto the canvas
 * without stalling - which set of files, fetching, decoding ahead, canvas
 * sizing - lives here.
 */
export function useFrameSequence({
  frameCount,
  desktop,
  mobile,
  mobileQuery,
  draw,
  stillFrame,
  enabled = true,
  stillPriority = "high",
}: UseFrameSequenceOptions) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);

  /** Compressed frames, by 0-based index. Replaced wholesale per load. */
  const blobsRef = useRef<(Blob | undefined)[]>([]);
  /** `<img>` fallback for browsers without `createImageBitmap`. */
  const imagesRef = useRef<(HTMLImageElement | undefined)[]>([]);
  const bitmapsRef = useRef(new Map<number, ImageBitmap>());
  const pendingRef = useRef(new Set<number>());
  /** Bumped per load, so late decodes from an abandoned set are dropped. */
  const generationRef = useRef(0);

  const frameIndexRef = useRef(0);
  const directionRef = useRef<1 | -1>(1);
  /** `decodeAhead` of the set being played. */
  const aheadRef = useRef(desktop.decodeAhead);
  /** Wakes the download queue when the reader moves; set while fetching. */
  const pumpRef = useRef<(() => void) | null>(null);
  /**
   * Whether the opening has been let through once. Only the first load holds
   * the queue to the opening frames until idle; a reload of the set (a phone
   * turned on its side mid-sequence) must fetch around the reader at once.
   */
  const openedOnceRef = useRef(false);
  /**
   * Whether the canvas is within `RESIDENT_MARGIN` of the screen. Off it, no
   * frame is decoded and none is kept: a reader past the hero used to carry its
   * whole decode window - tens of megabytes of bitmaps, on the GPU - for the
   * rest of the visit, and the welcome sequence's on top of it.
   */
  const residentRef = useRef(true);
  const [isReady, setIsReady] = useState(false);

  const reducedMotion = useReducedMotion();
  const isMobile = useMediaQuery(mobileQuery);
  const set = isMobile ? mobile : desktop;

  const getContext = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    // `alpha: false`: every frame covers the canvas edge to edge, and an
    // opaque canvas skips blending against what is behind it.
    ctxRef.current ??= canvas.getContext("2d", { alpha: false });
    return ctxRef.current;
  }, []);

  /**
   * The best thing to draw for `index`: its bitmap, else the nearest decoded
   * neighbour - a frame early is invisible, a stalled frame is not. Never an
   * undecoded image, which would decode on this thread right now.
   */
  const sourceFor = useCallback((index: number): Drawable | null => {
    const bitmaps = bitmapsRef.current;
    const exact = bitmaps.get(index);
    if (exact) return exact;

    const reach = Math.max(aheadRef.current, DECODE_BEHIND);
    for (let d = 1; d <= reach; d++) {
      const near = bitmaps.get(index - d) ?? bitmaps.get(index + d);
      if (near) return near;
    }

    const image = imagesRef.current[index];
    return image?.complete && image.naturalWidth > 0 ? image : null;
  }, []);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = getContext();
    const source = sourceFor(frameIndexRef.current);
    if (!canvas || !ctx || !source) return;

    draw(ctx, source, canvas.width, canvas.height);
  }, [draw, getContext, sourceFor]);

  /*
   * Whether a decoded frame is worth keeping: within `decodeAhead` on *either*
   * side. Decoding is still directional (see `decodeAround`), but keeping is
   * not - it used to be, and a thumb scroll wobbles back and forth constantly,
   * so every small reversal turned the frames decoded ahead into frames
   * "behind", closed them, and had to decode them all again a moment later.
   */
  const inWindow = useCallback((index: number) => {
    return Math.abs(index - frameIndexRef.current) <= aheadRef.current;
  }, []);

  /** Decodes the window around the current frame and releases the rest. */
  const decodeAround = useCallback(() => {
    if (!supportsBitmaps() || !residentRef.current) return;

    const center = frameIndexRef.current;
    const direction = directionRef.current;
    const bitmaps = bitmapsRef.current;
    const pending = pendingRef.current;
    const blobs = blobsRef.current;
    const generation = generationRef.current;

    for (const [index, bitmap] of bitmaps) {
      if (!inWindow(index)) {
        retire(bitmap);
        bitmaps.delete(index);
      }
    }


    // Nearest first, leading side first, so the next frame needed is first.
    const order: number[] = [center];
    for (let d = 1; d <= aheadRef.current; d++) {
      order.push(center + d * direction);
      if (d <= DECODE_BEHIND) order.push(center - d * direction);
    }

    for (const index of order) {
      const blob = blobs[index];
      if (!blob || bitmaps.has(index) || pending.has(index)) continue;

      pending.add(index);
      createImageBitmap(blob)
        .then((bitmap) => {
          // A newer load owns `pending` now; this decode belongs to nothing.
          if (generation !== generationRef.current) {
            retire(bitmap);
            return;
          }
          /*
           * Cleared before anything else, and that order is the fix for frames
           * vanishing after a trip back to the top. This used to return early
           * for a frame the reader had already scrolled past *without* clearing
           * its pending mark - and a frame marked pending is never decoded
           * again. A fast scroll strands dozens of them that way, so the next
           * pass down found holes all through the sequence and drew neighbours
           * instead: measured, 75% of frames failed to change on every pass
           * after the first.
           */
          pending.delete(index);
          if (!residentRef.current || !inWindow(index)) {
            retire(bitmap);
            return;
          }
          bitmaps.set(index, bitmap);
          // Repaint if this is the frame on screen, or if the frame on screen
          // is standing in with a neighbour - this one may be a closer one.
          const current = frameIndexRef.current;
          if (index === current || !bitmaps.has(current)) paint();
        })
        .catch(() => {
          if (generation === generationRef.current) pending.delete(index);
        });
    }
  }, [inWindow, paint]);

  const releaseAll = useCallback(() => {
    generationRef.current += 1;
    for (const bitmap of bitmapsRef.current.values()) bitmap.close();
    bitmapsRef.current.clear();
    pendingRef.current.clear();
  }, []);

  /** Shows a 0-based frame. Cheap to call on every scroll frame. */
  const setFrame = useCallback(
    (index: number) => {
      const previous = frameIndexRef.current;
      if (index === previous) return;
      directionRef.current = index > previous ? 1 : -1;
      frameIndexRef.current = index;
      paint();
      decodeAround();
      pumpRef.current?.();
    },
    [decodeAround, paint],
  );

  // Fetch. Re-runs when the set changes (a phone turned on its side).
  useEffect(() => {
    if (!enabled) return;

    /*
     * Read the queries directly rather than trusting this render's values.
     * During hydration the hooks above still report their server answer
     * (false), and acting on it would start a phone fetching desktop frames -
     * or a reduced-motion reader fetching all of them - for one render.
     */
    const active = window.matchMedia(mobileQuery).matches ? mobile : desktop;
    const { src } = active;
    const fallbackSrc = desktop.src;
    aheadRef.current = decodeAheadFor(active);
    const onlyStill = isMotionReduced();

    /*
     * Lite tier: every second frame. Half the download, half the decoding
     * and half the frames held in memory - on a phone on mobile data that is
     * ~5 MB of the hero's ~11 MB never fetched - while `sourceFor` already
     * draws the nearest frame it has, so a frame not fetched shows its
     * neighbour for one scroll step. Motion stays continuous; it is simply
     * 15 steps a second's worth of scroll instead of 30. (Decoding frames at a
     * smaller size was tried instead and made lite *slower* - resized bitmaps
     * are not kept on the GPU.)
     */
    const lite = isLiteMode();
    const loads = (i: number) => !lite || i % 2 === 0 || i === frameCount - 1;
    let expectedInitial = 0;
    for (let i = 0; i < Math.min(INITIAL_FRAMES, frameCount); i++) {
      if (loads(i)) expectedInitial++;
    }

    releaseAll();
    const blobs: (Blob | undefined)[] = new Array(frameCount);
    const images: (HTMLImageElement | undefined)[] = new Array(frameCount);
    blobsRef.current = blobs;
    imagesRef.current = images;
    const controller = new AbortController();
    let initialLoaded = 0;
    let cancelled = false;

    /*
     * Counts a frame of the opening as *settled* - arrived, or given up on.
     *
     * The canvas used to wait for all of the opening frames to arrive, so a
     * single one failing (a dropped request on a phone, a missing file) left
     * the hero invisible for good. Now a frame that has exhausted its retries
     * counts too: the hero shows with whatever it has.
     */
    const settled = (index: number) => {
      if (cancelled) return;
      // Under reduced motion the still is the only frame, so it alone reveals.
      if (onlyStill || index < INITIAL_FRAMES) {
        initialLoaded++;
        if (initialLoaded === (onlyStill ? 1 : expectedInitial)) {
          setIsReady(true);
        }
      }
    };

    const arrived = (index: number) => {
      if (cancelled) return;
      settled(index);
      if (inWindow(index)) decodeAround();
      if (index === frameIndexRef.current) paint();
    };

    const loadFrame = (i: number, high: boolean): Promise<void> | void => {
      const priority = high ? "high" : "low";
      const index = i - 1;
      const url = src(i);

      if (!supportsBitmaps()) {
        const img = new Image();
        img.decoding = "async";
        img.setAttribute("fetchpriority", priority);
        img.onload = () => arrived(index);
        img.onerror = () => settled(index);
        img.src = url;
        images[index] = img;
        return;
      }

      // `priority` is Fetch Priority; TypeScript's DOM types lag behind it.
      const init: RequestInit & { priority: string } = {
        signal: controller.signal,
        priority,
      };

      /*
       * Each frame gets a few attempts, and the phone-sized set falls back to
       * the full-size file of the same frame. A failure used to be final: the
       * frame was struck off the download queue and became a permanent hole
       * the hero stepped around - and if the phone-sized files were missing
       * altogether (not deployed), every frame on every phone failed.
       */
      const attempt = (tries: number, from: string): Promise<void> =>
        fetch(from, init)
          .then((response) => {
            if (!response.ok) throw new Error(String(response.status));
            return response.blob();
          })
          .then((blob) => {
            if (cancelled) return;
            blobs[index] = blob;
            arrived(index);
          })
          .catch(() => {
            if (cancelled || controller.signal.aborted) return;
            if (tries < FETCH_ATTEMPTS) {
              // On the last try, the full-size file of the same frame.
              const next = tries === FETCH_ATTEMPTS - 1 ? fallbackSrc(i) : from;
              return wait(400 * tries).then(() => attempt(tries + 1, next));
            }
            settled(index);
          });

      return attempt(1, url);
    };

    // Under reduced motion the sequence never scrubs: one still, nothing else.
    if (onlyStill) {
      frameIndexRef.current = stillFrame - 1;
      loadFrame(stillFrame, stillPriority === "high");

      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    /*
     * Downloads, nearest the reader first.
     *
     * Requesting all of them at once in frame order meant a reader who
     * scrolled before the tail had arrived ran into frames that did not exist
     * yet - the hero froze on the last one it had and then jumped, which read
     * as frames being skipped. Instead a few are in flight at a time, and each
     * free slot goes to whichever missing frame is closest ahead of where the
     * reader is *now*, so the frames about to be needed are always the next
     * ones to arrive. Until the browser is first idle only the opening frames
     * are fetched, so the rest never compete with the page's own loading.
     */
    if (!supportsBitmaps()) {
      for (let i = 1; i <= frameCount; i++) {
        if (loads(i - 1)) loadFrame(i, i <= INITIAL_FRAMES);
      }
      return () => {
        cancelled = true;
      };
    }

    const missing = new Set<number>();
    for (let i = 0; i < frameCount; i++) if (loads(i)) missing.add(i);
    let inFlight = 0;
    let opened = openedOnceRef.current;

    const isKeyframe = (i: number) =>
      i % KEYFRAME_STRIDE === 0 || i === frameCount - 1;
    let keyframesLeft = 0;
    for (let i = 0; i < frameCount; i++) if (isKeyframe(i) && loads(i)) keyframesLeft++;

    const nearestMissing = (keysOnly: boolean) => {
      const center = frameIndexRef.current;
      const direction = directionRef.current;
      const wanted = (i: number) => missing.has(i) && (!keysOnly || isKeyframe(i));
      for (let d = 0; d < frameCount; d++) {
        const ahead = center + d * direction;
        if (wanted(ahead)) return ahead;
        const behind = center - d * direction;
        if (wanted(behind)) return behind;
      }
      return -1;
    };

    const pump = () => {
      while (!cancelled && inFlight < FETCH_CONCURRENCY && missing.size > 0) {
        // Keyframes first, and without waiting for idle; then the rest.
        const keysOnly = keyframesLeft > 0;
        const index = nearestMissing(keysOnly);
        if (index < 0) return;
        if (!keysOnly && !opened && index >= INITIAL_FRAMES) return;

        missing.delete(index);
        if (isKeyframe(index)) keyframesLeft--;
        inFlight++;
        const near = Math.abs(index - frameIndexRef.current) <= aheadRef.current;
        Promise.resolve(loadFrame(index + 1, near)).finally(() => {
          inFlight--;
          pump();
        });
      }
    };

    pumpRef.current = pump;
    pump();

    const openRest = () => {
      opened = true;
      openedOnceRef.current = true;
      pump();
    };

    const idleHandle =
      typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(openRest, { timeout: 1500 })
        : window.setTimeout(openRest, 300);

    return () => {
      cancelled = true;
      pumpRef.current = null;
      controller.abort();
      if (typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleHandle as number);
      } else {
        window.clearTimeout(idleHandle as number);
      }
    };
  }, [
    enabled,
    // Not read inside, but each is a reason to start over.
    set,
    reducedMotion,
    mobile,
    desktop,
    mobileQuery,
    frameCount,
    stillFrame,
    stillPriority,
    paint,
    decodeAround,
    inWindow,
    releaseAll,
  ]);

  useEffect(() => releaseAll, [releaseAll]);

  /*
   * Lets the decoded frames go once the canvas is well off-screen, and decodes
   * around the current frame again on the way back. The compressed blobs stay -
   * they are a few tens of KB each - so returning costs decodes, not downloads.
   * Not a `releaseAll`: that also abandons the load's in-flight decodes, which
   * belong to the fetch effect.
   */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof IntersectionObserver !== "function") return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        residentRef.current = entry.isIntersecting;
        if (entry.isIntersecting) {
          decodeAround();
          paint();
          return;
        }
        for (const bitmap of bitmapsRef.current.values()) retire(bitmap);
        bitmapsRef.current.clear();
      },
      { rootMargin: RESIDENT_MARGIN },
    );
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [decodeAround, paint]);

  /*
   * The lite tier can arrive mid-visit (the watchdog): narrow the window then,
   * rather than only on the next load.
   */
  useEffect(() => {
    const onTierChange = () => {
      aheadRef.current = decodeAheadFor(
        window.matchMedia(mobileQuery).matches ? mobile : desktop,
      );
      decodeAround();
    };
    window.addEventListener(TIER_EVENT, onTierChange);
    return () => window.removeEventListener(TIER_EVENT, onTierChange);
  }, [decodeAround, desktop, mobile, mobileQuery]);

  /*
   * Canvas sizing, from the canvas's own rendered box rather than the window:
   * `window.innerHeight` excludes the mobile address bar while the viewport
   * units on the canvas's container do not, and measuring the window left the
   * canvas short of its box. The observer catches the address bar collapsing,
   * which a window `resize` does not always report on mobile.
   */
  useEffect(() => {
    if (!isReady) return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    const resizeCanvas = () => {
      // Lite tier: one canvas pixel per CSS pixel. Retina density is four
      // times the fill on every scroll frame, which is what a weak GPU drops.
      const dpr = Math.min(window.devicePixelRatio || 1, isLiteMode() ? 1 : set.maxDpr);
      const { width, height } = canvas.getBoundingClientRect();
      if (width === 0 || height === 0) return;

      const nextWidth = Math.round(width * dpr);
      const nextHeight = Math.round(height * dpr);

      // Assigning `width`/`height` clears the backing store even when the value
      // is unchanged, and the observer fires on sub-pixel wobble.
      if (canvas.width === nextWidth && canvas.height === nextHeight) return;

      canvas.width = nextWidth;
      canvas.height = nextHeight;

      // Resizing resets context state, so smoothing is re-applied here.
      const ctx = getContext();
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "medium";
      }

      paint();
    };

    resizeCanvas();
    paint();

    const observer = new ResizeObserver(resizeCanvas);
    observer.observe(canvas);

    return () => observer.disconnect();
  }, [isReady, set, getContext, paint]);

  return { canvasRef, isReady, reducedMotion, setFrame };
}
