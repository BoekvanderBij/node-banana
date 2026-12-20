"""How far two pictures of the same camera sit apart (3D camera node tests, fork-only).

    python3 -I scene_camera_overlay.py <viewer.png> <blender.png> [<overlay out.png>] [--exclude x0,y0,x1,y1 ...]

Both pictures are drawn with flat colours and outlines. The drawn lines are removed first (a 5 px closing fills thin
dark lines with the colour around them), then the edges between colour regions are compared by sub-pixel phase
correlation per 192 px tile, on tiles with enough edges in both. Prints JSON: tile count, mean signed dx/dy over all
tiles and over the tiles within 4 px (a camera fault shows in the latter: it moves every tile alike), median and worst
offset, share of tiles within 1 and 2 px. Tiles where Blender's shading
has detail the viewer lacks give a few false large offsets: look at the overlay picture (viewer edges cyan, Blender
edges red, both white) before calling a fault. --exclude leaves out tiles that touch a pixel box, such as the product
in a client scene: the viewer shows a simplified product, only for framing.
"""
import sys, json
import numpy as np, cv2

argv = sys.argv[1:]
boxes = []
while "--exclude" in argv:
    i = argv.index("--exclude")
    boxes.append([float(n) for n in argv[i + 1].split(",")])
    del argv[i:i + 2]
v, b = argv[0:2]
out = argv[2] if len(argv) > 2 else None
A = cv2.imread(v); B = cv2.imread(b)
if A is None or B is None or A.shape != B.shape:
    print(json.dumps({"error": f"cannot compare {v} {None if A is None else A.shape} with {b} {None if B is None else B.shape}"}))
    sys.exit(2)
k = np.ones((5, 5), np.uint8)
gray = lambda im: cv2.cvtColor(cv2.morphologyEx(im, cv2.MORPH_CLOSE, k), cv2.COLOR_BGR2GRAY)
ea = cv2.GaussianBlur(cv2.Canny(gray(A), 20, 60).astype(np.float32), (0, 0), 1.5)
eb = cv2.GaussianBlur(cv2.Canny(gray(B), 20, 60).astype(np.float32), (0, 0), 1.5)
H, W = ea.shape; T = 192
win = cv2.createHanningWindow((T, T), cv2.CV_32F)
rows = []
for y in range(0, H - T + 1, T // 2):
    for x in range(0, W - T + 1, T // 2):
        if any(x < x1 and x + T > x0 and y < y1 and y + T > y0 for x0, y0, x1, y1 in boxes): continue
        a = ea[y:y+T, x:x+T]; c = eb[y:y+T, x:x+T]
        if a.mean() < 4 or c.mean() < 4: continue
        (dx, dy), resp = cv2.phaseCorrelate(c, a, win)
        if resp < 0.15: continue
        rows.append((x, y, dx, dy))
if not rows:
    print(json.dumps({"error": "no tile has edges in both pictures"})); sys.exit(2)
r = np.array(rows); mag = np.hypot(r[:, 2], r[:, 3])
inl = r[mag <= 4] if (mag <= 4).any() else r  # a camera fault moves every tile alike; a few far-off tiles are false readings
print(json.dumps({"tiles": len(r), "excluded_boxes": len(boxes), "mean_dx": round(float(r[:, 2].mean()), 3), "mean_dy": round(float(r[:, 3].mean()), 3),
    "inliers": len(inl), "mean_dx_inliers": round(float(inl[:, 2].mean()), 3), "mean_dy_inliers": round(float(inl[:, 3].mean()), 3),
    "median_len": round(float(np.median(mag)), 3), "worst_len": round(float(mag.max()), 3),
    "worst_tile": [int(r[mag.argmax(), 0]), int(r[mag.argmax(), 1])],
    "within_1px": round(float((mag <= 1).mean()), 2), "within_2px": round(float((mag <= 2).mean()), 2)}))
if out:
    base = (A * 0.45).astype(np.uint8)
    ma = cv2.Canny(cv2.cvtColor(A, cv2.COLOR_BGR2GRAY), 40, 120) > 0
    mb = cv2.Canny(cv2.cvtColor(B, cv2.COLOR_BGR2GRAY), 40, 120) > 0
    base[ma] = (255, 255, 0); base[mb] = (0, 0, 255); base[ma & mb] = (255, 255, 255)
    cv2.imwrite(out, base)
