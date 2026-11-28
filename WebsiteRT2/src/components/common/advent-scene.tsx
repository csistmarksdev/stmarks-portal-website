"use client";

import { useTranslations } from "next-intl";

import { useLiturgicalSeason } from "@/components/common/liturgical-season";
import { adventWeek } from "@/lib/liturgical-year";

/** The wreath's four candles, left to right, and the week each is first lit. */
const CANDLES = [
  { x: 548, week: 1, rose: false },
  { x: 584, week: 2, rose: false },
  // The third Sunday - Gaudete, "rejoice" - lights the rose candle.
  { x: 616, week: 3, rose: true },
  { x: 652, week: 4, rose: false },
] as const;

/** Where the candles stand, and how tall they are. */
const BASE = 86;
const HEIGHT = 24;

/**
 * The Advent frieze - a wreath at the foot of the site.
 *
 * Drawn in the same hand as the Christmas and Lent friezes - fine line on the
 * footer's ink, at the hairline weight of every rule on the site - and kept
 * deliberately sparse, because Advent is the waiting and not yet the feast.
 * Nothing is hung: the two firs are bare of baubles, there is no snow and no
 * snowman. What there is, at the centre, is the Advent wreath, with **as many
 * candles lit as weeks of Advent have come** - one on Advent Sunday, two from
 * the second Sunday, the rose candle on the third (Gaudete), all four in the
 * last week - and the white Christ candle in the middle, unlit until Christmas.
 * Far off, a star stands over a small town on a hill: Bethlehem, where the
 * waiting is going.
 *
 * Above it, scripture rather than a wish - Isaiah 40:3, the voice in the
 * wilderness read through the Advent Sundays - and which week it is, in the
 * reader's language.
 *
 * Decorative and declared as such (the picture is `aria-hidden`; the verse is
 * real text). Nothing in it animates: a lit candle is still.
 */
export function AdventScene() {
  const season = useLiturgicalSeason();
  const t = useTranslations("season.advent");

  if (season !== "advent") return null;

  // Rendered only in the browser (the season is not known on the server), so
  // today's date here is the reader's own.
  const week = adventWeek(new Date());

  return (
    <div className="relative">
      <p className="relative z-10 flex flex-col items-center gap-4 px-6 pb-2 text-center">
        <span className="flex items-center gap-4">
          <span aria-hidden className="h-px w-10 rule-section sm:w-16" />
          {/* A single flame between the rules - the candle of the week. */}
          <span aria-hidden className="text-accent-200/80">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-4"
            >
              <path
                d="M12 3c-3 4.5-4.5 7.2-4.5 9.6a4.5 4.5 0 0 0 9 0C16.5 10.2 15 7.5 12 3z"
                className="fill-current/25"
              />
              <path d="M12 17.1v3.4" />
            </svg>
          </span>
          <span aria-hidden className="h-px w-10 rule-section sm:w-16" />
        </span>

        <span className="max-w-[22ch] text-balance font-display text-[clamp(1.25rem,2vw+0.75rem,1.875rem)] font-[500] italic leading-[1.35] tracking-[-0.015em] text-white/90 sm:max-w-[28ch]">
          {t("greeting")}
        </span>

        <span className="label text-white/45">
          {t("reference")}
          <span aria-hidden className="mx-2">
            ·
          </span>
          {t("week", { week })}
        </span>
      </p>

      <div
        aria-hidden
        className="pointer-events-none relative -mb-px h-28 w-full select-none sm:h-36 lg:h-44"
      >
        <svg
          viewBox="0 0 1200 100"
          /* Bottom-anchored `slice`, every figure between y=20 and y=100, for
             the reason given on the Christmas frieze: on a wide monitor the
             excess is cropped off the top. */
          preserveAspectRatio="xMidYMax slice"
          className="absolute inset-0 size-full"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {/* The ground, in two gentle lines. */}
          <path
            d="M0 84Q150 78 300 82T600 81T900 83T1200 80V100H0Z"
            className="fill-white/[0.03] stroke-white/20"
          />
          <path
            d="M0 92Q200 88 400 91T800 90T1200 92V100H0Z"
            className="fill-white/[0.02] stroke-white/12"
          />

          {/* --- two firs, bare: nothing is hung until Christmas ------------
              Shifted in from the edge: the frieze is scaled to cover, and on a
              desktop that crops ~190 view-box units off each side. */}
          <g transform="translate(190 0)">
            <g className="stroke-white/28">
              <path d="M150 40 L139 56 L145 56 L133 72 L167 72 L155 56 L161 56 Z" />
              <path d="M150 72v10" strokeWidth="1.75" />
            </g>
            <g className="stroke-white/18">
              <path d="M206 52 L198 64 L202 64 L193 76 L219 76 L210 64 L214 64 Z" />
              <path d="M206 76v8" strokeWidth="1.5" />
            </g>
          </g>

          {/* --- the Advent wreath ------------------------------------------
              An evergreen ring seen a little from above, with the four candles
              of the Sundays and the Christ candle at the centre. */}
          <g className="stroke-white/40">
            <ellipse
              cx="600"
              cy="89"
              rx="74"
              ry="9"
              className="fill-white/[0.04]"
            />
            <ellipse
              cx="600"
              cy="89"
              rx="54"
              ry="5.5"
              className="stroke-white/18"
            />
          </g>
          {/* the greenery round the ring */}
          <g className="stroke-white/25" strokeWidth="1">
            <path d="M532 86l-6-3M540 92l-7 1M560 95l-5 3M590 97l-2 3M622 97l3 3M650 95l6 2M668 91l7 1M672 85l6-3M560 82l-4-4M640 82l4-4" />
          </g>
          {/* a few berries in the greenery, in the season's red */}
          <g className="stroke-accent-300/70">
            <circle cx="537" cy="90" r="1.6" className="fill-current/40" />
            <circle cx="663" cy="92" r="1.6" className="fill-current/40" />
            <circle cx="602" cy="97" r="1.6" className="fill-current/40" />
          </g>

          {/* the Christ candle: white, taller, unlit until Christmas */}
          <g className="stroke-white/45">
            <path
              d={`M594 ${BASE}V${BASE - HEIGHT - 8}h12V${BASE}`}
              className="fill-white/[0.06]"
            />
            <path d={`M600 ${BASE - HEIGHT - 8}v-3`} strokeWidth="1" />
          </g>

          {/* the four candles of the Sundays */}
          {CANDLES.map(({ x, week: lightsOn, rose }) => {
            const lit = week >= lightsOn;
            const top = BASE - HEIGHT;
            return (
              <g key={x}>
                <path
                  d={`M${x - 5} ${BASE}V${top}h10V${BASE}`}
                  className={
                    rose
                      ? "fill-rose-300/10 stroke-rose-300/70"
                      : "fill-white/[0.05] stroke-white/45"
                  }
                />
                {/* the wick */}
                <path
                  d={`M${x} ${top}v-2.5`}
                  className="stroke-white/50"
                  strokeWidth="1"
                />
                {lit ? (
                  <>
                    {/* a soft glow round the flame */}
                    <circle
                      cx={x}
                      cy={top - 7}
                      r="9"
                      className="fill-amber-200/[0.08] stroke-none"
                    />
                    <path
                      d={`M${x} ${top - 2.5}c-3.2-2.8-3.6-6.4 0-11.5c3.6 5.1 3.2 8.7 0 11.5z`}
                      className="fill-amber-200/40 stroke-amber-200/90"
                      strokeWidth="1"
                    />
                  </>
                ) : null}
              </g>
            );
          })}

          {/* --- the star, and Bethlehem under it, shifted in from the edge -- */}
          <g transform="translate(-150 0)">
            <g className="stroke-accent-200/80">
              <path
                d="M1000 22l2.2 5.4 5.4 2.2-5.4 2.2-2.2 5.4-2.2-5.4-5.4-2.2 5.4-2.2z"
                className="fill-current/25"
              />
            </g>
            {/* its light, falling toward the town */}
            <path
              d="M1000 38V62"
              className="stroke-accent-200/25"
              strokeWidth="1"
              strokeDasharray="1 4"
            />
            <g className="stroke-white/30">
              {/* a hill, and the town on it: flat roofs and one dome */}
              <path d="M930 82Q980 70 1060 80" />
              <path d="M958 78v-9h12v8M972 76v-12h14v11M988 75v-8a7 7 0 0 1 14 0v8M1004 75v-10h12v11M1018 77v-7h10v8" />
              <path d="M977 69h4M1008 70h4" className="stroke-amber-200/50" />
            </g>
          </g>
        </svg>
      </div>
    </div>
  );
}
