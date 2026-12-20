# nb-script: {"title": "Product overlay", "description": "Lays the packshot over the swapped sofa to check its shape and proportions. Image 1 = final (paste-back), image 2 = the original room, image 3 = a front packshot on a light studio background. Output 1 = packshot half see-through over the result, output 2 = its outline only. Mode white: output 1 = the packshot alone on white, as large as image 1 and in the same place. Mode photo: the whole packshot photo, studio background kept, scaled and moved so its sofa lands on the new sofa.", "params": [{"name": "opacity", "default": "50", "description": "0-100, how strongly the packshot shows"}, {"name": "scale", "default": "", "description": "empty = automatic; else packshot width as % of the changed area's width"}, {"name": "dx", "default": "0", "description": "nudge right, % of the crop width"}, {"name": "dy", "default": "0", "description": "nudge down, % of the crop height"}, {"name": "mode", "default": "overlay", "description": "overlay = packshot over the result; white = only the packshot on white, full size and aligned with image 1, for a slider against it; photo = the packshot photo with its background, aligned the same way"}]}
"""Packshot-over-result check for a product swap.

The packshot sofa is cut from its neutral studio background by colour, then scaled and placed over the
result where its silhouette outline best follows the new sofa's top outline and ends (GrabCut inside the area that
changed against the original room). Its aspect ratio is kept, so a sofa drawn too wide, too low or with the wrong
arms shows as a mismatch instead of being stretched to fit.
"""
import json, os, sys
import cv2
import numpy as np

job = json.load(open(sys.argv[1], encoding="utf-8"))
if len(job["images"]) < 3:
    sys.exit("Connect three images: the final result, the original room, a front packshot.")
P = job["params"]
opacity = max(0, min(100, float(P.get("opacity") or 50))) / 100


def read(p):
    im = cv2.imread(p, cv2.IMREAD_COLOR)
    if im is None:
        sys.exit(f"Cannot read {os.path.basename(p)}")
    return im


final, room, pack = (read(p) for p in job["images"][:3])
W = 2000
s = W / final.shape[1]
F = cv2.resize(final, (W, round(final.shape[0] * s)), interpolation=cv2.INTER_AREA)
R = cv2.resize(room, (F.shape[1], F.shape[0]), interpolation=cv2.INTER_AREA)

# 1. Where the result changed: the window the sofa must sit in.
d = np.abs(F.astype(int) - R.astype(int)).max(axis=2) > 40
d = cv2.morphologyEx(d.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
n, lab, st, _ = cv2.connectedComponentsWithStats(d)
if n < 2:
    sys.exit("Image 1 and image 2 do not differ: connect the final result and the original room.")
big = [i for i in range(1, n) if st[i, cv2.CC_STAT_AREA] > 0.05 * st[1:, cv2.CC_STAT_AREA].max()]
xs = [st[i, 0] for i in big]; ys = [st[i, 1] for i in big]
xe = [st[i, 0] + st[i, 2] for i in big]; ye = [st[i, 1] + st[i, 3] for i in big]
wx0, wy0, wx1, wy1 = min(xs), min(ys), max(xe), max(ye)

# 2. The packshot sofa, cut from the studio. Texture and colour find it (a beige sofa on a white
# studio has almost no colour, so colour alone found only its pillows; 11 Dec 2026), GrabCut refines it.
def detect(pack):
    """Product mask on a studio packshot: distance from the studio colour, refined by GrabCut.
    Returns (Pk at 1200 wide, ps, mask)."""
    ps = 1200 / pack.shape[1]
    Pk = cv2.resize(pack, (1200, round(pack.shape[0] * ps)), interpolation=cv2.INTER_AREA)
    H, Wp = Pk.shape[:2]
    lab = cv2.cvtColor(Pk, cv2.COLOR_BGR2LAB).astype(np.float32)
    b = 20
    # Cue 1, texture: fabric has grain, a studio wall is smooth (its light falls off slowly).
    L = lab[..., 0]
    mu = cv2.blur(L, (5, 5)); sd = np.sqrt(np.maximum(cv2.blur(L * L, (5, 5)) - mu * mu, 0))
    # measured on the plain wall at the top: the sides often hold the hard edge of a curved studio wall
    tex = sd > max(1.5, np.percentile(sd[:b], 99) * 1.5)
    # Cue 2, colour: more saturated than anything at the edges.
    chroma = np.sqrt((lab[..., 1] - 128) ** 2 + (lab[..., 2] - 128) ** 2)
    edge_c = chroma[:b].ravel()
    col = chroma > max(8, np.percentile(edge_c, 98) + 4)
    cue = (tex | col).astype(np.uint8)
    cue = cv2.morphologyEx(cue, cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))
    cue = cv2.morphologyEx(cue, cv2.MORPH_OPEN, np.ones((9, 9), np.uint8))
    n0, l0, s0, _ = cv2.connectedComponentsWithStats(cue)
    if n0 < 2:
        return Pk, ps, None
    big = s0[1:, cv2.CC_STAT_AREA].max()
    kbig = 1 + int(np.argmax(s0[1:, cv2.CC_STAT_AREA]))
    def at_edge(i):  # studio-wall edges and the floor line touch the frame; the product does not
        x0, y0, w0, h0 = s0[i, :4]
        return x0 <= 2 or y0 + h0 >= H - 2 or x0 + w0 >= Wp - 2
    keep = [i for i in range(1, n0) if s0[i, cv2.CC_STAT_AREA] > 0.15 * big and (i == kbig or not at_edge(i))]
    cue = np.isin(l0, keep).astype(np.uint8)
    c0, _ = cv2.findContours(cue, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    cue = np.zeros_like(cue); cv2.drawContours(cue, c0, -1, 1, -1)
    gc = np.full((H, Wp), cv2.GC_BGD, np.uint8)
    gc[cv2.dilate(cue, np.ones((31, 31), np.uint8)) > 0] = cv2.GC_PR_BGD
    gc[cue > 0] = cv2.GC_PR_FGD
    gc[cv2.erode(cue, np.ones((21, 21), np.uint8)) > 0] = cv2.GC_FGD
    gc[:b] = gc[:, :b] = gc[:, -b:] = gc[-b:] = cv2.GC_BGD
    cv2.grabCut(Pk, gc, None, np.zeros((1, 65)), np.zeros((1, 65)), 5, cv2.GC_INIT_WITH_MASK)
    m = np.isin(gc, (cv2.GC_FGD, cv2.GC_PR_FGD)).astype(np.uint8) & cue  # no smooth floor shadow
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    # A lit studio floor shows as a low, flat band beside the product; every part of a sofa is taller.
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((max(9, H // 9), 1), np.uint8))
    n, lab2, st, _ = cv2.connectedComponentsWithStats(m)
    if n < 2:
        return Pk, ps, None
    k = 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA]))
    m = (lab2 == k).astype(np.uint8)
    c, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    m = np.zeros_like(m); cv2.drawContours(m, c, -1, 1, -1)
    return Pk, ps, m


Pk, ps, m = detect(pack)
if m is None:
    sys.exit("No product found on the packshot's background.")
x, y, w, h = cv2.boundingRect(m)
Tc, Tm = Pk[y:y + h, x:x + w], m[y:y + h, x:x + w]


# 3. The new sofa in the result: GrabCut inside the changed area.
pad = 0.06
sx0 = max(0, int(wx0 - pad * (wx1 - wx0))); sx1 = min(W, int(wx1 + pad * (wx1 - wx0)))
sy0 = max(0, int(wy0 - pad * (wy1 - wy0))); sy1 = min(F.shape[0], int(wy1 + pad * (wy1 - wy0)))
gc = np.full(F.shape[:2], cv2.GC_BGD, np.uint8)
gc[sy0:sy1, sx0:sx1] = cv2.GC_PR_BGD
gc[cv2.dilate(d, np.ones((9, 9), np.uint8)) > 0] = cv2.GC_PR_FGD
gc[cv2.erode(d, np.ones((41, 41), np.uint8)) > 0] = cv2.GC_FGD
cv2.grabCut(F, gc, None, np.zeros((1, 65)), np.zeros((1, 65)), 6, cv2.GC_INIT_WITH_MASK)
Sm = np.isin(gc, (cv2.GC_FGD, cv2.GC_PR_FGD)).astype(np.uint8)
labF = cv2.cvtColor(F, cv2.COLOR_BGR2LAB).astype(int)
# Only inside what changed (a little wider for soft edges): walls and curtains did not change. A colour
# rule did this before and cut away most of a beige or white sofa (11 Dec 2026).
Sm &= (cv2.dilate(d, np.ones((15, 15), np.uint8)) > 0).astype(np.uint8)
Sm = cv2.morphologyEx(Sm, cv2.MORPH_OPEN, np.ones((7, 7), np.uint8))
n4, lab4, st4, _ = cv2.connectedComponentsWithStats(Sm)
big4 = st4[1:, cv2.CC_STAT_AREA].max()  # a table or vase in front can split the sofa: keep every large part
Sm = np.isin(lab4, [i for i in range(1, n4) if st4[i, cv2.CC_STAT_AREA] > 0.15 * big4]).astype(np.uint8)
c4, _ = cv2.findContours(Sm, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
Sm = np.zeros_like(Sm); cv2.drawContours(Sm, c4, -1, 1, -1)
bx, by, bw, bh = cv2.boundingRect(Sm)

# 4. Fit: the packshot's top outline (backrest, cushions, arms) and its two ends onto the sofa's,
# aspect kept. The cut-out of the result often takes in floor or shadow below the sofa, so the
# bottom is not used. Per column the height error is capped, so a stray patch costs little.
q = 4
Sq = cv2.resize(Sm, (W // q, F.shape[0] // q), interpolation=cv2.INTER_NEAREST)
def top(mask):
    has = mask.any(axis=0)
    return np.where(has, mask.argmax(axis=0), -1)
topS = top(Sq)
colsS = np.where(topS >= 0)[0]
manual = (P.get("scale") or "").strip()
scales = [float(manual) / 100] if manual else list(np.linspace(0.5, 1.3, 41))
best = (1e9, None, None)
for f in scales:
    tw = int(bw * f); th = int(h * tw / w)
    tq = (max(2, tw // q), max(2, th // q))
    Tq = cv2.resize(Tm, tq, interpolation=cv2.INTER_NEAREST)
    topT = top(Tq)
    cap = 0.12 * tq[1]
    for tx in range(bx // q - tq[0] // 2, (bx + bw) // q - tq[0] // 2 + 1):
        xs_ = np.arange(tq[0]) + tx
        ok = (xs_ >= 0) & (xs_ < Sq.shape[1]) & (topT >= 0)
        ok[ok] &= topS[xs_[ok]] >= 0
        if ok.sum() < 0.5 * tq[0]:
            continue
        dy_ = topS[xs_[ok]] - topT[ok]
        ty = int(np.median(dy_))
        err = np.minimum(np.abs(dy_ - ty), cap).sum()
        union = len(set(colsS) | set(xs_[topT >= 0]))
        err += cap * (union - ok.sum())  # columns only one of the two covers
        cost = err / (union * cap)
        if cost < best[0]:
            best = (cost, f, (tx * q, ty * q, tw, th))
if best[1] is None:
    sys.exit("No fit found; set scale by hand.")
cost, f, (ox, oy, tw, th) = best
score = 1 - cost
ox += int(float(P.get("dx") or 0) / 100 * (sx1 - sx0))
oy += int(float(P.get("dy") or 0) / 100 * (sy1 - sy0))

# 5a. Mode white: the packshot sofa alone on a white canvas the size of image 1, placed where the
# fit put it, drawn from the full-resolution packshot so a slider against image 1 can be zoomed in.
mode = (P.get("mode") or "overlay").strip().lower()
if mode == "photo":
    # The whole packshot photo, background kept, with the same scale and offset as the fit.
    H0, W0 = final.shape[:2]
    k0 = 1 / s
    a = (tw * k0) / (w / ps)  # image 1 pixels per packshot pixel
    px0, py0 = x / ps, y / ps
    Mx = np.float32([[a, 0, ox * k0 - px0 * a], [0, a, oy * k0 - py0 * a]])
    edge = np.concatenate([pack[:40].reshape(-1, 3), pack[:, :40].reshape(-1, 3), pack[:, -40:].reshape(-1, 3)])
    fill = tuple(int(v) for v in np.median(edge, axis=0))
    out = cv2.warpAffine(pack, Mx, (W0, H0), flags=cv2.INTER_AREA if a < 1 else cv2.INTER_CUBIC,
                         borderMode=cv2.BORDER_CONSTANT, borderValue=fill)
    outp = os.path.join(job["outDir"], "packshot_aligned.jpg")
    cv2.imwrite(outp, out, [cv2.IMWRITE_JPEG_QUALITY, 94])
    print(json.dumps({"images": [outp],
                      "text": f"fit {score * 100:.0f}% (top outline and ends); packshot width {f * 100:.0f}% of the cut-out's"}))
    sys.exit(0)
if mode == "white":
    H0, W0 = final.shape[:2]
    k0 = 1 / s  # fit coordinates (W wide) -> image 1 pixels
    px0, py0, pw, ph = (round(v / ps) for v in (x, y, w, h))
    Tfull = pack[py0:py0 + ph, px0:px0 + pw]
    Mfull = cv2.resize(Tm, (Tfull.shape[1], Tfull.shape[0]), interpolation=cv2.INTER_LINEAR)
    dw, dh = round(tw * k0), round(th * k0)
    Td = cv2.resize(Tfull, (dw, dh), interpolation=cv2.INTER_AREA if dw < Tfull.shape[1] else cv2.INTER_CUBIC)
    Md = cv2.resize(Mfull.astype(np.float32), (dw, dh), interpolation=cv2.INTER_LINEAR)
    Md = cv2.GaussianBlur(Md, (0, 0), max(0.8, dw / 2500))[..., None]
    canvas = np.full((H0, W0, 3), 255, np.float32)
    gx, gy = round(ox * k0), round(oy * k0)
    X0, Y0 = max(0, gx), max(0, gy)
    X1, Y1 = min(W0, gx + dw), min(H0, gy + dh)
    sub = canvas[Y0:Y1, X0:X1]
    tsub = Td[Y0 - gy:Y1 - gy, X0 - gx:X1 - gx].astype(np.float32)
    msub = Md[Y0 - gy:Y1 - gy, X0 - gx:X1 - gx]
    sub[:] = sub * (1 - msub) + tsub * msub
    outw = os.path.join(job["outDir"], "packshot_on_white.png")
    cv2.imwrite(outw, canvas.astype(np.uint8))
    print(json.dumps({"images": [outw],
                      "text": f"fit {score * 100:.0f}% (top outline and ends); packshot width {f * 100:.0f}% of the cut-out's"}))
    sys.exit(0)

# 5. Draw.
T = cv2.resize(Tc, (tw, th), interpolation=cv2.INTER_AREA)
M = cv2.resize(Tm, (tw, th), interpolation=cv2.INTER_NEAREST)
blend = F.copy().astype(np.float32)
x0, y0 = max(0, ox), max(0, oy)
x1, y1 = min(W, ox + tw), min(F.shape[0], oy + th)
tx0, ty0 = x0 - ox, y0 - oy
reg = blend[y0:y1, x0:x1]
tm = M[ty0:ty0 + (y1 - y0), tx0:tx0 + (x1 - x0)][..., None].astype(np.float32) * opacity
reg[:] = reg * (1 - tm) + T[ty0:ty0 + (y1 - y0), tx0:tx0 + (x1 - x0)] * tm
blend = blend.astype(np.uint8)
contours, _ = cv2.findContours(M, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
contours = [c + np.array([ox, oy]) for c in contours]
line = F.copy()
for img in (blend, line):
    cv2.drawContours(img, contours, -1, (255, 255, 0), 3, cv2.LINE_AA)

cx0, cy0 = max(0, min(sx0, ox) - 20), max(0, min(sy0, oy) - 20)
cx1, cy1 = min(W, max(sx1, ox + tw) + 20), min(F.shape[0], max(sy1, oy + th) + 20)
out1 = os.path.join(job["outDir"], "overlay.png")
out2 = os.path.join(job["outDir"], "outline.png")
cv2.imwrite(out1, blend[cy0:cy1, cx0:cx1])
cv2.imwrite(out2, line[cy0:cy1, cx0:cx1])
print(json.dumps({"images": [out1, out2],
                  "text": f"fit {score * 100:.0f}% (top outline and ends); packshot width {f * 100:.0f}% of the cut-out's"}))
