import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectModel } from "@nestjs/mongoose";
import type { MediaItem, MediaKind, Paginated } from "@portal/shared";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Model } from "mongoose";
import type { FilterQuery } from "mongoose";
import sharp from "sharp";

import type { AuthenticatedUser } from "../../common/interfaces/authenticated-user";
import { containsInsensitive } from "../../common/utils/mongo";
import { humanFileSize } from "../../common/utils/format";
import {
  inferVideoProvider,
  vimeoId,
  youTubeId,
} from "../../common/utils/video";
import { AuditService } from "../audit/audit.service";
import { headBytes, heicToJpeg, isHeic } from "./heic";
import { MediaEntity, type MediaDocument } from "./schemas/media.schema";
import { slugify } from "../../common/utils/slugify";

const IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/gif",
]);

/**
 * Formats a browser can play in a `<video>` tag - the same set the Website's
 * inline player handles. Anything else would upload happily and then refuse
 * to play, so it is rejected here.
 */
const VIDEO_MIMES = new Set([
  "video/mp4",
  "video/webm",
  "video/ogg",
  "video/quicktime",
]);

/*
 * Image processing sized for a small server (production runs in 1 GB).
 *
 * libvips otherwise starts a thread per core for every operation and keeps an
 * operation cache in memory. An upload's thumbnail and blur preview are
 * one-off work that gains nothing from either, so: one thread, no cache - a
 * steadier CPU and less resident memory. SHARP_CONCURRENCY raises it on a
 * bigger machine.
 */
sharp.concurrency(Number(process.env.SHARP_CONCURRENCY ?? 1));
sharp.cache(false);

/**
 * Formats every browser plays in an `<audio>` tag: recorded sermons and
 * messages. MP3 is what the church's recordings are; M4A is what a phone's
 * voice recorder produces.
 */
const AUDIO_MIMES = new Set(["audio/mpeg", "audio/mp4"]);

/**
 * Whether the bytes really are MP3 / M4A, whatever the upload claimed.
 *
 * The same rule images follow (they must decode with sharp): the declared
 * type is only the client's word. MP3 opens with an ID3 tag or an MPEG frame
 * sync (eleven set bits); M4A is an ISO media file with `ftyp` at offset 4.
 */
function looksLikeAudio(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 12) return false;
  if (mimeType === "audio/mp4") return buffer.subarray(4, 8).toString("latin1") === "ftyp";
  if (buffer.subarray(0, 3).toString("latin1") === "ID3") return true;
  return buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0;
}

const DOCUMENT_MIMES = new Set([
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
]);

const THUMB_WIDTH = 480;
const BLUR_WIDTH = 16;

/**
 * The extension each accepted type is stored under.
 *
 * The stored filename is derived from the *validated* MIME type and never from
 * the name the browser sent. That used to be the other way round - the
 * extension came from `file.originalname`, and only the MIME type was checked
 * against the allow-list - which meant the two could disagree and the filename
 * won:
 *
 *   upload `payload.html` declared as `image/png`
 *     → passes `kindOf()`, because the *declared* type is an image
 *     → stored as `uploads/images/<uuid>.html`
 *     → served back as `text/html`, because static hosting types a file by its
 *       extension
 *
 * and in the container, where one router serves the CMS and the API on a single
 * origin, that is a stored script running on the CMS's own origin. Access
 * tokens live in `localStorage`, so any editor could have taken a super-admin's
 * session by uploading a file and getting them to open it.
 *
 * A fixed map is what closes it: an extension that is never attacker-controlled
 * cannot contradict the type the file is served with.
 */
/**
 * The readable part of a stored file's name, for search engines: the English
 * alt text if there is one, else the uploaded file's own name, slugified -
 * `IMG 2041 (Copy).JPG` with alt "Christmas carol service" becomes
 * `christmas-carol-service`. Only [a-z0-9-] survives, so it can never carry a
 * path, a dot or an extension; the extension still comes from
 * `EXTENSION_FOR_MIME`. Empty when nothing readable is left (a Tamil-only
 * name), and the file is then named by its id alone, as before.
 */
export function readableFileStem(originalName: string, altEn?: string, hint?: string): string {
  const alt = meaningfulName(altEn ?? "");
  const own = meaningfulName(originalName);
  const base = alt || own || hint?.trim() || "";
  return slugify(base).slice(0, 60).replace(/-+$/, "");
}

/**
 * Words that, on their own, describe nothing: what cameras, phones, screen
 * grabbers and video tools call files (`IMG_2041`, `ezgif-frame-033`,
 * `Scene2`, `youtube-poster`), and alt text that only restates the kind of
 * file ("Video thumbnail").
 */
const EMPTY_WORDS = new Set([
  "img", "dsc", "dscn", "dcim", "pxl", "vid", "mvimg", "mov", "gopr",
  "image", "images", "photo", "photos", "picture", "pic", "pics",
  "video", "videos", "clip", "movie", "frame", "frames", "scene", "shot",
  "screenshot", "screen", "capture", "snapshot",
  "whatsapp", "telegram", "signal", "ezgif", "youtube", "vimeo",
  "poster", "thumbnail", "thumb", "cover",
  "untitled", "download", "file", "new", "copy", "final", "edit", "edited",
  "jpg", "jpeg", "png", "webp", "gif", "heic", "mp4", "webm",
]);

/**
 * The text without its file extension, or "" when nothing in it says what
 * the picture is - every word is an empty word or a number.
 */
export function meaningfulName(text: string): string {
  const name = text.trim().replace(/\.(?:jpe?g|png|webp|avif|gif|heic|mp4|webm|ogv|mov|pdf|docx?|xlsx?|pptx?|txt)$/i, "");
  const words = slugify(name).split("-").filter(Boolean);
  // `scene2`, `img2041`: the letters decide, not the number stuck to them.
  const telling = words.filter((word) => {
    const core = word.replace(/\d+/g, "");
    return core.length > 0 && !EMPTY_WORDS.has(core);
  });
  return telling.length ? name : "";
}

const EXTENSION_FOR_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/ogg": ".ogv",
  "video/quicktime": ".mov",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "application/pdf": ".pdf",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "text/plain": ".txt",
};

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private readonly uploadRoot: string;
  private readonly publicUrl: string;
  private readonly maxBytes: number;
  private readonly maxVideoBytes: number;

  constructor(
    @InjectModel(MediaEntity.name) private readonly model: Model<MediaEntity>,
    config: ConfigService,
    private readonly audit: AuditService,
  ) {
    this.uploadRoot = resolve(process.cwd(), config.get<string>("uploadDir", "uploads"));
    this.publicUrl = config.get<string>("publicUrl", "http://localhost:4000");
    this.maxBytes = config.get<number>("maxUploadMb", 15) * 1024 * 1024;
    this.maxVideoBytes = config.get<number>("maxVideoUploadMb", 200) * 1024 * 1024;
  }

  private toItem(doc: MediaDocument): MediaItem {
    const base = `${this.publicUrl}/uploads`;
    return {
      id: doc.id,
      kind: doc.kind,
      url: `${base}/${doc.path}`,
      thumbnailUrl: doc.thumbnailPath ? `${base}/${doc.thumbnailPath}` : undefined,
      filename: doc.filename,
      mimeType: doc.mimeType,
      format: doc.format,
      sizeBytes: doc.sizeBytes,
      size: doc.size,
      width: doc.width,
      height: doc.height,
      blurDataURL: doc.blurDataURL,
      alt: doc.alt,
      createdAt: doc.createdAt?.toISOString?.() ?? new Date().toISOString(),
      updatedAt: doc.updatedAt?.toISOString?.() ?? new Date().toISOString(),
    };
  }

  private kindOf(mimeType: string): MediaKind {
    if (IMAGE_MIMES.has(mimeType)) return "image";
    if (VIDEO_MIMES.has(mimeType)) return "video";
    if (AUDIO_MIMES.has(mimeType)) return "audio";
    if (mimeType === "application/pdf") return "pdf";
    if (DOCUMENT_MIMES.has(mimeType)) return "document";
    throw new BadRequestException(`Unsupported file type: ${mimeType}`);
  }

  /** Video files are far larger than a photo or a bulletin, so they get their own ceiling. */
  /**
   * `stem`, or `stem-2`, `stem-3`… - the first name in `dir` that no file
   * uses, with any extension, and that no renamed file used before (its old
   * address redirects, so it can never be handed out again). Images share one
   * thumbnail folder, so `foo.png` and `foo.jpg` must not both exist.
   */
  private async freeName(dir: string, stem: string): Promise<string> {
    const onDisk = new Set(
      (await readdir(join(this.uploadRoot, dir)).catch(() => [] as string[])).map((file) =>
        file.replace(/\.[^.]*$/, ""),
      ),
    );
    for (let n = 1; ; n += 1) {
      const name = n === 1 ? stem : `${stem}-${n}`;
      if (onDisk.has(name)) continue;
      // `name` is [a-z0-9-] only, so it is safe inside a pattern.
      const pattern = new RegExp(`^${dir}/${name}\\.[^/]+$`);
      const used = await this.model.exists({
        $or: [{ path: pattern }, { previousPaths: pattern }],
      });
      if (!used) return name;
    }
  }

  /** A recorded sermon runs to tens of megabytes, like a video clip, so it shares video's ceiling. */
  private limitFor(kind: MediaKind): number {
    return kind === "video" || kind === "audio" ? this.maxVideoBytes : this.maxBytes;
  }

  /**
   * Stores an upload. Images get intrinsic dimensions, a WebP thumbnail and
   * a base64 blur preview (spec §6 - the Website's `next/image` needs
   * width/height and ideally `blurDataURL`).
   */
  async upload(
    file: Express.Multer.File,
    alt: { en?: string; ta?: string } | undefined,
    actor: AuthenticatedUser,
    nameHint?: string,
  ): Promise<MediaItem> {
    try {
      // An iPhone photograph becomes a JPEG before anything else looks at it -
      // but only once it is known to be within the photo limit, so an
      // oversized file is refused before a second of decoding is spent on it.
      let incoming = file;
      if (await isHeic(file)) {
        if (file.size > this.maxBytes) {
          throw new BadRequestException(
            `That photo is ${humanFileSize(file.size)}; the limit is ${humanFileSize(this.maxBytes)}.`,
          );
        }
        incoming = await heicToJpeg(file);
      }
      return await this.store(incoming, alt, actor, nameHint);
    } finally {
      // A streamed upload's temporary file: moved into place on success, and
      // removed here on every path that refused it.
      if (file.path) await unlink(file.path).catch(() => undefined);
    }
  }

  /**
   * Puts the upload at `target`: a rename when multer streamed it to disk (the
   * same volume, so nothing is copied and nothing is held in memory), a write
   * when it arrived as a buffer (a fetched video poster).
   */
  private async place(file: Express.Multer.File, target: string): Promise<void> {
    if (!file.path) {
      await writeFile(target, file.buffer);
      return;
    }
    try {
      await rename(file.path, target);
    } catch (error) {
      // EXDEV: `UPLOAD_DIR` and the incoming directory on different mounts.
      if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
      await copyFile(file.path, target);
    }
  }

  private async store(
    file: Express.Multer.File,
    alt: { en?: string; ta?: string } | undefined,
    actor: AuthenticatedUser,
    nameHint?: string,
  ): Promise<MediaItem> {
    const kind = this.kindOf(file.mimetype);
    /** sharp reads a path or a Buffer alike; a path keeps big images off the heap. */
    const source: string | Buffer = file.path ?? file.buffer;

    const limit = this.limitFor(kind);
    if (file.size > limit) {
      throw new BadRequestException(
        `That ${kind} is ${humanFileSize(file.size)}; the limit is ${humanFileSize(limit)}.`,
      );
    }

    /*
     * Decoding is also the check that the bytes are an image at all, and it
     * happens before anything is written - a refused upload must not leave a
     * file behind.
     *
     * The declared MIME type is the client's word for it and nothing more.
     * This used to be attempted *after* the write and its failure only logged,
     * so arbitrary content declared as `image/png` was stored and served. Now a
     * file that will not parse is refused outright. Between this and the fixed
     * extension map, spoofing the type gets nothing: the bytes have to be an
     * image, and the name it is stored under is not the caller's to choose.
     */
    if (kind === "image") {
      const probe = await sharp(source)
        .metadata()
        .catch(() => null);
      if (!probe?.width || !probe.height) {
        throw new BadRequestException(
          "That file is not a readable image, whatever its name or type says.",
        );
      }
    }

    const id = randomUUID();
    /*
     * From the allow-listed MIME type, not from `file.originalname` - see
     * `EXTENSION_FOR_MIME`. `kindOf` has already rejected anything not in the
     * map, so the lookup cannot miss; the fallback is belt and braces and
     * deliberately inert rather than something a browser will execute.
     */
    const ext = EXTENSION_FOR_MIME[file.mimetype] ?? ".bin";

    // The first bytes only, read from disk for a streamed upload.
    if (kind === "audio" && !looksLikeAudio(await headBytes(file), file.mimetype)) {
      throw new BadRequestException(
        "That file is not a readable MP3 or M4A recording, whatever its name or type says.",
      );
    }

    const dir =
      kind === "image" ? "images" : kind === "video" ? "videos" : kind === "audio" ? "audio" : "files";
    // `christmas-carol-service.jpg` rather than a bare UUID: a descriptive
    // file name is one of the signals image search reads. A name already in
    // use gets -2, -3…
    await mkdir(join(this.uploadRoot, dir), { recursive: true });
    const stem = readableFileStem(file.originalname, alt?.en, nameHint);
    const name = stem ? await this.freeName(dir, stem) : id;
    const path = `${dir}/${name}${ext}`;
    const stored = join(this.uploadRoot, path);

    let width: number | undefined;
    let height: number | undefined;
    let thumbnailPath: string | undefined;
    let blurDataURL: string | undefined;

    if (kind === "image") {
      // Already known to decode (checked above); this pass derives the
      // thumbnail and blur preview, and a failure here is cosmetic.
      try {
        const image = sharp(source, { failOn: "none" });
        const metadata = await image.metadata();
        width = metadata.width;
        height = metadata.height;

        await mkdir(join(this.uploadRoot, "thumbs"), { recursive: true });
        thumbnailPath = `thumbs/${name}.webp`;
        await sharp(source)
          .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
          .webp({ quality: 78 })
          .toFile(join(this.uploadRoot, thumbnailPath));

        const blurBuffer = await sharp(source)
          .resize({ width: BLUR_WIDTH })
          .jpeg({ quality: 45 })
          .toBuffer();
        blurDataURL = `data:image/jpeg;base64,${blurBuffer.toString("base64")}`;
      } catch (error) {
        this.logger.warn(
          `Image processing failed for ${file.originalname}: ${(error as Error).message}`,
        );
      }
    }

    // After the derivatives, which read from the incoming file: moving it
    // first would leave `source` pointing at nothing.
    await this.place(file, stored);

    const doc = await this.model.create({
      kind,
      path,
      thumbnailPath,
      filename: file.originalname,
      mimeType: file.mimetype,
      format: ext.replace(".", "").toUpperCase() || "BIN",
      sizeBytes: file.size,
      size: humanFileSize(file.size),
      width,
      height,
      blurDataURL,
      alt:
        alt?.en || alt?.ta
          ? { en: alt.en ?? "", ta: alt.ta ?? "" }
          : undefined,
    });

    await this.audit.log(actor, "upload", "media", doc.id, `Uploaded ${kind} "${file.originalname}"`);
    return this.toItem(doc);
  }

  /**
   * Fetches a hosted clip's own thumbnail and stores it as the poster frame.
   *
   * Every gallery item needs an `image`, so without this an admin adding a
   * YouTube link would have to hunt down a still by hand. The thumbnail is
   * copied into our media library rather than hot-linked, so the Website only
   * ever loads images from one origin and nothing breaks if the remote host
   * changes its URLs.
   *
   * Throws 422 when no thumbnail can be had - the caller then asks the admin
   * to choose a poster, so the flow degrades rather than dead-ends.
   */
  async createPosterFromVideoUrl(
    url: string,
    actor: AuthenticatedUser,
  ): Promise<MediaItem> {
    const provider = inferVideoProvider(url);
    const candidates: string[] = [];

    if (provider === "youtube") {
      const id = youTubeId(url);
      if (!id) {
        throw new UnprocessableEntityException(
          "That YouTube link has no video id, so its thumbnail cannot be found.",
        );
      }
      // maxres is absent on older/low-res uploads; hq always exists.
      candidates.push(
        `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
        `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      );
    } else if (provider === "vimeo") {
      const id = vimeoId(url);
      if (!id) {
        throw new UnprocessableEntityException(
          "That Vimeo link has no video id, so its thumbnail cannot be found.",
        );
      }
      const thumbnail = await this.vimeoThumbnail(id);
      if (!thumbnail) {
        throw new UnprocessableEntityException(
          "Vimeo did not return a thumbnail for that video. Choose a poster image instead.",
        );
      }
      candidates.push(thumbnail);
    } else {
      throw new UnprocessableEntityException(
        "A poster image cannot be derived from a video file. Choose one from the media library.",
      );
    }

    for (const candidate of candidates) {
      const fetched = await this.fetchImage(candidate);
      if (!fetched) continue;
      return this.upload(
        {
          buffer: fetched.buffer,
          originalname: `${provider}-poster.jpg`,
          mimetype: fetched.mimeType,
          size: fetched.buffer.length,
        } as Express.Multer.File,
        { en: "Video thumbnail", ta: "வீடியோ சிறுபடம்" },
        actor,
      );
    }

    throw new UnprocessableEntityException(
      "Could not download that video's thumbnail. Choose a poster image instead.",
    );
  }

  private async fetchImage(
    url: string,
  ): Promise<{ buffer: Buffer; mimeType: string } | null> {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return null;
      const mimeType = response.headers.get("content-type") ?? "image/jpeg";
      if (!mimeType.startsWith("image/")) return null;
      const buffer = Buffer.from(await response.arrayBuffer());
      // YouTube answers a missing size with a tiny grey placeholder.
      if (buffer.length < 2048) return null;
      return { buffer, mimeType };
    } catch (error) {
      this.logger.warn(`Could not fetch poster ${url}: ${(error as Error).message}`);
      return null;
    }
  }

  private async vimeoThumbnail(id: string): Promise<string | null> {
    try {
      const response = await fetch(
        `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${id}`)}`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (!response.ok) return null;
      const body = (await response.json()) as { thumbnail_url?: string };
      return body.thumbnail_url ?? null;
    } catch (error) {
      this.logger.warn(`Vimeo oEmbed failed for ${id}: ${(error as Error).message}`);
      return null;
    }
  }

  async list(
    page: number,
    pageSize: number,
    kind?: MediaKind,
    search?: string,
  ): Promise<Paginated<MediaItem>> {
    const filter: FilterQuery<MediaEntity> = {};
    if (kind) filter.kind = kind;
    if (search) filter.filename = containsInsensitive(search);

    const [docs, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);

    return {
      items: docs.map((doc) => this.toItem(doc)),
      total,
      page,
      pageSize,
      hasMore: page * pageSize < total,
    };
  }

  async getById(id: string): Promise<MediaItem> {
    const doc = await this.model.findById(id).exec();
    if (!doc) throw new NotFoundException(`Media ${id} was not found`);
    return this.toItem(doc);
  }

  async updateAlt(
    id: string,
    alt: { en: string; ta: string },
    actor: AuthenticatedUser,
  ): Promise<MediaItem> {
    const doc = await this.model
      .findByIdAndUpdate(id, { alt }, { new: true })
      .exec();
    if (!doc) throw new NotFoundException(`Media ${id} was not found`);
    await this.audit.log(actor, "update", "media", id, `Updated alt text for "${doc.filename}"`);
    return this.toItem(doc);
  }

  async remove(id: string, actor: AuthenticatedUser): Promise<void> {
    const doc = await this.model.findByIdAndDelete(id).exec();
    if (!doc) throw new NotFoundException(`Media ${id} was not found`);

    const paths = [doc.path, doc.thumbnailPath].filter(Boolean) as string[];
    for (const relative of paths) {
      try {
        await unlink(join(this.uploadRoot, relative));
      } catch {
        // Already gone - the DB record is the source of truth.
      }
    }
    await this.audit.log(actor, "delete", "media", id, `Deleted media "${doc.filename}"`);
  }

  count(): Promise<number> {
    return this.model.countDocuments().exec();
  }
}
