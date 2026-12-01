import { GALLERY_ALBUMS } from "@/data/gallery.mock";
import type { FellowshipSlug, GalleryAlbum } from "@/types/content";

import { cleanAlbum, isPlaceholderSlug } from "./guards";
import { apiGet, apiGetOrNull } from "./http";

/** F-003/F-004: drop seed albums and demo media before anything renders them. */
const clean = (albums: GalleryAlbum[]) =>
  albums.map(cleanAlbum).filter((a): a is GalleryAlbum => a !== null);

const newestFirst = (a: GalleryAlbum, b: GalleryAlbum) =>
  new Date(b.date).getTime() - new Date(a.date).getTime();

const TAGS = ["gallery"];

export function getGallery(limit?: number): Promise<GalleryAlbum[]> {
  return apiGet<GalleryAlbum[]>("/gallery", {
    params: { limit: limit ? limit + 3 : undefined },
    tags: TAGS,
    fallback: () => {
      const albums = [...GALLERY_ALBUMS].sort(newestFirst);
      return albums;
    },
  }).then((albums) => {
    const kept = clean(albums);
    return limit ? kept.slice(0, limit) : kept;
  });
}

export function getAlbumBySlug(slug: string): Promise<GalleryAlbum | null> {
  return apiGetOrNull<GalleryAlbum>(`/gallery/${slug}`, {
    tags: TAGS,
    fallback: () => GALLERY_ALBUMS.find((a) => a.slug === slug) ?? null,
  }).then((album) => (album ? cleanAlbum(album) : null));
}

export function getAlbumsByFellowship(
  fellowshipSlug: FellowshipSlug,
): Promise<GalleryAlbum[]> {
  /*
   * A fellowship's gallery holds only the albums tagged with that fellowship
   * (the album's "Fellowship" in the Portal). Churchwide albums stay in the
   * main gallery and are no longer repeated on every fellowship's page.
   *
   * The API's `?fellowship=` still answers with its own albums *plus* every
   * churchwide one (contract §5.3), and the legacy import marked all of the
   * archive churchwide - so every fellowship showed all sixteen albums. The
   * rule is applied here, on what comes back, so it holds whatever the API
   * returns. The query is kept: it still narrows the response.
   */
  return apiGet<GalleryAlbum[]>("/gallery", {
    params: { fellowship: fellowshipSlug },
    tags: TAGS,
    fallback: () => [...GALLERY_ALBUMS].sort(newestFirst),
  }).then((albums) =>
    clean(albums).filter((album) => album.fellowshipSlug === fellowshipSlug),
  );
}

/** Slugs for `generateStaticParams`. */
export function getAlbumSlugs(): Promise<string[]> {
  return apiGet<string[]>("/gallery/slugs", {
    tags: TAGS,
    fallback: () => GALLERY_ALBUMS.map((a) => a.slug),
  }).then((slugs) => slugs.filter((slug) => !isPlaceholderSlug(slug)));
}
