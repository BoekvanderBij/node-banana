/**
 * Crop box maths for the Crop and Paste back nodes (fork-only, claude-canvas). Pure functions,
 * no DOM, so they can be tested on their own (src/claude-canvas/__tests__/cropBox.test.ts).
 *
 * A box is in pixels of the source image: x0, y0 inclusive, x1, y1 exclusive.
 *
 * Ratios are the PIXELS the model returns, not the names, and they differ per model, so the
 * Crop node has a model switch (`model`: "nb21" or "nb3"; missing = "nb21", so every crop made
 * before the switch keeps its box).
 * - Nano Banana 2.1 (NB_ASPECTS), at 2K: 2752x1536 for "16:9" (1.7917) and 3168x1344 for
 *   "21:9" (2.3571), measured 30 Nov 2026. A result fitted into a crop of the nominal ratio came
 *   back squashed 0.8-1.1%. The other names are nominal until measured (`measured: false`);
 *   9:16 is assumed to mirror 16:9.
 * - Nano Banana 3 (NB3_ASPECTS): 2720x1530 for "16:9", 6122x2624 for "21:9", 1530x2720 for
 *   "9:16" (seen at 3060x5440), 4672x3504 for "4:3", 3504x4672 for "3:4", 4992x3328 for "3:2",
 *   3328x4992 for "2:3", measured from real outputs 21 Dec 2026. NB3 results in crops cut to the
 *   2.1 shapes came back about 1% off and pasted with seams. 5:4 and 4:5 are nominal.
 * Keep these tables in step with claude-canvas/scripts/_box.py (claude-canvas/tests/box_tables_check.py).
 */

export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface Aspect { name: string; w: number; h: number; measured: boolean }

export const NB_ASPECTS: Aspect[] = [
  { name: "1:1", w: 1, h: 1, measured: true },
  { name: "16:9", w: 2752, h: 1536, measured: true },
  { name: "21:9", w: 3168, h: 1344, measured: true },
  { name: "9:16", w: 1536, h: 2752, measured: false },
  { name: "4:3", w: 4, h: 3, measured: false },
  { name: "3:4", w: 3, h: 4, measured: false },
  { name: "3:2", w: 3, h: 2, measured: false },
  { name: "2:3", w: 2, h: 3, measured: false },
  { name: "5:4", w: 5, h: 4, measured: false },
  { name: "4:5", w: 4, h: 5, measured: false },
];

export const NB3_ASPECTS: Aspect[] = [
  { name: "1:1", w: 1, h: 1, measured: true },
  { name: "16:9", w: 2720, h: 1530, measured: true },
  { name: "21:9", w: 6122, h: 2624, measured: true },
  { name: "9:16", w: 1530, h: 2720, measured: true },
  { name: "4:3", w: 4672, h: 3504, measured: true },
  { name: "3:4", w: 3504, h: 4672, measured: true },
  { name: "3:2", w: 4992, h: 3328, measured: true },
  { name: "2:3", w: 3328, h: 4992, measured: true },
  { name: "5:4", w: 5, h: 4, measured: false },
  { name: "4:5", w: 4, h: 5, measured: false },
];

/** The model whose pixel shapes a crop uses. Missing means "nb21". */
export type CropModel = "nb21" | "nb3";
export const CROP_MODELS: CropModel[] = ["nb21", "nb3"];
export const CROP_MODEL_NAME: Record<CropModel, string> = { nb21: "Nano Banana 2.1", nb3: "Nano Banana 3" };

/** The shape table of a model; a missing model is Nano Banana 2.1. */
export function aspectsFor(model?: CropModel | null): Aspect[] {
  return model === "nb3" ? NB3_ASPECTS : NB_ASPECTS;
}

export type CropMode = "free" | "snap" | "1:1" | "16:9" | "21:9" | "3:2" | "2:3"; // 2:3 for product close-ups (11 Dec 2026)
export const CROP_MODES: CropMode[] = ["free", "snap", "1:1", "16:9", "21:9", "3:2", "2:3"];

export function aspectByName(name: string, model?: CropModel | null): Aspect | undefined {
  return aspectsFor(model).find((a) => a.name === name);
}

/** The Nano Banana aspect whose pixel ratio is closest to w/h (compared in log space). */
export function nearestAspect(w: number, h: number, model?: CropModel | null): Aspect {
  const r = Math.log(w / h);
  const table = aspectsFor(model);
  let best = table[0];
  for (const a of table) if (Math.abs(Math.log(a.w / a.h) - r) < Math.abs(Math.log(best.w / best.h) - r)) best = a;
  return best;
}

export function clampBox(b: Box, W: number, H: number, min = 8): Box {
  let x0 = Math.round(Math.min(b.x0, b.x1)), x1 = Math.round(Math.max(b.x0, b.x1));
  let y0 = Math.round(Math.min(b.y0, b.y1)), y1 = Math.round(Math.max(b.y0, b.y1));
  x0 = Math.max(0, Math.min(x0, W - min)); y0 = Math.max(0, Math.min(y0, H - min));
  x1 = Math.min(W, Math.max(x1, x0 + min)); y1 = Math.min(H, Math.max(y1, y0 + min));
  return { x0, y0, x1, y1 };
}

/**
 * Make the box exactly the aspect's shape: grow around its centre (never shrink, so what was
 * framed stays in), move to stay inside the image, shrink only when the image is too small.
 * Same rule as _box.py. `cut` says whether part of the framed box was lost.
 */
export function fitBox(b: Box, aspect: Aspect, W: number, H: number): { box: Box; cut: boolean } {
  const target = aspect.w / aspect.h;
  let w = b.x1 - b.x0, h = b.y1 - b.y0;
  const wantW = w, wantH = h;
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  if (w / h < target) w = Math.round(h * target);
  else h = Math.round(w / target);
  if (w > W) { w = W; h = Math.round(W / target); }
  if (h > H) { h = H; w = Math.round(H * target); }
  const x0 = Math.round(Math.min(Math.max(cx - w / 2, 0), W - w));
  const y0 = Math.round(Math.min(Math.max(cy - h / 2, 0), H - h));
  return { box: { x0, y0, x1: x0 + w, y1: y0 + h }, cut: w < wantW || h < wantH };
}

/** The aspect a mode forces, if any (snap: the nearest to the box). */
export function aspectForMode(mode: CropMode, b: Box, model?: CropModel | null): Aspect | null {
  if (mode === "free") return null;
  if (mode === "snap") return nearestAspect(b.x1 - b.x0, b.y1 - b.y0, model);
  return aspectByName(mode, model) ?? null;
}

/** Apply a mode to a box: free = as is (clamped); otherwise fitted to the aspect. */
export function applyMode(mode: CropMode, b: Box, W: number, H: number, model?: CropModel | null): { box: Box; aspect: Aspect | null; cut: boolean } {
  const c = clampBox(b, W, H);
  const a = aspectForMode(mode, c, model);
  if (!a) return { box: c, aspect: null, cut: false };
  const f = fitBox(c, a, W, H);
  return { box: f.box, aspect: a, cut: f.cut };
}

/**
 * Resize by dragging one corner while the opposite corner stays put. With a ratio the height
 * follows the width (or the other way, whichever the pointer moved more).
 */
export function dragCorner(b: Box, corner: "nw" | "ne" | "sw" | "se", px: number, py: number, ratio: number | null, W: number, H: number): Box {
  const ax = corner.includes("w") ? b.x1 : b.x0;
  const ay = corner.includes("n") ? b.y1 : b.y0;
  let w = Math.max(8, Math.abs(px - ax));
  let h = Math.max(8, Math.abs(py - ay));
  if (ratio) {
    if (w / h > ratio) h = w / ratio;
    else w = h * ratio;
  }
  const sx = corner.includes("w") ? -1 : 1, sy = corner.includes("n") ? -1 : 1;
  // keep inside the image, preserving the ratio
  const maxW = sx > 0 ? W - ax : ax, maxH = sy > 0 ? H - ay : ay;
  if (w > maxW) { w = maxW; if (ratio) h = w / ratio; }
  if (h > maxH) { h = maxH; if (ratio) w = h * ratio; }
  const x0 = sx > 0 ? ax : ax - w, y0 = sy > 0 ? ay : ay - h;
  return { x0: Math.round(x0), y0: Math.round(y0), x1: Math.round(x0 + w), y1: Math.round(y0 + h) };
}

export function moveBox(b: Box, dx: number, dy: number, W: number, H: number): Box {
  const w = b.x1 - b.x0, h = b.y1 - b.y0;
  const x0 = Math.round(Math.min(Math.max(b.x0 + dx, 0), W - w));
  const y0 = Math.round(Math.min(Math.max(b.y0 + dy, 0), H - h));
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

/**
 * What the box output carries (JSON text). Paste back reads x0..y1 and the image size. `model`
 * is written when the node has one; a crop without it (made before the switch) keeps exactly
 * its old text, so nothing downstream re-runs for it.
 */
export function boxText(b: Box, W: number, H: number, aspect: Aspect | null, model?: CropModel | null): string {
  return JSON.stringify({
    x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1,
    width: b.x1 - b.x0, height: b.y1 - b.y0,
    imageWidth: W, imageHeight: H,
    aspect: aspect?.name ?? "free",
    modelPixels: aspect && aspect.w > 10 ? `${aspect.w}x${aspect.h}` : null,
    ...(model ? { model } : {}),
  });
}

export function parseBoxText(t: string | null | undefined): (Box & { imageWidth?: number; imageHeight?: number }) | null {
  if (!t) return null;
  try {
    const o = JSON.parse(t);
    if ([o.x0, o.y0, o.x1, o.y1].every((v) => Number.isFinite(v))) return o;
  } catch { /* not a box */ }
  return null;
}

/** A sensible first box: the middle 60% of the picture. */
export function defaultBox(W: number, H: number): Box {
  return { x0: Math.round(W * 0.2), y0: Math.round(H * 0.2), x1: Math.round(W * 0.8), y1: Math.round(H * 0.8) };
}

/**
 * The box to use for an image of W x H. The box belongs to the node (Boek, 30 Nov 2026): it
 * survives reconnecting and reloading. Same size as before: exactly the saved box. Another size:
 * the saved box scaled along. No box yet: the default. The shape is applied only to a box made
 * or scaled here, never again to one the user set (that would nudge it a pixel each time), and
 * the model only picks the shape table for those two cases: a box the user set is never refitted.
 */
export function resolveBox(
  box: Box | null | undefined, sw: number | null | undefined, sh: number | null | undefined,
  mode: CropMode, W: number, H: number, model?: CropModel | null,
): { box: Box; cut: boolean; changed: boolean } {
  if (!box) {
    const r = applyMode(mode, defaultBox(W, H), W, H, model);
    return { box: r.box, cut: r.cut, changed: true };
  }
  if (sw && sh && (sw !== W || sh !== H)) {
    const sx = W / sw, sy = H / sh;
    const scaled = { x0: box.x0 * sx, y0: box.y0 * sy, x1: box.x1 * sx, y1: box.y1 * sy };
    const r = applyMode(mode, scaled, W, H, model);
    return { box: r.box, cut: r.cut, changed: true };
  }
  const c = clampBox(box, W, H);
  const changed = c.x0 !== box.x0 || c.y0 !== box.y0 || c.x1 !== box.x1 || c.y1 !== box.y1;
  return { box: c, cut: false, changed };
}
