# Testing the 3D camera node

Run steps 1 to 4 after any change to the code below. They cost no money. Step 3 needs Node Banana running on
port 3000 and starts local Blender and its own headless Chrome, never one of the user's tabs. Run step 5 after a
change to the scene export or the camera code, and for each new client scene; it takes a few minutes of local
Blender time.

| Code | Files |
|---|---|
| Camera maths, node data, viewer | `src/claude-canvas/sceneCamera/` |
| Node and its run step | `src/components/nodes/SceneCameraNode.tsx`, `src/store/execution/sceneCameraExecutor.ts` |
| Blender jobs and the route | `src/lib/server/blenderJobs.ts`, `src/app/api/blender/route.ts` |
| Blender scripts | `claude-canvas/blender/` |
| Local-only server | `server.js`, `claude-canvas/listenLocal.js` |

## 1. Unit tests (about 20 s)

```bash
cd ~/Files/dev/nodebanana && npx vitest run src/claude-canvas/sceneCamera src/lib/server/__tests__/blenderJobs.test.ts && node --test claude-canvas/tests/listen_local.test.mjs
```

Pass: every test passes.

## 2. Types (about 60 s)

```bash
cd ~/Files/dev/nodebanana && npx tsc --noEmit -p . 2>&1 | grep -E "^src/" | grep -v "\.test\.ts"
```

Pass: the command prints nothing.

## 3. The node in a browser (about 5 minutes)

```bash
cd ~/Files/dev/nodebanana && D=$(mktemp -d) && echo $D && node claude-canvas/tests/e2e_scene_camera.mjs $D
```

Pass: the script prints `0 failed` on its last line and exits with code 0. It prints PASS or FAIL per check, and
saves its renders and overlay pictures in the folder it printed first.

## 4. The whole test suite (a few minutes)

```bash
cd ~/Files/dev/nodebanana && npx vitest run --reporter=json --outputFile=$TMPDIR/vt.json > /dev/null 2>&1; node -e 'const j=require(process.env.TMPDIR+"/vt.json");const b=new Set(require("fs").readFileSync("docs/testing/3d-camera-node-baseline-failing.txt","utf8").split("\n").filter(Boolean));const f=j.testResults.filter(r=>r.status==="failed").map(r=>r.name.split("nodebanana/")[1]);console.log(j.numFailedTests+" failing tests; new failing files:",f.filter(x=>!b.has(x)))'
```

Pass: `new failing files: []`. The files in `docs/testing/3d-camera-node-baseline-failing.txt` already failed
before the node was added.

## 5. A real client scene

5.1 The script copies the scene into `claude-canvas/blender/fixtures/` (never touching the project's file), loads
the copy in a node with the scene's active camera, and checks the viewer against Blender in landscape and portrait.
With `--scripts` it also renders the project's room and product passes with a portrait camera. It deletes the copy
at the end.

```bash
cd ~/Files/dev/nodebanana && D=$(mktemp -d) && echo $D && node claude-canvas/tests/e2e_scene_camera_real.mjs $D <scene.blend> --scripts <project scripts folder> --product BLIZZARD,HOSE_AND_WINDOW_KIT
```

Pass: the script prints `0 failed` on its last line. A project pass that sets its own frame size passes when the
node fails it with its frame-shape message ("came back W x H"); see Reading a failure.

5.2 To check a view in the image's own project instead: in its 3D camera node (Y00), fly to the view, press Capture
view, and press Render if the node says the renders are from an earlier view (leave all passes on: a render clears
the outputs of passes that are switched off). Save the project and run:

```bash
cd ~/Files/dev/nodebanana && D=$(mktemp -d) && N=<node id>
python3 claude-canvas/nb.py output $N --handle image-preview -o $D/view.png && python3 claude-canvas/nb.py output $N --handle image-room -o $D/room.png
python3 -I claude-canvas/tests/scene_camera_overlay.py $D/view.png $D/room.png $D/overlay.png && open $D/overlay.png
```

Pass: `within_2px` is 0.9 or higher, and `mean_dx_inliers` and `mean_dy_inliers` are each within 0.5 px.

## Reading a failure

| What you see | Cause and next step |
|---|---|
| An overlay check fails with `mean_dx_inliers` or `mean_dy_inliers` over 0.5 px | The camera maths (`cameraMath.ts`) or `nb_camera.py` is wrong. Run step 1: its fixture test checks the maths against Blender's own numbers. |
| An overlay check fails on `within_2px` only | Open the overlay picture: the viewer's edges are cyan, Blender's red, lines that coincide white. If the lines coincide, a repeating pattern (floor planks) or shading that only Blender draws gave large tile offsets; the camera is right. |
| Step 5 prints "no tile has edges in both pictures" | The View picture and the Room render come from different cameras. Capture the view again. |
| A render fails with "came back W x H" | The pass script sets its own frame size. The Blizzard scripts are 16:9, so a portrait camera needs scripts that keep the scene's size. |
| "outside the folders Blender may run from" | The .blend or a script lies outside `BLENDER_ALLOWED_ROOTS` (default `~/Files/branch.studio/projects`). Move it, or add its folder to that variable in `.env.local`. |
| "holds no project file" | The project was never saved. Save it, then load the scene or render again. |
| Step 3 fails at "Load scene" | Blender did not start: set `BLENDER_PATH` in `.env.local`, or check the Blender output in the node's error. |
