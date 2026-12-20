"""Product mask on a studio packshot, shared by the close-up fit (fork-only, 12 Dec 2026).

A copy of detect() in product_overlay.py, which keeps its own so that working script is not touched;
change both together.
"""
import cv2
import numpy as np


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
