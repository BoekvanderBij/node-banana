// fork-only: kieRouteWarning flags a Nano Banana 3 file that Kie re-encoded or delivered by its second route.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync, existsSync } from "fs";
import { kieRouteWarning, jpegQuality, fetchKieMediaResult } from "../kie";

const T = "a846d6c13226b778b3f3eb9485dec08a";
const OWN = `https://tempfile.aiquickdraw.com/vnp/${T}_0_1797854558601.jpg`;
const OTHER = "https://tempfile.aiquickdraw.com/models/nano-banana-3/79b3288b-8871-4c89-8c81-45c241407081.jpg";

/** A JPEG header holding only a luminance table at the given IJG quality. */
function jpegAt(q: number): Uint8Array {
  const std = [16,11,10,16,24,40,51,61,12,12,14,19,26,58,60,55,14,13,16,24,40,57,69,56,14,17,22,29,51,87,80,62,
    18,22,37,56,68,109,103,77,24,35,55,64,81,104,113,92,49,64,78,87,103,121,120,101,72,92,95,98,112,100,103,99];
  const scale = q < 50 ? 5000 / q : 200 - 2 * q;
  const table = std.map((v) => Math.max(1, Math.min(255, Math.floor((v * scale + 50) / 100))));
  return new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 67, 0, ...table, 0xff, 0xda, 0, 2]);
}

afterEach(() => vi.unstubAllGlobals());

describe("jpegQuality", () => {
  it("reads the quality a JPEG was saved at", () => {
    expect(jpegQuality(jpegAt(93))).toBe(93);
    expect(jpegQuality(jpegAt(99))).toBe(99);
    expect(jpegQuality(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });
  it("skips fill bytes before a marker and gives up on a cut-off table", () => {
    const j = jpegAt(93);
    expect(jpegQuality(new Uint8Array([0xff, 0xd8, 0xff, 0xff, ...j.subarray(2)]))).toBe(93);
    expect(jpegQuality(j.subarray(0, 40))).toBeNull();
  });
  const real = `${process.env.HOME}/Files/branch.studio/restage/projects/couchpotato/261126_demo_v2/nodebanana/couchpotato_sofa-swaps/generations`;
  it.skipIf(!existsSync(real))("matches the two measured Kie files", () => {
    expect(jpegQuality(new Uint8Array(readFileSync(`${real}/1797852850100.jpg`)))).toBe(93);
    expect(jpegQuality(new Uint8Array(readFileSync(`${real}/1797854558601.jpg`)))).toBe(99);
  });
});

describe("kieRouteWarning", () => {
  it("passes a quality-99 file named after the task", () => {
    expect(kieRouteWarning("nano-banana-3", T, OWN, 43.2, 99, 18)).toBeUndefined();
  });
  it("flags a re-encoded file, with what it cost", () => {
    const w = kieRouteWarning("nano-banana-3", T, OTHER, 5.4, 93, 18);
    expect(w).toContain("JPEG quality 93");
    expect(w).toContain("billed 18 credits");
  });
  it("flags a full-quality file from the second route as a hint", () => {
    expect(kieRouteWarning("nano-banana-3", T, OTHER, 27.6, 99, 18)).toContain("not named after its task");
  });
  it("leaves other models and a missing task ID alone", () => {
    expect(kieRouteWarning("nano-banana-2-1", T, OTHER, 5, 93)).toBeUndefined();
    expect(kieRouteWarning("nano-banana-3", undefined, OTHER, 5, 93)).toBeUndefined();
  });
});

describe("fetchKieMediaResult", () => {
  it("puts the warning on the first output", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(jpegAt(93), { headers: { "content-type": "image/jpeg" } }))));
    const r = await fetchKieMediaResult("t", {
      pollData: { taskId: T, model: "nano-banana-3", creditsConsumed: 18, resultJson: JSON.stringify({ resultUrls: [OTHER] }) },
      isVeo: false, modelName: "NB3", capabilities: ["image-to-image"],
    });
    expect(r.outputs![0].warning).toContain("JPEG quality 93");
  });
});
