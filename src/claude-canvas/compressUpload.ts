/**
 * Shrinks an image before it goes to a model provider (fork-only, claude-canvas, 30 Nov 2026).
 *
 * Crops are lossless PNG (so a crop equals the original's pixels), and a 4944x2782 PNG is
 * ~25 MB: kie.ai uploads failed with "File too large". The model never needs more than its own
 * largest size, so only the copy sent out is made smaller; nothing in the project changes.
 *
 *   - longest side at most MAX_SIDE (Nano Banana's largest output is 4K)
 *   - no transparency: JPEG, quality 92 (mozjpeg), stepping down until under TARGET_BYTES
 *   - real transparency (a cut-out): PNG, resized only, so the alpha survives
 *   - already small (under SMALL_BYTES, within MAX_SIDE): sent as it is
 */
import sharp from "sharp";

const MAX_SIDE = 4096;
const SMALL_BYTES = 3 * 1024 * 1024;
const TARGET_BYTES = 8 * 1024 * 1024;

export interface Compressed {
  buffer: Buffer;
  mimeType: string;
  ext: string;
  note: string | null;   // what was done, for the log; null = sent as it was
}

export async function compressForUpload(input: Buffer, mimeType: string, ext: string): Promise<Compressed> {
  if (!mimeType.startsWith("image/") || mimeType === "image/gif" || mimeType === "image/svg+xml") {
    return { buffer: input, mimeType, ext, note: null };
  }
  let meta: sharp.Metadata;
  try {
    meta = await sharp(input).metadata();
  } catch {
    return { buffer: input, mimeType, ext, note: null };   // not something sharp reads: leave it
  }
  const w = meta.width ?? 0, h = meta.height ?? 0;
  const tooBig = Math.max(w, h) > MAX_SIDE;
  if (!tooBig && input.length <= SMALL_BYTES) return { buffer: input, mimeType, ext, note: null };

  const resize = tooBig ? { width: w >= h ? MAX_SIDE : undefined, height: h > w ? MAX_SIDE : undefined, fit: "inside" as const } : null;
  const base = () => {
    const s = sharp(input, { failOn: "none" }).rotate();
    return resize ? s.resize(resize) : s;
  };

  // Real transparency? (an alpha channel that is not fully opaque everywhere)
  let transparent = false;
  if (meta.hasAlpha) {
    const st = await sharp(input).stats();
    transparent = st.channels.length >= 4 && st.channels[3].min < 255;
  }
  const before = `${(input.length / 1048576).toFixed(1)} MB ${w}x${h}`;
  if (transparent) {
    // PNG keeps the alpha; step the size down until it fits.
    let buf = await base().png({ compressionLevel: 9 }).toBuffer();
    for (const side of [3072, 2048, 1536]) {
      if (buf.length <= TARGET_BYTES) break;
      buf = await sharp(input, { failOn: "none" }).rotate().resize({ width: side, height: side, fit: "inside" }).png({ compressionLevel: 9 }).toBuffer();
    }
    const m = await sharp(buf).metadata();
    return { buffer: buf, mimeType: "image/png", ext: "png", note: `${before} -> PNG ${(buf.length / 1048576).toFixed(1)} MB ${m.width}x${m.height} (kept transparency)` };
  }
  let buf: Buffer = input;
  for (const q of [92, 85, 78, 70]) {
    buf = await base().flatten({ background: "#ffffff" }).jpeg({ quality: q, mozjpeg: true, chromaSubsampling: "4:4:4" }).toBuffer();
    if (buf.length <= TARGET_BYTES) {
      const m = await sharp(buf).metadata();
      return { buffer: buf, mimeType: "image/jpeg", ext: "jpg", note: `${before} -> JPEG q${q} ${(buf.length / 1048576).toFixed(1)} MB ${m.width}x${m.height}` };
    }
  }
  return { buffer: buf, mimeType: "image/jpeg", ext: "jpg", note: `${before} -> JPEG q70 ${(buf.length / 1048576).toFixed(1)} MB (still large)` };
}
