# nb-script: {"title": "Overlay", "description": "Puts image 2 (a render with transparency, e.g. the 3D product pass) over image 1 (the room), at the larger of the two sizes. Same camera, so no alignment.", "params": []}
import json, os, sys
from PIL import Image

job = json.load(open(sys.argv[1], encoding="utf-8"))
if len(job["images"]) < 2:
    sys.exit("Connect the room as image 1 and the render with transparency as image 2.")
base = Image.open(job["images"][0]).convert("RGBA")
top = Image.open(job["images"][1])
if top.mode != "RGBA":
    sys.exit("Image 2 has no transparency (mode %s): use the PNG render with alpha." % top.mode)
note = ""
if top.size != base.size:   # 16 Dec: the larger of the two sets the size, so a high-res render keeps its detail
    if top.width > base.width:
        note = "; room scaled %dx%d -> %dx%d" % (base.width, base.height, top.width, top.height)
        base = base.resize(top.size, Image.LANCZOS)
    else:
        note = "; render scaled %dx%d -> %dx%d" % (top.width, top.height, base.width, base.height)
        top = top.resize(base.size, Image.LANCZOS)
out = os.path.join(job["outDir"], "overlay.jpg")
Image.alpha_composite(base, top).convert("RGB").save(out, quality=96, subsampling=0)
print(json.dumps({"images": [out], "text": "%dx%d%s" % (base.width, base.height, note)}))
