# nb-script: {"title": "Align to crop", "description": "Image 1 = a generation, image 2 = the crop it was made from. Returns the generation at the crop's size, warped so its unchanged room lies exactly on the crop's. Put it between the generate node and Mask to changes when frames or edges show twice after Paste back.", "params": [{"name": "max_shift", "default": "60", "description": "largest shift in px of the crop that counts as the same spot"}]}
"""Aligns a generation onto the crop it was made from (fork-only, 22 Dec 2026).

Why: a model returns its own aspect ratio and redraws the room a few px off, by a different amount
in different parts of the frame (sofa 07, NB3 21:9 on an NB 2.1 21:9 crop: +10 px at the left
window, -6 px at the right one). Mask to changes keeps the crop outside the change and the
generation inside it, so wherever its edge crosses a window frame or a table leg, the two copies
meet with a step. Its own homography corrects one global offset only.

How: 1. the generation is resized to the crop; 2. SIFT features are matched between the two, and a
match is kept when it agrees with its neighbours within 4 px (so the new product, which matches
nothing, drops out); 3. a smooth cubic displacement field is fitted to the kept matches, held
constant beyond the area they cover; 4. the generation is warped once with it. The new product
moves only with the room around it and keeps its shape.
"""
import json, os, sys
import cv2
import numpy as np

job = json.load(open(sys.argv[1], encoding="utf-8"))
if len(job["images"]) < 2:
    sys.exit("Connect two images: 1 = the generation, 2 = the crop it was made from.")
max_shift = float(job["params"].get("max_shift") or 60)

gen = cv2.imread(job["images"][0], cv2.IMREAD_COLOR)
crop = cv2.imread(job["images"][1], cv2.IMREAD_COLOR)
if gen is None or crop is None:
    sys.exit("Cannot read the images.")
H, W = crop.shape[:2]
gen = cv2.resize(gen, (W, H), interpolation=cv2.INTER_LANCZOS4)

sift = cv2.SIFT_create(60000, contrastThreshold=0.01)
k1, d1 = sift.detectAndCompute(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY), None)
k2, d2 = sift.detectAndCompute(cv2.cvtColor(gen, cv2.COLOR_BGR2GRAY), None)
if d1 is None or d2 is None:
    sys.exit("No features found in one of the images.")
pairs = cv2.BFMatcher().knnMatch(d1, d2, k=2)
good = [a for a, b in (m for m in pairs if len(m) == 2) if a.distance < 0.8 * b.distance]
p = np.float32([k1[a.queryIdx].pt for a in good]).reshape(-1, 2)
v = np.float32([k2[a.trainIdx].pt for a in good]).reshape(-1, 2) - p
keep = np.hypot(v[:, 0], v[:, 1]) < max_shift
p, v = p[keep], v[keep]

# keep a match only when its neighbours (250 px) move the same way, within 4 px
R = 250.0
ok = np.zeros(len(p), bool)
for i in range(len(p)):
    near = np.hypot(p[:, 0] - p[i, 0], p[:, 1] - p[i, 1]) < R
    if near.sum() >= 4:
        med = np.median(v[near], axis=0)
        ok[i] = np.hypot(*(v[i] - med)) < 4
p, v = p[ok], v[ok]
if len(p) < 12:
    sys.exit("Too few unchanged spots matched (%d) to align; is image 2 the crop of image 1?" % len(p))

deg = 3 if len(p) >= 60 else 1


def feats(x, y):
    x = x / W - 0.5
    y = y / H - 0.5
    return np.stack([x ** i * y ** j for i in range(deg + 1) for j in range(deg + 1 - i)], -1)


A = feats(p[:, 0], p[:, 1])
reg = 1e-3 * np.eye(A.shape[1])
coef = [np.linalg.solve(A.T @ A + reg, A.T @ v[:, c]) for c in range(2)]
fit = np.stack([A @ coef[0], A @ coef[1]], 1)
res = np.hypot(*(v - fit).T)

lo, hi = p.min(0), p.max(0)
X, Y = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
F = feats(np.clip(X, lo[0], hi[0]), np.clip(Y, lo[1], hi[1]))
dx = (F @ coef[0]).astype(np.float32)
dy = (F @ coef[1]).astype(np.float32)
out = cv2.remap(gen, X + dx, Y + dy, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)

path = os.path.join(job["outDir"], "aligned.png")
cv2.imwrite(path, out)
print(json.dumps({"images": [path], "text": "aligned to %dx%d on %d matched spots; shift x %.1f to %.1f px, y %.1f to %.1f px; left after warp: median %.1f px, 90th percentile %.1f px"
                  % (W, H, len(p), float(dx.min()), float(dx.max()), float(dy.min()), float(dy.max()), float(np.median(res)), float(np.percentile(res, 90)))}))
