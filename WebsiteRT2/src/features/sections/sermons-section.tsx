import { getLocale, getTranslations } from "next-intl/server";

import { SermonCard } from "@/components/cards/sermon-card";
import { EmptyState } from "@/components/common/empty-state";
import { PageHero } from "@/components/common/page-hero";
import { StaggerGroup, StaggerItem } from "@/components/motion/stagger";
import { Section } from "@/components/ui/section";
import { SECTION_IDS, heroDirection } from "@/constants/site";
import { HERO_SLIDES } from "@/content/hero-slides";
import { SermonWave } from "@/features/sections/sermon-wave";
import type { Locale } from "@/i18n/routing";
import { getDownloadsByCategory } from "@/services";

/**
 * Sermons, to listen to - a chapter of their own, straight after the albums.
 *
 * Opens like every other chapter: the hero (photographs of preaching and of
 * the sanctuary, from the previous website - `public/hero/sermons/`), then a
 * held stage - a voice's wave, played by the scroll (`sermon-wave.tsx`) - and
 * then the sermons themselves.
 *
 * They are still stored in the Portal as downloads of the `sermon` category
 * (that is where the CMS uploads them), but they are not shown in Downloads
 * and are not offered for download: each card opens the sermon's player.
 */
export async function SermonsSection() {
  const locale = (await getLocale()) as Locale;

  const [t, sermons] = await Promise.all([
    getTranslations("sermons"),
    getDownloadsByCategory("sermon"),
  ]);

  return (
    <div id={SECTION_IDS.sermons}>
      <PageHero
        eyebrow={t("hero.eyebrow")}
        title={t("hero.title")}
        subtitle={t("hero.subtitle")}
        images={HERO_SLIDES.sermons}
        variant="section"
        direction={heroDirection(SECTION_IDS.sermons)}
      />

      <Section spacing="none" tone="dark" contained={false} atmosphere={false}>
        <SermonWave
          eyebrow={t("stage.eyebrow")}
          title={t("stage.title")}
          subtitle={t("stage.subtitle")}
          label={t("stage.label")}
        />
      </Section>

      <Section spacing="lg">
        {sermons.length === 0 ? (
          <EmptyState message={t("empty")} />
        ) : (
          <StaggerGroup className="grid gap-5 lg:grid-cols-2 lg:gap-6">
            {sermons.map((sermon) => (
              <StaggerItem key={sermon.id}>
                <SermonCard sermon={sermon} locale={locale} />
              </StaggerItem>
            ))}
          </StaggerGroup>
        )}
      </Section>
    </div>
  );
}
