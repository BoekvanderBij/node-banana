# nb-script: {"title": "Side by side", "description": "All input images in one sheet, numbered. Text input: one label per line.", "params": [{"name": "columns", "default": "4"}, {"name": "cell", "default": "512", "description": "cell size in px"}]}
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

job = json.load(open(sys.argv[1], encoding="utf-8"))
images = [Image.open(p).convert("RGB") for p in job["images"]]
if not images:
    sys.exit("Connect at least one image.")
labels = [l.strip() for l in (job.get("text") or "").splitlines() if l.strip()]
cols = max(1, min(int(job["params"].get("columns", 4)), len(images)))
cell = max(128, int(job["params"].get("cell", 512)))
rows = (len(images) + cols - 1) // cols
bar = max(24, cell // 14)
sheet = Image.new("RGB", (cols * cell, rows * (cell + bar)), (17, 17, 19))
draw = ImageDraw.Draw(sheet)
try:
    font = ImageFont.truetype("arial.ttf", int(bar * 0.6))
except OSError:
    font = ImageFont.load_default()
for i, im in enumerate(images):
    im.thumbnail((cell, cell))
    x, y = (i % cols) * cell, (i // cols) * (cell + bar)
    sheet.paste(im, (x + (cell - im.width) // 2, y + bar + (cell - im.height) // 2))
    draw.text((x + 8, y + bar * 0.15), f"{i + 1}  {labels[i] if i < len(labels) else ''}", fill=(221, 242, 71), font=font)
out = os.path.join(job["outDir"], "sheet.jpg")
sheet.save(out, quality=92)
print(json.dumps({"images": [out], "text": f"{len(images)} images, {cols} columns"}))
