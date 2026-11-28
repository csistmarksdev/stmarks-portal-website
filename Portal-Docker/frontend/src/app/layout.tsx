import type { Metadata, Viewport } from "next";
import { Fraunces, Inter, Noto_Sans_Tamil, Noto_Serif_Tamil } from "next/font/google";

import { Providers } from "@/lib/providers";
import { THEME_INIT_SCRIPT } from "@/lib/theme";

import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  display: "swap",
  axes: ["opsz"],
});

/*
 * Tamil faces - Inter and Fraunces carry no Tamil, so without these Tamil
 * text falls back to whatever the machine has. Loaded here because next/font
 * only runs in server modules; `preload: false` so no page downloads them
 * until it actually sets Tamil in them (the recording preview does).
 */
const tamilSerif = Noto_Serif_Tamil({
  subsets: ["tamil"],
  weight: ["600", "700"],
  variable: "--font-tamil-serif",
  display: "swap",
  preload: false,
});

const tamilSans = Noto_Sans_Tamil({
  subsets: ["tamil"],
  weight: ["400", "500"],
  variable: "--font-tamil-sans",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: {
    default: "St. Mark's Portal",
    template: "%s | St. Mark's Portal",
  },
  description:
    "Admin CMS for CSI St. Mark's Church, Madipakkam: the single source of truth for the public website.",
  robots: { index: false, follow: false },
  // Lets iOS treat a home-screen shortcut as a standalone app.
  appleWebApp: { capable: true, title: "St. Mark's Portal", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  // `cover` lets the app bar and tab bar reach the edges; the safe-area
  // utilities keep their content clear of the notch and home indicator.
  viewportFit: "cover",
  /*
   * The browser chrome, matched to the page ground so the address bar does not
   * sit as a grey band above a warm page. These are the *compiled* values of
   * `--color-sand-50` and the dark theme's `--background` - a meta tag cannot
   * read a CSS variable, so they are copied by hand and must be re-copied if
   * either token moves.
   */
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8f7f4" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0506" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${fraunces.variable} ${tamilSerif.variable} ${tamilSans.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Sets data-theme before first paint - see THEME_INIT_SCRIPT. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
