/**
 * HPOE - the Hardware Profiler, as used on the Delphin Associates site - on
 * this site's three device tiers (see `TIERS` in `motion-preference`).
 *
 * HPOE has four tiers; this site has three, so they fold together:
 *
 *   HPOE high, mid  ->  full    the cinematic site as designed
 *   HPOE low        ->  lite    animated, without the per-frame costs
 *   HPOE very-low   ->  simple  Simple mode by default
 *
 * The parts, in HPOE's order:
 *
 * 1. **Classification on mount.** The WebGL renderer string, core count,
 *    memory, maximum texture size, WebGL2 support and whether this is a
 *    phone or tablet go through `classifyHardware` (`lib/hpoe-classifier`,
 *    ported apart from its Mali and Samsung matchers) - a per-vendor matrix that parses model numbers
 *    numerically, so future GPUs classify without a code change.
 * 2. **Hard limits.** Under 3 GB of memory or under 3 cores is very-low
 *    whatever the GPU; 3 GB or less caps a high verdict at mid. (HPOE's
 *    other overrides - reduced motion to low, phones capped at mid - change
 *    nothing here: this site already serves reduced motion its still version,
 *    and high and mid are both "full".)
 * 3. **The watchdog.** A once-a-second frame counter that learns the
 *    display's real rate in the first six seconds (120 Hz panels, and the
 *    30 fps cap of battery saver), then demotes one tier after five sustained
 *    seconds under 40 fps (22 fps under battery saver). Good seconds heal at
 *    twice the rate bad ones accrue, so a single decode spike never costs a
 *    tier.
 *
 * Where this site differs from HPOE, and why:
 *
 * - **The GPU verdict is remembered.** Much of this site's motion is set up
 *   once per page (the smooth scroller, the frame sequences, the pinned
 *   scenes), so HPOE's GPU verdict is stored for 30 days and the before-paint
 *   bootstrap applies it on the next load, before anything is drawn. It is
 *   re-checked on every load: a stale verdict (an older classifier, a driver
 *   update) is corrected upward as well as down (`raiseTo`).
 * - **Corrections to the matrix**: Intel and AMD integrated graphics on a
 *   modern platform are read up (see `profileHardware`); Mali and Exynos
 *   Xclipse parts are read by shader-core count and generation, which puts
 *   the budget ones on lite (see `matchMali`, `matchSamsung`).
 * - **The watchdog starts after the splash screen**, not at mount: the
 *   opening is the heaviest moment of any visit and says nothing about how
 *   the device scrolls. Its demotions last for the tab (`sessionStorage`),
 *   as HPOE's last for the page load - unless the same device is demoted on
 *   two separate visits, which holds it on lite for a week (`recordStrike`).
 * - **The watchdog only watches on the dev server**: development React runs
 *   several times slower than production and was demoting capable laptops.
 *   `?watchdog=on` makes it act there.
 * - **Live demotion goes as far as lite.** Lite is applied at once - its CSS,
 *   the scroll scenes' still versions and native scrolling all switch over
 *   (`TIER_EVENT`). Simple mode is a different page, so a demotion to it lands
 *   on the next load rather than under the reader's thumb.
 *
 * Testing overrides, as on HPOE: `?forceTier=high|mid|low|very-low` (or this
 * site's `?perf=full|lite|simple`) pins the tier for one load and switches
 * the watchdog off; `?disableDowngrade=true` keeps the detected tier but
 * switches the watchdog off.
 */

import {
  classifyHardware,
  type HPOETier,
  type HardwareSpecs,
} from "@/lib/hpoe-classifier";
import {
  GPU_STORAGE_KEY,
  HELD_STORAGE_KEY,
  HELD_TTL,
  PERF_STORAGE_KEY,
  TIER_EVENT,
  TIERS,
  type Tier,
} from "@/lib/motion-preference";

const FULL = 0;
const LITE = 1;
const SIMPLE = 2;

const LOG = "[Hardware Profiler]";

/** HPOE's four tiers onto this site's three. */
export function hpoeToSiteTier(tier: HPOETier): Tier {
  switch (tier) {
    case "high":
    case "mid":
      return "full";
    case "low":
      return "lite";
    case "very-low":
      return "simple";
  }
}

function tierIndex(tier: string | undefined): number {
  const index = TIERS.indexOf(tier as Tier);
  return index < 0 ? FULL : index;
}

function writeStamped(key: string, tier: number, store: "local" | "session" = "local"): void {
  try {
    (store === "local" ? localStorage : sessionStorage).setItem(key, `${tier}|${Date.now()}`);
  } catch {
    // Storage blocked: the verdict still applies to this page view.
  }
}

function readStamped(key: string, ttl: number, store: "local" | "session" = "local"): number | null {
  try {
    const [tier, at] = ((store === "local" ? localStorage : sessionStorage).getItem(key) ?? "").split("|");
    if (tier === undefined || at === undefined) return null;
    if (Date.now() - Number(at) >= ttl) return null;
    const value = Number(tier);
    return Number.isInteger(value) && value >= FULL && value <= SIMPLE ? value : null;
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* 1-2. Classification and hard limits                                        */
/* -------------------------------------------------------------------------- */

export interface HardwareProfile {
  hpoeTier: HPOETier;
  tier: Tier;
  renderer: string;
  specs: HardwareSpecs;
}

/** HPOE's mount-time detection, unchanged apart from the tier it returns. */
export function profileHardware(): HardwareProfile {
  const coreCount = navigator.hardwareConcurrency || 4;
  const memory =
    (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 4;

  let renderer = "Unknown GPU";
  let maxTextureSize = 0;
  let webgl2 = false;

  // iPadOS 13+ masquerades as desktop Safari ("Macintosh") but is still a
  // passively-cooled tablet - multi-touch on a Mac UA gives it away.
  const isIPadOS =
    navigator.maxTouchPoints > 1 && /macintosh/i.test(navigator.userAgent);
  const isMobileDevice =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent,
    ) || isIPadOS;

  let gl: WebGLRenderingContext | null = null;
  try {
    gl = document.createElement("canvas").getContext("webgl");
    if (gl) {
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      const unmasked = info
        ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) ?? "")
        : "";
      const standard = String(gl.getParameter(gl.RENDERER) ?? "");
      // Both, as HPOE does: one browser masks one, another the other.
      renderer = `${unmasked} ${standard}`.trim() || "Unknown GPU";
      maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
    }
  } catch {
    // No WebGL: the classifier's capability fallback decides.
  } finally {
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }

  try {
    const gl2 = document.createElement("canvas").getContext("webgl2");
    webgl2 = !!gl2;
    gl2?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webgl2 = false;
  }

  const { specs, tier: classified } = classifyHardware({
    renderer,
    coreCount,
    memory,
    maxTextureSize,
    webgl2,
    isMobileDevice,
  });

  let hpoeTier: HPOETier = classified;

  /*
   * This site's one correction to the matrix. HPOE puts every Intel UHD/HD and
   * every pre-RDNA AMD APU in "low", because on Delphin those chips have to
   * carry stacked liquid-glass refraction. Here nothing that heavy exists, and
   * a modern laptop on UHD 620/630/770 or Vega 8/10/11 runs the full site
   * well - while being demoted cost those readers the site for nothing.
   * Firefox makes it worse: it reports a generic Intel name for every Intel
   * GPU, Iris Xe included. So an Intel or AMD "low" on a clearly modern
   * platform - 8+ cores, WebGL2, 16K textures - is read as mid. A genuinely
   * old machine (HD 4000 on a dual-core, say) fails those signals and stays
   * low, and the watchdog still catches any machine that cannot keep up.
   */
  const modernPlatform = webgl2 && coreCount >= 8 && maxTextureSize >= 16384;
  if (
    hpoeTier === "low" &&
    modernPlatform &&
    (specs.vendor === "Intel" || specs.vendor === "AMD")
  ) {
    hpoeTier = "mid";
  }

  // HPOE's hard limits.
  if (memory < 3 || coreCount < 3) hpoeTier = "very-low";
  else if (memory <= 3 && hpoeTier === "high") hpoeTier = "mid";

  return { hpoeTier, tier: hpoeToSiteTier(hpoeTier), renderer, specs };
}

/* -------------------------------------------------------------------------- */
/* Applying a verdict                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Lowers this page to `tier` if that is lower than where it is: lite at once,
 * simple from the next load (see the module note). Never raises it - a
 * reader's page does not get heavier mid-visit.
 */
function lowerTo(tier: number, reason: string): void {
  const root = document.documentElement;
  if (tier <= tierIndex(root.dataset.tier)) return;

  root.dataset.tier = TIERS[tier];
  console.info(`${LOG} ${reason} Tier lowered to: ${TIERS[tier]}.`);

  // Simple mode already removes everything lite would.
  if (root.dataset.motion !== "off" && tier >= LITE) {
    root.dataset.perf = "lite";
    window.dispatchEvent(new Event(TIER_EVENT));
  }
}

/**
 * Puts this page back on `tier` when the only thing that lowered it before
 * paint was a stale GPU verdict from an earlier visit - one written by an
 * older classifier, or before a driver update. Never overrides the hard
 * limits, a watchdog demotion in this tab, or Simple mode.
 */
function raiseTo(tier: number, staticTier: number): void {
  const root = document.documentElement;
  const current = tierIndex(root.dataset.tier);
  const demoted = readStamped(PERF_STORAGE_KEY, 864e5, "session") ?? FULL;
  const held = Math.min(LITE, readStamped(HELD_STORAGE_KEY, HELD_TTL) ?? FULL);
  const floor = Math.max(tier, staticTier, demoted, held);
  if (floor >= current || root.dataset.motion === "off") return;

  root.dataset.tier = TIERS[floor];
  if (floor === FULL) delete root.dataset.perf;
  console.info(`${LOG} Stored verdict was out of date. Tier raised to: ${TIERS[floor]}.`);
  window.dispatchEvent(new Event(TIER_EVENT));
}

/** The before-paint hard limits, as `STATIC_TIER_TEST` judges them. */
function staticTier(): number {
  const n = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  const memory = n.deviceMemory;
  const cores = n.hardwareConcurrency || 4;
  if (
    n.connection?.saveData === true ||
    /(^|-)2g$/.test(n.connection?.effectiveType ?? "") ||
    (typeof memory === "number" && memory < 3) ||
    cores < 3
  ) {
    return SIMPLE;
  }
  return FULL;
}

/**
 * Counts this visit as a strike against the device, once per tab; on the
 * second strike within `STRIKE_WINDOW`, holds it on lite for `HELD_TTL`.
 *
 * HPOE's demotion lasts the page load, and this site's the tab - right for a
 * capable machine that was busy once, wrong for a phone the matrix overrates:
 * it opened on the full site every visit and stuttered for five seconds of
 * scrolling before being let off. Two separate visits that both ended in a
 * demotion are no longer a busy moment; they are the device.
 */
const STRIKES_KEY = "site-perf-strikes";
const STRUCK_THIS_TAB = "site-perf-struck";
const STRIKE_WINDOW = 14 * 24 * 60 * 60 * 1000;

function recordStrike(): void {
  try {
    if (sessionStorage.getItem(STRUCK_THIS_TAB)) return;
    sessionStorage.setItem(STRUCK_THIS_TAB, "1");

    const [count, since] = (localStorage.getItem(STRIKES_KEY) ?? "").split("|").map(Number);
    const fresh = Number.isFinite(since) && Date.now() - since < STRIKE_WINDOW;
    const strikes = (fresh && Number.isFinite(count) ? count : 0) + 1;
    localStorage.setItem(STRIKES_KEY, `${strikes}|${fresh ? since : Date.now()}`);

    if (strikes >= 2) {
      writeStamped(HELD_STORAGE_KEY, LITE);
      localStorage.removeItem(STRIKES_KEY);
      console.info(`${LOG} Demoted on two visits: lite is now remembered for 7 days.`);
    }
  } catch {
    // Storage blocked: the demotion still holds for this tab.
  }
}

/* -------------------------------------------------------------------------- */
/* 3. The watchdog                                                            */
/* -------------------------------------------------------------------------- */

/** HPOE's settle window: hydration, image decode, entrance choreography. */
const GRACE_PERIOD_MS = 6000;
/** Five sustained bad seconds before demoting. */
const REQUIRED_DROP_TICKS = 5;

/**
 * HPOE's live V-sync degradation monitor, unchanged in its thresholds. Calls
 * `demote` with the next tier down after five sustained slow seconds, and
 * stops once there is nowhere lower to go.
 */
/** The watchdog sleeps this long after the reader's last input. */
const IDLE_AFTER_MS = 1500;
const ACTIVITY_EVENTS = ["scroll", "wheel", "touchmove", "pointermove", "keydown"] as const;

function watchFrameRate(demote: (from: number) => number): () => void {
  let frameCount = 0;
  let lastTime = performance.now();
  /*
   * Measured time, not wall time: the watchdog only counts frames while the
   * reader is doing something (`IDLE_AFTER_MS`), so its settle window and its
   * five bad seconds are seconds of use. HPOE counts every frame of the
   * visit; on a phone left open on a page that is sixty wake-ups a second
   * spent measuring a page nobody is looking at - and an idle page's frame
   * rate says nothing about how the device scrolls.
   */
  let measuredMs = 0;
  let lastInput = -Infinity;
  let raf = 0;
  let sustainedDropTicks = 0;

  const baseline: number[] = [];
  let baselineFps = 60;
  let baselineLocked = false;
  let batterySaverTicks = 0;

  let previousFrameTime = lastTime;
  let maxFrameDelta = 0;

  // A tab switch pauses rAF and produces a huge phantom frame on return -
  // never count that second as evidence against the hardware.
  let skipUntil = 0;
  const onVisibility = () => {
    if (document.hidden) return;
    skipUntil = performance.now() + 1500;
    sustainedDropTicks = 0;
    frameCount = 0;
    lastTime = performance.now();
    previousFrameTime = lastTime;
    maxFrameDelta = 0;
  };
  document.addEventListener("visibilitychange", onVisibility);

  const onActivity = () => {
    lastInput = performance.now();
    if (raf) return;
    // Waking: a fresh second, so the idle gap is never counted as a frame.
    frameCount = 0;
    lastTime = lastInput;
    previousFrameTime = lastInput;
    maxFrameDelta = 0;
    raf = requestAnimationFrame(measure);
  };
  for (const type of ACTIVITY_EVENTS) {
    window.addEventListener(type, onActivity, { passive: true, capture: true });
  }

  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    document.removeEventListener("visibilitychange", onVisibility);
    for (const type of ACTIVITY_EVENTS) {
      window.removeEventListener(type, onActivity, { capture: true });
    }
  };

  const measure = (now: number) => {
    if (now - lastInput > IDLE_AFTER_MS) {
      // Nothing happening: sleep until the next input.
      raf = 0;
      return;
    }
    if (document.hidden || now < skipUntil) {
      frameCount = 0;
      lastTime = now;
      previousFrameTime = now;
      maxFrameDelta = 0;
      raf = requestAnimationFrame(measure);
      return;
    }

    frameCount++;
    maxFrameDelta = Math.max(maxFrameDelta, now - previousFrameTime);
    previousFrameTime = now;

    if (now - lastTime >= 1000) {
      const fps = frameCount;
      measuredMs += now - lastTime;
      const elapsed = measuredMs;

      if (elapsed <= GRACE_PERIOD_MS) {
        if (elapsed > 1000 && fps > 0) baseline.push(fps);
      } else {
        // Lock in the display's real rate once the grace period is over.
        if (baseline.length && !baselineLocked) {
          const avg = baseline.reduce((a, b) => a + b, 0) / baseline.length;
          if (avg > 65) baselineFps = Math.round(avg);
          else if (avg >= 28 && avg <= 34 && maxFrameDelta < 45) baselineFps = 30;
          else baselineFps = 60;
          baselineLocked = true;
        }

        // Battery saver switched on or off mid-visit.
        if (baselineFps >= 60 && fps >= 28 && fps <= 33 && maxFrameDelta < 45) {
          if (++batterySaverTicks >= 2) {
            baselineFps = 30;
            sustainedDropTicks = 0;
          }
        } else if (baselineFps === 30 && fps >= 45) {
          baselineFps = fps > 65 ? Math.round(fps) : 60;
          sustainedDropTicks = 0;
          batterySaverTicks = 0;
        } else if (baselineFps >= 60) {
          batterySaverTicks = Math.max(0, batterySaverTicks - 1);
        }

        const floor = baselineFps === 30 ? 22 : 40;

        if (fps < floor) sustainedDropTicks++;
        else sustainedDropTicks = Math.max(0, sustainedDropTicks - 2);

        if (sustainedDropTicks >= REQUIRED_DROP_TICKS) {
          sustainedDropTicks = 0;
          const reached = demote(fps);
          if (reached >= SIMPLE) {
            stop();
            return;
          }
        }
      }

      frameCount = 0;
      lastTime = now;
      maxFrameDelta = 0;
    }

    raf = requestAnimationFrame(measure);
  };

  return stop;
}

/* -------------------------------------------------------------------------- */
/* Entry point                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Runs `run` once the splash screen has gone. The opening is the heaviest
 * moment of any visit - the montage, the first hero frames, hydration - and
 * says nothing about how the device scrolls the page, so the watchdog's own
 * settle window starts after it rather than at mount.
 *
 * "Gone" is the splash's own element leaving the page (it renders nothing once
 * its phase is "gone"), checked twice a second. Not `data-splash-alive`, which
 * stays on `<html>` for the whole visit. Capped at 15 seconds, so nothing about
 * the splash can ever keep the watchdog from starting.
 */
const SPLASH_WAIT_MAX_MS = 15000;

function afterSplash(run: () => void): () => void {
  const started = performance.now();
  let timer = 0;
  const check = () => {
    if (
      !document.querySelector(".splash-shell") ||
      performance.now() - started > SPLASH_WAIT_MAX_MS
    ) {
      run();
      return;
    }
    timer = window.setTimeout(check, 500);
  };
  check();
  return () => window.clearTimeout(timer);
}

/**
 * Runs HPOE on this page: classifies the hardware now, and watches the frame
 * rate for the rest of the visit. Returns a cleanup.
 */
export function startDeviceTierProbe(): () => void {
  const root = document.documentElement;
  const params = new URLSearchParams(window.location.search);
  const forced = "tierForced" in root.dataset;
  const downgradeDisabled =
    forced || params.get("disableDowngrade") === "true";

  /*
   * The dev server runs development React, which renders several times
   * slower than the site the congregation gets. A watchdog acting on those
   * frames demoted perfectly capable laptops during every local session. In
   * development it watches and logs what it would do; `?watchdog=on` lets it
   * act, for testing the demotion itself.
   */
  const observeOnly =
    process.env.NODE_ENV !== "production" && params.get("watchdog") !== "on";

  // Watchdog verdicts used to be kept for a week in localStorage; they are
  // per-tab now (see `PERF_STORAGE_KEY`). Clear any left behind.
  try {
    localStorage.removeItem(PERF_STORAGE_KEY);
  } catch {
    // Storage blocked: nothing was stored either.
  }

  if (forced) {
    console.info(`${LOG} Tier forcefully overridden to: ${root.dataset.tier} (watchdog downgrade disabled).`);
    return () => {};
  }

  let profile: HardwareProfile | null = null;
  try {
    profile = profileHardware();
  } catch (error) {
    console.warn(`${LOG} Performance Profiler encountered an error:`, error);
  }

  if (profile) {
    const gpu = tierIndex(profile.tier);
    writeStamped(GPU_STORAGE_KEY, gpu);
    console.info(
      `${LOG} ${profile.specs.vendor} ${profile.specs.architecture} (${profile.specs.formFactor}, ${profile.specs.cpuClass} CPU) -> HPOE ${profile.hpoeTier} -> site tier ${profile.tier}.`,
    );
    lowerTo(gpu, `Hardware classified as HPOE ${profile.hpoeTier}.`);
    raiseTo(gpu, staticTier());
  }

  // Nothing moves in Simple mode, so there is nothing to watch.
  if (downgradeDisabled || root.dataset.motion === "off") {
    if (downgradeDisabled) console.info(`${LOG} Watchdog downgrade disabled via ?disableDowngrade=true.`);
    return () => {};
  }

  let stopFrames: () => void = () => {};
  const stopWaiting = afterSplash(() => {
    stopFrames = watchFrameRate((fps) => {
      const reason = `Thermal throttling / resource limit detected (${fps} FPS for ${REQUIRED_DROP_TICKS} seconds).`;
      const next = Math.min(SIMPLE, tierIndex(root.dataset.tier) + 1);

      if (observeOnly) {
        console.info(`${LOG} ${reason} Would lower the tier to: ${TIERS[next]} (development: watching only - add ?watchdog=on to act).`);
        return FULL;
      }

      // Remembered for this tab, which is where simple takes effect.
      writeStamped(PERF_STORAGE_KEY, next, "session");
      recordStrike();
      lowerTo(next, reason);
      if (next === SIMPLE) {
        console.warn(`${LOG} Simple mode will be on from the next page.`);
      }
      return next;
    });
  });

  return () => {
    stopWaiting();
    stopFrames();
  };
}
