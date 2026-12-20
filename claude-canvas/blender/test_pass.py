"""Fast render pass for the 3D camera node's end-to-end test (fork-only); runs after nb_camera.py.

    blender -b <test-room.blend> --python nb_camera.py --python test_pass.py -- out=<png> mode=<mode> [res=<width>] [sleep=<s>]

Workbench, flat material colours with outlines, about a second. mode:
    room     everything except TEST_PRODUCT and TEST_HOSE, opaque (stands in for flat_noproduct.py)
    all      everything, opaque (the overlay reference in the test room: the viewer draws the same)
    render   what the scene itself renders, opaque (the overlay reference in a client scene, which hides objects)
    product  TEST_PRODUCT and TEST_HOSE only, transparent film (stands in for the product pass)
    unit     TEST_PRODUCT only, transparent film (the product pass with nohose=1)
res sets the width (height keeps the scene's shape); sleep waits first, so a cancel can be tested. bbox=A,B prints
NB_BBOX x0,y0,x1,y1: the pixel box (top-left origin) of the objects in collections A and B as the camera sees them.
"""
import sys
import time
import bpy

args = dict(a.split("=", 1) for a in sys.argv[sys.argv.index("--") + 1:] if "=" in a)
out, mode = args["out"], args.get("mode", "all")
if mode not in ("room", "all", "render", "product", "unit"):
    raise SystemExit(f"test_pass.py: unknown mode {mode}")
time.sleep(float(args.get("sleep", 0)))

sc = bpy.context.scene
show = {
    "room": lambda c: c not in ("TEST_PRODUCT", "TEST_HOSE"),
    "all": lambda c: True,
    "render": None,
    "product": lambda c: c in ("TEST_PRODUCT", "TEST_HOSE"),
    "unit": lambda c: c == "TEST_PRODUCT",
}[mode]
for o in sc.objects:
    if o.type == "CAMERA" or show is None:
        continue
    o.hide_render = not any(show(c.name) for c in o.users_collection)

if "res" in args:
    w = int(args["res"])
    sc.render.resolution_y = round(sc.render.resolution_y * w / sc.render.resolution_x)
    sc.render.resolution_x = w
sc.render.resolution_percentage = 100
try:
    sc.render.engine = "BLENDER_WORKBENCH"
except TypeError as e:  # the message lists the engines this Blender has
    import re
    sc.render.engine = next(x for x in re.findall(r"'([A-Z_]+)'", str(e)) if "WORKBENCH" in x)
shading = sc.display.shading
shading.light = "FLAT"
shading.color_type = "MATERIAL"
shading.show_object_outline = True
shading.object_outline_color = (0, 0, 0)
sc.view_settings.view_transform = "Standard"
sc.render.film_transparent = mode in ("product", "unit")
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGBA" if sc.render.film_transparent else "RGB"
sc.render.filepath = out
if args.get("bbox"):
    from bpy_extras.object_utils import world_to_camera_view
    from mathutils import Vector
    names = args["bbox"].split(",")
    dg = bpy.context.evaluated_depsgraph_get()
    W = sc.render.resolution_x; H = sc.render.resolution_y
    pts = []
    for c in (bpy.data.collections.get(n) for n in names):
        for o in (c.all_objects if c else []):
            if o.type in {"MESH", "CURVE"}:
                e = o.evaluated_get(dg)
                for corner in e.bound_box:
                    p = world_to_camera_view(sc, sc.camera, e.matrix_world @ Vector(corner))
                    if p.z > 0: pts.append((p.x * W, (1 - p.y) * H))
    if pts:
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        print(f"NB_BBOX {max(0, min(xs)):.0f},{max(0, min(ys)):.0f},{min(W, max(xs)):.0f},{min(H, max(ys)):.0f}", flush=True)
bpy.ops.render.render(write_still=True)
print("NB_TEST_PASS", mode, out)
