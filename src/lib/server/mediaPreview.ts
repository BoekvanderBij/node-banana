/**
 * JPEG previews for GET /api/media?…&w=N (fork-only, PLAN-heavy-projects.md Part 1).
 * Made once with sharp, cached on disk keyed by path + mtime + size + width.
 */
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import * as crypto from "crypto";
import type { FoundMedia } from "./mediaFiles";

export const PREVIEW_DIR = path.join(os.tmpdir(), "nodebanana-previews");
export const PREVIEW_MIN = 16;
export const PREVIEW_MAX = 4096;
export const PREVIEWABLE = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "tif", "tiff", "bmp"]);

/** Cache path without extension: `.jpg` for opaque images, `.webp` when there is transparency. */
export function previewCachePath(media: FoundMedia, width: number): string {
  const key = crypto
    .createHash("sha1")
    .update(`q92|${media.filePath}|${media.mtimeMs}|${media.size}|${width}`)
    .digest("hex");
  return path.join(PREVIEW_DIR, key);
}

async function firstExisting(paths: string[]): Promise<string | null> {
  for (const p of paths) {
    try {
      await fs.access(p);
      return p;
    } catch {
      // next
    }
  }
  return null;
}

/** The preview file (made once): JPEG, or WebP when the image has transparency (masks, cut-outs). */
export async function ensurePreview(media: FoundMedia, width: number): Promise<string> {
  const base = previewCachePath(media, width);
  const cached = await firstExisting([`${base}.jpg`, `${base}.webp`]);
  if (cached) return cached;
  await fs.mkdir(PREVIEW_DIR, { recursive: true });
  const sharp = (await import("sharp")).default;
  const img = sharp(media.filePath, { limitInputPixels: false, failOn: "none" });
  const meta = await img.metadata();
  const target = meta.hasAlpha ? `${base}.webp` : `${base}.jpg`;
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  const resized = img.rotate().resize({ width, height: width, fit: "inside", withoutEnlargement: true });
  await (meta.hasAlpha ? resized.webp({ quality: 92 }) : resized.jpeg({ quality: 92, chromaSubsampling: "4:4:4" })).toFile(tmp);
  await fs.rename(tmp, target);
  return target;
}
