# nb-script: {"title": "Paste by product mask", "description": "Puts the integrated crop (image 3) back into the room photo (image 1) through the product's own shape: the alpha of the product pass (image 2), grown and feathered. Text input = the Crop node's box. Out: the room at the size the box was drawn on, with the whole product replaced.", "params": [{"name": "grow", "default": "25", "description": "how far the mask grows past the product, 0-1000 of the box's short side"}, {"name": "feather", "default": "15", "description": "edge softness, 0-1000 of the box's short side"}, {"name": "align", "default": "yes", "options": ["yes", "no"]}]}
# Boek, 16 Dec 2026: the difference mask (Mask to changes) kept parts of the old unit and hose,
# because it only lets through what it sees change. The product is known exactly from the 3D, so
# its pass is the mask: everything of the machine is replaced, and a margin around it for contact
# shadow and edge.
import json, os, sys
import cv2
import numpy as np
from PIL import Image

job = json.load(open(sys.argv[1], encoding="utf-8"))
if len(job["images"]) < 3:
    sys.exit("Connect three images: the room photo, the product pass (with alpha), the integrated crop. Text: the Crop node's box.")
p = job.get("params") or {}
if isinstance(p, str):   # the node may hand its params over as the stored JSON text
    p = json.loads(p or "{}")
try:
    b = json.loads(job.get("text") or "")
    x0, y0, x1, y1 = (int(b[k]) for k in ("x0", "y0", "x1", "y1"))
except (ValueError, KeyError, TypeError):
    sys.exit("Connect the Crop node's box output to the text input.")

pas = Image.open(job["images"][1])
if pas.mode != "RGBA":
    sys.exit("Image 2 has no transparency: use the product pass PNG.")
room = Image.open(job["images"][0]).convert("RGB")
note = []
if abs(room.width / room.height - pas.width / pas.height) > 0.01:
    sys.exit("The room (%dx%d) and the pass (%dx%d) have different shapes: they must come from the same camera." % (room.width, room.height, pas.width, pas.height))
# 16 Dec 2026: work at the size the box was drawn on (the overlay's size, the larger of room and pass),
# so an 8K room keeps its resolution; before, a box drawn on a room larger than the pass was refused
W = int(b.get("imageWidth") or pas.width)
H = round(pas.height * W / pas.width)
if pas.size != (W, H):
    note.append("pass %dx%d -> %dx%d" % (pas.width, pas.height, W, H))
    pas = pas.resize((W, H), Image.LANCZOS)
if room.size != (W, H):
    note.append("room %dx%d -> %dx%d" % (room.width, room.height, W, H))
    room = room.resize((W, H), Image.LANCZOS)
if not (0 <= x0 < x1 <= W and 0 <= y0 < y1 <= H):
    sys.exit("The box does not fit the image.")

full = cv2.cvtColor(np.asarray(room), cv2.COLOR_RGB2BGR)
crop = full[y0:y1, x0:x1]
bh, bw = crop.shape[:2]
edit = cv2.imread(job["images"][2])
gen = cv2.resize(edit, (bw, bh), interpolation=cv2.INTER_AREA if edit.shape[1] > bw else cv2.INTER_CUBIC)

# the mask: the pass's alpha inside the box, grown and feathered
a = np.asarray(pas.getchannel("A"), np.float32)[y0:y1, x0:x1] / 255
short = min(bw, bh)
grow = max(0, int(float(p.get("grow", 25)) / 1000 * short))
fea = max(1, int(float(p.get("feather", 15)) / 1000 * short))
m = (a > 0.05).astype(np.uint8)
if grow:
    m = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * grow + 1, 2 * grow + 1)))
m = cv2.GaussianBlur(m.astype(np.float32), (0, 0), fea)
# fade to 0 at box edges that lie inside the picture, so no seam where the box cuts the product
for side, inside in (("top", y0 > 0), ("bottom", y1 < H), ("left", x0 > 0), ("right", x1 < W)):
    if not inside:
        continue
    ramp = np.clip(np.arange(2 * fea, dtype=np.float32) / (2 * fea), 0, 1)
    if side == "top": m[:2 * fea] *= ramp[:, None]
    if side == "bottom": m[-2 * fea:] *= ramp[::-1, None]
    if side == "left": m[:, :2 * fea] *= ramp[None, :]
    if side == "right": m[:, -2 * fea:] *= ramp[None, ::-1]
bg = m < 0.01

if p.get("align", "yes") == "yes":
    # perspective fit on background features only (outside the mask), kept if it brings the pictures closer
    det = cv2.AKAZE_create(threshold=0.0005)
    s = min(1.0, 1200 / max(bw, bh))
    sm = lambda g: cv2.resize(g, (max(1, round(bw * s)), max(1, round(bh * s))), interpolation=cv2.INTER_AREA)  # noqa: E731
    g1, g2 = sm(cv2.cvtColor(gen, cv2.COLOR_BGR2GRAY)), sm(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY))
    msk = sm(bg.astype(np.uint8) * 255)
    k1, d1 = det.detectAndCompute(g1, msk)
    k2, d2 = det.detectAndCompute(g2, msk)
    done = False
    if d1 is not None and d2 is not None and len(k1) > 30 and len(k2) > 30:
        good = [x for x, y in (q for q in cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(d1, d2, k=2) if len(q) == 2) if x.distance < 0.8 * y.distance]
        if len(good) >= 30:
            Hm, inl = cv2.findHomography(np.float32([k1[t.queryIdx].pt for t in good]), np.float32([k2[t.trainIdx].pt for t in good]), cv2.RANSAC, 2.0, maxIters=5000, confidence=0.999)
            if Hm is not None and inl.sum() >= 25:
                S_ = np.diag([s, s, 1.0]); Hf = np.linalg.inv(S_) @ Hm @ S_
                warped = cv2.warpPerspective(gen, Hf, (bw, bh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
                before = np.median(np.abs(g2.astype(np.float32) - g1.astype(np.float32))[msk > 0])
                after = np.median(np.abs(g2.astype(np.float32) - sm(cv2.cvtColor(warped, cv2.COLOR_BGR2GRAY)).astype(np.float32))[msk > 0])
                if after <= before:
                    gen = warped; done = True
                    note.append("aligned (%d matches, moved %+.0f,%+.0f px)" % (int(inl.sum()), Hf[0, 2], Hf[1, 2]))
    if not done:
        note.append("not aligned")

# colour: one linear fit of the integration to the room on the background of the box, applied to all of it
A = np.hstack([gen[bg].astype(np.float32), np.ones((int(bg.sum()), 1), np.float32)])
C, *_ = np.linalg.lstsq(A, crop[bg].astype(np.float32), rcond=None)
genc = np.clip(np.hstack([gen.reshape(-1, 3).astype(np.float32), np.ones((bh * bw, 1), np.float32)]) @ C, 0, 255).reshape(bh, bw, 3)

out = full.astype(np.float32)
out[y0:y1, x0:x1] = crop * (1 - m[..., None]) + genc * m[..., None]
path = os.path.join(job["outDir"], "product_mask_paste.png")
cv2.imwrite(path, np.clip(out, 0, 255).astype(np.uint8))
cv2.imwrite(os.path.join(job["outDir"], "mask.png"), (np.pad(m, ((y0, H - y1), (x0, W - x1))) * 255).astype(np.uint8))
note.append("mask grown %d px, feather %d px" % (grow, fea))
print(json.dumps({"images": [path, os.path.join(job["outDir"], "mask.png")], "text": "; ".join(note)}))
