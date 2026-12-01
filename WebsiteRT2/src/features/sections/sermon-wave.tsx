"use client";

import {
  motion,
  useInView,
  useMotionTemplate,
  useMotionValue,
  useTransform,
  type MotionValue,
} from "framer-motion";
import { useRef } from "react";

import { Container } from "@/components/ui/container";
import { Eyebrow, Heading, Text } from "@/components/ui/typography";
import { useHeroUnderHeader } from "@/hooks/use-hero-under-header";
import { useIdleClock } from "@/hooks/use-idle-clock";
import { useStillScene } from "@/hooks/use-reduced-motion";
import { useSceneScroll } from "@/hooks/use-scene-scroll";
import { approachRange, pinnedRange } from "@/lib/scroll-offsets";
import { cn } from "@/lib/utils";

export interface SermonWaveProps {
  eyebrow: string;
  title: string;
  subtitle: string;
  /** Describes the picture for assistive tech. */
  label: string;
}

/**
 * How long the stage holds the page, in screens, on top of the one it fills.
 * One, like the shorter stages: by this point of the document the reader has
 * been held several times already.
 */
const HOLD = 1;

/** How many bars the wave is drawn with. */
const BARS = 72;

/** How fast the rings spread from the centre, in cycles per second. */
const RING_SPEED = 0.16;

/** How many rings are out at once. */
const RINGS = 3;

/** Where on the hold the playhead leaves the left edge and reaches the right. */
const PLAY_START = 0.06;
const PLAY_END = 0.84;

/**
 * The height of each bar, 0-1: a voice rather than a tone.
 *
 * A sum of a few sines at unrelated rates, shaped by a slow swell, so it reads
 * as speech - phrases rising and falling, short pauses between them - and
 * never as the regular comb a single sine would draw. Fixed rather than
 * random, so the server and the browser draw the same wave.
 */
const HEIGHTS = Array.from({ length: BARS }, (_, i) => {
  const x = i / (BARS - 1);
  const swell = 0.55 + 0.45 * Math.sin(x * Math.PI); // quieter at the ends
  const voice =
    0.5 +
    0.28 * Math.sin(i * 0.71) +
    0.18 * Math.sin(i * 1.93 + 1.1) +
    0.12 * Math.sin(i * 3.37 + 2.3);
  // Every so often, a breath between phrases.
  const pause = i % 17 === 0 || i % 23 === 11 ? 0.35 : 1;
  // Rounded to a tenth of a percent: the server's and the browser's
  // `Math.sin` can differ in the last digits, and an unrounded height then
  // fails hydration on every bar.
  return Math.round(Math.max(0.08, Math.min(1, voice * swell * pause)) * 1000) / 1000;
});

/**
 * A sermon, being played.
 *
 * Every other chapter opens on a picture of what it holds - doors, a nave, a
 * bulletin table. This one holds recordings, and a recording is something
 * heard, so the picture is the shape of a voice: a wave drawn across a dark
 * screen, with sound going out from the middle of it in rings.
 *
 * Over the hold a playhead crosses it from left to right and the wave lights
 * up behind it, exactly as a player's progress bar fills - the reader's scroll
 * is what plays it. The caption is Romans 10:17, which is the whole reason a
 * church puts its sermons where people can hear them.
 *
 * The lit wave is the same bars as the dim one, clipped to the playhead -
 * one moving edge rather than seventy-two animated bars.
 *
 * Under `prefers-reduced-motion` the wave is drawn already played, with no pin
 * and nothing moving.
 */
export function SermonWave({ eyebrow, title, subtitle, label }: SermonWaveProps) {
  const outerRef = useRef<HTMLDivElement>(null);

  // The bar opens back out over this stage, as over every dark stage.
  useHeroUnderHeader(outerRef);

  // Still on the lite device tier too, not only under reduced motion.
  const shouldReduceMotion = useStillScene();
  const pinned = !shouldReduceMotion;

  const scrollYProgress = useSceneScroll(outerRef, pinnedRange(), pinned);
  const arrival = useSceneScroll(outerRef, approachRange(), pinned);

  /*
   * Arrived already, when still. The still version has nothing to bring in,
   * and a fade tied to the scroll is a restyle on every frame of the approach -
   * the work the lite tier exists to save on a phone.
   */
  const settled = useMotionValue(1);
  const approach = pinned ? arrival : settled;

  const still = useMotionValue(1);
  const drive = pinned ? scrollYProgress : still;

  const inView = useInView(outerRef, { amount: 0.05 });
  const clock = useMotionValue(0);
  useIdleClock(clock, inView && pinned, RING_SPEED);

  /* 0 at the left edge, 1 at the right. */
  const played = useTransform(drive, [PLAY_START, PLAY_END], [0, 1], { clamp: true });
  const playedPercent = useTransform(played, (p) => p * 100);
  /* The lit copy shows everything left of the playhead. */
  const litClip = useMotionTemplate`inset(0 calc(100% - ${playedPercent}%) 0 0)`;
  const headLeft = useMotionTemplate`${playedPercent}%`;
  /* The playhead is there while it travels and steps away once it has played. */
  const headOpacity = useTransform(drive, [PLAY_START, PLAY_START + 0.04, PLAY_END, PLAY_END + 0.06], [0, 1, 1, 0], {
    clamp: true,
  });

  /* The wave comes up on the approach, before anything plays. */
  const dawn = useTransform(approach, [0.1, 0.6], [0, 1], { clamp: true });

  /* The words come with the wave, like the other stages' captions. */
  const copyOpacity = useTransform(approach, [0.35, 0.8], [0, 1], { clamp: true });
  const copyLift = useTransform(approach, [0.35, 0.8], [20, 0], { clamp: true });
  const copyTransform = useMotionTemplate`translate3d(0, ${copyLift}px, 0)`;

  return (
    <div
      ref={outerRef}
      // Hidden altogether in Simple mode - see globals.css.
      data-motion-scene
      style={pinned ? { height: `calc(100svh + ${HOLD * 100}svh)` } : undefined}
      className="relative"
    >
      <motion.div
        role="img"
        aria-label={label}
        // Pinned without `sticky` on iOS Safari 26+ - see GlassPins.
        data-glass-pin={pinned ? "" : undefined}
        className={cn(
          "relative overflow-hidden bg-sand-950",
          pinned ? "sticky top-0 h-[100dvh]" : "h-[80svh] min-h-[30rem]",
        )}
      >
        {/* A low light behind the middle of the wave, where the voice is. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_45%_at_50%_42%,color-mix(in_oklab,var(--color-brand-700)_38%,transparent),transparent_70%)]"
        />

        <motion.div style={{ opacity: dawn }} className="absolute inset-0">
          {/* Sound going out from the middle, ring after ring. */}
          <div aria-hidden className="absolute left-1/2 top-[42%] -translate-x-1/2 -translate-y-1/2">
            {Array.from({ length: RINGS }, (_, index) => (
              <Ring key={index} clock={clock} offset={index / RINGS} />
            ))}
          </div>

          {/* The wave: dim bars, and the same bars lit up to the playhead. */}
          <div className="absolute inset-x-[6%] top-[42%] h-[34vmin] -translate-y-1/2 sm:inset-x-[10%]">
            <Wave tone="dim" />
            <motion.div style={{ clipPath: litClip }} className="absolute inset-0">
              <Wave tone="lit" />
            </motion.div>

            {/* The playhead. */}
            <motion.span
              aria-hidden
              style={{ left: headLeft, opacity: headOpacity }}
              className="absolute -inset-y-[12%] w-px -translate-x-1/2 bg-white shadow-[0_0_18px_4px_color-mix(in_oklab,var(--color-brand-300)_70%,transparent)]"
            />
          </div>
        </motion.div>

        {/* The ground the caption is set on. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-sand-950 via-[color-mix(in_oklab,var(--color-sand-950)_70%,transparent)] to-transparent"
        />

        <Container className="absolute inset-x-0 bottom-0 pb-14 sm:pb-16">
          <motion.div
            style={{ opacity: copyOpacity, transform: copyTransform }}
            className="mx-auto max-w-2xl text-center"
          >
            <Eyebrow tone="onDark">{eyebrow}</Eyebrow>

            <Heading as="h3" level="h2" tone="onDark" className="mt-4 text-balance">
              {title}
            </Heading>

            <span aria-hidden className="mx-auto mt-5 block h-px w-16 rule-gild" />

            <Text size="sm" tone="onDark" className="mt-5 text-pretty">
              {subtitle}
            </Text>
          </motion.div>
        </Container>
      </motion.div>
    </div>
  );
}

/** The bars, mirrored about the middle line as a player's waveform is. */
function Wave({ tone }: { tone: "dim" | "lit" }) {
  return (
    <div aria-hidden className="absolute inset-0 flex items-center justify-between">
      {HEIGHTS.map((height, index) => (
        <span
          key={index}
          style={{ height: `${(height * 100).toFixed(1)}%` }}
          className={cn(
            "w-[0.55%] min-w-[2px] rounded-full",
            tone === "dim"
              ? "bg-white/15"
              : "bg-gradient-to-b from-brand-200 via-white to-brand-200 shadow-[0_0_10px_color-mix(in_oklab,var(--color-brand-300)_55%,transparent)]",
          )}
        />
      ))}
    </div>
  );
}

/** One ring of sound, spreading and fading; `offset` staggers it in the cycle. */
function Ring({ clock, offset }: { clock: MotionValue<number>; offset: number }) {
  const phase = useTransform(clock, (value) => (value + offset) % 1);
  const scale = useTransform(phase, [0, 1], [0.35, 1.6]);
  const opacity = useTransform(phase, [0, 0.15, 1], [0, 0.5, 0]);
  return (
    <motion.span
      style={{ scale, opacity }}
      className="absolute left-1/2 top-1/2 size-[70vmin] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[color-mix(in_oklab,var(--color-brand-300)_60%,transparent)]"
    />
  );
}
