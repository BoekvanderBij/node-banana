"""Test scene for the 3D camera node's end-to-end test (fork-only).

    blender -b --factory-startup --python make_test_scene.py -- <out.blend>

A small room (floor, three coloured walls, a window frame, a sofa, a table, shelves) with a "product" in its own
collections: TEST_PRODUCT (a rounded unit) and TEST_HOSE (a hose from the unit to the window). Vases and a book are
collection instances (one nested in another), as linked assets come into a client scene. One camera,
cam_test, 1920 x 1080, lens 30, shift_y -0.1, looking into the room. Every colour is set on the material's base colour
(exported to the GLB) and its viewport colour (used by the Workbench renders in test_pass.py), so the viewer and
Blender draw the same flat colours. Same file every run.
"""
import sys
import math
import bpy

out = sys.argv[sys.argv.index("--") + 1]

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.unit_settings.system = "METRIC"
sc.unit_settings.scale_length = 1.0
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 1920, 1080, 100

def material(name, rgb):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*rgb, 1.0)
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    return m

def collection(name):
    c = bpy.data.collections.new(name)
    sc.collection.children.link(c)
    return c

def box(name, coll, loc, size, mat, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        mod = o.modifiers.new("bevel", "BEVEL")
        mod.width, mod.segments = bevel, 3
    o.data.materials.append(mat)
    for c in o.users_collection:
        c.objects.unlink(o)
    coll.objects.link(o)
    return o

room = collection("TEST_ROOM")
product = collection("TEST_PRODUCT")
hose = collection("TEST_HOSE")

floor, wall_back, wall_left, wall_right = (material(n, c) for n, c in [
    ("floor", (0.55, 0.45, 0.33)), ("wall_back", (0.25, 0.35, 0.55)),
    ("wall_left", (0.80, 0.78, 0.70)), ("wall_right", (0.45, 0.55, 0.40))])
white, sofa_m, wood, unit_m, hose_m = (material(n, c) for n, c in [
    ("white", (0.92, 0.92, 0.90)), ("sofa", (0.50, 0.42, 0.38)), ("wood", (0.40, 0.25, 0.12)),
    ("unit", (0.85, 0.86, 0.88)), ("hose", (0.95, 0.95, 0.95))])

# room: x 0..5, y 0..4, height 2.6
box("floor", room, (2.5, 2.0, -0.05), (5, 4, 0.1), floor)
box("wall_back", room, (2.5, 4.05, 1.3), (5, 0.1, 2.6), wall_back)
box("wall_left", room, (-0.05, 2.0, 1.3), (0.1, 4, 2.6), wall_left)
box("wall_right", room, (5.05, 2.0, 1.3), (0.1, 4, 2.6), wall_right)
box("skirting_back", room, (2.5, 3.98, 0.05), (5, 0.04, 0.1), white)
# detail for the overlay test: floor planks in two colours, battens on the back wall, frames on the right wall
plank = material("plank", (0.48, 0.38, 0.27))
for i in range(0, 20, 2):
    box(f"plank_{i}", room, (2.5, 0.1 + i * 0.2, 0.002), (5, 0.2, 0.004), plank)
batten = material("batten", (0.20, 0.29, 0.47))
for i in range(1, 20):
    box(f"batten_{i}", room, (i * 0.25, 3.99, 1.0), (0.04, 0.02, 1.6), batten)
for i, (y, z, w, h) in enumerate([(0.6, 1.5, 0.5, 0.7), (1.5, 1.7, 0.4, 0.4), (2.3, 1.4, 0.6, 0.45)]):
    box(f"frame_{i}", room, (4.99, y, z), (0.03, w, h), wood)
    box(f"picture_{i}", room, (4.97, y, z), (0.02, w - 0.08, h - 0.08), white)
# window frame in the left wall
for name, loc, size in [("win_top", (0.02, 2.0, 2.1), (0.06, 1.4, 0.08)), ("win_bottom", (0.02, 2.0, 0.9), (0.06, 1.4, 0.08)),
                        ("win_l", (0.02, 1.3, 1.5), (0.06, 0.08, 1.28)), ("win_r", (0.02, 2.7, 1.5), (0.06, 0.08, 1.28)),
                        ("win_sill", (0.12, 2.0, 0.84), (0.25, 1.6, 0.04))]:
    box(name, room, loc, size, white)
# sofa, table, shelves
box("sofa_seat", room, (3.6, 3.4, 0.22), (1.8, 0.8, 0.44), sofa_m, bevel=0.03)
box("sofa_back", room, (3.6, 3.85, 0.6), (1.8, 0.2, 0.8), sofa_m, bevel=0.03)
box("sofa_arm_l", room, (2.6, 3.4, 0.4), (0.2, 0.8, 0.6), sofa_m, bevel=0.03)
box("sofa_arm_r", room, (4.6, 3.4, 0.4), (0.2, 0.8, 0.6), sofa_m, bevel=0.03)
bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.3, depth=0.05, location=(3.4, 2.3, 0.5))
top = bpy.context.object; top.name = "table_top"; top.data.materials.append(wood)
bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.04, depth=0.5, location=(3.4, 2.3, 0.25))
leg = bpy.context.object; leg.name = "table_leg"; leg.data.materials.append(wood)
for o in (top, leg):
    for c in o.users_collection:
        c.objects.unlink(o)
    room.objects.link(o)
for i, z in enumerate((0.6, 1.0, 1.4, 1.8)):
    box(f"shelf_{i}", room, (4.85, 1.2, z), (0.3, 1.0, 0.03), white)
box("shelf_side_a", room, (4.85, 0.7, 1.2), (0.3, 0.03, 1.4), white)
box("shelf_side_b", room, (4.85, 1.7, 1.2), (0.3, 0.03, 1.4), white)

# instanced collections, as linked assets come in: a vase (excluded from the view layer) placed twice by empties, and
# a set (a book and a placed vase) placed once, so an instance inside an instance is in the scene too
vase_m, flower_m, book_m = (material(n, c) for n, c in [
    ("vase", (0.70, 0.20, 0.15)), ("flower", (0.95, 0.80, 0.20)), ("book", (0.15, 0.45, 0.30))])
vase_c, set_c = collection("TEST_ASSET_VASE"), collection("TEST_ASSET_SET")
bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.07, depth=0.24, location=(0, 0, 0.12))
vase = bpy.context.object; vase.name = "vase"; vase.data.materials.append(vase_m)
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.1, location=(0, 0, 0.32))
flower = bpy.context.object; flower.name = "flower"; flower.data.materials.append(flower_m)
for o in (vase, flower):
    for c in o.users_collection:
        c.objects.unlink(o)
    vase_c.objects.link(o)
box("book", set_c, (0, 0, 0.1), (0.15, 0.25, 0.2), book_m)

def place(name, coll, inst, loc, rot_z=0.0):
    e = bpy.data.objects.new(name, None)
    e.instance_type, e.instance_collection = "COLLECTION", inst
    e.location, e.rotation_euler = loc, (0, 0, math.radians(rot_z))
    coll.objects.link(e)

place("set_vase", set_c, vase_c, (0.0, 0.25, 0.0))
place("vase_table", room, vase_c, (3.4, 2.3, 0.525))
place("vase_shelf", room, vase_c, (4.85, 1.0, 1.415), 30)
place("set_shelf", room, set_c, (4.85, 1.3, 1.015), 90)
for c in (vase_c, set_c):
    bpy.context.view_layer.layer_collection.children[c.name].exclude = True

# product: a rounded unit with a panel on top, and a hose to the window
box("unit_body", product, (1.4, 2.2, 0.38), (0.38, 0.3, 0.76), unit_m, bevel=0.04)
box("unit_panel", product, (1.4, 2.2, 0.765), (0.3, 0.22, 0.012), wood)
curve = bpy.data.curves.new("hose", "CURVE")
curve.dimensions, curve.bevel_depth, curve.bevel_resolution = "3D", 0.06, 4
spline = curve.splines.new("BEZIER")
spline.bezier_points.add(2)
for p, co in zip(spline.bezier_points, [(1.2, 2.2, 0.55), (0.6, 2.1, 0.45), (0.15, 2.0, 1.2)]):
    p.co = co
    p.handle_left_type = p.handle_right_type = "AUTO"
h = bpy.data.objects.new("hose", curve)
h.data.materials.append(hose_m)
hose.objects.link(h)

# camera: level, a little shift down, looking into the room
cam_data = bpy.data.cameras.new("cam_test")
cam_data.lens, cam_data.sensor_width, cam_data.sensor_fit = 30, 36, "AUTO"
cam_data.shift_y = -0.1
cam = bpy.data.objects.new("cam_test", cam_data)
sc.collection.objects.link(cam)
cam.location = (2.6, -1.2, 1.35)
cam.rotation_euler = (math.radians(90), 0, math.radians(8))
sc.camera = cam

bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=out, compress=True)
print("NB_TEST_SCENE", out)
