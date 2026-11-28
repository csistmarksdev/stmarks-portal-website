import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { RecordingPlayer } from "@/components/common/recording-player";
import { Container } from "@/components/ui/container";
import { BackLink } from "@/components/common/back-link";
import { ROUTES } from "@/constants/site";
import type { Locale } from "@/i18n/routing";
import { formatDate } from "@/lib/date";
import { localize } from "@/lib/localize";
import { recordSeo, pageMetadata } from "@/lib/seo";
import { getDownloadsByCategory } from "@/services";

type Props = { params: Promise<{ locale: Locale; slug: string }> };

async function getRecording(slug: string) {
  const recordings = await getDownloadsByCategory("sermon");
  return recordings.find((file) => file.slug === slug) ?? notFound();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const file = await getRecording(slug);
  return pageMetadata({
    locale,
    path: ROUTES.recording(slug),
    ...recordSeo(file.seo, locale, {
      title: localize(file.title, locale),
      image: file.coverImage?.url ?? file.albumArtwork?.url,
      description: file.description && localize(file.description, locale),
    }),
  });
}

export default async function RecordingPage({ params }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const [file, tCommon, tNav] = await Promise.all([
    getRecording(slug),
    getTranslations("common"),
    getTranslations("nav"),
  ]);
  /*
    The player is the page: its title is the page heading, and the badge,
    length, date and the line about who preached sit in it - the reader's
    language first, the other beneath. No download control, by design.
  */
  return (
    <Container className="pb-20 pt-[calc(var(--header-height)+4rem)]">
      <article className="mx-auto max-w-5xl">
        {/* Back to the Sermons chapter of the home page - the same back link
            the event and fellowship pages carry. */}
        <BackLink
          href={ROUTES.sermons}
          className="mb-6 inline-flex items-center gap-2 text-sm text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
        >
          <ArrowLeft aria-hidden className="size-4" />
          {tCommon("backTo", { page: tNav("sermons") })}
        </BackLink>

        <RecordingPlayer
          title={file.title}
          subtitle={file.description}
          locale={locale}
          date={formatDate(file.publishedAt, locale)}
          src={file.fileUrl}
          background={file.coverImage}
          artwork={file.albumArtwork}
          preload="metadata"
          titleAs="h1"
        />
      </article>
    </Container>
  );
}
