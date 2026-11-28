import { Mic, Play } from "lucide-react";
import Image from "next/image";
import { getTranslations } from "next-intl/server";

import { Card } from "@/components/ui/card";
import { ROUTES } from "@/constants/site";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate } from "@/lib/date";
import { localize } from "@/lib/localize";
import { cn } from "@/lib/utils";
import { blurProps } from "@/lib/image-blur";
import type { DownloadFile } from "@/types/content";

export interface SermonCardProps {
  sermon: DownloadFile;
  locale: Locale;
  className?: string;
}

/**
 * A sermon, as a podcast-style plate.
 *
 * The album artwork is the card: a dark foot scrim carries the date, the title
 * and the speaker line over it, and a "Sermon" tag sits in the corner. The
 * whole plate opens the sermon's own page, where the player is.
 *
 * Deliberately not a `DownloadCard`: a sermon is listened to here, not filed
 * away, so there is no download button, no file link and no file size.
 */
export async function SermonCard({ sermon, locale, className }: SermonCardProps) {
  const t = await getTranslations("sermons");

  const title = localize(sermon.title, locale);
  const description = sermon.description
    ? localize(sermon.description, locale)
    : null;
  // The album artwork first - it is what the player shows too - then the
  // cover photograph; a sermon with neither keeps the dark plate.
  const art = sermon.albumArtwork ?? sermon.coverImage;

  return (
    <Card
      as="article"
      variant="solid"
      padded="none"
      interactive
      className={cn(
        "relative h-[19rem] w-full overflow-hidden rounded-2xl bg-sand-950 sm:h-auto sm:aspect-[16/10]",
        className,
      )}
    >
      {art ? (
        <Image
          src={art.url}
          {...blurProps(art)}
          alt={localize(art.alt, locale)}
          fill
          sizes="(max-width: 1024px) 100vw, 50vw"
          className="object-cover transition-transform duration-[900ms] ease-[var(--ease-out-expo)] group-hover/card:scale-[1.05]"
        />
      ) : null}

      {/* Dark from the foot and from the reading edge, so the copy holds over
          any photograph while the top right of the artwork stays clear. */}
      <div
        aria-hidden
        className="absolute inset-0 bg-gradient-to-t from-sand-950/95 via-sand-950/55 to-sand-950/10 transition-opacity duration-500 group-hover/card:from-sand-950"
      />
      <div
        aria-hidden
        className="absolute inset-0 bg-gradient-to-r from-sand-950/45 to-transparent"
      />

      <span className="label absolute left-4 top-4 z-[1] inline-flex items-center gap-1.5 rounded-md bg-sand-950/75 px-2.5 py-1.5 text-[0.65rem] text-brand-300 ring-1 ring-white/10 backdrop-blur-sm sm:left-5 sm:top-5">
        <Mic aria-hidden className="size-3.5" />
        {t("badge")}
      </span>

      <div className="absolute inset-x-0 bottom-0 flex items-end gap-4 p-5 sm:p-6">
        <div className="min-w-0 flex-1">
          <time
            dateTime={sermon.publishedAt}
            className="label block text-[0.7rem] text-white/65"
          >
            {formatDate(sermon.publishedAt, locale)}
          </time>

          <h3 className="mt-1.5 font-display text-2xl font-semibold leading-tight tracking-tight text-white text-balance sm:text-3xl">
            {title}
          </h3>

          {description ? (
            <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-white/75">
              {description}
            </p>
          ) : null}

          <p className="label mt-3 text-[0.7rem] text-brand-300">
            {t("listen")}
          </p>
        </div>

        <span
          aria-hidden
          className="grid size-11 shrink-0 place-items-center rounded-full bg-white/15 text-white ring-1 ring-white/25 backdrop-blur-md transition-all duration-500 ease-[var(--ease-out-expo)] group-hover/card:scale-105 group-hover/card:bg-[var(--primary)] group-hover/card:ring-transparent sm:size-12"
        >
          <Play className="ml-0.5 size-5 fill-current" />
        </span>
      </div>

      {/* The whole plate is the control. */}
      <Link
        href={ROUTES.recording(sermon.slug)}
        className="absolute inset-0 z-10 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        <span className="sr-only">
          {t("listen")}: {title}
        </span>
      </Link>
    </Card>
  );
}
