import type { Metadata } from "next";
import { ArrowLeft, CalendarDays, MapPin, Users } from "lucide-react";
import Image from "next/image";
import { notFound, permanentRedirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { ScrollCue } from "@/components/common/scroll-cue";
import { Reveal } from "@/components/motion/reveal";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Container } from "@/components/ui/container";
import { Section } from "@/components/ui/section";
import { Heading, Prose, Text } from "@/components/ui/typography";
import { BackLink } from "@/components/common/back-link";
import { ROUTES } from "@/constants/site";
import { getPathname } from "@/i18n/navigation";
import { routing, type Locale } from "@/i18n/routing";
import { pageMetadata, recordSeo, sizeOf } from "@/lib/seo";
import {
  breadcrumbJsonLd,
  eventJsonLd,
  JsonLd,
  pageVideoJsonLd,
} from "@/components/seo/json-ld";
import { formatDateTime, getEventStatus } from "@/lib/date";
import { localize, localizeAll } from "@/lib/localize";
import { blurProps } from "@/lib/image-blur";
import { getEventBySlug, getEventSlugs } from "@/services";

export async function generateStaticParams() {
  const slugs = await getEventSlugs();

  return routing.locales.flatMap((locale) =>
    slugs.map((slug) => ({ locale, slug })),
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const event = await getEventBySlug(slug);

  if (!event) return {};

  const seo = recordSeo(event.seo, locale as Locale, {
    title: localize(event.title, locale as Locale),
    description: localize(event.summary, locale as Locale),
    image: event.image?.url,
    imageSize: sizeOf(event.image),
  });

  return pageMetadata({
    locale: locale as Locale,
    path: ROUTES.event(event.slug),
    ...seo,
  });
}

export default async function EventDetailPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale: rawLocale, slug } = await params;
  setRequestLocale(rawLocale);

  const locale = rawLocale as Locale;
  const event = await getEventBySlug(slug);

  if (!event) notFound();

  // An old address: the event's slug changed (e.g. it moved to another year).
  // A permanent redirect sends visitors and search engines to the new one.
  if (event.slug !== slug) {
    permanentRedirect(getPathname({ href: ROUTES.event(event.slug), locale }));
  }

  const [t, tCommon, tNav] = await Promise.all([
    getTranslations("events"),
    getTranslations("common"),
    getTranslations("nav"),
  ]);

  const status = getEventStatus(event);
  const title = localize(event.title, locale);

  return (
    <main id="main">
      <JsonLd
        data={[
          eventJsonLd(event, locale, ROUTES.event(slug)),
          ...pageVideoJsonLd(event.seo, {
            title,
            description: localize(event.summary, locale),
            image: event.seo?.image?.url ?? event.image?.url,
            uploadDate: event.updatedAt,
          }, locale, ROUTES.event(event.slug)),
          breadcrumbJsonLd(
            [
              [tNav("home"), ROUTES.home],
              [tNav("events"), ROUTES.eventArchive],
              [localize(event.title, locale), ROUTES.event(slug)],
            ],
            locale,
          ),
        ]}
      />
      {/* Hero */}
      <section
        data-hero-frame
        className="relative flex min-h-svh items-end overflow-hidden bg-sand-950 pb-28 pt-[calc(var(--header-height)+var(--safe-top)+4rem)] sm:pb-32"
      >
        {event.image ? (
          <>
            <Image
              src={event.image.url}
              {...blurProps(event.image)}
              alt={localize(event.image.alt, locale)}
              fill
              priority
              sizes="100vw"
              className="object-cover"
            />
            <div
              aria-hidden
              className="absolute inset-0 bg-gradient-to-t from-sand-950 via-sand-950/75 to-sand-950/40"
            />
          </>
        ) : null}

        <Container className="relative">
          <Reveal className="max-w-3xl">
            <BackLink
              href={ROUTES.eventArchive}
              className="inline-flex items-center gap-2 text-sm text-white/70 transition-colors hover:text-white"
            >
              <ArrowLeft aria-hidden className="size-4" />
              {tCommon("backTo", { page: tNav("events") })}
            </BackLink>

            <Badge variant="onDark" size="md" className="mt-6">
              {t(`status.${status}`)}
            </Badge>

            <Heading as="h1" level="h1" tone="onDark" className="mt-5">
              {title}
            </Heading>

            <Text size="xl" tone="onDark" className="mt-5">
              {localize(event.summary, locale)}
            </Text>
          </Reveal>
        </Container>

        <ScrollCue className="pointer-events-none absolute inset-x-0 bottom-8" />
      </section>

      <Section spacing="lg">
        <div className="grid gap-14 lg:grid-cols-12 lg:gap-20">
          <div className="lg:col-span-7">
            <Reveal>
              <div className="flex items-center gap-3">
                <span aria-hidden className="h-px w-6 shrink-0 rule-section" />
                <Heading as="h2" level="h3">
                  {t("details.aboutEvent")}
                </Heading>
              </div>

              <span aria-hidden className="mt-5 block h-px w-20 rule-section" />

              <div className="mt-7">
                <Prose paragraphs={localizeAll(event.description, locale)} lead />
              </div>
            </Reveal>
          </div>

          {/* Detail sidebar - held in view while the description scrolls. */}
          <aside className="lg:col-span-5 lg:sticky lg:top-28 lg:self-start">
            <Reveal direction="left">
              <Card variant="muted" padded="lg">
                <dl className="space-y-6">
                  <div className="flex gap-4">
                    <span
                      aria-hidden
                      className="mt-0.5 shrink-0 text-accent-700"
                    >
                      <CalendarDays strokeWidth={1.5} className="size-5" />
                    </span>
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--muted-foreground)]">
                        {t("details.when")}
                      </dt>
                      <dd className="mt-1 text-sm text-[var(--foreground)]">
                        <time dateTime={event.startDate}>
                          {formatDateTime(event.startDate, locale)}
                        </time>
                        {event.endDate ? (
                          <>
                            {" - "}
                            <time dateTime={event.endDate}>
                              {formatDateTime(event.endDate, locale)}
                            </time>
                          </>
                        ) : null}
                      </dd>
                    </div>
                  </div>

                  <div className="flex gap-4">
                    <span
                      aria-hidden
                      className="mt-0.5 shrink-0 text-accent-700"
                    >
                      <MapPin strokeWidth={1.5} className="size-5" />
                    </span>
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--muted-foreground)]">
                        {t("details.where")}
                      </dt>
                      <dd className="mt-1 text-sm text-[var(--foreground)]">
                        {localize(event.location, locale)}
                      </dd>
                    </div>
                  </div>

                  {event.organiser ? (
                    <div className="flex gap-4">
                      <span
                        aria-hidden
                        className="mt-0.5 shrink-0 text-accent-700"
                      >
                        <Users strokeWidth={1.5} className="size-5" />
                      </span>
                      <div>
                        <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--muted-foreground)]">
                          {t("details.organiser")}
                        </dt>
                        <dd className="mt-1 text-sm text-[var(--foreground)]">
                          {localize(event.organiser, locale)}
                        </dd>
                      </div>
                    </div>
                  ) : null}
                </dl>
              </Card>
            </Reveal>
          </aside>
        </div>
      </Section>
    </main>
  );
}
