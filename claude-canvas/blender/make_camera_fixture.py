# Test fixture for cameraMath.ts (fork-only, 3D camera node): Blender itself places scene points on screen for the
# scene camera and two altered copies (tilted with roll and Vertical fit; portrait with Auto fit). Appends to a JSON.
#   Blender -b <scene.blend> --python make_camera_fixture.py -- <fixture.json> <label>
import bpy, json, math, os, random, sys
from mathutils import Matrix, Euler
from bpy_extras.object_utils import world_to_camera_view
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nb_common as nb

out, label = sys.argv[sys.argv.index("--") + 1:][:2]
sc = bpy.context.scene
random.seed(7)
objs = [o for o in sc.objects if o.type == 'MESH']
pts = [o.matrix_world @ __import__("mathutils").Vector(v) for o in random.sample(objs, min(40, len(objs))) for v in o.bound_box]

def case(name, cam):
    d = nb.camera_to_dict(cam, sc)
    W, H = d["resolutionX"], d["resolutionY"]
    rows = []
    for p in pts:
        b = world_to_camera_view(sc, cam, p)
        if b.z <= d["clipStart"] or not (-0.1 < b.x < 1.1 and -0.1 < b.y < 1.1):
            continue
        rows.append({"world": [p.x, p.y, p.z], "px": [b.x * W, (1 - b.y) * H]})
    return {"case": f"{label} {name}", "camera": d, "points": rows}

master = sc.camera
cases = [case("scene camera", master)]
# tilted, rolled, other lens, Vertical fit, both shifts
t = master.copy(); t.data = master.data.copy(); sc.collection.objects.link(t)
loc = master.matrix_world.translation.copy()
t.matrix_world = Matrix.Translation(loc) @ Euler((math.radians(90 - 22), math.radians(4), master.matrix_world.to_euler().z + 0.3), 'XYZ').to_matrix().to_4x4()
t.data.lens = 24; t.data.sensor_fit = 'VERTICAL'; t.data.sensor_height = 20; t.data.shift_x = -0.12; t.data.shift_y = 0.08
cases.append(case("tilted rolled vertical-fit", t))
# portrait, Auto fit
rx, ry = sc.render.resolution_x, sc.render.resolution_y
sc.render.resolution_x, sc.render.resolution_y = 1080, 1920
master.data.sensor_fit = 'AUTO'
cases.append(case("portrait auto-fit", master))
sc.render.resolution_x, sc.render.resolution_y = rx, ry

data = json.load(open(out)) if os.path.exists(out) else []
data = [c for c in data if not c["case"].startswith(label + " ")] + cases
json.dump(data, open(out, "w"), indent=1)
print("FIXTURE", out, [(c["case"], len(c["points"])) for c in cases])
