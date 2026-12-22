/**
 * The image's own pixel size, top left over a node's preview (fork-only, claude-canvas, 30 Nov 2026).
 *
 * Previews show a downscaled copy, so the size is read from the full image (`src`), not from the
 * <img> on screen. For data URLs only the header is decoded (PNG, JPEG, WebP, GIF), so an 8000 px
 * photo costs nothing; other URLs load once. Results are cached per image.
 */
"use client";
import { useEffect, useState } from "react";
import { isMediaLink } from "@/utils/mediaLink"; // fork-only (media links)
import { OVERLAY_HOVER, OVERLAY_PILL } from "./imageOverlay"; // fork-only, 22 Dec 2026: hover-only, one look

const cache = new Map<string, string | null>();

function keyOf(src: string): string {
  return src.length > 512 ? `${src.length}:${src.slice(0, 64)}:${src.slice(-256)}` : src;
}

function bytesFromDataUrl(src: string, n: number): Uint8Array | null {
  const comma = src.indexOf(",");
  if (comma < 0 || !src.slice(0, comma).includes(";base64")) return null;
  const b64 = src.slice(comma + 1, comma + 1 + Math.ceil((n * 4) / 3 / 4) * 4);
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** The first `n` bytes of a URL's body; the rest of the download is cancelled. */
async function headBytesFromUrl(src: string, n: number): Promise<Uint8Array | null> {
  const res = await fetch(src);
  if (!res.ok || !res.body) return null;
  const reader = res.body.getReader();
  const out = new Uint8Array(n);
  let got = 0;
  while (got < n) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    const take = Math.min(value.length, n - got);
    out.set(value.subarray(0, take), got);
    got += take;
  }
  reader.cancel().catch(() => {});
  return out.subarray(0, got);
}

/** Width and height from the first bytes of an image file, or null. */
export function sizeFromHeader(b: Uint8Array): [number, number] | null {
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const u16 = (i: number) => (b[i] << 8) | b[i + 1];
  const le16 = (i: number) => b[i] | (b[i + 1] << 8);
  const le24 = (i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return [u32(16), u32(20)];
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return [le16(6), le16(8)];
  if (b.length > 30 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) {
    const t = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (t === "VP8X") return [le24(24) + 1, le24(27) + 1];
    if (t === "VP8 ") return [le16(26) & 0x3fff, le16(28) & 0x3fff];
    if (t === "VP8L") {
      const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1];
    }
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [u16(i + 7), u16(i + 5)];
      i += 2 + u16(i + 2);
    }
  }
  return null;
}

function label(w: number, h: number): string {
  return `${w} × ${h}`;
}

export function useImageSize(src: string | null | undefined): string | null {
  const key = src ? keyOf(src) : "";
  const [text, setText] = useState<string | null>(() => (src ? cache.get(key) ?? null : null));
  useEffect(() => {
    if (!src) { setText(null); return; }
    if (cache.has(key)) { setText(cache.get(key) ?? null); return; }
    if (src.startsWith("data:")) {
      // EXIF can push a JPEG's frame header far in; 256 KB covers that.
      const head = bytesFromDataUrl(src, 256 * 1024);
      const wh = head ? sizeFromHeader(head) : null;
      if (wh) { cache.set(key, label(wh[0], wh[1])); setText(label(wh[0], wh[1])); return; }
    }
    let alive = true;
    const viaImage = () => {
      const img = new Image();
      img.onload = () => {
        const t = img.naturalWidth ? label(img.naturalWidth, img.naturalHeight) : null;
        cache.set(key, t);
        if (alive) setText(t);
      };
      img.onerror = () => { cache.set(key, null); };
      img.src = src;
    };
    if (isMediaLink(src)) {
      // fork-only (media links): read only the file's first bytes, then stop the download.
      headBytesFromUrl(src, 256 * 1024)
        .then((head) => {
          const wh = head ? sizeFromHeader(head) : null;
          if (!wh) return viaImage();
          cache.set(key, label(wh[0], wh[1]));
          if (alive) setText(label(wh[0], wh[1]));
        })
        .catch(viaImage);
      return () => { alive = false; };
    }
    viaImage();
    return () => { alive = false; };
  }, [src, key]);
  return text;
}

/** Put inside a `relative` box with OVERLAY_HOST; shows "W × H" in its top-left corner while the pointer is over the box. */
export function ImageSizeBadge({ src, text, className = "" }: { src?: string | null; text?: string | null; className?: string }) {
  const measured = useImageSize(text ? null : src);
  const t = text ?? measured;
  if (!t) return null;
  return (
    <span
      className={`absolute top-1 left-1 z-10 pointer-events-none select-none text-neutral-200 ${OVERLAY_PILL} ${OVERLAY_HOVER} ${className}`}
    >
      {t}
    </span>
  );
}
