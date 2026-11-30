# nb-script: {"title": "Crop", "description": "Cuts a square or box out of image 1 for a local edit. Coordinates 0-1000 from the top left; use the same box in Paste back.", "params": [{"name": "x", "default": "250"}, {"name": "y", "default": "250"}, {"name": "w", "default": "500"}, {"name": "h", "default": "500"}]}
import json, os, sys
from PIL import Image

job = json.load(open(sys.argv[1], encoding="utf-8"))
if not job["images"]:
    sys.exit("Connect an image.")
im = Image.open(job["images"][0]).convert("RGB")
p = {k: float(v) / 1000 for k, v in job["params"].items() if k in ("x", "y", "w", "h")}
box = (int(p.get("x", .25) * im.width), int(p.get("y", .25) * im.height),
       int((p.get("x", .25) + p.get("w", .5)) * im.width), int((p.get("y", .25) + p.get("h", .5)) * im.height))
out = os.path.join(job["outDir"], "crop.png")
im.crop(box).save(out)
print(json.dumps({"images": [out], "text": f"box {box[0]},{box[1]} - {box[2]},{box[3]} px"}))
