# Shared helpers for Node Banana's Blender scripts (fork-only, 3D camera node). Runs inside Blender.
# The camera format is the one the node stores and src/claude-canvas/sceneCamera/cameraMath.ts reads:
#   matrixWorld  16 numbers, row-major, Blender world (Z up), scale removed
#   lens (mm), sensorWidth, sensorHeight (mm), sensorFit AUTO|HORIZONTAL|VERTICAL, shiftX, shiftY,
#   clipStart, clipEnd (m), resolutionX, resolutionY (px)
import bpy, json, os
from mathutils import Matrix


def camera_to_dict(obj, scene=None):
    """The camera as the node stores it. Refuses what the viewer cannot show the same way."""
    scene = scene or bpy.context.scene
    c = obj.data
    if c.type != 'PERSP':
        raise ValueError(f"Camera {obj.name} is {c.type}; only perspective cameras are supported.")
    r = scene.render
    if abs(r.pixel_aspect_x - r.pixel_aspect_y) > 1e-9:
        raise ValueError("Pixel aspect is not 1:1.")
    loc, rot, _scale = obj.matrix_world.decompose()
    m = Matrix.LocRotScale(loc, rot, None)
    return {
        "name": obj.name,
        "matrixWorld": [m[i][j] for i in range(4) for j in range(4)],
        "lens": c.lens, "sensorWidth": c.sensor_width, "sensorHeight": c.sensor_height, "sensorFit": c.sensor_fit,
        "shiftX": c.shift_x, "shiftY": c.shift_y, "clipStart": c.clip_start, "clipEnd": c.clip_end,
        "resolutionX": round(r.resolution_x * r.resolution_percentage / 100),
        "resolutionY": round(r.resolution_y * r.resolution_percentage / 100),
    }


def dict_to_camera(d, name="NB_cam", scene=None, make_active=True):
    """Builds (or replaces) camera object `name` from the node's camera and makes it the scene camera."""
    scene = scene or bpy.context.scene
    old = bpy.data.objects.get(name)
    if old is not None:
        bpy.data.objects.remove(old, do_unlink=True)
    data = bpy.data.cameras.new(name)
    data.type = 'PERSP'; data.lens_unit = 'MILLIMETERS'
    data.lens = d["lens"]; data.sensor_width = d["sensorWidth"]; data.sensor_height = d["sensorHeight"]
    data.sensor_fit = d["sensorFit"]; data.shift_x = d["shiftX"]; data.shift_y = d["shiftY"]
    data.clip_start = d["clipStart"]; data.clip_end = d["clipEnd"]; data.dof.use_dof = False
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    v = d["matrixWorld"]
    obj.matrix_world = Matrix([v[0:4], v[4:8], v[8:12], v[12:16]])
    if make_active:
        scene.camera = obj
    return obj


def job_from_env(var):
    path = os.environ.get(var)
    if not path:
        raise SystemExit(f"{var} is not set: the Node Banana bridge passes the job file in it.")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def render_filter(view_layer=None):
    """A function obj -> True when the object shows in a final render: its own render switch, every collection on
    the way up, and the view layer's exclude checkbox."""
    view_layer = view_layer or bpy.context.view_layer
    lcs, parent = {}, {}
    def walk(lc, up):
        lcs[lc.collection.name] = lc; parent[lc.collection.name] = up
        for ch in lc.children:
            walk(ch, lc)
    walk(view_layer.layer_collection, None)
    def coll_renders(coll):
        lc = lcs.get(coll.name)
        if lc is None:
            return False
        while lc is not None:
            if lc.exclude or lc.collection.hide_render:
                return False
            lc = parent[lc.collection.name]
        return True
    def renders(obj):
        return (not obj.hide_render) and any(coll_renders(c) for c in obj.users_collection)
    return renders
