/**
 * The blurred preview a Portal image shows until the real one arrives.
 *
 * Every image the Portal serves comes with a `blurDataURL` - a tiny base64 JPEG
 * of itself. Without it a photograph from the API is an empty box until the
 * image optimiser has fetched the original from the Portal's small server and
 * resized it, which for a large original is seconds; with it the reader sees
 * the picture's colours and shapes at once, sharpening when it lands.
 *
 * Spread onto a `next/image`: `<Image src={x.url} {...blurProps(x)} />`. An
 * asset without one (the bundled mock data) gets nothing, and behaves as before.
 */
export function blurProps(
  asset: { blurDataURL?: string | null } | null | undefined,
): { placeholder: "blur"; blurDataURL: string } | Record<string, never> {
  return asset?.blurDataURL
    ? { placeholder: "blur", blurDataURL: asset.blurDataURL }
    : {};
}
