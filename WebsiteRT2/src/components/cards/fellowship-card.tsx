import { ArrowUpRight, CalendarClock } from "lucide-react";
import Image from "next/image";
import { getTranslations } from "next-intl/server";

import { Card } from "@/components/ui/card";
import { ROUTES } from "@/constants/site";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { localize } from "@/lib/localize";
import { cn } from "@/lib/utils";
import { blurProps } from "@/lib/image-blur";
import type { Fellowship } from "@/types/content";

export interface FellowshipCardProps {
  fellowship: Fellowship;
  locale: Locale;
  /**
   * Take the size of the cell instead of the card's own 4:5.
   *
   * For the bento, where the grid decides the shape: a tile two columns wide
   * and one row tall is landscape, its neighbour one column wide is portrait,
   * and a card carrying its own aspect ratio could be neither. Off by default,
   * so every other use keeps the portrait plate it has always had.
   */
  fill?: boolean;
  /** Overrides the `sizes` hint, for a tile that is not a third of the row. */
  sizes?: string;
  className?: string;
}

/**
 * A fellowship, as a single full-bleed plate.
 *
 * The photograph is the card - there is no body panel. Only the essentials ride
 * the foot of the image: the name, and one quiet meta line carrying when the
 * fellowship gathers and how many belong to it. A deep foot scrim keeps that
 * copy legible over any banner; everything else is withheld so a wall of these
 * reads as a gallery of ministries rather than a grid of data.
 */
export async function FellowshipCard({
  fellowship,
  locale,
  fill = false,
  // `66vw` on phones: about 2x density, not 3x - see `BENTO_TILE`.
  sizes = "(max-width: 640px) 66vw, (max-width: 1024px) 50vw, 33vw",
  className,
}: FellowshipCardProps) {
  const [t, tCommon] = await Promise.all([
    getTranslations("fellowships"),
    getTranslations("common"),
  ]);

  const name = localize(fellowship.name, locale);
  const schedule = localize(fellowship.schedule, locale);

  return (
    <Card
      as="article"
      variant="solid"
      padded="none"
      interactive
      className={cn(
        "window-arch relative overflow-hidden bg-sand-200",
        fill ? "h-full w-full" : "aspect-[4/5]",
        className,
      )}
    >
      <Image
        src={fellowship.banner.url}
        {...blurProps(fellowship.banner)}
        alt={localize(fellowship.banner.alt, locale)}
        fill
        sizes={sizes}
        className="object-cover transition-transform duration-[900ms] ease-[var(--ease-out-expo)] group-hover/card:scale-[1.05]"
      />

      {/* Foot scrim only - the middle of the photograph stays untinted. */}
      <div
        aria-hidden
        className="absolute inset-0 bg-gradient-to-t from-sand-950/92 via-sand-950/25 to-transparent transition-opacity duration-500 group-hover/card:from-sand-950/96"
      />

      <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 flex-1 font-display text-xl font-semibold leading-snug tracking-tight text-white text-balance sm:text-2xl">
            {name}
          </h3>

          {/* Always visible in the foot, clear of the arched corners; nudges
              on hover.

              A plain translucent fill, not a frosted one. It sits on the
              darkest part of the foot scrim, where a blur of the photograph
              shows as nothing - but a backdrop blur is recomputed on every
              scroll frame, one per card, and a phone GPU paid for all of them
              while the reader scrolled the bento. */}
          <span
            aria-hidden
            className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-white/20 text-white ring-1 ring-white/25 transition-[background-color] duration-500 ease-[var(--ease-out-expo)] group-hover/card:bg-white/30 sm:size-10"
          >
            <ArrowUpRight className="size-4 transition-transform duration-500 ease-[var(--ease-out-expo)] group-hover/card:-translate-y-0.5 group-hover/card:translate-x-0.5 sm:size-5" />
          </span>
        </div>

        {/* One minimal meta line: when it gathers, and its size. */}
        <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-white/75">
          <CalendarClock
            aria-hidden
            className="size-3.5 shrink-0 text-accent-300"
          />
          <span>{schedule}</span>
          {fellowship.memberCount ? (
            <>
              <span aria-hidden className="text-white/35">
                ·
              </span>
              <span className="numeric">
                {t("membersLabel", { count: fellowship.memberCount })}
              </span>
            </>
          ) : null}
        </p>
      </div>

      {/* The whole plate is the control. */}
      <Link
        href={ROUTES.fellowship(fellowship.slug)}
        className="window-arch absolute inset-0 z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        <span className="sr-only">
          {tCommon("learnMore")}: {name}
        </span>
      </Link>
    </Card>
  );
}
