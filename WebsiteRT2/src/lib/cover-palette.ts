/**
 * Colours for a player, taken from its cover image.
 *
 * Read from the image's `blurDataURL` - the tiny base64 JPEG the Portal sends
 * with every image - rather than from the image itself: it is already in the
 * page (no second download), and a `data:` URL never taints the canvas, where
 * the full image on the API's origin would without CORS headers.
 *
 * Two colours come out of it:
 *   - the *accent*: the cover's most vivid hue, lifted to a lightness a play
 *     button can carry, with a text colour that stays legible on it;
 *   - the *ground*: the cover's overall hue, taken down to near-black, for
 *     the player's background - so a warm cover gives a warm dark card and a
 *     blue one a blue one, as podcast apps do.
 *
 * A cover with no colour to speak of (a black-and-white photograph) yields no
 * accent, and the player keeps the church's brand colour.
 */
export interface CoverPalette {
  accent?: string;
  accentGlow?: string;
  accentSoft?: string;
  onAccent?: string;
  ground1: string;
  ground2: string;
  ground3: string;
}

interface Hsl {
  h: number;
  s: number;
  l: number;
}

function rgbToHsl(r: number, g: number, b: number): Hsl {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s, l };
}

function hslToRgb({ h, s, l }: Hsl): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255)) as [number, number, number];
}

const css = (hsl: Hsl) =>
  `hsl(${hsl.h.toFixed(1)} ${(hsl.s * 100).toFixed(1)}% ${(hsl.l * 100).toFixed(1)}%)`;

/** WCAG relative luminance of an HSL colour. */
function luminance(hsl: Hsl) {
  const [r, g, b] = hslToRgb(hsl).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The palette of already-decoded pixels (RGBA, as `getImageData` returns). */
export function paletteFromPixels(data: Uint8ClampedArray): CoverPalette | null {
  // Hue in twelve 30° bins: how vivid each is, and its average colour.
  const bins = Array.from({ length: 12 }, () => ({ weight: 0, r: 0, g: 0, b: 0 }));
  // The overall hue, as a circular mean weighted by saturation.
  let sx = 0;
  let sy = 0;
  let sWeight = 0;
  let pixels = 0;
  let satSum = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const hsl = rgbToHsl(r, g, b);
    pixels++;
    satSum += hsl.s;

    const rad = (hsl.h * Math.PI) / 180;
    const w = hsl.s * (1 - Math.abs(hsl.l - 0.5));
    sx += Math.cos(rad) * w;
    sy += Math.sin(rad) * w;
    sWeight += w;

    // Vivid: enough colour, neither near-black nor near-white.
    if (hsl.s > 0.22 && hsl.l > 0.16 && hsl.l < 0.88) {
      const vivid = hsl.s * hsl.s * (1 - Math.abs(hsl.l - 0.55) * 1.4);
      if (vivid <= 0) continue;
      const bin = bins[Math.floor(hsl.h / 30) % 12];
      bin.weight += vivid;
      bin.r += r * vivid;
      bin.g += g * vivid;
      bin.b += b * vivid;
    }
  }

  if (!pixels) return null;

  const meanSat = satSum / pixels;
  const hue = sWeight > 0 ? ((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360 : 0;

  const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  // A vivid hue must be more than a few stray pixels to set the accent.
  const hasAccent = best.weight > pixels * 0.012;

  let accent: Hsl | null = null;
  if (hasAccent) {
    const raw = rgbToHsl(best.r / best.weight, best.g / best.weight, best.b / best.weight);
    accent = { h: raw.h, s: clamp(raw.s, 0.5, 0.82), l: 0.58 };
  }

  // The ground: the cover's own hue when it has one, else the accent's, kept
  // quiet - a tint in a near-black, never a coloured card.
  const groundHue = sWeight > 0 && meanSat > 0.08 ? hue : (accent?.h ?? 300);
  const groundSat = clamp(meanSat * 0.9, 0.12, 0.34);
  const ground = (l: number): Hsl => ({ h: groundHue, s: groundSat, l });

  return {
    ...(accent
      ? {
          accent: css(accent),
          accentGlow: css({ ...accent, l: 0.66 }),
          accentSoft: css({ ...accent, s: accent.s * 0.85, l: 0.8 }),
          // Dark text on a light accent (gold, sky), white on a deep one.
          onAccent: luminance(accent) > 0.36 ? "#17121b" : "#ffffff",
        }
      : {}),
    ground1: css(ground(0.17)),
    ground2: css(ground(0.11)),
    ground3: css(ground(0.065)),
  };
}

/** Decodes `src` (ideally a `data:` URL) on a small canvas and reads its palette. */
export function paletteFromImage(src: string): Promise<CoverPalette | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (!src.startsWith("data:")) img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, size, size);
        resolve(paletteFromPixels(ctx.getImageData(0, 0, size, size).data));
      } catch {
        // A tainted canvas (an image served without CORS): keep the defaults.
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
