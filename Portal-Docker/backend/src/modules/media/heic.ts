import { BadRequestException, Logger } from "@nestjs/common";
import { fork, type ChildProcess } from "node:child_process";
import { open, readFile } from "node:fs/promises";
import { setPriority } from "node:os";
import { join } from "node:path";

import type { HeicJob, HeicResult } from "./heic.worker";

/**
 * HEIC / HEIF - what an iPhone camera saves by default - made into a JPEG
 * the whole web can show, without straining a 1 OCPU / 1 GB server.
 *
 * - Converted in a separate process at the lowest CPU priority, so page
 *   requests and the database are always served first (see `heic.worker.ts`).
 * - That process is ended once idle, which is what gives its memory back -
 *   the WebAssembly decoder's heap otherwise stays at its peak for good.
 * - One photo at a time: a burst of uploads queues rather than stacking
 *   several decodes in memory together.
 * - Size and dimensions are checked before any pixels are decoded; oversized
 *   photos (an iPhone Pro's 48 MP mode) are refused with advice.
 * - Resized to `HEIC_MAX_EDGE` - the website never shows more - which also
 *   makes the thumbnail and blur work that follows several times cheaper.
 *   Location and other EXIF data are dropped on the way.
 *
 * Tunable: HEIC_MAX_EDGE (px, default 2560), HEIC_MAX_MEGAPIXELS (default 25),
 * HEIC_WORKER_IDLE_MS (default 20000).
 */

const MAX_EDGE = Number(process.env.HEIC_MAX_EDGE ?? 2560);
const MAX_PIXELS = Number(process.env.HEIC_MAX_MEGAPIXELS ?? 25) * 1_000_000;
const IDLE_MS = Number(process.env.HEIC_WORKER_IDLE_MS ?? 20_000);
/** A ceiling on the converter's JavaScript heap; the decode itself lives in WebAssembly. */
const WORKER_HEAP_MB = 192;
/** A photo that has not converted in this long is not going to. */
const JOB_TIMEOUT_MS = 120_000;

const logger = new Logger("HeicConverter");

const HEIC_MIMES = new Set(["image/heic", "image/heif", "image/heic-sequence", "image/heif-sequence"]);
const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

/** By declared type, by name (browsers outside Apple's often send `application/octet-stream`), or by its `ftyp` brand. */
/**
 * The first `n` bytes of an upload, wherever it is: in memory, or - the
 * production path, which streams uploads to disk to keep them off a 1 GB
 * heap - in the temporary file multer wrote. Only `n` bytes are read.
 */
export async function headBytes(file: Express.Multer.File, n = 12): Promise<Buffer> {
  if (file.buffer?.length) return file.buffer.subarray(0, n);
  if (!file.path) return Buffer.alloc(0);
  const handle = await open(file.path, "r");
  try {
    const head = Buffer.alloc(n);
    const { bytesRead } = await handle.read(head, 0, n, 0);
    return head.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** By declared type, by name (browsers outside Apple's often send `application/octet-stream`), or by its `ftyp` brand. */
export async function isHeic(file: Express.Multer.File): Promise<boolean> {
  if (HEIC_MIMES.has(file.mimetype) || /\.hei[cf]$/i.test(file.originalname ?? "")) return true;
  const head = await headBytes(file);
  return (
    head.subarray(4, 8).toString("latin1") === "ftyp" &&
    HEIC_BRANDS.has(head.subarray(8, 12).toString("latin1"))
  );
}

let child: ChildProcess | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let queue: Promise<unknown> = Promise.resolve();

function converter(): ChildProcess {
  if (idleTimer) clearTimeout(idleTimer);
  if (child && child.connected) return child;

  const spawned = fork(join(__dirname, "heic.worker.js"), [], {
    // Structured clone, so the JPEG travels as bytes rather than as JSON.
    serialization: "advanced",
    execArgv: [`--max-old-space-size=${WORKER_HEAP_MB}`],
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  try {
    // 19 is the lowest priority there is; on Windows it maps to "idle".
    if (spawned.pid) setPriority(spawned.pid, 19);
  } catch (error) {
    logger.warn(`Could not lower the HEIC converter's priority: ${(error as Error).message}`);
  }
  spawned.on("exit", () => {
    if (child === spawned) child = null;
  });
  child = spawned;
  return spawned;
}

/** Ends the converter - and every byte it used - once nothing has come in for a while. */
function scheduleIdleExit() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    child?.kill();
    child = null;
  }, IDLE_MS);
  idleTimer.unref();
}

function runJob(buffer: Buffer): Promise<HeicResult> {
  return new Promise((resolve, reject) => {
    const proc = converter();
    const timeout = setTimeout(() => {
      cleanup();
      proc.kill();
      reject(new Error("HEIC conversion timed out"));
    }, JOB_TIMEOUT_MS);
    const onMessage = (result: HeicResult) => {
      cleanup();
      resolve(result);
    };
    const onExit = () => {
      cleanup();
      reject(new Error("HEIC converter stopped"));
    };
    const cleanup = () => {
      clearTimeout(timeout);
      proc.off("message", onMessage);
      proc.off("exit", onExit);
    };
    proc.on("message", onMessage);
    proc.on("exit", onExit);
    const job: HeicJob = { buffer: new Uint8Array(buffer), maxPixels: MAX_PIXELS, maxEdge: MAX_EDGE };
    proc.send(job);
  });
}

async function convert(file: Express.Multer.File): Promise<Express.Multer.File> {
  let result: HeicResult;
  try {
    // Streamed to disk, or held in memory: the photo is within the 15 MB photo
    // limit either way (checked before conversion), so reading it is cheap.
    const input = file.buffer?.length ? file.buffer : await readFile(file.path);
    result = await runJob(input);
  } catch (error) {
    logger.warn(`HEIC conversion failed: ${(error as Error).message}`);
    throw new BadRequestException("That HEIC photo could not be converted. Please try again, or upload it as a JPEG.");
  } finally {
    scheduleIdleExit();
  }

  if (!result.ok) {
    if (result.reason === "too-large") {
      const mp = Math.round(((result.width ?? 0) * (result.height ?? 0)) / 1_000_000);
      throw new BadRequestException(
        `That photo is ${mp} megapixels - too large to convert here. On the iPhone, ` +
          `share it as a JPEG ("Most Compatible") or take it in 12 MP, then upload again.`,
      );
    }
    throw new BadRequestException("That file is not a readable HEIC photo, whatever its name says.");
  }

  const jpeg = Buffer.from(result.jpeg.buffer, result.jpeg.byteOffset, result.jpeg.byteLength);
  // Without `path`: the JPEG lives in memory, so it is written into place rather
  // than moved, and the original HEIC's temporary file is left for the caller
  // to delete.
  const { path: _original, ...rest } = file;
  void _original;
  return {
    ...rest,
    buffer: jpeg,
    size: jpeg.length,
    mimetype: "image/jpeg",
    originalname: (file.originalname ?? "photo").replace(/\.hei[cf]$/i, "") + ".jpg",
    // multer types `path` as always present; for this in-memory file it is
    // deliberately absent (see above), which is what the store step checks.
  } as Express.Multer.File;
}

/** Queued: one HEIC is being converted at a time. */
export function heicToJpeg(file: Express.Multer.File): Promise<Express.Multer.File> {
  const turn = queue.then(() => convert(file));
  queue = turn.catch(() => undefined);
  return turn;
}
