// fork-only: the size badge reads width/height from file headers (PNG, JPEG, WebP, GIF).
import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { sizeFromHeader } from "../ImageSizeBadge";

async function make(fmt: "png" | "jpeg" | "webp" | "gif", w: number, h: number, alpha = false) {
  const img = sharp({ create: { width: w, height: h, channels: alpha ? 4 : 3, background: { r: 200, g: 100, b: 50, alpha: alpha ? 0.5 : 1 } } });
  const buf = await (fmt === "jpeg" ? img.withMetadata({ exif: { IFD0: { Copyright: "x".repeat(4000) } } }).jpeg() : fmt === "png" ? img.png() : fmt === "webp" ? img.webp({ lossless: alpha }) : img.gif()).toBuffer();
  return new Uint8Array(buf.subarray(0, 256 * 1024));
}

describe("sizeFromHeader", () => {
  for (const [fmt, w, h, alpha] of [["png", 5493, 8231, false], ["jpeg", 2752, 1536, false], ["webp", 3168, 1344, false], ["webp", 640, 480, true], ["gif", 300, 200, false]] as const) {
    it(`${fmt} ${w}x${h}${alpha ? " alpha" : ""}`, async () => {
      expect(sizeFromHeader(await make(fmt, w, h, alpha))).toEqual([w, h]);
    });
  }
  it("not an image", () => {
    expect(sizeFromHeader(new TextEncoder().encode("hello world, not an image at all"))).toBeNull();
  });
});
