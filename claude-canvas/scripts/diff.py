# nb-script: {"title": "Difference", "description": "Image 1 (before) with pink wherever image 2 (after) differs. Image 2 is scaled to image 1 first.", "params": [{"name": "threshold", "default": "12", "description": "0-255 per channel"}]}
import json, os, sys
import numpy as np
from PIL import Image

job = json.load(open(sys.argv[1], encoding="utf-8"))
if len(job["images"]) < 2:
    sys.exit("Connect two images: before, then after.")
a = Image.open(job["images"][0]).convert("RGB")
b = Image.open(job["images"][1]).convert("RGB").resize(a.size, Image.LANCZOS)
A, B = np.asarray(a).astype(int), np.asarray(b).astype(int)
mask = np.abs(A - B).max(axis=2) > int(job["params"].get("threshold", 12))
vis = np.asarray(a).copy()
vis[mask] = (255, 105, 180)
out = os.path.join(job["outDir"], "diff.png")
Image.fromarray(vis).save(out)
print(json.dumps({"images": [out], "text": f"{mask.mean() * 100:.1f}% of pixels changed"}))
