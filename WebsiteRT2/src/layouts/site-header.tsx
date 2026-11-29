"use client";

import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, Menu, X } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/** `useLayoutEffect` warns when it runs on the server; this is the usual dodge. */
const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

import { useHeroScroll, usePastOpening } from "@/providers/hero-scroll-provider";

import { LanguageSwitcher } from "@/components/common/language-switcher";
import { MotionToggle } from "@/components/common/motion-toggle";
import { useActiveSection } from "@/hooks/use-active-section";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useLiteTier, useReducedMotion, useSimpleMode } from "@/hooks/use-reduced-motion";
import { Container } from "@/components/ui/container";
import {
  MAIN_NAV,
  fellowshipNavChildren,
  type FellowshipNavEntry,
  type NavItem,
} from "@/constants/navigation";
import { ROUTES, SECTION_ORDER } from "@/constants/site";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

export interface SiteHeaderProps {
  /**
   * Start transparent with light text, for pages whose first section is dark
   * full-bleed media. Defaults to the home page, whose first section is the
   * cinematic hero. Pass explicitly to override.
   */
  overHero?: boolean;
  /**
   * The fellowships that actually exist, with their current names, from the
   * Portal. Omitted, the menu lists all eight under their message-file labels.
   */
  fellowships?: readonly FellowshipNavEntry[];
}

export function SiteHeader({ overHero, fellowships }: SiteHeaderProps = {}) {
  const t = useTranslations("nav");
  const tCommon = useTranslations("common");
  const tSite = useTranslations("site");
  const pathname = usePathname();

  /*
   * The fellowships submenu is narrowed to the slugs the site actually built.
   * The list is otherwise a static eight, while the pages behind it come from
   * the Portal - so a fellowship removed there left the menu pointing at a
   * 404. Falls back to the full set when nothing is passed, which is also what
   * happens when the API is unreachable and the local data answers instead.
   */
  const nav = useMemo(
    () =>
      MAIN_NAV.map((item) =>
        item.href === ROUTES.fellowships
          ? { ...item, children: fellowshipNavChildren(fellowships) }
          : item,
      ),
    [fellowships],
  );

  /*
   * True once the header sits over page content rather than over the opening:
   * the whole cinematic hero on the home page, a short scroll everywhere else.
   * Shared with the back-to-top button so the two appear together.
   */
  const pastOpening = usePastOpening(24);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  // Set while Escape hands focus back to a dropdown's link, so that focus does
  // not reopen the menu it just closed (F-077).
  const keepDropdownClosed = useRef(false);

  /*
   * Close the menu on navigation.
   *
   * Adjusted during render rather than in an effect: React discards this pass
   * and re-runs immediately, so the menu is already closed on the first paint
   * of the new route. Doing it in an effect painted the new page with the old
   * menu still open for a frame.
   */
  const [renderedPath, setRenderedPath] = useState(pathname);
  if (renderedPath !== pathname) {
    setRenderedPath(pathname);
    setMobileOpen(false);
    setOpenDropdown(null);
  }

  // Lock body scroll while the menu is open; the panel scrolls internally.
  useEffect(() => {
    document.body.style.overflow = mobileOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileOpen]);

  /*
   * The open menu is a modal dialog (F-023).
   *
   * It covered the page visually and nothing else: Tab walked straight out of
   * it into the links of the page underneath, which a keyboard reader could
   * not see, and a screen reader read the whole page behind it as though the
   * menu were not there. Hand-rolled rather than Radix's Dialog, because the
   * panel is not a portal - it is part of the header, below the bar, and its
   * open/close is a framer `AnimatePresence` that Radix's own mount handling
   * would fight.
   *
   * While open: everything outside the panel, the backdrop and the menu button
   * is `inert` (the main content, the footer, the rest of the bar); focus moves
   * to the first item; Tab and Shift+Tab cycle through the menu button and the
   * panel; Esc closes. On close, focus goes back to the menu button. The menu
   * button stays reachable because it is where a sighted reader expects to
   * close the menu from - it is the X.
   */
  const toggleRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!mobileOpen) return;

    const dialog = dialogRef.current;
    const toggle = toggleRef.current;
    if (!dialog) return;

    const restoreInert = makeOutsideInert(
      [dialog, toggle, backdropRef.current].filter(
        (el): el is NonNullable<typeof el> => el !== null,
      ),
    );

    focusablesIn(dialog)[0]?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileOpen(false);
        return;
      }

      if (event.key !== "Tab") return;

      const cycle = [
        ...(toggle && isFocusable(toggle) ? [toggle] : []),
        ...focusablesIn(dialog),
      ];
      if (!cycle.length) return;

      const first = cycle[0];
      const last = cycle[cycle.length - 1];
      const current = document.activeElement;
      const inside = cycle.includes(current as HTMLElement);

      if (event.shiftKey && (current === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (current === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      restoreInert();
      if (toggle?.isConnected) toggle.focus({ preventScroll: true });
    };
  }, [mobileOpen]);

  /*
   * The panel is `nav:hidden`, so a window widened past the breakpoint with
   * the menu open would leave the page inert behind an invisible dialog.
   * Closing on the way across avoids that. 75rem is `--breakpoint-nav` in
   * `globals.css`.
   */
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 75rem)");
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setMobileOpen(false);
    };

    desktop.addEventListener("change", onChange);
    return () => desktop.removeEventListener("change", onChange);
  }, []);

  /**
   * Whether the bar is floating over dark full-bleed media or sitting over page
   * content.
   *
   * Two things can put it over media. The opening - the cinematic sequence at
   * the top of the page, which holds the bar transparent for its whole length,
   * or the short scroll threshold everywhere else. And any of the chapter
   * heroes further down, each of which is a full screen of photography and each
   * of which asks for the bar back in the state it has at the very top.
   *
   * That second half is new, and it is what a single page needs. The bar used
   * to take its glass surface once the opening had played out and keep it for
   * the rest of the document - which was correct when a hero meant *the* hero
   * of a route, and wrong the moment there were nine of them down one page,
   * with an opaque pill riding over eight full-screen photographs it was drawn
   * to float above.
   */
  const { heroUnderHeader } = useHeroScroll();
  const simpleMode = useSimpleMode();
  const lite = useLiteTier();
  /*
   * The bar's own layout animations - the pill gliding between its two widths,
   * the clusters sliding to their new places - are framer `layout` animations,
   * which `MotionConfig`'s reduced-motion setting does not reach. Turned off
   * here under reduced motion and Simple mode: the bar snaps to its new shape.
   *
   * And on the lite tier. A `layout` animation is script: framer measures the
   * bar and every cluster in it on each render and writes a correcting
   * transform on every frame of the glide - at each of the chapter heroes the
   * bar opens out over, and on a phone's CPU that is most of a frame each time.
   * The bar's colour and glass still change, by CSS transition.
   */
  const reduceMotion = useReducedMotion() || lite;

  /*
   * Does this page open on media at all?
   *
   * `!pastOpening` treats the top of *every* page as being over a hero, which
   * was safe only while every page began with one. The archives do not - they
   * open on parchment - and on those the bar was rendering its transparent,
   * white-on-media state over a light page: an invisible header until the
   * reader scrolled.
   *
   * Read from the document rather than passed down, because the header lives in
   * the layout and the pages that lack a hero are ordinary server components
   * with no way to reach it. A layout effect, so the correction lands before
   * paint on a client navigation; the initial value is `true` so the home page,
   * which does open on media, is never wrong on the frame before this runs. On
   * a cold load the splash screen is over all of it either way.
   */
  const [opensOnMedia, setOpensOnMedia] = useState(true);

  useIsomorphicLayoutEffect(() => {
    setOpensOnMedia(Boolean(document.querySelector("[data-hero-frame]")));
  }, [pathname]);

  /*
   * In Simple mode the chapters open on a short title band rather than a
   * screen of photograph, so passing one is not "being over media" - and
   * treating it as such flipped the bar between its two states at every
   * chapter, 78 times in one scroll of the page, each flip a re-render and a
   * layout animation. There the bar changes once, leaving the opening, and
   * stays put.
   */
  const isHero =
    overHero ??
    (opensOnMedia && (!pastOpening || (heroUnderHeader && !simpleMode)));

  /** The glass surface appears only once the header sits over page content. */
  const showSurface = !isHero;

  /** Darkens the page background under a hero - see the tint strip below. */
  useEffect(() => {
    const root = document.documentElement;
    if (isHero) root.dataset.overHero = "";
    else delete root.dataset.overHero;
  }, [isHero]);

  /*
   * Which chapter of the single page the reader is in. Null on the contact
   * page, and null at the very top of the home page, where the cinematic hero
   * belongs to no chapter.
   */
  /* Where the bar shows its items - `--breakpoint-nav` in globals.css. */
  const wideNav = useMediaQuery("(min-width: 75rem)");
  const activeSection = useActiveSection(
    SECTION_ORDER,
    // The desktop bar's items (`nav:flex`), or the phone menu when open.
    wideNav || mobileOpen,
  );

  const onHome = pathname === ROUTES.home;

  /**
   * Whether a menu item names where the reader currently is.
   *
   * Two kinds of item now, and they cannot be told apart by pathname: an
   * in-page anchor (`/#about`) and a real route (`/contact`). The anchors all
   * share the home pathname, so they are matched against the section actually
   * on screen instead - which is why the highlight now tracks the scroll
   * rather than the click.
   */
  function isActive(href: string) {
    if (href.startsWith("/#")) {
      return onHome && activeSection === href.slice(2);
    }

    if (href === ROUTES.home) return onHome;

    return pathname.startsWith(href);
  }

  /*
    The menu shares the bar's surface, so it shares the bar's text colour too:
    light over a hero, dark once the glass appears.
  */
  const lightOnDark = isHero;

  return (
    <>
      {/*
        Keeps white nav text legible over bright cinematic frames. Beside the
        header rather than inside it, and under it (same layer, earlier in the
        document): on iOS Safari 26+ it must not be fixed at all - see
        `[data-header-scrim]` in globals.css.
      */}
      <div
        aria-hidden
        data-header-scrim
        className={cn(
          "pointer-events-none fixed inset-x-0 top-0 z-50 h-32 bg-gradient-to-b from-black/45 to-transparent transition-opacity duration-500",
          isHero ? "opacity-100" : "opacity-0",
        )}
      />

    {/*
      `data-site-header` marks this as *the* site header for the splash
      screen's hand-off animation - the blog article page renders a `<header>`
      of its own, so the bare element selector would catch that one too.
    */}
    <header data-site-header className="fixed inset-x-0 top-0 z-50 pt-[calc(var(--safe-top)+0.75rem)] sm:pt-[calc(var(--safe-top)+1.25rem)]">
      {/* Dims the page behind the open menu and closes it on an outside tap. */}
      <AnimatePresence>
        {mobileOpen ? (
          // A pointer target only: out of the tab order and hidden from
          // assistive technology, which have the menu button and Esc.
          <motion.button
            ref={backdropRef}
            type="button"
            tabIndex={-1}
            aria-hidden
            onClick={() => setMobileOpen(false)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="fixed inset-0 -z-10 bg-sand-950/50 backdrop-blur-sm nav:hidden"
          />
        ) : null}
      </AnimatePresence>

      {/*
        Header layout container:
        In hero section: expanded separated layout across max-w-7xl with transparent background.
        Scrolled past hero: compact floating pill with glass surface and rounded-full shape.
      */}
      <Container
        data-header-shell
        size={isHero ? "full" : "xl"}
        padded={false}
        className="relative px-5 sm:px-8 lg:px-12 transition-all duration-500"
      >
        <motion.div
          key={pathname}
          layout={!reduceMotion}
          data-header-pill
          transition={{
            type: "spring",
            stiffness: 300,
            damping: 30,
            mass: 0.8,
          }}
          className={cn(
            "mx-auto flex h-[var(--header-height)] items-center justify-between gap-2 sm:gap-6 lg:gap-8 rounded-full transition-colors duration-500",
            isHero
              ? "w-full bg-transparent border-transparent shadow-none"
              // Only the surface changed here: `--elevation-bar` is the
              // architecture-level material - one lit top edge and a wide,
              // weightless ambient - in place of a generic `shadow-lg`. Width,
              // height, radius, padding and glass are all untouched.
              // `px-2` on a phone, where the island is already inset 20px from
              // the screen by the container and a second 20px of its own was
              // simply the church's name in ellipsis. From `sm` up, where the
              // bar has width to spare, the original padding stands.
              : "w-full max-w-7xl px-2 sm:px-8 glass border border-[var(--border)] shadow-[var(--elevation-bar)]",
          )}
        >
          {/* Wordmark Logo */}
          {/*
            Takes the free width of the bar below `nav`, where there is no nav
            to share it with, and goes back to being intrinsically sized at
            `nav`, where the nav wants `flex-1` for itself.

            It used to be `shrink-0` with a `max-w-[62vw]` cap on the link
            inside, and that cap was the whole of the phone masthead bug: 62vw
            of a 360px screen is 223px, and the two crests and their gaps spend
            67 of it, so the church name was handed 156px to render 205px of
            Tamil and truncated to "சி.எஸ்.ஐ. தூய மாற்..." on every phone in
            use. The bar has the room - the cap was simply tighter than the
            space, and a fixed vw fraction cannot know that.
          */}
          {/*
            From `nav` up the wordmark and the right cluster take equal shares
            of the row (`flex-1 basis-0` each) and the nav sits between them at
            its own width - so the nav is centred on the header itself, not on
            whatever the two unequal ends happened to leave over. The cluster
            cannot be squeezed below its controls; the wordmark gives way first
            (its name truncates), exactly as before.
          */}
          <motion.div
            layout={reduceMotion ? false : "position"}
            data-header-brand
            className="min-w-0 flex-1 nav:basis-0"
          >
            <Link
              href={ROUTES.home}
              className={cn(
                // `w-fit` rather than a cap: it takes the crests and the name at
                // their own width when they fit, and the bar's free width when
                // they do not, which is where `truncate` takes over. It also
                // keeps the link off the empty half of the bar, so a tap near
                // the menu button is not a tap on "home".
                "group flex w-fit min-w-0 items-center gap-2 transition-colors sm:gap-2.5",
                lightOnDark ? "text-white" : "text-[var(--foreground)]",
              )}
            >
              {/* The parish crest. Drop-shadow lifts the silver shield edge off
                  both the dark hero and the light glass surface below it. */}
              {/* 96px raster in place of the 1.5 MB SVG, and no `priority`:
                  a 36px crest is not worth a preload ahead of the hero (F-018). */}
              <Image
                src="/brand/csi-emblem-96-v2.webp"
                alt=""
                aria-hidden
                data-header-crest
                width={96}
                height={96}
                unoptimized
                className="size-8 shrink-0 object-contain drop-shadow-sm sm:size-9"
              />

              {/*
                Church name over locality, centred between the two crests.
                `text-center` rather than `items-center`: the lines stay
                full-width so `truncate` keeps working, which it would not if
                each line shrank to its own content width.

                On a phone the bar shows the two crests alone - the name is
                `sr-only` there rather than removed, so the link home is still
                announced by name to a screen reader.
              */}
              <span
                data-wordmark-lockup
                className="flex min-w-0 flex-col text-center leading-[1.15] max-sm:sr-only"
              >
                <span
                  data-wordmark
                  className="truncate font-display text-[0.8rem] font-semibold sm:text-[0.875rem]"
                >
                  {tSite("wordmark.line1")}
                </span>
                <span
                  data-wordmark-sub
                  className={cn(
                    "truncate text-[0.575rem] uppercase tracking-[0.14em] sm:text-[0.625rem]",
                    lightOnDark
                      ? "text-white/70"
                      : "text-[var(--muted-foreground)]",
                  )}
                >
                  {tSite("wordmark.line2")}
                </span>
              </span>

              {/* The diocese arms, balancing the parish crest across the name. */}
              <Image
                src="/brand/arms-96-v2.webp"
                alt=""
                aria-hidden
                data-header-arms
                width={58}
                height={96}
                unoptimized
                className="h-8 w-auto shrink-0 object-contain drop-shadow-sm sm:h-9"
              />
            </Link>
          </motion.div>

          {/* Desktop navigation */}
          <motion.nav
            layout={reduceMotion ? false : "position"}
            data-site-nav
            aria-label={t("primary")}
            className="hidden min-w-0 flex-none items-center justify-center gap-0.5 px-4 sm:px-6 lg:px-8 nav:flex"
          >
            {nav.map((item) => {
              const active = isActive(item.href);
              const hasChildren = Boolean(item.children?.length);

              return (
                <div
                  key={item.href}
                  className="relative"
                  onMouseEnter={() =>
                    hasChildren && setOpenDropdown(item.href)
                  }
                  onMouseLeave={() => hasChildren && setOpenDropdown(null)}
                  /*
                   * F-077: the same submenu for keyboard readers - it opens
                   * when focus enters the item (so Tab reaches its links),
                   * closes when focus leaves it, and Escape closes it and
                   * returns focus to the item's link.
                   */
                  onFocus={() => {
                    if (!hasChildren) return;
                    if (keepDropdownClosed.current) {
                      keepDropdownClosed.current = false;
                      return;
                    }
                    setOpenDropdown(item.href);
                  }}
                  onBlur={(event) => {
                    if (!hasChildren) return;
                    const next = event.relatedTarget as Node | null;
                    if (!next || !event.currentTarget.contains(next)) setOpenDropdown(null);
                  }}
                  onKeyDown={(event) => {
                    if (!hasChildren || event.key !== "Escape" || openDropdown !== item.href) return;
                    setOpenDropdown(null);
                    const link = event.currentTarget.querySelector<HTMLAnchorElement>("a");
                    if (link && link !== document.activeElement) {
                      keepDropdownClosed.current = true;
                      link.focus();
                    }
                  }}
                >
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    aria-expanded={
                      hasChildren ? openDropdown === item.href : undefined
                    }
                    className={cn(
// Geometry, spacing and type are as they were; the two
                      // states below are material. Hover lifts the item a
                      // fraction off the bar, the current page *seats* it into
                      // one - a selected control in an architectural surface
                      // is pressed in, not popped out, and the pair reading in
                      // opposite directions is what makes either legible.
                      // Fraunces, as the wordmark beside it and the whole
                      // mobile sheet already are - this bar was the last sans
                      // label left in the header.
                      //
                      // The face is the only change: the sizes are what they
                      // were. A serif sets wider than a grotesque, and eight
                      // labels, a wordmark, two crests and the language control
                      // share one pill from 1280px up - the row has room for
                      // the face or for a size bump, not for both. `font-display`
                      // now resolves to Noto Serif Tamil here too; the width
                      // that costs comes out of the bar's chrome rather than
                      // its type, in the `[data-site-nav]` block in
                      // `globals.css`.
                      "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 font-display text-[0.75rem] font-medium transition-[color,background-color,box-shadow] duration-200 sm:px-2.5 sm:py-1.5 sm:text-[0.78rem]",
                      isHero
                        ? "text-white/85 hover:bg-white/10 hover:text-white"
                        : "text-[var(--foreground)] hover:bg-sand-100 hover:shadow-[var(--elevation-control-quiet)]",
                      active &&
                        (isHero
                          ? "bg-white/15 text-white shadow-[var(--inset-nav-dark)]"
                          : "bg-sand-100/80 text-[var(--primary)] shadow-[var(--inset-nav)]"),
                    )}
                  >
                    {t(item.labelKey)}
                    {hasChildren ? (
                      <ChevronDown
                        aria-hidden
                        className={cn(
                          "size-3.5 transition-transform duration-300",
                          openDropdown === item.href && "rotate-180",
                        )}
                      />
                    ) : null}
                  </Link>

                  <AnimatePresence>
                    {hasChildren && openDropdown === item.href ? (
                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 8 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="absolute left-0 top-full w-60 pt-2"
                      >
                        <ul className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-[var(--elevation-menu)]">
                          {item.children?.map((child) => (
                            <li key={child.href}>
                              <Link
                                href={child.href}
                                className="block rounded-xl px-3 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-sand-100 hover:text-[var(--primary)]"
                              >
                                {child.label ?? t(child.labelKey)}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>
              );
            })}
          </motion.nav>

          {/* Right cluster */}
          <motion.div
            layout={reduceMotion ? false : "position"}
            className="flex shrink-0 items-center justify-end gap-1.5 sm:gap-2.5 nav:flex-1 nav:basis-0"
          >
            {/* On the bar at every width now, phones included (F-021): a reader
                who lands on the wrong language should not have to find it at
                the bottom of the menu. */}
            <LanguageSwitcher
              tone={isHero ? "onDark" : "default"}
              labels="short"
              className="shrink-0"
            />

            {/* Simple mode, always on the bar: beside the menu button on a
                phone - the reader it is for, reachable without opening
                anything - and beside the language pill above that. 34px on a
                phone, matching the menu button beside it (both trimmed from
                36px, with the bar's gaps, so the church's name still fits the
                pill on a 390px phone); 32px beside the pill. The menu repeats
                it with a label. */}
            <MotionToggle
              variant="icon"
              tone={isHero ? "onDark" : "default"}
              className="size-[2.125rem] sm:size-8"
            />

            <button
              ref={toggleRef}
              type="button"
              data-nav-toggle
              onClick={() => setMobileOpen((open) => !open)}
              aria-label={mobileOpen ? tCommon("closeMenu") : tCommon("openMenu")}
              aria-expanded={mobileOpen}
              aria-haspopup="dialog"
              aria-controls={mobileOpen ? menuId : undefined}
              className={cn(
                "grid size-[2.125rem] place-items-center rounded-full border transition-colors sm:size-10 nav:hidden",
                lightOnDark
                  ? "border-white/30 text-white hover:bg-white/10"
                  : "border-[var(--border)] text-[var(--foreground)] shadow-[var(--elevation-control-quiet)] hover:bg-sand-100 active:shadow-[var(--elevation-control-pressed)]",
              )}
            >
              {mobileOpen ? (
                <X aria-hidden className="size-5" />
              ) : (
                <Menu aria-hidden className="size-5" />
              )}
            </button>
          </motion.div>
        </motion.div>

        {/*
          Menu panel: its own card below the bar, carrying the bar's surface
          and the site's card radius. It drops into place from the top edge
          rather than the bar stretching to contain it, so the pill keeps its
          shape throughout.
        */}
        <AnimatePresence initial={false}>
          {mobileOpen ? (
            <motion.div
              ref={dialogRef}
              id={menuId}
              role="dialog"
              aria-modal="true"
              aria-label={tCommon("menuDialog")}
              initial={{ opacity: 0, y: -10, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.97 }}
              transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
              style={{ transformOrigin: "top center" }}
              className={cn(
                "mt-2 overflow-hidden rounded-3xl border nav:hidden",
                showSurface
                  ? "glass border-[var(--border)] shadow-[var(--elevation-bar)]"
                  : "border-white/15 bg-white/[0.06] backdrop-blur-md",
              )}
            >
              <MobileMenu
                nav={nav}
                onClose={() => setMobileOpen(false)}
                isActive={isActive}
                onDark={lightOnDark}
              />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </Container>
    </header>
    </>
  );
}


/**
 * Mobile navigation. Rendered in a panel below the header bar rather than a
 * drawer; the panel owns the surface and radius, so this carries no chrome of
 * its own.
 *
 * `onDark` tracks the bar: light text while the header floats over a hero,
 * dark text once the glass surface appears.
 *
 * `nav` is handed down rather than read from `MAIN_NAV` directly, so the drawer
 * and the desktop bar offer the same fellowships - narrowing one and not the
 * other is exactly the drift this was meant to remove.
 */
function MobileMenu({
  nav,
  onClose,
  isActive,
  onDark,
}: {
  nav: NavItem[];
  onClose: () => void;
  isActive: (href: string) => boolean;
  onDark: boolean;
}) {
  const t = useTranslations("nav");
  const tCommon = useTranslations("common");
  const [expanded, setExpanded] = useState<string | null>(null);

  return (
    <div>
      {/* Caps the panel so a long nav scrolls inside the island instead of
          running off the bottom of the screen. */}
      <nav
        aria-label={t("primary")}
        data-nav-panel
        className="max-h-[calc(100svh-var(--header-height)-var(--safe-top)-6rem)] overflow-y-auto px-3 py-4"
      >
        <motion.ul
          // Declares its own initial/animate: the panel above animates height,
          // not a variant, so there is nothing for these to inherit.
          initial="hidden"
          animate="visible"
          variants={{
            hidden: {},
            visible: {
              transition: { staggerChildren: 0.04, delayChildren: 0.12 },
            },
          }}
          className="space-y-0.5"
        >
          {nav.map((item) => {
            const hasChildren = Boolean(item.children?.length);
            const isExpanded = expanded === item.href;
            const active = isActive(item.href);

            return (
              <motion.li
                key={item.href}
                variants={{
                  hidden: { opacity: 0, y: -8 },
                  visible: {
                    opacity: 1,
                    y: 0,
                    transition: { duration: 0.4, ease: [0.16, 1, 0.3, 1] },
                  },
                }}
              >
                <div className="flex items-center gap-1">
                  <Link
                    href={item.href}
                    onClick={onClose}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group flex flex-1 items-center gap-3 rounded-2xl px-3 py-2.5 font-display text-lg font-semibold transition-colors",
                      active
                        ? onDark
                          ? "text-accent-300"
                          : "text-[var(--primary)]"
                        : onDark
                          ? "text-white/85 hover:bg-white/5 hover:text-white"
                          : "text-[var(--foreground)] hover:bg-sand-100",
                    )}
                  >
                    {/* Marks the current page without relying on colour alone,
                        and holds its space so labels stay aligned. */}
                    <span
                      aria-hidden
                      className={cn(
                        "size-1.5 shrink-0 rotate-45 transition-colors duration-300",
                        active
                          ? "bg-accent-500"
                          : onDark
                            ? "bg-white/25 group-hover:bg-white/50"
                            : "bg-sand-300 group-hover:bg-sand-400",
                      )}
                    />
                    {t(item.labelKey)}
                  </Link>

                  {hasChildren ? (
                    <button
                      type="button"
                      onClick={() => setExpanded(isExpanded ? null : item.href)}
                      aria-expanded={isExpanded}
                      /*
                        Not the bare section name: that is the link beside it,
                        and two controls announced identically ("About Church",
                        "About Church") cannot be told apart in a screen
                        reader's list of controls (F-112).
                      */
                      aria-label={t("showSubmenu", { section: t(item.labelKey) })}
                      className={cn(
                        "grid size-9 shrink-0 place-items-center rounded-full transition-colors",
                        onDark
                          ? "text-white/55 hover:bg-white/10 hover:text-white"
                          : "text-[var(--muted-foreground)] hover:bg-sand-100 hover:text-[var(--foreground)]",
                      )}
                    >
                      <ChevronDown
                        aria-hidden
                        className={cn(
                          "size-4 transition-transform duration-300",
                          isExpanded && "rotate-180",
                        )}
                      />
                    </button>
                  ) : null}
                </div>

                <AnimatePresence initial={false}>
                  {hasChildren && isExpanded ? (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                      className="overflow-hidden"
                    >
                      {/* Hairline rail ties the children to their parent. */}
                      <ul
                        className={cn(
                          "ml-[0.4375rem] border-l pl-5 pt-1",
                          onDark ? "border-white/15" : "border-[var(--border)]",
                        )}
                      >
                        {item.children?.map((child) => (
                          <li key={child.href}>
                            <Link
                              href={child.href}
                              onClick={onClose}
                              className={cn(
                                "block rounded-xl px-3 py-2 text-sm transition-colors",
                                onDark
                                  ? "text-white/55 hover:bg-white/5 hover:text-white"
                                  : "text-[var(--muted-foreground)] hover:bg-sand-100 hover:text-[var(--foreground)]",
                              )}
                            >
                              {child.label ?? t(child.labelKey)}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </motion.li>
            );
          })}
        </motion.ul>
      </nav>

      {/* Simple mode, labelled - a phone that finds the site heavy is the
          reader this is for, and the menu is where they will look. */}
      <div
        className={cn(
          "border-t px-2 pt-2",
          onDark ? "border-white/10" : "border-[var(--border)]",
        )}
      >
        <MotionToggle variant="row" tone={onDark ? "onDark" : "default"} />
      </div>

      <div
        className={cn(
          "flex items-center justify-end p-4",
          onDark ? "border-white/10" : "border-[var(--border)]",
        )}
      >
        {/*
          The call-to-action that stood here has been removed.

          It was the menu's one primary button, and it had been calling
          `header.worshipWithUs` - a key that is in no message catalogue and
          never has been, in either language. So it rendered the key itself as
          its label, visible to anyone who opened the menu on a phone. Removing
          the button removes the only reference to that key, which is why there
          is nothing left to translate.

          The language switcher keeps the row: every navigation item already
          links where it needs to, and Contact is one of them.
        */}
        <LanguageSwitcher tone={onDark ? "onDark" : "default"} />
      </div>

      {/*
        A close control inside the dialog. `aria-modal` hides the menu button
        in the bar from a screen reader's virtual cursor, so without this the
        only way out for that reader is Esc. Visually hidden until focused,
        because sighted readers have the X directly above.
      */}
      <button
        type="button"
        onClick={onClose}
        className={cn(
          "sr-only focus-visible:not-sr-only focus-visible:mx-4 focus-visible:mb-4 focus-visible:flex focus-visible:min-h-11 focus-visible:items-center focus-visible:justify-center focus-visible:rounded-full focus-visible:border focus-visible:px-4 focus-visible:text-sm",
          onDark
            ? "focus-visible:border-white/25 focus-visible:text-white"
            : "focus-visible:border-[var(--border)] focus-visible:text-[var(--foreground)]",
        )}
      >
        {tCommon("closeMenu")}
      </button>
    </div>
  );
}

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

/** Rendered, reachable by Tab, and not inside something inert. */
function isFocusable(el: HTMLElement): boolean {
  return (
    el.getClientRects().length > 0 &&
    el.tabIndex >= 0 &&
    !el.closest("[inert]")
  );
}

function focusablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    isFocusable,
  );
}

/**
 * Makes everything in the document `inert` except `keep` and their ancestors,
 * and returns the undo.
 *
 * Walks down from `<body>` along the ancestor chains of the kept elements
 * only, marking each sibling off that chain - so `main`, `footer` and the
 * parts of the header bar beside the menu button are inerted as whole
 * subtrees, in a handful of steps. Elements that were already inert are left
 * alone and not restored, so this never un-inerts something it did not set.
 */
function makeOutsideInert(keep: HTMLElement[]): () => void {
  const changed: HTMLElement[] = [];
  const onChain = (el: Element) => keep.some((k) => el.contains(k));

  const visit = (parent: Element) => {
    for (const child of Array.from(parent.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (keep.includes(child)) continue;

      if (onChain(child)) {
        visit(child);
        continue;
      }

      // Non-rendering elements, and Next's route announcer, which has to keep
      // announcing the navigation that closes the menu.
      if (
        child.inert ||
        /^(SCRIPT|STYLE|LINK|TEMPLATE|NOSCRIPT|NEXT-ROUTE-ANNOUNCER)$/.test(
          child.tagName,
        )
      ) {
        continue;
      }

      child.inert = true;
      changed.push(child);
    }
  };

  visit(document.body);

  return () => {
    for (const el of changed) el.inert = false;
  };
}
