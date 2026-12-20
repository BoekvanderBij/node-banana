"""A test copy of a client scene for the 3D camera node's real-scene test (fork-only).

    blender -b <scene.blend> --python copy_scene.py -- <copy.blend>

Saves a copy with every external path (textures, linked libraries) made absolute, so the copy finds them from any
folder. The original file is only read: save_as_mainfile(copy=True) leaves Blender's open file as it was, and
nothing is saved to it. Prints NB_COPY with the number of collection instances and linked libraries.
"""
import sys
import bpy

out = sys.argv[sys.argv.index("--") + 1]
src = bpy.data.filepath
if not out.endswith(".blend") or bpy.path.abspath(out) == src:
    raise SystemExit("Give a new .blend path for the copy.")
bpy.ops.file.make_paths_absolute()
bpy.ops.wm.save_as_mainfile(filepath=out, copy=True, compress=False, relative_remap=False)
instances = sum(1 for o in bpy.data.objects if o.instance_type == "COLLECTION" and o.instance_collection)
print(f"NB_COPY from={src} to={out} instances={instances} libraries={len(bpy.data.libraries)}", flush=True)
