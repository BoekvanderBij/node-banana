import { describe, it, expect } from "vitest";
import { resolveBox, applyMode, fitBox, nearestAspect, aspectByName, aspectForMode, dragCorner, moveBox, clampBox, boxText, parseBoxText, NB_ASPECTS, NB3_ASPECTS, CROP_MODES } from "../cropBox";

const W = 2000, H = 1335;

describe("nearestAspect", () => {
  it("picks the Nano Banana aspect closest in ratio", () => {
    expect(nearestAspect(1700, 729).name).toBe("21:9");   // 2.33
    expect(nearestAspect(1600, 900).name).toBe("16:9");
    expect(nearestAspect(1000, 1000).name).toBe("1:1");
    expect(nearestAspect(900, 1600).name).toBe("9:16");
    expect(nearestAspect(1300, 1000).name).toBe("4:3");
  });
});

describe("fitBox", () => {
  it("makes the box the model's exact pixel ratio, growing around the centre", () => {
    const a = aspectByName("21:9")!;
    const { box, cut } = fitBox({ x0: 120, y0: 507, x1: 1819, y1: 1236 }, a, W, H);
    const r = (box.x1 - box.x0) / (box.y1 - box.y0);
    expect(Math.abs(r - 3168 / 1344) / (3168 / 1344)).toBeLessThan(0.002);
    expect(box.x1 - box.x0).toBeGreaterThanOrEqual(1699);
    expect(box.y1 - box.y0).toBeGreaterThanOrEqual(729);
    expect(cut).toBe(false);
  });
  it("stays inside the image", () => {
    const { box } = fitBox({ x0: 1800, y0: 1200, x1: 2000, y1: 1335 }, aspectByName("16:9")!, W, H);
    expect(box.x0).toBeGreaterThanOrEqual(0);
    expect(box.y0).toBeGreaterThanOrEqual(0);
    expect(box.x1).toBeLessThanOrEqual(W);
    expect(box.y1).toBeLessThanOrEqual(H);
  });
  it("says when the image is too small for the shape (part of the box is cut)", () => {
    const { box, cut } = fitBox({ x0: 120, y0: 0, x1: 1819, y1: 900 }, aspectByName("1:1")!, W, H);
    expect(box.y1 - box.y0).toBe(H);
    expect(box.x1 - box.x0).toBe(H);
    expect(cut).toBe(true);
  });
  it("matches _box.py on the swap-B box (same rule on both sides)", () => {
    // _box.py (round half up, like Math.round): nb-21:9 on box 60,380,850,546 of 2000x1335 -> 111,507 - 1829,1236
    const { box } = fitBox({ x0: 120, y0: 507, x1: 1819, y1: 1236 }, aspectByName("21:9")!, W, H);
    expect(box).toEqual({ x0: 111, y0: 507, x1: 1829, y1: 1236 });
  });
});

describe("applyMode", () => {
  it("free leaves the box alone", () => {
    const b = { x0: 10, y0: 20, x1: 300, y1: 400 };
    expect(applyMode("free", b, W, H).box).toEqual(b);
  });
  it("snap jumps to the nearest aspect and reports it", () => {
    const r = applyMode("snap", { x0: 100, y0: 100, x1: 1100, y1: 540 }, W, H); // 2.27 -> 21:9
    expect(r.aspect?.name).toBe("21:9");
  });
});

describe("dragCorner / moveBox / clampBox", () => {
  it("keeps the ratio while resizing a corner", () => {
    const b = dragCorner({ x0: 100, y0: 100, x1: 300, y1: 200 }, "se", 900, 260, 3168 / 1344, W, H);
    expect(Math.abs((b.x1 - b.x0) / (b.y1 - b.y0) - 3168 / 1344)).toBeLessThan(0.01);
    expect(b.x0).toBe(100);
    expect(b.y0).toBe(100);
  });
  it("never leaves the image when moving", () => {
    const b = moveBox({ x0: 100, y0: 100, x1: 600, y1: 400 }, 5000, -5000, W, H);
    expect(b).toEqual({ x0: 1500, y0: 0, x1: 2000, y1: 300 });
  });
  it("orders and clamps a box drawn backwards", () => {
    expect(clampBox({ x0: 500, y0: 400, x1: -20, y1: 50 }, W, H)).toEqual({ x0: 0, y0: 50, x1: 500, y1: 400 });
  });
});

describe("boxText", () => {
  it("round-trips through JSON", () => {
    const t = boxText({ x0: 1, y0: 2, x1: 30, y1: 40 }, W, H, aspectByName("21:9")!);
    const p = parseBoxText(t)!;
    expect([p.x0, p.y0, p.x1, p.y1, p.imageWidth, p.imageHeight]).toEqual([1, 2, 30, 40, W, H]);
    expect(parseBoxText("not json")).toBeNull();
  });
});

describe("resolveBox (the box belongs to the node)", () => {
  const saved = { x0: 120, y0: 507, x1: 1819, y1: 1236 };
  it("same image size: exactly the saved box, also in snap mode", () => {
    for (const m of ["free", "snap", "21:9"] as const) {
      const r = resolveBox(saved, 2000, 1335, m, 2000, 1335);
      expect(r.box).toEqual(saved);
      expect(r.changed).toBe(false);
    }
  });
  it("unknown previous size (first image): keeps the saved box", () => {
    expect(resolveBox(saved, null, null, "free", 2000, 1335).box).toEqual(saved);
  });
  it("another image size: the box scales along", () => {
    const r = resolveBox(saved, 2000, 1335, "free", 4000, 2670);
    expect(r.box).toEqual({ x0: 240, y0: 1014, x1: 3638, y1: 2472 });
    expect(r.changed).toBe(true);
  });
  it("no box yet: the default, in the chosen shape", () => {
    const r = resolveBox(null, null, null, "21:9", 2000, 1335);
    expect(Math.abs((r.box.x1 - r.box.x0) / (r.box.y1 - r.box.y0) - 3168 / 1344)).toBeLessThan(0.01);
  });
});

describe("Nano Banana 3 shapes (model nb3, measured 21 Dec 2026)", () => {
  const W3 = 8368, H3 = 5584;
  it("21:9: the 2.1-shaped 7000x2970 box refits to 7000x3000, around its centre", () => {
    const r = applyMode("21:9", { x0: 700, y0: 2490, x1: 7700, y1: 5460 }, W3, H3, "nb3");
    expect(r.box).toEqual({ x0: 700, y0: 2475, x1: 7700, y1: 3000 + 2475 });
    expect(r.aspect).toEqual({ name: "21:9", w: 6122, h: 2624, measured: true });
    expect(r.cut).toBe(false);
  });
  it("16:9: the box takes NB3's 2720x1530 and grows, never shrinks", () => {
    const b = { x0: 1400, y0: 2156, x1: 7300, y1: 5449 };  // 2.1's 16:9 in 8166x5449
    const r = applyMode("16:9", b, 8166, 5449, "nb3");
    const ratio = (r.box.x1 - r.box.x0) / (r.box.y1 - r.box.y0);
    expect(Math.abs(ratio - 2720 / 1530) / (2720 / 1530)).toBeLessThan(0.0005);
    expect(r.box.x1 - r.box.x0).toBe(5900);
    expect(r.box.y1 - r.box.y0).toBeGreaterThanOrEqual(5449 - 2156);
    expect(r.box.y1).toBeLessThanOrEqual(5449);
  });
  it("2:3: a box already in NB3's 3328x4992 shape stays exactly as it is", () => {
    const b = { x0: 1669, y0: 2046, x1: 3392, y1: 4631 };
    expect(applyMode("2:3", b, W3, H3, "nb3").box).toEqual(b);
  });
  it("snap and the shape names use the NB3 table", () => {
    expect(aspectByName("16:9", "nb3")).toEqual({ name: "16:9", w: 2720, h: 1530, measured: true });
    expect(nearestAspect(1600, 900, "nb3").w).toBe(2720);
    expect(aspectForMode("snap", { x0: 0, y0: 0, x1: 2300, y1: 1000 }, "nb3")?.w).toBe(6122);
  });
  it("boxText writes the model and NB3's pixels", () => {
    const p = JSON.parse(boxText({ x0: 700, y0: 2475, x1: 7700, y1: 5475 }, W3, H3, aspectByName("21:9", "nb3")!, "nb3"));
    expect(p.model).toBe("nb3");
    expect(p.aspect).toBe("21:9");
    expect(p.modelPixels).toBe("6122x2624");
  });
  it("resolveBox never refits a saved box for the model: same size keeps it exactly", () => {
    const saved = { x0: 700, y0: 2490, x1: 7700, y1: 5460 };
    const r = resolveBox(saved, W3, H3, "21:9", W3, H3, "nb3");
    expect(r.box).toEqual(saved);
    expect(r.changed).toBe(false);
  });
  it("no box yet: the default in NB3's shape", () => {
    const r = resolveBox(null, null, null, "21:9", W3, H3, "nb3");
    expect(Math.abs((r.box.x1 - r.box.x0) / (r.box.y1 - r.box.y0) - 6122 / 2624)).toBeLessThan(0.002);
  });
});

describe("no model = Nano Banana 2.1, exactly as before the switch", () => {
  it("the 2.1 table is unchanged", () => {
    expect(NB_ASPECTS.map((a) => [a.name, a.w, a.h, a.measured])).toEqual([
      ["1:1", 1, 1, true], ["16:9", 2752, 1536, true], ["21:9", 3168, 1344, true], ["9:16", 1536, 2752, false],
      ["4:3", 4, 3, false], ["3:4", 3, 4, false], ["3:2", 3, 2, false], ["2:3", 2, 3, false], ["5:4", 5, 4, false], ["4:5", 4, 5, false],
    ]);
    expect(NB3_ASPECTS.map((a) => a.name)).toEqual(NB_ASPECTS.map((a) => a.name));
  });
  it("every function gives the same result without a model as with nb21", () => {
    const boxes = [{ x0: 120, y0: 507, x1: 1819, y1: 1236 }, { x0: 100, y0: 100, x1: 1100, y1: 540 }, { x0: 900, y0: 50, x1: 1300, y1: 1300 }, { x0: 10, y0: 20, x1: 300, y1: 400 }];
    for (const m of CROP_MODES) for (const b of boxes) {
      expect(applyMode(m, b, W, H)).toEqual(applyMode(m, b, W, H, "nb21"));
      expect(aspectForMode(m, b)).toEqual(aspectForMode(m, b, "nb21"));
      expect(resolveBox(b, 2000, 1335, m, 4000, 2670)).toEqual(resolveBox(b, 2000, 1335, m, 4000, 2670, "nb21"));
      expect(resolveBox(null, null, null, m, W, H)).toEqual(resolveBox(null, null, null, m, W, H, "nb21"));
    }
    expect(nearestAspect(1300, 1000)).toBe(nearestAspect(1300, 1000, "nb21"));
    expect(aspectByName("21:9")).toBe(aspectByName("21:9", "nb21"));
  });
  it("today's 21:9 box and box text, unchanged", () => {
    expect(applyMode("21:9", { x0: 120, y0: 507, x1: 1819, y1: 1236 }, W, H).box).toEqual({ x0: 111, y0: 507, x1: 1829, y1: 1236 });
    expect(boxText({ x0: 1, y0: 2, x1: 30, y1: 40 }, W, H, aspectByName("21:9")!)).toBe(
      '{"x0":1,"y0":2,"x1":30,"y1":40,"width":29,"height":38,"imageWidth":2000,"imageHeight":1335,"aspect":"21:9","modelPixels":"3168x1344"}');
  });
});
