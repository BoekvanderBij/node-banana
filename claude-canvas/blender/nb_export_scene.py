# Exports a Blender scene for the 3D camera node (fork-only): a GLB of what renders, and a JSON with every camera.
#   Blender -b <scene.blend> --python nb_export_scene.py      job file in NB_EXPORT_JOB:
#   {"glb": <out.glb>, "json": <out.json>, "product": ["BLIZZARD", "HOSE_AND_WINDOW_KIT"], "productRatio": 0.02}
# Objects: exactly those that show in a final render (render switches, collections, view layer), modifiers at render
# level. Product collections go in reduced (Decimate, `productRatio` of the triangles but at least
# `productMinTriangles` per part; ratio 0 = a box per part) because
# the viewer only frames with them; the renders use the full product. Collection instances (linked assets, sets,
# nested ones too) become real objects named <instancer>-<object>. Y up, metres. Nothing is saved.
import bpy, json, os, sys, time
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nb_common as nb

t0 = time.time()
job = nb.job_from_env("NB_EXPORT_JOB")
sc = bpy.context.scene
vl = bpy.context.view_layer
if abs(sc.unit_settings.scale_length - 1.0) > 1e-9:
    raise SystemExit(f"Unit scale is {sc.unit_settings.scale_length}, not 1: the camera would not match.")
renders = nb.render_filter(vl)
prod_names = set()
for cn in job.get("product", []):
    c = bpy.data.collections.get(cn)
    if c: prod_names |= {o.name for o in c.all_objects}
ratio = float(job.get("productRatio", 0.02))
MIN_TRIS = int(job.get("productMinTriangles", 400))
KINDS = {'MESH', 'CURVE', 'SURFACE', 'META', 'FONT'}
# render-level modifiers (the exporter evaluates the viewport depsgraph), also on objects only instances show
for o in bpy.data.objects:
    for md in o.modifiers:
        md.show_viewport = md.show_render
        if md.type == 'SUBSURF': md.levels = md.render_levels
        if md.type == 'MULTIRES': md.levels = md.render_levels
chosen = [o for o in vl.objects if o.type in KINDS and renders(o)]

# collection instances: the depsgraph lists each one, nested ones included, with its final matrix. Collected first,
# because new data would end the iteration.
dg = bpy.context.evaluated_depsgraph_get()
found = []
for inst in dg.object_instances:
    if not inst.is_instance or inst.object.type not in KINDS or inst.parent is None:
        continue
    top = vl.objects.get(inst.parent.original.name)
    if top is None or not renders(top):
        continue
    src = inst.object.original
    if src.name == top.name:  # a curve or geometry-nodes object's own geometry, exported as the object itself
        continue
    found.append((top.name, src.name, inst.matrix_world.copy(), top.name in prod_names or src.name in prod_names))
meshes = {}
for top_name, src_name, mat, is_product in found:
    if src_name not in meshes:
        meshes[src_name] = bpy.data.meshes.new_from_object(bpy.data.objects[src_name].evaluated_get(dg))
    name = f"{top_name}-{src_name}"
    o = bpy.data.objects.new(name, meshes[src_name])
    sc.collection.objects.link(o)
    o.matrix_world = mat
    chosen.append(o)
    if is_product: prod_names.add(o.name)
reduced = 0
boxes = []
for o in chosen:
    if o.name in prod_names and o.type == 'MESH':
        if ratio > 0:
            # small parts keep at least MIN_TRIS triangles, or Decimate collapses them to nothing
            tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
            r = min(1.0, max(ratio, MIN_TRIS / max(tris, 1)))
            if r < 1.0:
                md = o.modifiers.new("nb_reduce", 'DECIMATE'); md.ratio = r; md.use_collapse_triangulate = True
        else:
            boxes.append(o)
        reduced += 1
# box stand-ins replace product meshes when productRatio is 0
for o in boxes:
    bb = [o.matrix_world @ Vector(c) for c in o.bound_box]
    lo = Vector((min(p.x for p in bb), min(p.y for p in bb), min(p.z for p in bb)))
    hi = Vector((max(p.x for p in bb), max(p.y for p in bb), max(p.z for p in bb)))
    bpy.ops.mesh.primitive_cube_add(location=(lo + hi) / 2)
    cube = bpy.context.active_object; cube.scale = (hi - lo) / 2; cube.name = o.name + "_box"
    prod_names.add(cube.name)
    cube.data.materials.append(o.active_material) if o.active_material else None
    chosen.append(cube); chosen.remove(o)

for o in vl.objects:
    o.select_set(False)
for o in chosen:
    o.hide_set(False); o.hide_viewport = False; o.select_set(True)
# the flat render shows a material's Base Color when it is not linked; the exporter reads the shader, so the same.
t1 = time.time()
bpy.ops.export_scene.gltf(filepath=job["glb"], export_format='GLB', use_selection=True, export_apply=True,
                          export_yup=True, export_cameras=False, export_lights=False, export_materials='EXPORT',
                          export_texcoords=False, export_normals=True, export_animations=False)
t2 = time.time()

cams = []
for o in sc.objects:
    if o.type == 'CAMERA':
        try: cams.append(nb.camera_to_dict(o, sc))
        except ValueError as e: print("NB_SKIP_CAMERA", o.name, e)
dg = bpy.context.evaluated_depsgraph_get()
objects = []
for o in chosen:
    e = o.evaluated_get(dg)
    bb = [e.matrix_world @ Vector(c) for c in e.bound_box]
    objects.append({"name": o.name, "product": o.name in prod_names,
                    "min": [min(p[i] for p in bb) for i in range(3)], "max": [max(p[i] for p in bb) for i in range(3)]})
blend = bpy.data.filepath
info = {
    "blend": blend, "blendMtime": os.path.getmtime(blend), "blender": bpy.app.version_string,
    "activeCamera": sc.camera.name if sc.camera else None, "cameras": cams, "objects": objects,
    "productCollections": job.get("product", []), "productRatio": ratio,
    "seconds": {"prepare": round(t1 - t0, 2), "export": round(t2 - t1, 2)},
}
with open(job["json"], "w", encoding="utf-8") as f:
    json.dump(info, f, indent=1)
print(f"NB_EXPORT objects={len(chosen)} instances={len(found)} product_reduced={reduced} cameras={len(cams)} "
      f"export_s={t2 - t1:.1f} mb={os.path.getsize(job['glb']) / 1e6:.2f}", flush=True)
