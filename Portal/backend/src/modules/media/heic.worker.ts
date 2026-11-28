/**
 * HEIC → JPEG, in a child process of its own.
 *
 * Production runs on one OCPU and 1 GB, and decoding a 12-megapixel iPhone
 * photo is ~2 s of CPU and ~350 MB of memory - nearly all of it the HEVC
 * decode inside libheif's WebAssembly build. So the work lives here, not in
 * the API:
 *
 * - The parent lowers this process to the lowest CPU priority (nice 19), so
 *   when the machine is busy the API, MongoDB and the CMS are served first
 *   and a photo simply converts a little later.
 * - A WebAssembly heap grows to its peak and never shrinks; ending this
 *   process when idle (see `heic.ts`) is what hands that memory back.
 * - Resizing and encoding happen here too, with sharp (native, one thread),
 *   so what crosses back to the API is a ~1 MB JPEG, not 48 MB of pixels.
 */
import sharp from "sharp";

// heic-decode ships no types; the one call used here.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const decode = require("heic-decode") as {
  all(input: { buffer: Uint8Array }): Promise<
    Array<{
      width: number;
      height: number;
      decode(): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
    }> & { dispose(): void }
  >;
};

sharp.concurrency(1);
sharp.cache(false);

export interface HeicJob {
  buffer: Uint8Array;
  maxPixels: number;
  maxEdge: number;
}

export type HeicResult =
  | { ok: true; jpeg: Uint8Array; width: number; height: number }
  | { ok: false; reason: "unreadable" | "too-large"; width?: number; height?: number };

async function run(job: HeicJob): Promise<HeicResult> {
  let images: Awaited<ReturnType<typeof decode.all>> | undefined;
  try {
    images = await decode.all({ buffer: job.buffer });
    const primary = images[0];
    if (!primary) return { ok: false, reason: "unreadable" };

    // Measured before a single pixel is decoded: a 48-megapixel photo is
    // ~200 MB of RGBA on its own, more than this server can spare.
    if (primary.width * primary.height > job.maxPixels) {
      return { ok: false, reason: "too-large", width: primary.width, height: primary.height };
    }

    const { width, height, data } = await primary.decode();
    images.dispose();
    images = undefined;

    const jpeg = await sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
      raw: { width, height, channels: 4 },
    })
      .resize(job.maxEdge, job.maxEdge, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer({ resolveWithObject: true });

    return { ok: true, jpeg: jpeg.data, width: jpeg.info.width, height: jpeg.info.height };
  } catch {
    return { ok: false, reason: "unreadable" };
  } finally {
    images?.dispose();
  }
}

process.on("message", (job: HeicJob) => {
  void run(job).then((result) => process.send?.(result));
});
