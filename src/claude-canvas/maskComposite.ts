/**
 * Mask to changes, browser half (fork-only, claude-canvas).
 *
 * The automatic mask (white = take the edit) comes from claude-canvas/scripts/mask_auto.py,
 * hard-edged. Painting goes on top of it: opaque white adds, opaque black removes, untouched
 * pixels are transparent. The feather is applied to the combined mask, so it softens painted
 * edges the same way as the automatic ones. Like the platform's edit_blend, alpha is 1 on the
 * mask itself and the soft edge lies outside it.
 */

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load an image for the mask."));
    img.src = src;
  });
}

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/** Auto mask + painting, hard: one canvas at mask resolution, white = take the edit. */
export async function hardMask(autoMask: string, paint: string | null): Promise<HTMLCanvasElement> {
  const a = await loadImage(autoMask);
  const c = canvas(a.naturalWidth, a.naturalHeight);
  const ctx = c.getContext("2d")!;
  ctx.drawImage(a, 0, 0);
  if (paint) ctx.drawImage(await loadImage(paint), 0, 0, c.width, c.height);
  return c;
}

/** The feathered blend mask as an alpha channel (RGBA, alpha = how much of the edit). */
export function featherMask(hard: HTMLCanvasElement, feather: number): HTMLCanvasElement {
  const w = hard.width;
  const h = hard.height;
  const sigma = (Math.max(0, feather) / 1000) * Math.min(w, h);
  const H = hard.getContext("2d")!.getImageData(0, 0, w, h).data;
  const out = canvas(w, h);
  const octx = out.getContext("2d")!;
  const res = octx.createImageData(w, h);
  const R = res.data;

  if (sigma < 0.5) {
    for (let i = 0; i < H.length; i += 4) R[i + 3] = H[i];
    octx.putImageData(res, 0, 0);
    return out;
  }
  const blurred = (src: HTMLCanvasElement, s: number) => {
    const b = canvas(w, h);
    const bctx = b.getContext("2d")!;
    bctx.filter = `blur(${s}px)`;
    bctx.drawImage(src, 0, 0);
    return bctx.getImageData(0, 0, w, h).data;
  };
  // Grow by about two sigma, then blur the grown mask: the edge fades OUTSIDE the mask.
  const B1 = blurred(hard, sigma);
  const grown = canvas(w, h);
  const gctx = grown.getContext("2d")!;
  const G = gctx.createImageData(w, h);
  for (let i = 0; i < B1.length; i += 4) {
    const v = B1[i] > 8 ? 255 : 0;
    G.data[i] = G.data[i + 1] = G.data[i + 2] = v;
    G.data[i + 3] = 255;
  }
  gctx.putImageData(G, 0, 0);
  const B2 = blurred(grown, sigma);
  for (let i = 0; i < H.length; i += 4) R[i + 3] = Math.max(H[i], B2[i]);
  octx.putImageData(res, 0, 0);
  return out;
}

/** Three box blurs = a Gaussian, on one float channel (w x h), radius r, in place. */
function blurChannel(a: Float32Array, w: number, h: number, r: number) {
  r = Math.max(1, Math.round(r));
  const tmp = new Float32Array(a.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {            // horizontal
      let acc = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) acc += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = acc / (2 * r + 1);
        acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {            // vertical
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = acc / (2 * r + 1);
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
  }
}

/**
 * The edit's broad light, outside the mask: the low-frequency difference edit - original,
 * measured only where the mask is off (so the changed object itself does not bleed out),
 * fading with distance from the mask. Returns a canvas at full size holding the signed light
 * as 128 + value per channel. Why (Boek, 30 Nov 2026): the model's window light on the floor
 * is a soft gradient; with only the mask it stopped at the mask's edge.
 */
function lightLayer(orig: HTMLImageElement, edit: HTMLImageElement, alpha: HTMLCanvasElement, strength: number, W: number, H: number): HTMLCanvasElement {
  const s = 384 / Math.max(W, H);
  const w = Math.max(8, Math.round(W * s)), h = Math.max(8, Math.round(H * s));
  const read = (src: CanvasImageSource) => {
    const c = canvas(w, h);
    const x = c.getContext("2d")!;
    x.imageSmoothingQuality = "high";
    x.drawImage(src, 0, 0, w, h);
    return x.getImageData(0, 0, w, h).data;
  };
  const O = read(orig), E = read(edit), A = read(alpha);
  const n = w * h, short = Math.min(w, h);
  const wt = new Float32Array(n);
  const num = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const off = 1 - A[i * 4 + 3] / 255;
    wt[i] = off;
    for (let c = 0; c < 3; c++) num[c][i] = (E[i * 4 + c] - O[i * 4 + c]) * off;
  }
  const r = 0.04 * short;
  blurChannel(wt, w, h, r);
  for (let c = 0; c < 3; c++) blurChannel(num[c], w, h, r);
  // distance to the mask (chamfer, two passes), in small-grid pixels
  const BIG = 1e9;
  const dist = new Float32Array(n);
  for (let i = 0; i < n; i++) dist[i] = A[i * 4 + 3] >= 128 ? 0 : BIG;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (x > 0) dist[i] = Math.min(dist[i], dist[i - 1] + 1);
    if (y > 0) dist[i] = Math.min(dist[i], dist[i - w] + 1);
    if (x > 0 && y > 0) dist[i] = Math.min(dist[i], dist[i - w - 1] + 1.414);
    if (x < w - 1 && y > 0) dist[i] = Math.min(dist[i], dist[i - w + 1] + 1.414);
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    if (x < w - 1) dist[i] = Math.min(dist[i], dist[i + 1] + 1);
    if (y < h - 1) dist[i] = Math.min(dist[i], dist[i + w] + 1);
    if (x < w - 1 && y < h - 1) dist[i] = Math.min(dist[i], dist[i + w + 1] + 1.414);
    if (x > 0 && y < h - 1) dist[i] = Math.min(dist[i], dist[i + w - 1] + 1.414);
  }
  const reach = 0.25 * short;
  const small = canvas(w, h);
  const sctx = small.getContext("2d")!;
  const L = sctx.createImageData(w, h);
  for (let i = 0; i < n; i++) {
    const fall = dist[i] >= BIG ? 0 : Math.exp(-dist[i] / reach) * strength;
    for (let c = 0; c < 3; c++) {
      const v = (num[c][i] / (wt[i] + 1e-3)) * fall;
      L.data[i * 4 + c] = Math.max(0, Math.min(255, Math.round(128 + v)));
    }
    L.data[i * 4 + 3] = 255;
  }
  sctx.putImageData(L, 0, 0);
  const big = canvas(W, H);
  const bctx = big.getContext("2d")!;
  bctx.imageSmoothingQuality = "high";
  bctx.drawImage(small, 0, 0, W, H);
  return big;
}

/** original where alpha is 0, the colour-matched edit where it is 1, at full size.
 *  light (0-100): how much of the edit's broad light to carry past the mask (0 = none). */
export async function compositeMask(p: {
  original: string;
  matched: string;
  autoMask: string;
  paint: string | null;
  feather: number;
  light?: number;
}): Promise<string> {
  const [orig, edit] = await Promise.all([loadImage(p.original), loadImage(p.matched)]);
  const alpha = featherMask(await hardMask(p.autoMask, p.paint), p.feather);
  const W = orig.naturalWidth;
  const H = orig.naturalHeight;
  const strength = Math.max(0, Math.min(100, p.light ?? 0)) / 100;
  let base: CanvasImageSource = orig;
  if (strength > 0) {
    const lc = lightLayer(orig, edit, alpha, strength, W, H);
    const bc = canvas(W, H);
    const bctx = bc.getContext("2d")!;
    bctx.drawImage(orig, 0, 0);
    const B = bctx.getImageData(0, 0, W, H);
    const Lr = lc.getContext("2d")!.getImageData(0, 0, W, H).data;
    const d = B.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] += Lr[i] - 128;              // Uint8ClampedArray clamps to 0..255
      d[i + 1] += Lr[i + 1] - 128;
      d[i + 2] += Lr[i + 2] - 128;
    }
    bctx.putImageData(B, 0, 0);
    base = bc;
  }
  const layer = canvas(W, H);
  const lctx = layer.getContext("2d")!;
  lctx.drawImage(edit, 0, 0, W, H);
  lctx.globalCompositeOperation = "destination-in";
  lctx.imageSmoothingQuality = "high";
  lctx.drawImage(alpha, 0, 0, W, H);
  const out = canvas(W, H);
  const octx = out.getContext("2d")!;
  octx.drawImage(base, 0, 0);
  octx.drawImage(layer, 0, 0);
  return out.toDataURL("image/jpeg", 0.95);
}
