/**
 * The locale set, with no dependencies.
 *
 * Split out of `routing.ts` for one reason: `next.config.ts` needs it, to build
 * the redirects from the old section paths to their chapter of the single page,
 * and `routing.ts` cannot be imported there without pulling `next-intl` into
 * the config's module graph. The config is evaluated before the app is built,
 * by a different bundler pass, and it has no business dragging a framework
 * dependency along for the sake of two string constants.
 *
 * `routing.ts` re-exports everything here, so nothing else needs to know this
 * file exists - keep importing `locales`, `defaultLocale` and `Locale` from
 * `@/i18n/routing` as before.
 */
export const locales = ["en", "ta"] as const;

export type Locale = (typeof locales)[number];

/**
 * English is the default.
 *
 * English is served from `/` and Tamil from `/ta`. The sitemap, the canonical
 * tags, the legacy-path redirects, the proxy and the fallback pages all derive
 * their prefixes from this constant rather than hard-coding a locale, so the
 * default can be switched back here in one line.
 */
export const defaultLocale: Locale = "en";
