"""The box shared by the Crop and Paste back scripts (fork-only, claude-canvas). The leading
underscore keeps it out of the Script node's list.

`ratio` makes the box exactly the shape of the pixels the model will return, so its result
fits back without being stretched. The model's names are not its pixels: Nano Banana 2.1 at
2K returns 2752x1536 for "16:9" (1.7917, not 1.7778) and 3168x1344 for "21:9" (2.3571, not
2.3333), measured 30 Nov 2026. Fitting such a result into a 16:9 or 21:9 crop squashed it by
0.8-1.1% and misaligned the room by up to 9 px. Square is the one name that is its pixels.
Add a ratio here when a model or size is measured.
"""

import math


def _round(v):
    """Round half up, like JavaScript's Math.round, so this box equals the Crop node's."""
    return int(math.floor(v + 0.5))


RATIOS = {
    "free": None,
    "1:1": (1, 1),
    "nb-16:9": (2752, 1536),   # Nano Banana 2.1, 2K, aspect 16:9
    "nb-21:9": (3168, 1344),   # Nano Banana 2.1, 2K, aspect 21:9
}
OPTIONS = list(RATIOS)


def box(W, H, params):
    """(x0, y0, x1, y1, note) in pixels. x, y, w, h are 0-1000 of the image. With a ratio the box
    grows around its centre to that exact shape (never shrinks, so what you framed stays in),
    moves to stay inside the image, and only shrinks if the image itself is too small."""
    bx, by, bw, bh = (float(params.get(k, d)) / 1000 for k, d in (("x", 250), ("y", 250), ("w", 500), ("h", 500)))
    x0, y0, x1, y1 = int(bx * W), int(by * H), int((bx + bw) * W), int((by + bh) * H)
    name = params.get("ratio", "free") or "free"
    r = RATIOS.get(name)
    if not r:
        return x0, y0, x1, y1, ""
    target = r[0] / r[1]
    w, h = x1 - x0, y1 - y0
    want_w, want_h = w, h
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    if w / h < target:
        w = _round(h * target)
    else:
        h = _round(w / target)
    if w > W:                      # the image is too narrow: largest box of that shape
        w, h = W, _round(W / target)
    if h > H:
        h, w = H, _round(H * target)
    x0 = (_round(min(max(cx - w / 2, 0), W - w)))
    y0 = (_round(min(max(cy - h / 2, 0), H - h)))
    note = f"ratio {name}: {w}x{h} px ({w / h:.4f}, model {target:.4f})"
    if w < want_w or h < want_h:
        note += f"; WARNING: smaller than your box ({want_w}x{want_h}): the image is too small for this shape, part of what you framed is cut off"
    return x0, y0, x0 + w, y0 + h, note
