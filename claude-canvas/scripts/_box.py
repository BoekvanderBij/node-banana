"""The box shared by the Crop and Paste back scripts (fork-only, claude-canvas). The leading
underscore keeps it out of the Script node's list.

`ratio` makes the box exactly the shape of the pixels the model will return, so its result
fits back without being stretched. The model's names are not its pixels, and the pixels differ
per model. Nano Banana 2.1 at 2K returns 2752x1536 for "16:9" (1.7917, not 1.7778) and
3168x1344 for "21:9" (2.3571, not 2.3333), measured 30 Nov 2026 (`nb-` names). Fitting such a
result into a 16:9 or 21:9 crop squashed it by 0.8-1.1% and misaligned the room by up to 9 px.
Nano Banana 3 returns other pixels, measured from real outputs 21 Dec 2026 (`nb3-` names), and
its results in crops cut to the 2.1 shapes came back about 1% off. Square is the one name that
is its pixels. Add a ratio here when a model or size is measured.

ASPECTS is the full table per model, the same as NB_ASPECTS and NB3_ASPECTS in
src/claude-canvas/cropBox.ts (claude-canvas/tests/box_tables_check.py compares them); lint.py
reads it.
"""

import math


def _round(v):
    """Round half up, like JavaScript's Math.round, so this box equals the Crop node's."""
    return int(math.floor(v + 0.5))


ASPECTS = {
    "nb21": {  # Nano Banana 2.1, 2K; only 1:1, 16:9 and 21:9 measured, 9:16 assumed to mirror 16:9
        "1:1": (1, 1), "16:9": (2752, 1536), "21:9": (3168, 1344), "9:16": (1536, 2752),
        "4:3": (4, 3), "3:4": (3, 4), "3:2": (3, 2), "2:3": (2, 3), "5:4": (5, 4), "4:5": (4, 5),
    },
    "nb3": {  # Nano Banana 3, measured 21 Dec 2026 except 5:4 and 4:5
        "1:1": (1, 1), "16:9": (2720, 1530), "21:9": (6122, 2624), "9:16": (1530, 2720),
        "4:3": (4672, 3504), "3:4": (3504, 4672), "3:2": (4992, 3328), "2:3": (3328, 4992),
        "5:4": (5, 4), "4:5": (4, 5),
    },
}

RATIOS = {
    "free": None,
    "1:1": (1, 1),
    "nb-16:9": (2752, 1536),   # Nano Banana 2.1, 2K, aspect 16:9
    "nb-21:9": (3168, 1344),   # Nano Banana 2.1, 2K, aspect 21:9
    "nb3-1:1": (1, 1),         # Nano Banana 3, aspect 1:1
    "nb3-16:9": (2720, 1530),  # Nano Banana 3, aspect 16:9
    "nb3-21:9": (6122, 2624),  # Nano Banana 3, aspect 21:9
    "nb3-9:16": (1530, 2720),  # Nano Banana 3, aspect 9:16 (measured at 3060x5440)
    "nb3-4:3": (4672, 3504),   # Nano Banana 3, aspect 4:3
    "nb3-3:4": (3504, 4672),   # Nano Banana 3, aspect 3:4
    "nb3-3:2": (4992, 3328),   # Nano Banana 3, aspect 3:2
    "nb3-2:3": (3328, 4992),   # Nano Banana 3, aspect 2:3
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
