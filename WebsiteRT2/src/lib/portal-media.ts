/**
 * The Portal's ready-made thumbnail of an upload.
 *
 * Every image uploaded to the Portal gets a 480px WebP beside it:
 * `/uploads/images/x.jpg` has `/uploads/thumbs/x.webp`. About 20 KB, against
 * an original that can run to several megabytes - and served as it is, so it
 * never waits on an image optimiser fetching that original from the Portal's
 * small server (the "upstream image response timed out" in development, and
 * the slow first load in production). Right for anything shown at thumbnail
 * size: grid tiles, the player's artwork.
 *
 * Null for anything not shaped like a Portal upload; the caller falls back to
 * the original.
 */
export function thumbnailOf(url: string): string | null {
  const match = url.match(/^(.*\/uploads\/)images\/([^/?#]+)\.[a-z0-9]+$/i);
  return match ? `${match[1]}thumbs/${match[2]}.webp` : null;
}
