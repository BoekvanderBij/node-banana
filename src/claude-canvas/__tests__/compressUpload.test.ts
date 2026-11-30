// @vitest-environment node
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import sharp from "sharp";
import { compressForUpload } from "../compressUpload";

const S = process.env.NB_TEST_IMAGES || "";
const file = (n: string) => `${S}/${n}`;
const has = (n: string) => !!S && fs.existsSync(file(n));

describe("compressForUpload", () => {
  it.runIf(has("chk-script-12.png"))("a large lossless crop goes out as a JPEG under 8 MB", async () => {
    const buf = fs.readFileSync(file("chk-script-12.png"));
    const r = await compressForUpload(buf, "image/png", "png");
    const m = await sharp(r.buffer).metadata();
    console.log(r.note);
    expect(r.mimeType).toBe("image/jpeg");
    expect(r.buffer.length).toBeLessThan(8 * 1024 * 1024);
    expect(Math.max(m.width!, m.height!)).toBeLessThanOrEqual(4096);
    expect(Math.abs(m.width! / m.height! - 4944 / 2782)).toBeLessThan(0.002);   // shape kept
  });
  it.runIf(has("room01-full.jpg"))("a very large photo is scaled to 4096 on its long side", async () => {
    const r = await compressForUpload(fs.readFileSync(file("room01-full.jpg")), "image/jpeg", "jpg");
    const m = await sharp(r.buffer).metadata();
    console.log(r.note);
    expect(Math.max(m.width!, m.height!)).toBe(4096);
  });
  it.runIf(has("cutout-test.png"))("a cut-out keeps its transparency (PNG)", async () => {
    const r = await compressForUpload(fs.readFileSync(file("cutout-test.png")), "image/png", "png");
    console.log(r.note);
    expect(r.mimeType).toBe("image/png");
    expect(r.buffer.length).toBeLessThan(20 * 1024 * 1024);   // under the upload limit, even for noise
    const st = await sharp(r.buffer).stats();
    expect(st.channels[3].min).toBe(0);
  });
  it.runIf(has("small-test.png"))("a small image is sent as it is", async () => {
    const buf = fs.readFileSync(file("small-test.png"));
    const r = await compressForUpload(buf, "image/png", "png");
    expect(r.note).toBeNull();
    expect(r.buffer).toBe(buf);
  });
});
