# nb-script: {"title": "Mask auto (for the Mask node)", "description": "Used by the Mask to changes node: the automatic mask of where image 2 really changed image 1, plus image 2 aligned and colour-matched to image 1. Output 1 = mask (white = take the edit), output 2 = the matched edit.", "params": [{"name": "method", "default": "smart", "options": ["smart", "colour"]}, {"name": "threshold", "default": "35", "description": "sensitivity: lower finds more (35 = default)"}]}
"""The automatic half of the Mask to changes node.

Two methods:

  smart  (default, 30 Nov 2026) - built for "the model replaced an object and drifted the rest":
         1. align: the edit is warped onto the original with a homography found on matching
            features (the model often reframes a little: 20 px and a slight scale in test C);
         2. colour: the platform's global colour tables, fitted twice on what clearly did not
            change;
         3. relight: a smooth brightness field, fitted only where texture and hue stayed the
            same, removes local relighting (no correction where there is no evidence);
         4. evidence: Lab difference with lightness weighted 0.6, at 512 px, blurred, so grain
            and re-rendered texture average out; the threshold follows the drift level of this
            pair (20th percentile) rather than a fixed number;
         5. hysteresis: strong change seeds an object, weaker change only joins when connected;
         6. completion: the mask may grow (a little) into connected pixels that look like the
            new object and show weak change: a dark arm on the place of an old dark arm.
         Scored on 24 synthetic cases with known answers (pasted objects + simulated drift):
         IoU 0.83, recall 1.00, leak 0.04 (v1: IoU 0.32, recall 0.37).
  colour - the first version: Lab difference > threshold after global colour match, solid
         regions only. Kept for comparison.

Colour tables and the global shift come from the Restage platform's edit_blend.py (imported
from the PhotoCraft add-on's verbatim copy). The node adds painting and feather on top, so this
mask stays hard.
"""
import json
import math
import os
import sys

import cv2
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage as ndi

LIB = os.path.join(os.path.expanduser("~"), "Files", "branch.studio", "nano-banana-photocraft", "lib")  # ~/Files is D:\Files on the PC
MASK_LONG = 2048          # mask resolution handed to the node (long side)
WORK = 512                # evidence is found at this size (long side)

job = json.load(open(sys.argv[1], encoding="utf-8"))
if len(job["images"]) < 2:
    sys.exit("Connect two images: the original first, then its edit.")
if not os.path.exists(os.path.join(LIB, "edit_blend.py")):
    sys.exit(f"edit_blend.py not found in {LIB}.")
sys.path.insert(0, LIB)
import edit_blend as eb  # noqa: E402

method = job["params"].get("method", "smart")
try:
    T = float(job["params"].get("threshold", "35"))
except ValueError:
    sys.exit("threshold must be a number.")

src = eb._open(open(job["images"][0], "rb").read()).convert("RGB")
edit = eb._open(open(job["images"][1], "rb").read()).convert("RGB")
W, H = src.size
ra, rb = W / H, edit.size[0] / edit.size[1]
if abs(ra - rb) / ra > 0.03:
    sys.exit(f"The edit is framed differently ({edit.size[0]}x{edit.size[1]} vs {W}x{H}): it would be stretched.")
if edit.size != src.size:
    edit = edit.resize(src.size, Image.Resampling.LANCZOS)
note = []


# The smart method lives in the PhotoCraft add-on's lib/smart_mask.py (one copy, shared).
import smart_mask as sm  # noqa: E402

disk, work, gauss, clean = sm.disk, sm.work, sm.gauss, sm.clean


def smart(o, e):
    e, _H, al = sm.align(o, e)
    note.append(al)
    r = sm.smart(o, e, T)
    note.extend(r["notes"])
    P = Image.fromarray
    if r["whole"]:
        return np.ones_like(r["mask"]), P(e), r["fit"]
    full = eb._apply_tables(P(e), r["tables"]) if r["tables"] else P(e)
    return r["mask"], full, r["fit"]


# ------------------------------------------------------------------ colour (v1)
def colour(srcI, editI):
    s = math.hypot  # noqa: F841 (kept: the v1 code path below is unchanged)
    ss = eb._work_size(srcI.size, eb.SHIFT_LONG)
    ga = np.asarray(srcI.resize(ss, Image.Resampling.BOX).convert("L"), np.float32)
    gb = np.asarray(editI.resize(ss, Image.Resampling.BOX).convert("L"), np.float32)
    dx, dy, _ = eb.phase_shift(ga, gb)
    scale = W / ss[0]
    dx, dy = dx * scale, dy * scale
    if math.hypot(dx, dy) > eb.SHIFT_MIN_PX and abs(dx) <= eb.SHIFT_MAX_FRAC * W and abs(dy) <= eb.SHIFT_MAX_FRAC * H:
        editI = editI.transform(editI.size, Image.Transform.AFFINE, (1, 0, dx, 0, 1, dy), resample=Image.Resampling.BICUBIC)
        note.append(f"shift {round(-dx, 1)},{round(-dy, 1)} px undone")
    ws = eb._work_size(srcI.size, eb.WORK_LONG)
    s_, e_ = srcI.resize(ws, Image.Resampling.LANCZOS), editI.resize(ws, Image.Resampling.LANCZOS)
    blur = ImageFilter.GaussianBlur(2)
    short = min(ws)

    def regions(a, b):
        de = np.sqrt(((eb.lab(np.asarray(a.filter(blur))) - eb.lab(np.asarray(b.filter(blur)))) ** 2).sum(-1))
        return clean(de > T, short, 0.01, 0.012, 0.03)

    rough = regions(s_, e_)
    tables, fit = eb.colour_tables(s_, e_, ndi.binary_dilation(rough, structure=np.ones((5, 5))))
    m = regions(s_, eb._apply_tables(e_, tables) if tables else e_)
    full = eb._apply_tables(editI, tables) if tables else editI
    return m, full, fit


if method == "colour":
    mask, matched, fit = colour(src, edit)
else:
    mask, matched, fit = smart(np.asarray(src), np.asarray(edit))

mw, mh = eb._work_size(src.size, min(MASK_LONG, max(W, H)))
mask_img = Image.fromarray((mask * 255).astype(np.uint8), "L").resize((mw, mh), Image.Resampling.BILINEAR)
mask_img = mask_img.point(lambda v: 255 if v >= 128 else 0)
out_mask = os.path.join(job["outDir"], "mask.png")
mask_img.save(out_mask)
out_matched = os.path.join(job["outDir"], "matched.jpg")
matched.save(out_matched, quality=95, subsampling=0)

note.insert(0, f"{method}: auto mask {round(100 * float(mask.mean()), 1)}%")
note.append(f"colour fit {fit.get('kind', 'none') if isinstance(fit, dict) else 'none'}")
print(json.dumps({"images": [out_mask, out_matched], "text": ", ".join(note)}))
