# nb-script: {"title": "Red dot", "description": "Marks one spot on image 1 with a red dot, to point an edit model at it. x and y run 0-1000 from the top left.", "params": [{"name": "x", "default": "500"}, {"name": "y", "default": "500"}, {"name": "radius", "default": "18", "description": "0-1000 of the short side"}]}
import json, os, sys
from PIL import Image, ImageDraw

job = json.load(open(sys.argv[1], encoding="utf-8"))
if not job["images"]:
    sys.exit("Connect an image.")
im = Image.open(job["images"][0]).convert("RGB")
p = job["params"]
x = float(p.get("x", 500)) / 1000 * im.width
y = float(p.get("y", 500)) / 1000 * im.height
r = float(p.get("radius", 18)) / 1000 * min(im.size)
ImageDraw.Draw(im).ellipse((x - r, y - r, x + r, y + r), fill=(255, 0, 0))
out = os.path.join(job["outDir"], "red-dot.png")
im.save(out)
print(json.dumps({"images": [out], "text": f"dot at {int(x)},{int(y)} px, r {int(r)} px"}))
