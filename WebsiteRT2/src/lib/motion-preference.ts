/**
 * Whether the site should move - one answer for every animation on it.
 *
 * Two things can ask for a still site. The reader's device can
 * (`prefers-reduced-motion`), and the reader can, from the site itself:
 * "Simple mode" is for a phone that finds the cinematic sections heavy, and it
 * turns the site into the same plain, still version the device setting gets -
 * one version to maintain, not two.
 *
 * The site switch is kept in `localStorage` and mirrored onto
 * `<html data-motion="off">` before the first paint (see
 * `MOTION_BOOTSTRAP`), which is what the stylesheet keys on; script asks
 * `isMotionReduced()`, which reads both.
 *
 * The stored value has three states:
 *
 *   "off"    the reader chose Simple mode
 *   "on"     the reader chose the animated site
 *   (none)   no choice yet - the device decides: a very low-end device opens
 *            in Simple mode, anything else animated (see `TIERS`)
 *
 * "on" has to be stored rather than the key removed, or a reader on a low-end
 * phone who switched the animations back on would be put back into Simple mode
 * on the very next page.
 */

export const MOTION_STORAGE_KEY = "site-motion";

/**
 * How much motion the device can carry: one of three tiers, from HPOE - the
 * Hardware Profiler, as on the Delphin Associates site (see
 * `lib/device-tier.ts` for the profiler itself). HPOE's four tiers fold into
 * three here:
 *
 *   0  "full"    HPOE high + mid: the cinematic site as designed
 *   1  "lite"    HPOE low: still animated, but without what costs a weak GPU
 *                or CPU every frame - smooth scrolling, frosted-glass blurs,
 *                the decorative loops, retina-density hero frames
 *                (`<html data-perf="lite">`)
 *   2  "simple"  HPOE very-low: Simple mode by default
 *                (`<html data-motion="off">`)
 *
 * Decided before the first paint from three things, the worst of which wins:
 *
 * - HPOE's hard limits, which need no GPU (`STATIC_TIER_TEST`);
 * - the GPU verdict HPOE stored on an earlier visit (`site-gpu`, 30 days);
 * - a demotion the watchdog has made on two separate visits (`site-perf-held`,
 *   lite for 7 days - see `HELD_STORAGE_KEY`);
 * - a watchdog demotion earlier in this tab (`site-perf`, `sessionStorage`).
 *   Only the tab, as on HPOE, where a demotion lasts one page load: a machine
 *   that was busy for a few seconds once is not a slow machine, and keeping
 *   that verdict for a week served capable laptops the lite site for nothing.
 *
 * On a first visit only the hard limits are known before paint; HPOE then
 * classifies the GPU as the page mounts and lowers the tier at once if it
 * should be lower. Only a default: the reader's own Simple mode choice always
 * wins over "simple".
 *
 * `?forceTier=high|mid|low|very-low` (HPOE's) or `?perf=full|lite|simple`
 * pins the tier for one load, for testing on a real device.
 */
export const TIERS = ["full", "lite", "simple"] as const;
export type Tier = (typeof TIERS)[number];

/** `<tier index>|<time measured>`: the watchdog's verdict, in `sessionStorage`. */
export const PERF_STORAGE_KEY = "site-perf";

/**
 * `<tier index>|<time held from>`: a device the watchdog has had to demote on
 * two separate visits (`lib/device-tier`) opens on lite for `HELD_TTL`, rather
 * than stuttering through five seconds of the full site again every visit
 * first. Never more than lite: Simple mode is the reader's to choose.
 */
export const HELD_STORAGE_KEY = "site-perf-held";
export const HELD_TTL = 7 * 24 * 60 * 60 * 1000;

/** `<tier index>|<time measured>`: HPOE's GPU verdict (`lib/device-tier`). */
export const GPU_STORAGE_KEY = "site-gpu";
export const GPU_VERDICT_TTL = 30 * 24 * 60 * 60 * 1000;

/** Fired on `window` when the tier is lowered mid-visit (`lib/device-tier`). */
export const TIER_EVENT = "site-tier-change";

/**
 * The before-paint tier, as a JavaScript expression returning 0 or 2.
 *
 * HPOE's hard limit: under 3 GB of memory or under 3 processor cores is
 * very-low - Simple mode - whatever the GPU. Two network signals join it, as
 * this site always had them: **Data Saver / Lite mode** (`saveData`, the
 * reader has told the browser to spend less) and **a 2G connection** (3G is
 * left out on purpose - Chrome measures it from the connection of the moment,
 * and busy Indian networks report it on good phones).
 *
 * Chrome reports memory as a rounded bucket (0.25 ... 8); Safari and Firefox
 * omit it, so there only the core count speaks.
 */
const STATIC_TIER_TEST =
  '(function(){try{var n=navigator,c=n.connection||{},d=n.deviceMemory,k=n.hardwareConcurrency||4;if(c.saveData===true||/(^|-)2g$/.test(c.effectiveType||"")||(typeof d==="number"&&d<3)||k<3)return 2;return 0}catch(e){return 0}})()';

/** Reads a `<tier>|<time>` verdict inside the bootstrap; 0 when absent or stale. */
const STORED_TIER = (store: "localStorage" | "sessionStorage", key: string, ttl: number) =>
  `(function(){try{var v=(${store}.getItem(${JSON.stringify(key)})||"").split("|");return v.length===2&&Date.now()-Number(v[1])<${ttl}?Number(v[0])||0:0}catch(e){return 0}})()`;

/** `?forceTier=` (HPOE's names) or `?perf=` (this site's), as a tier index or -1. */
const FORCED_TIER =
  '(function(){var q=location.search,h=/[?&]forceTier=(high|mid|low|very-low)(&|$)/.exec(q),p=/[?&]perf=(full|lite|simple)(&|$)/.exec(q);if(h)return{high:0,mid:0,low:1,"very-low":2}[h[1]];if(p)return["full","lite","simple"].indexOf(p[1]);return -1})()';

/**
 * Set for exactly one load: the reload `setSimpleMode` causes. The reader has
 * already seen the opening once this visit and only asked to change how the
 * site moves, so that reload goes straight to the page - in either direction.
 *
 * Its value is `<mode>|<message>`: the mode being switched to, which picks the
 * icon (the switch's own bolt or sparkle), and the "Switching to ..." message,
 * already in the reader's language, which the new page shows from its first paint (see
 * `MOTION_BOOTSTRAP` and `.motion-switching` in `globals.css`) until it is
 * ready - so the change reads as one continuous step rather than a page going
 * blank and coming back different.
 */
const SWITCH_KEY = "site-motion-switch";

const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Runs before the first paint, from the root layout, so nothing - not the
 * splash, not the first frame of the cinematic hero - is drawn in motion for a
 * reader who has turned it off. Wrapped in `try` because storage can throw
 * (private browsing on older Safari, blocked site data).
 */
export const MOTION_BOOTSTRAP = `try{var r=document.documentElement,s=null,t=Math.max(${STATIC_TIER_TEST},${STORED_TIER(
  "localStorage",
  GPU_STORAGE_KEY,
  GPU_VERDICT_TTL,
)},${STORED_TIER("sessionStorage", PERF_STORAGE_KEY, 864e5)},Math.min(1,${STORED_TIER(
  "localStorage",
  HELD_STORAGE_KEY,
  HELD_TTL,
)})),f=${FORCED_TIER};try{s=localStorage.getItem(${JSON.stringify(
  MOTION_STORAGE_KEY,
)})}catch(e){}if(f>=0){t=f;s=null;r.dataset.tierForced=""}r.dataset.tier=${JSON.stringify(
  TIERS,
)}[t];if(s==="off"||(s!=="on"&&t===2))r.dataset.motion="off";else if(t>0)r.dataset.perf="lite"}catch(e){}try{var m=sessionStorage.getItem(${JSON.stringify(
  SWITCH_KEY,
)});if(m){sessionStorage.removeItem(${JSON.stringify(
  SWITCH_KEY,
)});var r=document.documentElement,i=m.indexOf("|");r.dataset.skipSplash="";r.dataset.switchingTo=m.slice(0,i);r.dataset.switching=m.slice(i+1)}}catch(e){}`;

/**
 * Whether this load should open without the splash: Simple mode, or the
 * reload that switching modes causes (see `SWITCH_KEY`).
 */
export function skipsSplash(): boolean {
  return (
    isSimpleMode() ||
    (typeof document !== "undefined" &&
      "skipSplash" in document.documentElement.dataset)
  );
}

/** True when the site switch is set to Simple mode. */
export function isSimpleMode(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.dataset.motion === "off"
  );
}

/**
 * True on the lite tier: animated, but without smooth scrolling, frosted
 * blurs, decorative loops or retina-density hero frames. Never true together
 * with Simple mode, which already goes further.
 */
export function isLiteMode(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.dataset.perf === "lite"
  );
}

/** True when anything - the device or the site switch - asks for no motion. */
export function isMotionReduced(): boolean {
  if (typeof window === "undefined") return false;
  return isSimpleMode() || window.matchMedia(REDUCE_QUERY).matches;
}

/**
 * Turns Simple mode on or off, and reloads - showing `message` ("Switching to
 * Simple mode...") from the tap until the reloaded page is ready.
 *
 * A reload rather than a live switch, deliberately. The two versions of the
 * site are not the same height - the cinematic sections pin for many screens
 * of scroll, their still versions are a screen each - so switching live
 * strands the reader at a meaningless offset, while half the page's motion
 * (the smooth scroller, the frame sequences, the splash) is set up once per
 * load and would need tearing down by hand. A reload gets every part of the
 * site to the same answer at once, and it is a choice made rarely.
 */
export function setSimpleMode(on: boolean, message: string): void {
  try {
    // "on" is stored, not removed: with no choice stored, a low-end device
    // would open in Simple mode again on the next page. Choosing the animated
    // site on such a device gives the lite tier, not the full one.
    localStorage.setItem(MOTION_STORAGE_KEY, on ? "off" : "on");
  } catch {
    // Storage blocked: the choice still applies to this page view.
  }

  // The message goes up now, over this page, and stays through the reload.
  const to = on ? "simple" : "animated";
  document.documentElement.dataset.switchingTo = to;
  document.documentElement.dataset.switching = message;

  // The reload opens straight onto the page, without the splash, still
  // showing the message until the new page is ready.
  try {
    sessionStorage.setItem(SWITCH_KEY, `${to}|${message}`);
  } catch {
    // Storage blocked: the splash plays once more, nothing worse.
  }

  window.location.reload();
}

/** For `useSyncExternalStore`: the device setting can change while open. */
export function subscribeMotion(onChange: () => void): () => void {
  const media = window.matchMedia(REDUCE_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
