"use client";

import { ChevronLeft, ChevronRight, Maximize, Minimize, Play, X } from "lucide-react";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { Locale } from "@/i18n/routing";
import { localize } from "@/lib/localize";
import { cn } from "@/lib/utils";
import { blurProps } from "@/lib/image-blur";
import { thumbnailOf } from "@/lib/portal-media";
import { PageNav } from "@/components/common/page-nav";
import { usePageParam } from "@/hooks/use-page-param";
import { useLenis } from "@/providers/lenis-provider";
import type { GalleryPhoto, GalleryVideo } from "@/types/content";

export interface PhotoGridProps {
  photos: GalleryPhoto[];
  locale: Locale;
  className?: string;
}

type Provider = "file" | "youtube" | "vimeo";

/**
 * Photographs per page of the grid.
 *
 * An album can hold well over a hundred (the new church's construction has
 * 145), and a grid of all of them was ~11,000px tall: slow to lay out, a long
 * way to the footer - and taller than the reveal it sits in could ever see
 * enough of to play, so it stayed invisible. Twelve, six across on a wide
 * screen, is a page that fits one screen: two rows on a desktop, three on a
 * laptop, six on a phone.
 */
const PAGE_SIZE = 12;



/** Which player an item needs - honour an explicit provider, else read the URL. */
function resolveProvider(video: GalleryVideo): Provider {
  if (video.provider) return video.provider;
  if (/(?:youtube\.com|youtu\.be)/i.test(video.url)) return "youtube";
  if (/vimeo\.com/i.test(video.url)) return "vimeo";
  return "file";
}

function youTubeId(url: string): string | null {
  return url.match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/)([\w-]{11})/)?.[1] ?? null;
}

function vimeoId(url: string): string | null {
  return url.match(/vimeo\.com\/(?:video\/)?(\d+)/)?.[1] ?? null;
}

/** Autoplaying embed URL for a hosted clip; falls back to the raw URL. */
function embedSrc(video: GalleryVideo, provider: Provider): string {
  if (provider === "youtube") {
    const id = youTubeId(video.url);
    return id
      ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1`
      : video.url;
  }
  if (provider === "vimeo") {
    const id = vimeoId(video.url);
    return id ? `https://player.vimeo.com/video/${id}?autoplay=1` : video.url;
  }
  return video.url;
}

/** Whether this browser can put an element into fullscreen (iPhone Safari cannot). */
const noSubscribe = () => () => {};
function useFullscreenSupported() {
  return useSyncExternalStore(
    noSubscribe,
    () => Boolean(document.fullscreenEnabled),
    () => false,
  );
}

/** Whether the viewer is the element in fullscreen now. */
function useIsFullscreen(target: React.RefObject<HTMLElement | null>) {
  return useSyncExternalStore(
    (onChange) => {
      document.addEventListener("fullscreenchange", onChange);
      return () => document.removeEventListener("fullscreenchange", onChange);
    },
    () => Boolean(target.current) && document.fullscreenElement === target.current,
    () => false,
  );
}

/**
 * A tile of the grid, from the Portal's thumbnail.
 *
 * A tile is at most ~320px, and the 480px WebP the Portal keeps beside every
 * upload is ~20 KB - loaded as it is, it arrives in about a second and never
 * waits on the optimiser fetching a multi-megabyte original from the Portal's
 * small server. If a thumbnail is ever missing, the original stands in.
 */
function GridThumb({ photo, alt }: { photo: GalleryPhoto; alt: string }) {
  const thumb = thumbnailOf(photo.image.url);
  const [failed, setFailed] = useState(false);
  const useThumb = Boolean(thumb) && !failed;
  return (
    <Image
      src={useThumb ? thumb! : photo.image.url}
      unoptimized={useThumb}
      onError={useThumb ? () => setFailed(true) : undefined}
      {...blurProps(photo.image)}
      alt={alt}
      fill
      sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, (max-width: 1280px) 25vw, 17vw"
      className="object-cover transition-transform duration-500 ease-[var(--ease-out-expo)] group-hover:scale-110"
    />
  );
}

/**
 * The photograph in the viewer, and what is shown until it has arrived.
 *
 * A full-screen photograph is the largest image on the site and the slowest:
 * the original is fetched from the Portal's small server and resized before a
 * byte reaches the reader, which for a big original is seconds. So the stage
 * is never blank - the photo's own blurred preview fills its shape at once,
 * a spinner and a word say it is coming, and the photograph fades in over
 * both when it lands. Remounted per photo (`key`), so each starts afresh.
 */
function LightboxImage({
  photo,
  alt,
  loadingLabel,
}: {
  photo: GalleryPhoto;
  alt: string;
  loadingLabel: string;
}) {
  const [loaded, setLoaded] = useState(false);
  const blur = photo.image.blurDataURL;

  return (
    <>
      {blur ? (
        // eslint-disable-next-line @next/next/no-img-element -- a data: URL, nothing to optimise
        <img
          src={blur}
          alt=""
          aria-hidden
          className={cn(
            "absolute inset-0 h-full w-full scale-[1.02] object-contain blur-xl transition-opacity duration-500",
            loaded ? "opacity-0" : "opacity-70",
          )}
        />
      ) : null}

      {!loaded ? (
        <div role="status" className="absolute inset-0 z-10 grid place-items-center">
          <div className="flex flex-col items-center gap-3 rounded-2xl bg-black/35 px-5 py-4 backdrop-blur-sm">
            <span
              aria-hidden
              className="size-9 animate-spin rounded-full border-[3px] border-white/20 border-t-white motion-reduce:animate-none"
            />
            <span className="text-sm text-white/85">{loadingLabel}</span>
          </div>
        </div>
      ) : null}

      <Image
        src={photo.image.url}
        alt={alt}
        fill
        sizes="100vw"
        priority
        onLoad={() => setLoaded(true)}
        className={cn(
          "object-contain transition-opacity duration-500",
          loaded ? "opacity-100" : "opacity-0",
        )}
      />
    </>
  );
}

/**
 * Masonry-ish media grid with a lightbox that pages through both photographs
 * and videos, the way Google Photos mixes stills and clips. Video items carry a
 * play badge in the grid; in the lightbox a file clip plays inline through the
 * HTML5 player and a YouTube/Vimeo link is embedded.
 *
 * Keyboard: arrow keys move between items, Escape closes (handled by Radix).
 */
export function PhotoGrid({ photos, locale, className }: PhotoGridProps) {
  const t = useTranslations("gallery.lightbox");
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const { scrollToHash } = useLenis();

  const isOpen = activeIndex !== null;

  /*
   * Fullscreen: the viewer itself, not the page - the browser's bar and the
   * system's taskbar go too, and the photograph has the whole screen. Closing
   * the viewer leaves fullscreen with it.
   */
  const viewerRef = useRef<HTMLDivElement>(null);
  const canFullscreen = useFullscreenSupported();
  const isFullscreen = useIsFullscreen(viewerRef);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void viewerRef.current?.requestFullscreen?.();
  }, []);
  useEffect(() => {
    if (!isOpen && document.fullscreenElement) void document.exitFullscreen();
  }, [isOpen]);
  const pageCount = Math.ceil(photos.length / PAGE_SIZE);
  // In the address (`?page=N`), so a reload or a shared link keeps the page.
  const [page, setPage] = usePageParam(pageCount);
  const first = page * PAGE_SIZE;
  const shown = photos.slice(first, first + PAGE_SIZE);

  /** To another page of the grid, with the grid's top brought into view. */
  function showPage(next: number) {
    setPage(Math.min(pageCount - 1, Math.max(0, next)));
    // After the new page has rendered, so the measurement is of it.
    requestAnimationFrame(() => scrollToHash("#album-photos"));
  }

  /*
   * F-078: focus goes back to the thumbnail when the viewer closes. The dialog
   * content unmounts in the same render that closes it, so Radix had nothing
   * to restore to and focus fell to <body>. The thumbnail of the photo last
   * shown is focused instead (the one the reader arrowed to, not only the one
   * they opened).
   */
  const thumbnails = useRef<(HTMLButtonElement | null)[]>([]);
  const lastIndex = useRef<number | null>(null);
  useEffect(() => {
    if (activeIndex !== null) {
      lastIndex.current = activeIndex;
      return;
    }
    if (lastIndex.current === null) return;
    const target = thumbnails.current[lastIndex.current];
    lastIndex.current = null;
    const frame = requestAnimationFrame(() => target?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [activeIndex]);

  /*
   * The viewer pages through the whole album, not only the page of the grid
   * it was opened from - and the grid follows it, so that on closing, the
   * thumbnail focus returns to is on the page being shown.
   */
  const goTo = useCallback(
    (direction: 1 | -1) => {
      if (activeIndex === null) return;
      const next = (activeIndex + direction + photos.length) % photos.length;
      setActiveIndex(next);
      setPage(Math.floor(next / PAGE_SIZE));
    },
    [activeIndex, photos.length, setPage],
  );

  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") goTo(1);
      if (event.key === "ArrowLeft") goTo(-1);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, goTo]);

  const activePhoto = activeIndex !== null ? photos[activeIndex] : null;
  const activeVideo = activePhoto?.video ?? null;
  const activeProvider = activeVideo ? resolveProvider(activeVideo) : null;
  /*
   * Captions are `LocalizedTextOptional`, so either language may be missing -
   * an editor who writes only English should still see it rather than nothing.
   */
  const caption = activePhoto?.caption
    ? (locale === "ta"
        ? activePhoto.caption.ta || activePhoto.caption.en
        : activePhoto.caption.en || activePhoto.caption.ta
      )?.trim() || null
    : null;

  return (
    <>
      <ul
        id="album-photos"
        className={cn(
          "grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-6",
          className,
        )}
      >
        {shown.map((photo, offset) => {
          // The index in the whole album - what the viewer and focus use.
          const index = first + offset;
          const alt = localize(photo.image.alt, locale);

          return (
            <li key={photo.id}>
              <button
                ref={(node) => {
                  thumbnails.current[index] = node;
                }}
                type="button"
                onClick={() => setActiveIndex(index)}
                aria-label={
                  photo.video ? `${t("playVideo")}: ${alt}` : undefined
                }
                className="group relative block aspect-square w-full overflow-hidden rounded-xl bg-sand-200"
              >
                <GridThumb photo={photo} alt={photo.video ? "" : alt} />
                <span
                  aria-hidden
                  className="absolute inset-0 bg-sand-950/0 transition-colors duration-300 group-hover:bg-sand-950/20"
                />

                {/* Play badge marks a video, echoing YouTube / Google Photos. */}
                {photo.video ? (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 grid place-items-center"
                  >
                    <span className="grid size-12 place-items-center rounded-full bg-sand-950/55 text-white ring-1 ring-white/30 backdrop-blur-sm transition-transform duration-300 ease-[var(--ease-out-expo)] group-hover:scale-110 sm:size-14">
                      <Play className="size-5 translate-x-0.5 fill-current sm:size-6" />
                    </span>
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>

      <PageNav
        page={page}
        pageCount={pageCount}
        onChange={showPage}
        label={t("pages")}
        summary={t("showing", {
          from: first + 1,
          to: first + shown.length,
          total: photos.length,
        })}
        className="mt-8 sm:mt-10"
      />

      <Dialog
        open={isOpen}
        onOpenChange={(open) => !open && setActiveIndex(null)}
      >
        {activePhoto ? (
          <DialogContent
            ref={viewerRef}
            showClose={false}
            /* Full-bleed: reset the centred-card positioning to a viewport-
               filling column so the viewer covers the screen like a photos app. */
            className="left-0 top-0 flex h-dvh max-w-none translate-x-0 translate-y-0 flex-col"
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <DialogTitle className="sr-only">
              {`${activeVideo ? t("video") : t("label")}: ${localize(activePhoto.image.alt, locale)}`}
            </DialogTitle>

            {/* Top bar: counter and close, above the stage. */}
            <div className="relative z-20 flex items-center justify-between gap-4 px-4 py-4 sm:px-6">
              <p aria-live="polite" className="text-sm font-medium text-white/80">
                {t("counter", {
                  current: (activeIndex ?? 0) + 1,
                  total: photos.length,
                })}
              </p>

              <div className="flex items-center gap-2">
                {canFullscreen ? (
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    aria-label={isFullscreen ? t("exitFullscreen") : t("fullscreen")}
                    title={isFullscreen ? t("exitFullscreen") : t("fullscreen")}
                    className="grid size-11 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
                  >
                    {isFullscreen ? (
                      <Minimize aria-hidden className="size-5" />
                    ) : (
                      <Maximize aria-hidden className="size-5" />
                    )}
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => setActiveIndex(null)}
                  aria-label={t("close")}
                  className="grid size-11 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
                >
                  <X aria-hidden className="size-5" />
                </button>
              </div>
            </div>

            {/* Stage: the media fills the screen, letterboxed over the dark
                backdrop; a file clip and a YouTube/Vimeo embed both play here. */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-6 sm:px-16">
              {activeVideo && activeProvider === "file" ? (
                <video
                  // Remount on navigation so the previous clip stops and the
                  // new one autoplays from the start.
                  key={activeIndex}
                  src={activeVideo.url}
                  poster={activePhoto.image.url}
                  controls
                  autoPlay
                  playsInline
                  className="max-h-full max-w-full rounded-lg bg-black object-contain"
                />
              ) : activeVideo ? (
                <div className="aspect-video w-full max-w-5xl overflow-hidden rounded-lg bg-black shadow-2xl">
                  <iframe
                    key={activeIndex}
                    src={embedSrc(activeVideo, activeProvider!)}
                    title={localize(activePhoto.image.alt, locale)}
                    allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                    allowFullScreen
                    className="h-full w-full"
                  />
                </div>
              ) : (
                <div className="relative mx-auto h-full w-full max-w-7xl">
                  <LightboxImage
                    key={activeIndex}
                    photo={activePhoto}
                    alt={localize(activePhoto.image.alt, locale)}
                    loadingLabel={t("loading")}
                  />
                  {/* The neighbours, fetched while this one is looked at, so
                      the arrows usually land on a photograph already here. */}
                  {photos.length > 1
                    ? [1, -1].map((step) => {
                        const near = photos[(activeIndex! + step + photos.length) % photos.length];
                        return near.video ? null : (
                          <Image
                            key={`near-${near.id}`}
                            src={near.image.url}
                            alt=""
                            aria-hidden
                            fill
                            sizes="100vw"
                            loading="eager"
                            className="pointer-events-none invisible object-contain"
                          />
                        );
                      })
                    : null}
                </div>
              )}

              {photos.length > 1 ? (
                <>
                  <button
                    type="button"
                    onClick={() => goTo(-1)}
                    aria-label={t("previous")}
                    className="absolute left-2 top-1/2 z-20 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white backdrop-blur-sm transition-colors hover:bg-white/20 sm:left-4 sm:size-12"
                  >
                    <ChevronLeft aria-hidden className="size-5 sm:size-6" />
                  </button>

                  <button
                    type="button"
                    onClick={() => goTo(1)}
                    aria-label={t("next")}
                    className="absolute right-2 top-1/2 z-20 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white backdrop-blur-sm transition-colors hover:bg-white/20 sm:right-4 sm:size-12"
                  >
                    <ChevronRight aria-hidden className="size-5 sm:size-6" />
                  </button>
                </>
              ) : null}
            </div>

            {/* The caption an editor wrote in the Portal. It was stored and
                served all along without ever reaching the page - a field that
                changes nothing when filled in is worse than no field. */}
            {caption ? (
              <figcaption className="relative z-20 mx-auto w-full max-w-3xl px-4 pb-6 text-center text-sm leading-relaxed text-white/80 sm:px-6 sm:text-base">
                {caption}
              </figcaption>
            ) : null}
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}
