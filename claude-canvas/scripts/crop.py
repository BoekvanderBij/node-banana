# nb-script: {"title": "Crop", "description": "Cuts a box out of image 1 for a local edit. Coordinates 0-1000 from the top left; use the same box AND ratio in Paste back. Ratio: makes the box exactly the shape of the model's output pixels (no stretch when it comes back).", "params": [{"name": "x", "default": "250"}, {"name": "y", "default": "250"}, {"name": "w", "default": "500"}, {"name": "h", "default": "500"}, {"name": "ratio", "default": "free", "options": ["free", "1:1", "nb-16:9", "nb-21:9", "nb3-1:1", "nb3-16:9", "nb3-21:9", "nb3-9:16", "nb3-4:3", "nb3-3:4", "nb3-3:2", "nb3-2:3"]}]}
import json, os, sys
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _box import box  # noqa: E402  (shared with Paste back: one formula, one box)

job = json.load(open(sys.argv[1], encoding="utf-8"))
if not job["images"]:
    sys.exit("Connect an image.")
im = Image.open(job["images"][0]).convert("RGB")
x0, y0, x1, y1, note = box(im.width, im.height, job["params"])
out = os.path.join(job["outDir"], "crop.png")
im.crop((x0, y0, x1, y1)).save(out)
print(json.dumps({"images": [out], "text": f"box {x0},{y0} - {x1},{y1} px" + (f"; {note}" if note else "")}))
