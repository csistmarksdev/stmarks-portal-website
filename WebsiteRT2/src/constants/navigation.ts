import type { FellowshipSlug } from "@/types/content";

import { ROUTES, sectionHref } from "./site";

/**
 * Navigation model shared by the desktop menu, mobile drawer and footer.
 *
 * `labelKey` is a path into the `nav` namespace of the message files - never
 * a display string, so the menu translates automatically.
 */
export interface NavChild {
  labelKey: string;
  href: string;
  /**
   * A display string that wins over `labelKey` when present.
   *
   * The one exception to the "never a display string" rule above, and it earns
   * it: fellowship names are *content*. The church renames a fellowship in the
   * Portal and the cards follow immediately, because they render the record;
   * the menu did not, because it rendered a message key. The two had already
   * drifted apart in production - the API called the choir "பாடகர் குழு" while
   * the menu still said "கீர்த்தனைக் குழு", and the youth fellowship had been
   * renamed to "வாலிபர் ஐக்கியம்" with the menu none the wiser.
   *
   * `labelKey` stays as the fallback rather than being replaced. With no API
   * configured, or with one that cannot be reached, the menu still has to say
   * something in the reader's language, and a translated approximation beats an
   * empty item or a raw slug.
   */
  label?: string;
}

/**
 * A fellowship as the menu needs it: which page it is, and what the church
 * currently calls it. `name` is already localized - the menu is a client
 * component and cannot reach for the record itself.
 */
export interface FellowshipNavEntry {
  slug: FellowshipSlug;
  name?: string;
}

export interface NavItem {
  labelKey: string;
  href: string;
  children?: NavChild[];
}

/**
 * Every fellowship, in the order the church lists them, against its label key.
 *
 * Typed as a `Record` over the slug union rather than written out as a menu:
 * adding a fellowship to `FellowshipSlug` now fails the build here until it is
 * given a label, and a slug that no longer exists fails too. The menu below is
 * generated from this, so it cannot drift from the content model the way a
 * hand-maintained list of eight `<li>`s could.
 */
const FELLOWSHIP_LABEL_KEYS: Record<FellowshipSlug, string> = {
  "youth-fellowship": "fellowshipItems.youth",
  "young-couple-fellowship": "fellowshipItems.youngCouple",
  "sunday-school": "fellowshipItems.sundaySchool",
  choir: "fellowshipItems.choir",
  "womens-fellowship": "fellowshipItems.women",
  "mens-fellowship": "fellowshipItems.men",
  "prayer-fellowship": "fellowshipItems.prayer",
  "other-fellowships": "fellowshipItems.other",
};

/**
 * Menu order is the declaration order above - one literal is the single source
 * of both the set and its sequence, so there is no second array to fall out of
 * step with it.
 */
export const FELLOWSHIP_SLUGS = Object.keys(
  FELLOWSHIP_LABEL_KEYS,
) as FellowshipSlug[];

/**
 * The fellowships submenu, optionally narrowed to the slugs that actually
 * exist. Passing the live set keeps the menu from advertising a page the site
 * never built; passing nothing lists them all.
 */
export function fellowshipNavChildren(
  available?: readonly FellowshipNavEntry[],
): NavChild[] {
  const names = new Map(available?.map((f) => [f.slug, f.name]));

  const slugs = available?.length
    ? FELLOWSHIP_SLUGS.filter((slug) => names.has(slug))
    : FELLOWSHIP_SLUGS;

  return slugs.map((slug) => ({
    labelKey: FELLOWSHIP_LABEL_KEYS[slug],
    label: names.get(slug),
    href: ROUTES.fellowship(slug),
  }));
}

/** The home page's service-timings block, reached from two places in the menu. */
const SERVICE_TIMES_HREF = sectionHref("service-timings");

export const MAIN_NAV: NavItem[] = [
  // No "Home" item - the wordmark links home, so it would be redundant.
  //
  // Every href below `contact` is an in-page anchor: the sections these once
  // pointed at are now chapters of `/`. The submenu entries reach the blocks
  // *inside* a chapter, which kept their own ids through the merge - so the
  // menu is as deep as it ever was, it simply scrolls instead of navigating.
  {
    labelKey: "about",
    href: ROUTES.about,
    children: [
      { labelKey: "aboutItems.history", href: sectionHref("history") },
      {
        labelKey: "aboutItems.visionMission",
        href: sectionHref("vision-mission"),
      },
      { labelKey: "aboutItems.diocese", href: sectionHref("diocese") },
      {
        labelKey: "aboutItems.serviceTimings",
        href: SERVICE_TIMES_HREF,
      },
      // Contact used to be repeated here as well as at the top level. It is a
      // page of its own and the top-level item already reaches it, so the
      // duplicate went (F-019).
      //
      // Downloads lives here rather than on the bar: its categories are empty
      // today (F-060), and nine top-level items did not fit the bar in Tamil.
      { labelKey: "downloads", href: ROUTES.downloads },
    ],
  },
  // The question most visitors arrive with - "when is the service?" - one tap
  // from the bar rather than two levels down under About (F-019). The same
  // anchor the About submenu uses, so there is one target to keep correct.
  { labelKey: "serviceTimes", href: SERVICE_TIMES_HREF },
  {
    labelKey: "leadership",
    href: ROUTES.leadership,
    children: [
      {
        labelKey: "leadershipItems.currentPastors",
        href: sectionHref("current-pastors"),
      },
      {
        labelKey: "leadershipItems.assistantPastors",
        href: sectionHref("assistant-pastors"),
      },
      {
        labelKey: "leadershipItems.committee",
        href: sectionHref("committee"),
      },
      {
        labelKey: "leadershipItems.presbyters",
        href: sectionHref("presbyters"),
      },
    ],
  },
  {
    labelKey: "fellowships",
    href: ROUTES.fellowships,
    children: fellowshipNavChildren(),
  },
  {
    labelKey: "events",
    href: ROUTES.events,
    children: [
      { labelKey: "eventsItems.upcoming", href: sectionHref("upcoming") },
      { labelKey: "eventsItems.past", href: sectionHref("past") },
      { labelKey: "eventsItems.blog", href: ROUTES.blog },
      // Notices sit with the events they mostly announce - one item fewer on
      // a bar that overflowed in Tamil.
      { labelKey: "announcements", href: ROUTES.announcements },
    ],
  },
  // Sermons sit under Gallery rather than on the bar: an eighth top-level
  // item does not fit the bar in Tamil at the `nav` breakpoint.
  {
    labelKey: "gallery",
    href: ROUTES.gallery,
    children: [
      { labelKey: "galleryItems.albums", href: ROUTES.gallery },
      { labelKey: "sermons", href: ROUTES.sermons },
    ],
  },
  { labelKey: "contact", href: ROUTES.contact },
];

/** A trimmed set for the footer's quick-links column. */
export const FOOTER_QUICK_LINKS: NavChild[] = [
  { labelKey: "about", href: ROUTES.about },
  { labelKey: "leadership", href: ROUTES.leadership },
  { labelKey: "fellowships", href: ROUTES.fellowships },
  { labelKey: "events", href: ROUTES.events },
  { labelKey: "gallery", href: ROUTES.gallery },
  { labelKey: "sermons", href: ROUTES.sermons },
  { labelKey: "announcements", href: ROUTES.announcements },
  { labelKey: "downloads", href: ROUTES.downloads },
  { labelKey: "contact", href: ROUTES.contact },
];
