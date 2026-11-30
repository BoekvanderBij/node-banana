# nb-script: {"title": "Paste back", "description": "Puts an edited crop (image 2) back into the original (image 1) at the Crop box, aligned and colour-matched, with a feathered edge. Only the inside of the box can change.", "params": [{"name": "x", "default": "250"}, {"name": "y", "default": "250"}, {"name": "w", "default": "500"}, {"name": "h", "default": "500"}, {"name": "feather", "default": "30", "description": "edge softness, 0-1000 of the box"}, {"name": "align", "default": "yes", "options": ["yes", "no"]}]}
import json, os, sys
import cv2
import numpy as np

job = json.load(open(sys.argv[1], encoding="utf-8"))
if len(job["images"]) < 2:
    sys.exit("Connect two images: the original, then the edited crop.")
full = cv2.imread(job["images"][0])
edit = cv2.imread(job["images"][1])
p = job["params"]
H, W = full.shape[:2]
x0, y0 = int(float(p.get("x", 250)) / 1000 * W), int(float(p.get("y", 250)) / 1000 * H)
x1, y1 = int(x0 + float(p.get("w", 500)) / 1000 * W), int(y0 + float(p.get("h", 500)) / 1000 * H)
crop = full[y0:y1, x0:x1]
bh, bw = crop.shape[:2]
gen = cv2.resize(edit, (bw, bh), interpolation=cv2.INTER_AREA)
note = []

if p.get("align", "yes") == "yes":
    orb = cv2.ORB_create(4000)
    k1, d1 = orb.detectAndCompute(cv2.cvtColor(gen, cv2.COLOR_BGR2GRAY), None)
    k2, d2 = orb.detectAndCompute(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY), None)
    if d1 is not None and d2 is not None and len(k1) > 20 and len(k2) > 20:
        m = sorted(cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True).match(d1, d2), key=lambda t: t.distance)[:800]
        M, inl = cv2.estimateAffinePartial2D(np.float32([k1[t.queryIdx].pt for t in m]), np.float32([k2[t.trainIdx].pt for t in m]), ransacReprojThreshold=2)
        if M is not None and inl is not None and inl.sum() > 30:
            gen = cv2.warpAffine(gen, M, (bw, bh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
            note.append(f"aligned ({int(inl.sum())} matches)")
    if not note:
        note.append("not aligned (too few matches)")

# colour: fit gen to crop on the outer ring of the box, where nothing should have changed
ring = np.zeros((bh, bw), bool)
r = max(4, min(bh, bw) // 12)
ring[:r, :] = ring[-r:, :] = ring[:, :r] = ring[:, -r:] = True
A = np.hstack([gen[ring].astype(np.float32), np.ones((ring.sum(), 1), np.float32)])
C, *_ = np.linalg.lstsq(A, crop[ring].astype(np.float32), rcond=None)
genc = np.clip(np.hstack([gen.reshape(-1, 3).astype(np.float32), np.ones((bh * bw, 1), np.float32)]) @ C, 0, 255).reshape(bh, bw, 3)

f = max(1, int(float(p.get("feather", 30)) / 1000 * min(bh, bw)))
mask = np.zeros((bh, bw), np.float32)
mask[f:-f or None, f:-f or None] = 1
alpha = cv2.GaussianBlur(mask, (0, 0), f / 2 + 0.1)[..., None]
out = full.copy()
out[y0:y1, x0:x1] = np.clip(crop * (1 - alpha) + genc * alpha, 0, 255).astype(np.uint8)
path = os.path.join(job["outDir"], "pasted.png")
cv2.imwrite(path, out)
print(json.dumps({"images": [path], "text": ", ".join(note) + f"; box {x0},{y0}-{x1},{y1} px"}))
