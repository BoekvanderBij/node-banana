# nb-script: {"title": "Mask to changes", "description": "The Restage difference mask (same as PhotoCraft's 'Mask to changes'): keeps image 1 everywhere image 2 (its edit) did not really change, colour-matched and feathered. Output 1 = blended, output 2 = the mask in red.", "params": [{"name": "max_area", "default": "60", "description": "skip above this % of change (platform 60; raise for big swaps such as a whole sofa)"}]}
"""Runs blend_images() from the Restage platform's edit_blend.py on (original, edit).

There is one copy of that method in use outside the platform: the PhotoCraft add-on's
lib/edit_blend.py (verbatim from branch.platform services/edit_blend.py). This script imports
that file rather than carrying a third copy, so a fix there reaches Node Banana too.
"""
import json
import os
import sys

LIB = os.path.join(os.path.expanduser("~"), "Files", "branch.studio", "nano-banana-photocraft", "lib")  # ~/Files is D:\Files on the PC

job = json.load(open(sys.argv[1], encoding="utf-8"))
if len(job["images"]) < 2:
    sys.exit("Connect two images: the original first, then its edit.")
if not os.path.exists(os.path.join(LIB, "edit_blend.py")):
    sys.exit(f"edit_blend.py not found in {LIB} (the PhotoCraft add-on's copy of the platform method).")
sys.path.insert(0, LIB)
import edit_blend as eb  # noqa: E402

try:
    eb.SKIP_AREA = max(0.05, min(1.0, float(job["params"].get("max_area", "60")) / 100))
except ValueError:
    sys.exit("max_area must be a number (percent).")

src = eb._open(open(job["images"][0], "rb").read())
edit = eb._open(open(job["images"][1], "rb").read())
out, alpha, meta = eb.blend_images(src, edit)

blended = os.path.join(job["outDir"], "blended.png")
if out is None:  # skipped: pass the edit through untouched, as the platform does
    edit.convert("RGB").save(blended)
    print(json.dumps({"images": [blended], "text": f"skipped: {meta['reason']} (edit passed through)"}))
    sys.exit(0)

out.save(blended)
view = os.path.join(job["outDir"], "mask.png")
eb.mask_view(src, alpha).save(view)
fit = meta.get("colourFit", {}).get("kind", "none")
shift = meta["shift"]
text = (f"changed {round(100 * meta['maskArea'], 1)}% (blended {round(100 * meta['blendArea'], 1)}%), "
        f"colour fit {fit}" + (f", shift {shift['dx']},{shift['dy']} px undone" if shift["applied"] else ""))
print(json.dumps({"images": [blended, view], "text": text}))
