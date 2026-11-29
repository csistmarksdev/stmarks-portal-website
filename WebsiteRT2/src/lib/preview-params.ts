/**
 * The preview switches - one list, usable together, kept for the tab.
 *
 * Season (`liturgical-season.tsx`, `SEASON_BOOTSTRAP` in the locale layout):
 *
 *   ?season=advent | christmas | ash-wednesday | lent | holy-week
 *          | good-friday | easter | csi-day | ordinary
 *   ?snow  ?snow=1  ?snow=0            snowfall on / off, in any season
 *
 * Device tier - HPOE, the Hardware Profiler (`lib/device-tier.ts`,
 * `MOTION_BOOTSTRAP` in `lib/motion-preference.ts`):
 *
 *   ?forceTier=high | mid              full site
 *   ?forceTier=low                     lite
 *   ?forceTier=very-low                Simple mode
 *   ?perf=full | lite | simple         the same, in this site's own names
 *   ?disableDowngrade=true             keep the detected tier; watchdog off
 *   ?watchdog=on                       let the watchdog act on the dev server
 *                                      (it only logs there by default)
 *
 * Any of them combine in one address, e.g.
 *
 *   /?season=christmas&snow&forceTier=low
 *   /ta/?season=good-friday&forceTier=very-low
 *
 * **Kept for the tab.** Each switch used to live only as long as the address
 * carrying it: moving to another page dropped it, so checking Christmas on
 * the lite tier across the site meant retyping both on every page. Now the
 * first address that carries a switch stores it in `sessionStorage`, and every
 * later page load in that tab puts it back on the address before anything
 * reads it - so the season, snow and tier scripts see it exactly as if it had
 * been typed. It ends with the tab (never in `localStorage`), so nothing can
 * leave the site quietly snowing in June for a reader who never asked; and
 * `?preview=reset` clears every switch at once - and with them the device
 * tier this browser has stored (HPOE's GPU verdict and any watchdog
 * demotion), so the next load is judged afresh. Giving a switch a new value
 * replaces the stored one.
 *
 * Runs first in the before-paint script, ahead of the season and motion
 * bootstraps that read these parameters.
 */

export const PREVIEW_STORAGE_KEY = "site-preview";

export const PREVIEW_PARAMS = [
  "season",
  "snow",
  "forceTier",
  "perf",
  "disableDowngrade",
  "watchdog",
] as const;

export const PREVIEW_BOOTSTRAP = `(function(){try{var K=${JSON.stringify(
  PREVIEW_STORAGE_KEY,
)},N=${JSON.stringify(
  PREVIEW_PARAMS,
)},u=new URL(location.href),q=u.searchParams,s={},i,n;try{s=JSON.parse(sessionStorage.getItem(K)||"{}")||{}}catch(e){}if(q.get("preview")==="reset"){try{sessionStorage.removeItem(K);sessionStorage.removeItem("site-perf");localStorage.removeItem("site-gpu");localStorage.removeItem("site-perf")}catch(e){}q.delete("preview");for(i=0;i<N.length;i++)q.delete(N[i]);history.replaceState(history.state,"",u.href);return}var seen=false,add=false;for(i=0;i<N.length;i++){n=N[i];if(q.has(n)){s[n]=q.get(n);seen=true}}if(seen){try{sessionStorage.setItem(K,JSON.stringify(s))}catch(e){}}for(i=0;i<N.length;i++){n=N[i];if(typeof s[n]==="string"&&!q.has(n)){q.set(n,s[n]);add=true}}if(add)history.replaceState(history.state,"",u.href)}catch(e){}})()`;
