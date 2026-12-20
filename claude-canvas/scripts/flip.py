# nb-script: {"title": "Mirror", "description": "Mirrors image 1 left to right. Put one before a generate node and one after it to run the model on a mirrored image and get the result back the right way round.", "params": []}
import json, os, sys
from PIL import Image, ImageOps

job = json.load(open(sys.argv[1], encoding="utf-8"))
if not job["images"]:
    sys.exit("Connect an image.")
im = Image.open(job["images"][0]).convert("RGB")
out = os.path.join(job["outDir"], "mirror.png")
ImageOps.mirror(im).save(out)
print(json.dumps({"images": [out], "text": f"mirrored, {im.width}x{im.height} px"}))
