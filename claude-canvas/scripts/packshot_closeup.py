# nb-script: {"title": "Packshot on close-up", "description": "The packshot laid onto one close-up as closely as it goes, for a slider against that close-up. Image 1 = the close-up (a crop of the final), image 2 = the final it was cut from, image 3 = the packshot aligned to the whole final (Product overlay, mode photo), image 4 = the original room. Finds where the close-up sits in the final, then fits the packshot sofa to the sofa in that close-up by its fabric: scale, position and up to 8% height squash. Output = the packshot, the size of image 1. The text says how well it fits and how much it was squashed.", "params": [{"name": "squash", "default": "8", "description": "max % the packshot may be squashed or stretched in height against its width; more hides real proportion differences"}]}
"""Per close-up packshot fit (fork-only, 12 Dec 2026).

The whole-final fit (product_overlay) puts the packshot where it best follows the whole sofa; on a close-up that
leaves it off by tens of pixels, because the generated sofa's proportions are not the packshot's. Here the fit is
redone on the close-up alone, on the fabric of both sofas: in the final, what changed against the room; on the
packshot, the product cut from its studio (_product.detect); inside each outline only the pixels close to that
sofa's own dominant colour, so pillows, an ottoman, a table in front and floor shadow do not count, whatever the
fabric colour. (v1 took "the reddest pixels", right for an aubergine sofa only.) A scale/aspect search with template
matching then finds the best overlap. A free perspective fit was tried and rejected: it reached a higher overlap
by shearing the packshot 20-35 degrees.
"""
import json, os, sys
import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _product import detect  # noqa: E402

job = json.load(open(sys.argv[1], encoding="utf-8"))
if len(job["images"]) < 4:
    sys.exit("Connect four images: the close-up, the final it was cut from, the aligned packshot, the original room.")
squash = max(0.0, min(30.0, float(job["params"].get("squash") or 8))) / 100


def read(p):
    im = cv2.imread(p, cv2.IMREAD_COLOR)
    if im is None:
        sys.exit(f"Cannot read {os.path.basename(p)}")
    return im


C0, F0, P0, R0 = (read(p) for p in job["images"][:4])
size = (F0.shape[1], F0.shape[0])
if P0.shape[:2] != F0.shape[:2]:
    P0 = cv2.resize(P0, size, interpolation=cv2.INTER_AREA)
if R0.shape[:2] != F0.shape[:2]:
    R0 = cv2.resize(R0, size, interpolation=cv2.INTER_AREA)
k = 1000 / F0.shape[1]
f = cv2.resize(F0, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
fs = (f.shape[1], f.shape[0])
p = cv2.resize(P0, fs, interpolation=cv2.INTER_AREA)
r = cv2.resize(R0, fs, interpolation=cv2.INTER_AREA)

# 1. Where the close-up sits in the final (it is a pixel copy, so this is exact up to rounding).
c = cv2.resize(C0, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
res = cv2.matchTemplate(f, c, cv2.TM_SQDIFF_NORMED)
mn, _, loc, _ = cv2.minMaxLoc(res)
if mn > 0.05:
    sys.exit("Image 1 is not a crop of image 2: connect the close-up and the final it was cut from.")
bx0, by0 = loc
h, w = c.shape[:2]
bx1, by1 = bx0 + w, by0 + h
X0, Y0 = round(bx0 / k), round(by0 / k)
fy0, fx0 = max(0, Y0 - 4), max(0, X0 - 4)  # refine the full-resolution origin
win = F0[fy0:Y0 + 4 + C0.shape[0], fx0:X0 + 4 + C0.shape[1]]
if win.shape[0] >= C0.shape[0] and win.shape[1] >= C0.shape[1]:
    _, _, l2, _ = cv2.minMaxLoc(-cv2.matchTemplate(win, C0, cv2.TM_SQDIFF))
    X0, Y0 = fx0 + l2[0], fy0 + l2[1]


# 2. The fabric of each sofa.
def fill(m):
    cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    o = np.zeros_like(m)
    cv2.drawContours(o, cs, -1, 1, -1)
    return o


def fabric(im, sil, start=None):
    """The sofa's fabric inside an outline, by colour (a, b of Lab; lightness left out, so light and shade
    on one fabric stay together). Starts at `start` or the outline's median colour and re-centres on the
    pixels near it, so an ottoman, a table or pillows inside the outline cannot pull the colour away;
    the tolerance stays between 6 and 15. Returns (mask, colour)."""
    ab = cv2.cvtColor(cv2.GaussianBlur(im, (0, 0), 1.5), cv2.COLOR_BGR2LAB).astype(np.float32)[..., 1:]
    px = ab[sil > 0]
    ref = np.median(px, axis=0) if start is None else np.asarray(start, np.float32)
    tol = 15.0
    for _ in range(4):
        d = np.linalg.norm(px - ref, axis=1)
        core = px[d < tol]
        if len(core) < 50:
            break
        ref = np.median(core, axis=0)
        tol = float(np.clip(2.5 * np.median(np.linalg.norm(core - ref, axis=1)), 6, 15))
    m = ((np.linalg.norm(ab - ref, axis=2) < tol) & (sil > 0)).astype(np.uint8)
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    return cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8)), ref


ch = (np.abs(f.astype(int) - r.astype(int)).max(axis=2) > 40).astype(np.uint8)
ch = cv2.morphologyEx(ch, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
ch = cv2.morphologyEx(ch, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
n_, l_, st_, _ = cv2.connectedComponentsWithStats(ch)
if n_ < 2:
    sys.exit("The final and the room do not differ: connect the original room as image 4.")
big_ = st_[1:, cv2.CC_STAT_AREA].max()
silF = fill(np.isin(l_, [i for i in range(1, n_) if st_[i, cv2.CC_STAT_AREA] > 0.15 * big_]).astype(np.uint8))
_, _, mP = detect(P0)
if mP is None:
    sys.exit("No product found on the aligned packshot.")
silP = cv2.resize(mP, fs, interpolation=cv2.INTER_NEAREST)
# Packshot first (only the product is in its outline); the final starts from the packshot's colour.
mp, refP = fabric(p, silP)
mf, _ = fabric(f, silF, refP)
T = mf[by0:by1, bx0:bx1].astype(np.float32)
if T.sum() < 0.03 * T.size:
    sys.exit("Hardly any sofa in this close-up to fit to.")


def iou(a, b):
    return (a & b).sum() / max(1, (a | b).sum())


# 3. Scale and aspect search; template matching gives the best shift for each.
cx, cy = (bx0 + bx1) / 2, (by0 + by1) / 2
aspects = sorted({1.0, *np.round(np.linspace(1 - squash, 1 + squash, 5), 3)})
pad, reach = 200, 120
best = (-1.0, None, None)
for s in np.arange(0.70, 1.31, 0.02):
    for a in aspects:
        sx, sy = s * np.sqrt(a), s / np.sqrt(a)
        M = np.float32([[sx, 0, cx - sx * cx], [0, sy, cy - sy * cy]])
        pm = cv2.warpAffine(mp, M, fs, flags=cv2.INTER_NEAREST)
        bigm = cv2.copyMakeBorder(pm, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=0).astype(np.float32)
        y0w, x0w = by0 + pad - reach, bx0 + pad - reach
        rr = cv2.matchTemplate(bigm[y0w:y0w + h + 2 * reach, x0w:x0w + w + 2 * reach], T, cv2.TM_CCOEFF_NORMED)
        _, _, _, l3 = cv2.minMaxLoc(rr)  # best = highest correlation
        M[0, 2] -= l3[0] - reach
        M[1, 2] -= l3[1] - reach
        sc = iou(T > 0, cv2.warpAffine(mp, M, fs, flags=cv2.INTER_NEAREST)[by0:by1, bx0:bx1] > 0)
        if sc > best[0]:
            best = (sc, M, (sx, sy))
before = iou(T > 0, mp[by0:by1, bx0:bx1] > 0)
sc, M, (sx, sy) = best
edge = " (at the search limit: check by eye)" if not (0.71 < (sx * sy) ** 0.5 < 1.29) else ""

# 4. Draw at full resolution: close-up pixel -> packshot pixel.
A = np.vstack([M, [0, 0, 1]]).astype(np.float64)                # packshot(k) -> final(k)
S = np.diag([k, k, 1.0])
Mfull = np.linalg.inv(S) @ A @ S                                 # packshot(full) -> final(full)
Tc = np.array([[1, 0, X0], [0, 1, Y0], [0, 0, 1]], np.float64)   # close-up -> final(full)
G = np.linalg.inv(Mfull) @ Tc                                    # close-up -> packshot(full)
border = np.concatenate([P0[:40].reshape(-1, 3), P0[:, :40].reshape(-1, 3), P0[:, -40:].reshape(-1, 3)])
fillc = tuple(int(v) for v in np.median(border, axis=0))
out = cv2.warpAffine(P0, G[:2].astype(np.float32), (C0.shape[1], C0.shape[0]),
                     flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_CONSTANT, borderValue=fillc)
outp = os.path.join(job["outDir"], "packshot_closeup.jpg")
cv2.imwrite(outp, out, [cv2.IMWRITE_JPEG_QUALITY, 94])
print(json.dumps({"images": [outp],
                  "text": f"fabric overlap {before * 100:.0f}% -> {sc * 100:.0f}%; packshot {sx * 100:.0f}% wide, "
                          f"{sy * 100:.0f}% high of the whole-final fit{edge}"}))
