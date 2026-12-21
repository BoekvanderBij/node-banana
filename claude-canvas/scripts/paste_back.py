# nb-script: {"title": "Paste back", "description": "Puts an edited crop (image 2) back into the original (image 1) at the Crop box, aligned and colour-matched, with a feathered edge. Only the inside of the box can change. Use the same box and ratio as the Crop.", "params": [{"name": "x", "default": "250"}, {"name": "y", "default": "250"}, {"name": "w", "default": "500"}, {"name": "h", "default": "500"}, {"name": "ratio", "default": "free", "options": ["free", "1:1", "nb-16:9", "nb-21:9", "nb3-1:1", "nb3-16:9", "nb3-21:9", "nb3-9:16", "nb3-4:3", "nb3-3:4", "nb3-3:2", "nb3-2:3"]}, {"name": "feather", "default": "30", "description": "edge softness, 0-1000 of the box"}, {"name": "align", "default": "yes", "options": ["yes", "no"]}]}
import json, os, sys
import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _box import box  # noqa: E402

job = json.load(open(sys.argv[1], encoding="utf-8"))
if len(job["images"]) < 2:
    sys.exit("Connect two images: the original, then the edited crop.")
full = cv2.imread(job["images"][0])
edit = cv2.imread(job["images"][1])
p = job["params"]
H, W = full.shape[:2]
# The Crop script's own box (shared helper): one pixel of difference makes the edit resample.
if p.get("box_px"):
    # From the Crop node: the exact pixel box, nothing recomputed.
    try:
        x0, y0, x1, y1 = (int(v) for v in str(p["box_px"]).split(","))
    except ValueError:
        sys.exit("box_px must be x0,y0,x1,y1 in pixels.")
    if not (0 <= x0 < x1 <= W and 0 <= y0 < y1 <= H):
        sys.exit(f"The box {x0},{y0}-{x1},{y1} does not fit the original ({W}x{H}): is it the same image the Crop used?")
    box_note = ""
else:
    x0, y0, x1, y1, box_note = box(W, H, p)
crop = full[y0:y1, x0:x1]
bh, bw = crop.shape[:2]
gen = cv2.resize(edit, (bw, bh), interpolation=cv2.INTER_AREA) if edit.shape[:2] != (bh, bw) else edit
note = []

# Input that already IS the original wherever it did not change (the Mask to changes node's
# output): aligning and colour-matching it again only resamples and tints the untouched part.
# The Paste back node says so when the edit comes from Mask to changes (prepared=yes): a big
# mask plus Light leaves few untouched pixels, and guessing then failed (30 Nov 2026: lane C was
# aligned and recoloured a second time, by the redrawn curtains in the box's outer ring).
same = float((np.abs(gen.astype(np.int16) - crop.astype(np.int16)).sum(-1) <= 6).mean())
prepared = edit.shape[:2] == (bh, bw) and (p.get("prepared") == "yes" or same > 0.25)
if prepared:
    note.append("prepared input (Mask to changes): pasted as is" if p.get("prepared") == "yes" else f"input already matches the original on {round(100 * same)}% of the box: pasted as is")

if p.get("align", "yes") == "yes" and not prepared:
    # Full perspective fit on matching background features (RANSAC ignores the changed object).
    # A similarity fit (one scale) cannot undo what the model does most: a few tenths of a percent
    # more or less height than width, because its "16:9" / "21:9" outputs are not exactly that
    # ratio in pixels (2752x1536, 3168x1344). The fit is kept only if it brings the pictures closer.
    det = cv2.AKAZE_create(threshold=0.0005)
    g1, g2 = cv2.cvtColor(gen, cv2.COLOR_BGR2GRAY), cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    s = min(1.0, 1200 / max(bw, bh))
    small = lambda g: cv2.resize(g, (max(1, round(bw * s)), max(1, round(bh * s))), interpolation=cv2.INTER_AREA)  # noqa: E731
    k1, d1 = det.detectAndCompute(small(g1), None)
    k2, d2 = det.detectAndCompute(small(g2), None)
    if d1 is not None and d2 is not None and len(k1) > 30 and len(k2) > 30:
        good = [a for a, b in (q for q in cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(d1, d2, k=2) if len(q) == 2) if a.distance < 0.8 * b.distance]
        if len(good) >= 30:
            Hm, inl = cv2.findHomography(np.float32([k1[t.queryIdx].pt for t in good]), np.float32([k2[t.trainIdx].pt for t in good]), cv2.RANSAC, 2.0, maxIters=5000, confidence=0.999)
            if Hm is not None and inl.sum() >= 25:
                S_ = np.diag([s, s, 1.0])
                Hf = np.linalg.inv(S_) @ Hm @ S_
                warped = cv2.warpPerspective(gen, Hf, (bw, bh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
                before = np.median(np.abs(small(g2).astype(np.float32) - small(g1).astype(np.float32)))
                after = np.median(np.abs(small(g2).astype(np.float32) - small(cv2.cvtColor(warped, cv2.COLOR_BGR2GRAY)).astype(np.float32)))
                if after <= before:
                    gen = warped
                    sy = np.hypot(Hf[0, 1], Hf[1, 1]) / np.hypot(Hf[0, 0], Hf[1, 0])
                    note.append(f"aligned ({int(inl.sum())} matches, height/width {100 * (sy - 1):+.2f}%, moved {Hf[0, 2]:+.0f},{Hf[1, 2]:+.0f} px)")
    if not note:
        note.append("not aligned (too few matches or no improvement)")

# colour: fit gen to crop on the outer ring of the box, where nothing should have changed
if prepared:
    # Differences of 1-2 levels are two JPEG decoders disagreeing (the browser's crop vs this
    # script's read of the same original), not an edit: those pixels take the original.
    noise = np.abs(gen.astype(np.int16) - crop.astype(np.int16)).max(-1, keepdims=True) <= 2
    genc = np.where(noise, crop, gen).astype(np.float32)
else:
    ring = np.zeros((bh, bw), bool)
    r = max(4, min(bh, bw) // 12)
    ring[:r, :] = ring[-r:, :] = ring[:, :r] = ring[:, -r:] = True
    A = np.hstack([gen[ring].astype(np.float32), np.ones((ring.sum(), 1), np.float32)])
    C, *_ = np.linalg.lstsq(A, crop[ring].astype(np.float32), rcond=None)
    genc = np.clip(np.hstack([gen.reshape(-1, 3).astype(np.float32), np.ones((bh * bw, 1), np.float32)]) @ C, 0, 255).reshape(bh, bw, 3)

# Seam correction. Where the edit reaches a box edge that lies inside the picture (redrawn
# curtains in lane C), its colour and light differ from the original's just outside, and a short
# feather leaves a line while a long one blends old and new. So: measure edit vs original in a
# thin strip just inside each such edge, smooth it along the edge (colour and light, not
# texture), and fade that correction into the box. The edge then meets the original exactly
# and the edit takes over gradually. Where nothing changed the difference is 0: nothing moves.
from scipy.ndimage import gaussian_filter1d  # noqa: E402

k = max(3, int(0.006 * min(bh, bw)))          # strip width at the edge
L = max(12.0, 0.12 * min(bh, bw))             # fade-out distance into the box
sg = max(3.0, 0.02 * max(bh, bw))             # smoothing along the edge
cropf = crop.astype(np.float32)
yy = np.arange(bh, dtype=np.float32)[:, None]
xx = np.arange(bw, dtype=np.float32)[None, :]
num = np.zeros((bh, bw, 3), np.float32)
den = np.zeros((bh, bw, 1), np.float32)
edges = []
if y0 > 0:
    d = gaussian_filter1d(cropf[:k].mean(0) - genc[:k].mean(0), sg, axis=0)
    w = np.exp(-yy / L) * np.ones_like(xx); num += d[None] * w[..., None]; den += w[..., None]; edges.append("top")
if y1 < H:
    d = gaussian_filter1d(cropf[-k:].mean(0) - genc[-k:].mean(0), sg, axis=0)
    w = np.exp(-(bh - 1 - yy) / L) * np.ones_like(xx); num += d[None] * w[..., None]; den += w[..., None]; edges.append("bottom")
if x0 > 0:
    d = gaussian_filter1d(cropf[:, :k].mean(1) - genc[:, :k].mean(1), sg, axis=0)
    w = np.exp(-xx / L) * np.ones_like(yy); num += d[:, None] * w[..., None]; den += w[..., None]; edges.append("left")
if x1 < W:
    d = gaussian_filter1d(cropf[:, -k:].mean(1) - genc[:, -k:].mean(1), sg, axis=0)
    w = np.exp(-(bw - 1 - xx) / L) * np.ones_like(yy); num += d[:, None] * w[..., None]; den += w[..., None]; edges.append("right")
if edges:
    corr = num / np.maximum(den, 1.0)
    genc = np.clip(genc + corr, 0, 255)
    note.append(f"seam matched at {', '.join(edges)} (largest {float(np.abs(corr).max()):.0f} levels)")

f = max(1, int(float(p.get("feather", 30)) / 1000 * min(bh, bw)))
mask = np.zeros((bh, bw), np.float32)
mask[f:-f or None, f:-f or None] = 1
alpha = cv2.GaussianBlur(mask, (0, 0), f / 2 + 0.1)[..., None]
out = full.copy()
out[y0:y1, x0:x1] = np.clip(np.rint(crop * (1 - alpha) + genc * alpha), 0, 255).astype(np.uint8)  # rint: 99.9999 is 100
path = os.path.join(job["outDir"], "pasted.png")
cv2.imwrite(path, out)
print(json.dumps({"images": [path], "text": ", ".join(note) + f"; box {x0},{y0}-{x1},{y1} px" + (f"; {box_note}" if box_note else "")}))
