# Sets the node's camera in Blender before a project's own render script runs (fork-only, 3D camera node).
#   Blender -b <scene.blend> --python nb_camera.py --python <project render script> -- <that script's own args>
# The camera comes from the job file named in NB_CAMERA_JOB ({"camera": {...}, "name": "NB_cam"}), so the project
# script's arguments stay its own. Makes camera object NB_cam and makes it the scene camera; the render resolution is
# set to the camera's (the project script may set its own). Nothing is saved.
import bpy, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nb_common as nb

job = nb.job_from_env("NB_CAMERA_JOB")
sc = bpy.context.scene
cam = nb.dict_to_camera(job["camera"], job.get("name", "NB_cam"), sc)
sc.render.resolution_x = job["camera"]["resolutionX"]
sc.render.resolution_y = job["camera"]["resolutionY"]
sc.render.resolution_percentage = 100
print(f"NB_CAMERA {cam.name} lens={cam.data.lens:.3f} shift=({cam.data.shift_x:.4f},{cam.data.shift_y:.4f})", flush=True)
