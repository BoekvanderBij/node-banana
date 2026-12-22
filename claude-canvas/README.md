# Claude Canvas — operating manual

Why and how it is built: `PLAN.md`. This file is how to use and extend it.

## Using it

1. Node Banana runs (shortcut, or `npm run dev`), a tab is open at http://localhost:3000.
   The badge bottom-left says **Claude connected · <project>**. Every open tab is connected.
2. Claude works with `python claude-canvas/nb.py <command>` from the repo root
   (or `python D:/Files/dev/nodebanana/claude-canvas/nb.py` from anywhere), naming its tab
   with `--project <name or path>` (see "Several tabs" below).

```bash
python claude-canvas/nb.py status                 # every connected tab and its project
python claude-canvas/nb.py --project shoes state  # everything on that tab's canvas, compact
python claude-canvas/nb.py ops -f batch.json      # many changes in one go
python claude-canvas/nb.py output nanoBanana-20 -o out.png
python claude-canvas/nb.py run script-35          # free nodes run as they are
python claude-canvas/nb.py run nanoBanana-20 --yes   # paid: ONLY after Boek's yes
```

### Several tabs at once

Several conversations can work side by side, each in its own tab on its own project. The relay
routes every batch to the tab that has the named project open.

- `--project <name or path>` on any command (before or after it), or `NB_PROJECT` in the
  environment. It matches the project name, the project folder (case and slashes ignored),
  the folder's last part, or the tab id from `status`.
- With one tab open, `--project` may be left out. With several and no `--project`, every
  command fails and the error lists the open projects: nothing is guessed.
- Two tabs on the same project: the newest gets the batch and a `warning` (printed to stderr
  by `nb.py`). Close the extra tab.
- `status` lists all tabs; `status --project X` also shows which tab X resolves to, or why not.
- Every batch answer carries `tab` (`client, project, path`) so you can check where it landed.
- A tab only knows its project once it is set (Project settings or Open project). An Untitled
  tab is reachable by its tab id only.
- Switching a tab to another project re-routes it at once; `state` always reports the project.

### A batch

A batch is a JSON list of ops, applied in order. `ref` names a new node; later ops in the same
batch use `"$name"`.

```json
[
  {"op": "add_node", "type": "prompt", "x": 0, "y": 0, "ref": "p", "data": {"prompt": "Show me the other side of the room."}},
  {"op": "add_node", "type": "nanoBanana", "x": 400, "y": 0, "ref": "g", "title": "Seedream 5.5"},
  {"op": "set_model", "id": "$g", "modelId": "seedream/5-5-image-to-image", "params": {"aspect_ratio": "1:1"}},
  {"op": "connect", "from": "$p", "to": "$g", "fromHandle": "text"},
  {"op": "connect", "from": "imageInput-1", "to": "$g"},
  {"op": "group", "ids": ["$p", "$g"], "name": "Other side test"},
  {"op": "fit", "ids": ["$p", "$g"]}
]
```

### Ops

| op | arguments | result |
|---|---|---|
| `state` | – | project, path, running, nodes (compact), edges, groups |
| `get_node` | `id` | full data, data URLs shortened |
| `add_node` | `type, x, y, data?, title?, ref?` | `{id}` |
| `update_node` | `id, data?, title?` | merges into data |
| `resize` | `id, width, height` | sets a node's size in px (fork-only) |
| `set_model` | `id, modelId, provider='kie', params?` | name, capabilities and schema defaults filled in, then `params` |
| `connect` | `from, to, fromHandle='image', toHandle=fromHandle` | `{edge}`; fails if Node Banana refuses the wire |
| `disconnect` | `edge` or `from, to` | removed edge ids |
| `remove_node` | `id` | |
| `move_node` | `id, x, y` | |
| `group` | `ids, name?` | `{group}` |
| `fit_groups` | `ids?, padding=40` | `{fitted, removed}`: each frame fitted to its own nodes, empty groups removed (16 Dec 2026) |
| `select` | `ids` | selects exactly these |
| `fit` | `ids?` | zooms Boek's view |
| `layout` | `nodes: [{id, x, y, w?, h?}]` | places and sizes many nodes in one step |
| `edge_style` | `style='angular'` | the project's wires: elbow lines (`angular`, the default for new projects since 21 Dec 2026) or `curved`; `state` gives `edgeStyle` |
| `normalize` | `ids?` | heights of image, generate and compare nodes from their own image (or the aspect setting of an empty generate node); prompts 480 x 300 (compact layout, 21 Dec 2026). Any width other than 640 is refused (see "One width for image nodes") |
| `run` | `ids, confirmed?` | starts them side by side; paid node types need `confirmed: true` |
| `stop` | – | stops the current run |
| `output` | `id, handle?` | outputImage (data URL / URL), ref, status, error; `handle` picks one output of a node with several (`nb.py output <id> --handle image-room`) |
| `save` | – | writes the project file; a failed save is an error that names the step it broke at (20 Dec 2026) |
| `verify` | – | compares the project file on disk with the canvas (nodes, places, sizes, titles, prompts, image links, wires); an error lists the differences. `nb.py verify` saves first |
| `open_project` | `path` (project folder), `force?` | loads that project into the tab. With unsaved changes it saves first; when that save fails it refuses (`force: true` throws the changes away) |
| `undo` | – | one undo step |

Node types you will use most: `imageInput`, `prompt`, `nanoBanana` (every image model, pick it
with `set_model`), `generateVideo`, `llmGenerate`, `imageResize`, `imageCompare`, `script`.
Handles: `image`, `text` (generate nodes take many images on `image`).

## Script node

A Script node runs one Python file from `claude-canvas/scripts/` on its inputs:
all connected images (in edge order) and the text input. It never calls a paid API.

| script | does |
|---|---|
| `contact_sheet` | all inputs in one numbered sheet; text input = one label per line |
| `red_dot` | red dot on image 1 at x, y (0–1000) to point an edit model at a spot |
| `crop` | cuts a box (0–1000 coordinates) out of image 1 |
| `product_mask_paste` | puts an integrated crop (image 3) back into the room (image 1) through the product pass's alpha (image 2), grown and feathered; text = the Crop node's box. Replaces Mask to changes + Paste back when the product is known from 3D (16 Dec 2026) |
| `paste_back` | puts an edited crop (image 2) back into the original (image 1): aligned, colour-matched, feathered |
| `flip` | mirrors image 1 left to right; one before a generate node and one after it runs the model on a mirrored image and returns the result the right way round (18 Dec 2026) |
| `diff` | image 1 with pink wherever image 2 differs, plus the % changed |
| `mask_auto` | used by the **Mask to changes** node (below): solid regions of strong change (no hull) + the colour-matched edit |
| `product_overlay` | packshot over a product swap to check shape and proportions: image 1 = final, 2 = original room, 3 = front packshot on a light studio background. Cuts both sofas out, fits the packshot (aspect kept) on the top outline and ends; output 1 = 50% see-through, 2 = outline. A guide, not a measurement: a higher room camera shows more seat, so the bottom can differ (9 Dec 2026) |
| `overlay` | image 2 (a render with transparency, e.g. a 3D product pass) over image 1 (the room), scaled to image 1; same camera, so no alignment (15 Dec 2026) |
| `align_to_crop` | warps a generation (image 1) onto the crop it was made from (image 2) with a smooth field fitted to their matching unchanged spots, then a fine pass on straight edges and a continuation of straight room lines (window frames) where the room hid them, so Mask to changes and Paste back meet without doubled frames or stepped edges; goes between the generate node and Mask to changes (22 Dec 2026) |
| `mask_changes` | the Restage difference mask (PhotoCraft's "Mask to changes"): keeps image 1 wherever its edit (image 2) did not really change, colour-matched and feathered; output 2 = mask in red. Imports `edit_blend.py` from the PhotoCraft add-on's `lib/` (one copy of the platform method). `max_area` raises the 60% skip for big swaps |

### Writing a script

```python
# nb-script: {"title": "My tool", "description": "One line.", "params": [{"name": "size", "default": "512"}, {"name": "mode", "default": "a", "options": ["a", "b"]}]}
import json, os, sys
job = json.load(open(sys.argv[1], encoding="utf-8"))
# job = {"images": [paths], "text": str|None, "params": {name: str}, "outDir": path}
...
print(json.dumps({"images": [os.path.join(job["outDir"], "result.png")], "text": "what happened"}))
```

Rules: the header line is JSON on one line; the last line printed is the JSON result; errors go
to stderr with a non-zero exit (`sys.exit("message")` shows the message on the node). Scripts run
as `py -I` in a temp folder, so they cannot import each other: keep each one self-contained.
cv2, PIL and numpy are available. Timeout 120 s. A new script shows up after a page reload.

## Crop and Paste back nodes

The way to edit part of an image (30 Nov 2026). Replace the Script-node crop/paste_back pair,
which took boxes as typed numbers.

- **Crop** (`cropBox`): connect an image; drag in it. Outside the box: draw a new box. Inside:
  move. A corner: resize (the opposite corner stays). Shape buttons: **Free**, **Snap** (on
  release the box jumps to the nearest Nano Banana aspect), **1:1**, **16:9**, **21:9**, **3:2**,
  **2:3**. Shapes are the model's PIXELS, not its names, so the result comes back without
  stretch; the line under the image says which model and aspect to set on the Nano Banana node.
  **Model switch** above the shapes, **NB 2.1 | NB 3** (21 Dec 2026): picks whose pixels the
  shapes use (`model`: `nb21` or `nb3`). A crop without `model` is NB 2.1, so every crop made
  before the switch keeps its box; new Crop nodes start on NB 2.1. Clicking the other model
  refits the box like a shape change (grows around its centre, never shrinks); loading a project
  or reloading the image never refits. The Box output writes `model` when the node has one.

  | Aspect | Nano Banana 2.1 (2K, 30 Nov 2026) | Nano Banana 3 (21 Dec 2026) |
  |---|---|---|
  | 1:1 | 1x1 | 1x1 |
  | 16:9 | 2752x1536 | 2720x1530 |
  | 21:9 | 3168x1344 | 6122x2624 |
  | 9:16 | 1536x2752 (assumed) | 1530x2720 (seen at 3060x5440) |
  | 4:3, 3:4 | nominal | 4672x3504, 3504x4672 |
  | 3:2, 2:3 | nominal | 4992x3328, 3328x4992 |
  | 5:4, 4:5 | nominal | nominal |

  NB3 results in crops cut to the 2.1 shapes came back about 1% off and pasted with seams.
  Outputs: **Crop** (`image`), **Original**
  (`image-original`), **Box** (`text-box`, JSON with x0..y1 and the image size). Crops live in
  the browser, lossless PNG; only box and shape are saved, the crop is made again on open.
  The box belongs to the node: reconnecting or reopening keeps it exactly; an image of another
  size gets the same framing (box scaled; switching back can differ by 1 px of rounding).
  `src/claude-canvas/CropKeeper.tsx` makes every crop, on screen or not (React Flow does not
  mount nodes outside the view), and visible Crop nodes call it too.
- **Paste back** (`pasteBack`): inputs **Original**, **Edited crop**, **Box** (wire the Crop's
  three outputs; the edited crop from Nano Banana or Mask to changes). Runs
  `scripts/paste_back.py` with the exact pixel box: aligns the edit to the original (full
  perspective fit, so the model's squash is undone), colour-matches, feathers the edge
  (slider). Input that already matches the original (Mask to changes' output) is pasted as is;
  differences of at most 2 levels count as JPEG-decoder noise and keep the original.
  The node tells the script when the edit comes from Mask to changes (`prepared=yes`): no second
  alignment or colour fit (guessing failed with a big mask + Light). **Seam correction**: at
  every box edge inside the picture, the edit's colour and light are matched to the original
  in a thin strip (smoothed along the edge) and the correction fades over 12% of the box, so
  redrawn content that reaches the edge (lane C's curtains) leaves no line, whatever the feather.
  Outside the box the result is the original, pixel for pixel.
- **Runs by itself**: Mask to changes ("Find changes") and Paste back re-run when an input
  changes or when they have no result yet (right after opening a project, results are not
  saved), on screen or not (CropKeeper's auto-run). Never a paid node. After a reload the whole
  chain rebuilds; paintings are saved.

Typical lane: Image → Crop → (Crop) Nano Banana → Mask to changes (Crop, Nano Banana) →
Paste back (Crop's Original, Mask's output, Crop's Box).

Box maths: `src/claude-canvas/cropBox.ts` (pure) and `scripts/_box.py` (same rule, same
rounding: half up, like `Math.round`). Keep the ratio tables of both in step:
`python3 claude-canvas/tests/box_tables_check.py` compares them. In the Crop and Paste back
scripts the NB3 shapes are the ratios `nb3-1:1`, `nb3-16:9`, `nb3-21:9`, `nb3-9:16`, `nb3-4:3`,
`nb3-3:4`, `nb3-3:2`, `nb3-2:3`; `nb-16:9` and `nb-21:9` stay Nano Banana 2.1's.

## NB3 Layers model (fork-only, 10 Dec 2026, paid)

`nano-banana-3-layer-decomposition` is a Kie model in the generate node ("Nano Banana 3 Layers (Kie)"): image in,
optional prompt naming what goes on its own layer, `num_layers` auto/3-6, resolution 1K-8K. Kie returns a background
(jpg) plus one transparent png per element; the fork keeps all of them (kie.ts `allResultUrls`, poll route `images`,
nanoBananaExecutor) and puts each in the node's history as "Layer n/N", first selected. Billed per layer.
Tests: `nanoBananaLayers.test.ts`, `kie-layers.test.ts`. Any script may set `"timeout"` (seconds, max 900) in its header.

## Note node (fork-only, 10 Dec 2026)

A coloured text note: `type: "note"`, data `{text, color}`. No handles, never runs. Colours: yellow (default),
orange, pink, green, blue, purple, white, graphite (`NOTE_COLORS` in `src/components/nodes/NoteNode.tsx`).
The text is sized to fill the note (11-80 px). `state` returns every note's full `text` and `color`, so read the
notes there; write one with `add_node` or `update_node {id, data: {text}}`. On the canvas: double-click to type,
Escape or click away to stop, the swatches above a selected note change its colour. Added from the menu under Text.

## 3D camera node (fork-only, 18 Dec 2026)

`type: "sceneCamera"` (menu: Input, "3D Camera"). Loads a Blender room scene and flies it to pick the camera; Render
runs Blender locally from exactly that view. Free: no paid model, only the local Blender (`BLENDER_PATH`, default
`/Applications/Blender.app/Contents/MacOS/Blender`).

- Load scene: the path of a .blend under `BLENDER_ALLOWED_ROOTS` (default `~/Files/branch.studio/projects`; paths
  are resolved through symlinks first). Save the project first: Blender writes only into a folder that holds a
  project file. `/api/blender` refuses requests from other sites' pages and bodies that are not JSON. Blender exports
  it (`blender/nb_export_scene.py`, about 13 s) to `inputs/<sceneRef>.glb` and `inputs/<sceneRef>-info.json`
  (cameras, object boxes, product collections); product parts are simplified, the room is not. Collection instances
  (linked assets, nested ones too) become real objects named `<instancer>-<object>`. The node warns when the .blend
  is saved after the export: Re-export then. A re-export removes the export it replaces, unless a copy of the node
  still uses it.
- Viewer: click to fly. Drag turns and moves the frame up or down by lens shift (walls stay vertical); W A S D move
  level, Q / E down and up, Shift faster, Alt slower; scroll changes the lens; Esc stops. Expand opens it large.
  One viewer is live on the canvas at a time; the others show their last picture. The number fields (metres and
  degrees in Blender terms, lens, shift) and the scene-camera list set the same camera.
- Capture view stores the viewer's picture at render size with its camera (output View). Within 1 px of Blender's
  own render of the same camera (overlay test, 18 Dec 2026).
- Render runs the enabled passes one after another through `blender/nb_camera.py` (builds `NB_cam` from the
  node's camera; nothing is written into the .blend): Room (`flat_noproduct.py {out}`), Product and Unit
  (`product_pass_mip_v4.py out={out} res=7680 border=auto cam=NB_cam` plus the light rig; Unit adds `nohose=1`).
  Edit them under Blender passes. Results go to `generations/cam-<pass>-<stamp>.png` with a log
  `cam-log-<stamp>.json`. Cancel stops Blender, also between passes. Renders made from another view are faded and
  marked. A workflow run skips Blender when the renders are current and no input file changed: each render's log
  records the .blend and every .py next to its pass scripts, and the node names the files that changed since. The
  Render button always renders. A render clears the outputs of passes that are switched off. A pass whose picture
  has another frame shape than the camera fails (the Blizzard scripts are 16:9). A render still running when the
  page reloads is picked up again. The bar moves per pass: Blender 5 prints no sample counts in background.
- Outputs (handles): `image-preview` (View), `image-room`, `image-product`, `image-unit`, `text-camera` (the camera
  as JSON). Wire Room, Product and Unit where lane Y's Y01, Y03 and Y12 inputs go.
- Code: `src/components/nodes/SceneCameraNode.tsx`, `src/claude-canvas/sceneCamera/` (cameraMath.ts: the
  Blender-to-three.js camera, tested against Blender to 0.01 px; SceneViewer.tsx; sceneCameraNode.ts),
  `src/store/execution/sceneCameraExecutor.ts`, `src/lib/server/blenderJobs.ts`, `src/app/api/blender/route.ts`,
  `claude-canvas/blender/`. Debug: `window.__nbSceneCameraBench(60)` returns milliseconds per frame of the live viewer.
- Blender job folders (`$TMPDIR/nb-blender-jobs/`) older than three days are removed when a new job starts.
- `server.js` answers only on this computer (127.0.0.1, with [::1] forwarded to it: `claude-canvas/listenLocal.js`);
  `NB_LISTEN_HOST=0.0.0.0` opens it to the network again. Takes effect when Node Banana restarts.
- Tests: the steps in `docs/testing/3d-camera-node.md` (unit tests, types, the headless browser test
  `tests/e2e_scene_camera.mjs`, a real-scene overlay check). The camera fixture comes from
  `blender/make_camera_fixture.py`, the test room from `blender/make_test_scene.py`.

## Tests (run after every change to these nodes)

1. `npx vitest run src/claude-canvas/__tests__/cropBox.test.ts`: box maths, 25 tests (NB3 shapes, and
   that a crop without a model behaves exactly as before). `python3 claude-canvas/tests/box_tables_check.py`:
   the shape tables of cropBox.ts and `_box.py` agree.
2. `npx tsc --noEmit -p .`: no errors outside test files.
3. `npx vitest run`: compare with the baseline. On 30 Nov 2026 the committed version already
   failed 138 tests in 20 files (`localStorage` missing in the test environment on Node 26);
   with these nodes: the same 138, plus the 11 new ones passing.
4. With Node Banana running (`NB_URL`, default http://localhost:3000): `node claude-canvas/tests/e2e_crop_paste.mjs
   <image.jpg> <empty folder>`: end-to-end checks in headless Chrome (drawing, moving, resizing, every shape, the
   NB 2.1 | NB 3 switch, crop size, exact round trip, save + reopen, project file size). Free.
5. Mask to changes: run a swap pair through it and look at the View: Difference preview.

Never put a link to `node_modules` inside a folder git will delete (`git worktree remove`
followed the junction and deleted 168 packages, 30 Nov 2026; `npm install` restored them).

## Mask to changes node

Its own node type (`maskChanges`), because it paints. Image 1 = the original, image 2 = its edit
(e.g. a crop and its sofa swap). **Find changes** runs `scripts/mask_auto.py` (free): an automatic,
hard mask of where the edit really changed something, and the edit aligned and colour-matched to
the original. Method **Smart** (default): aligns the edit (homography on the background), global
colour match, local relight correction, drift-adaptive threshold, hysteresis, object completion;
a global restyle takes the whole edit. **Colour** = the first version. Smart scored IoU 0.84 /
recall 1.00 / leak 0.03 on 24 synthetic cases with known answers (Colour: 0.32 / 0.37); the
lab that produced those numbers is not kept. Known limit: what the model visibly redrew next
to the object (curtains, a rug) counts as change; Erase it. **sens.** 35 = default, lower finds more. **Light** (0-100, default 100): carries the edit's broad light (a window's glow on the floor) past the mask, fading over a quarter of the image; fitted only where the mask is off, so the new object does not bleed out. 0 = outside the mask is exactly the original. Why: the model's light is a soft gradient with no edge, so with only the mask it stopped at a line (Boek, 30 Nov 2026).
On top of that: **Paint** adds, **Erase** removes (hard round brush, mask pixels), **Undo** /
**Clear painting** go back towards the automatic mask. **Feather** (per mille of the short side,
default 15 = the platform's) softens the combined mask, painted edges too; the soft edge lies
outside the mask. **Show mask**: red = automatic, blue = painted. Output = the original
everywhere alpha is 0, pixel for pixel. Composite runs in the browser:
`src/claude-canvas/maskComposite.ts`. Only the painting and settings are saved; Find changes
again after reopening a project.

## Layout check (`lint.py`, 15 Dec 2026)

Runs by itself after every `nb.py ops` batch that adds, wires, moves, groups, resizes or renames nodes: the answer gets
`"layout": {"lanes": {lane: problems}, "overview": png}` (`--no-layout-check` skips it). The overview draws the whole
canvas as the minimap does, with group names and the wires that cross groups in red.

`python3 claude-canvas/lint.py --project <p> <lane letter or group id> [--map out.png] [--overview out.png]` reads `state` and lists what makes
a lane hard to read: titles without a lane code (`A01`), numbers going down along a wire, wires right to left within a row (a wire down into a lower row may run left), curved wires (`edgeStyle`), wires
to another row that run behind a node (drawn as elbow lines; a wire within its own row may run behind that row's nodes), routers stacked in one column exempt from the row's top edge, nodes in
one row whose top edges differ (routers align among routers), overlaps, a lane spread over groups, an image feeding several inputs without a router,
other nodes within 200 px, and a Crop whose shape is not what the Nano Banana node it feeds returns (rule 12, 21 Dec
2026: the crop's image output into the node's `image` input, directly or through routers; the node's model from
`selectedModel` and aspect from `parameters.aspect_ratio`; nano-banana-3 = NB3's pixels, nano-banana-2-1 and
nano-banana-pro = 2.1's, other models and `auto` skipped; a fixed shape must name that model and aspect, a free or snap
box must be within 0.3% of the pixel ratio). The pair is checked when either end is in the batch, also outside lanes;
`state` gives each Crop's `crop: {mode, model, box}` for it. `--map` draws the lane as boxes, titles and wires. `state` reports `w`/`h` per node since
15 Dec (`ops.ts`, `describe`); a tab on older code reports none and the check uses usual sizes per type ("est.").

## Routers and inputs: how a project is wired (Boek, 11 Dec 2026; one image per input 15 Dec 2026)

An image that feeds several inputs goes into its own router, and the router feeds every node that needs it, so the
image has one wire out and the reader follows one line. An image that feeds one input wires straight into it. **A router carries one
image**: wiring a second image into it replaces the first. Per row of a swap project: `NN Room`, `NN Front`,
`NN Side`, `NN Fabric` routers, each feeding Crop, Swap, Packshot aligned as needed. Results of the row (Paste back)
wire directly to the checks next to them.

**One image per input** (rule in `src/claude-canvas/imageSlots.ts`, applied in the store's `onConnect`):
- Generate image, LLM, Script and Mask to changes have numbered image inputs, one wire each, stacked above the prompt
  input, each labelled with its number and source (`2 · M06 · Room ref (M05 · Room v1)`), plus one empty input below
  the last. As in Figma Weave (Boek, 15 Dec 2026): a wire dropped on a filled input replaces that input's wire in
  place (same number); dropped on the empty input, or on the node's body, it goes below the last. The same output may
  feed two inputs of one node; dropped on the input it already fills, nothing happens. Several selected sources
  dragged at once: the dragged one lands where it is dropped, the others go below the last. The number is the order
  the model receives the images in, so it is the prompt's "Image 2" and the Script's image 2. Removing an image moves
  the ones below it up. Mask to changes has two: 1 Original, 2 Edit (when both are filled, a wire without an input,
  e.g. on the body or from `connect`, replaces the edit).
- **Moving a wire**: pick up a wire's end just left of its input (the input dot itself starts a new wire) and drop it
  on another input: the same rules apply (a filled input is replaced, the empty one appends). Released on empty canvas
  the wire comes off; released on a node body nothing changes.
- `connect` without `toHandle` appends to a numbered node; with `toHandle` it goes into that input and replaces what
  is there. Read `toHandle` in the answer.
- Every other image input holds one image; a new wire replaces the old. Compare has its own rule (below).
- Video, 3D, GIF, gallery, video stitch and ComfyUI nodes are left as they were (inputs from a model schema, or
  collectors of many images).
- Older projects: wires sharing one input of a numbered node are spread over 1, 2, 3 on load, in their saved order,
  so the model receives exactly what it did. Older routers holding several images keep them; `lint.py` flags them.

Input titles start with their role: `NN Room · their pick`, `NN Front · DSC…`. Between the crop and the swap sits
**NN Paint out · crop** (an annotation node): paint red over parts of the old product the model keeps copying, and add
one sentence to that row's prompt saying the red is only a marker. With nothing painted it passes the crop through.

## Canvas behaviour (fork-only, 30 Nov 2026)

- **Compare node: A B C D** (15 Dec 2026). Four fixed inputs, one image each. A wire goes into the letter it is
  dropped on and replaces what was there; dropped on the node's body it takes the first empty letter (all full: no
  wire). The same output may fill two letters. The filled letters show left to right, empty letters skipped; one image
  shows full. Only what is wired in now shows (no fallback to a past run's images). `connect` without `toHandle`
  takes the first empty letter. Rule in `src/claude-canvas/compareSlots.ts` (tests next to it).

- **Several nodes at once.** `regenerateNode` runs may overlap: each registers its node with its
  own AbortController (`nodeRuns` in `workflowStore.ts`); Stop aborts them all. A whole-workflow
  or multi-node selection run still runs alone. Node UIs read `nodeBusy(state, id)` instead of the
  global `isRunning`, so only the running node shows busy. The `run` op with one id overlaps too.
- **Size badge.** `ImageSizeBadge.tsx`: the full image's pixel size top left on every image node
  (read from the file header for data URLs, so free for 8000 px photos); the Crop node also shows
  its box size, the Compare node both sizes.
- **One width for image nodes** (Boek, 20 Dec 2026: "All images are the same width and only height can
  change"). Every node type in `src/claude-canvas/imageWidth.ts` is 640 wide, always: `ImageFit.tsx`
  (mounted in the bridge) sets the width, also on projects opened from older files, and the height =
  measured chrome + width x image h/w. The resize handles are hidden on these nodes. `add_node`
  places them at 640; `layout`, `resize` and `normalize` refuse another width; `state` gives each
  `std: 640`, and `lint.py` reports one off that width. Upstream's `useAutoResizeOnMedia` (changed the
  width) is off for Nano Banana. Left out: gallery, split grid, GIF, video, 3D viewer, page preview,
  ComfyUI, and nodes without an image.
- **Saving cannot fail quietly** (20 Dec 2026, after a day of lost canvas work). A failed save sets
  `lastSaveError` (the step and the error); the header shows a red "Not saved: save failed. Retry"
  until a save works; every ops answer ends with a `save_status` result, `ok: false` while the last
  save failed, and nb.py then prints NOT SAVED and exits with code 3. A code change reloads the tab
  only after a good save (`reloadWhenIdle` in `workflowStore.ts`); otherwise the tab keeps the old code
  until a save works and someone reloads it.

## Extending

- **New op**: add an entry to `OPS` in `src/claude-canvas/ops.ts`, add a row above. Ops run in
  the tab and use `useWorkflowStore.getState()` actions; never edit the store's arrays directly.
- **New script**: a file in `scripts/` (see above).
- **New node type**: only when a script cannot do it. Upstream's checklist in `CLAUDE.md`
  ("Adding New Node Types"); the Script node (`src/components/nodes/ScriptNode.tsx`) is a small
  worked example. Mark every upstream line you touch with `fork-only`.

## Upstream lines this fork touches

- `src/components/nodes/RouterNode.tsx` — the body lists the routed inputs, numbered (11 Dec 2026)
- `src/components/nodes/ImageCompareNode.tsx` — rewritten (11 Dec 2026): any number of images in bands
  A | B | C with one divider per pair; dividers push each other and never cross; each knob sits at its own
  height and names its pair; handles A (`image`), B (`image-1`), C (`image-2`); reads through routers.
  The old two-image version used `react-compare-slider`, still in package.json.
- `src/components/WorkflowCanvas.tsx` — a wire dropped on a node's body: a numbered node appends (`IMAGE_APPEND`), a
  compare takes the first empty letter; several selected sources onto a numbered node; wire ends can be moved
  (`onReconnect*`, `reconnectRadius` 20) via the store's fork-only `reconnectEdge` (15 Dec 2026)
- New node type `pagePreview` (11 Dec 2026): `src/components/nodes/PagePreviewNode.tsx`, registered next to `note` in
  types/nodes.ts, nodeDefaults.ts, quickstart/validation.ts, nodes/index.ts, WorkflowCanvas.tsx, FloatingActionBar.tsx.
  Display only, never runs: the first wired image full width, the rest side by side under it, on white.
- `src/claude-canvas/cropBox.ts` + `CropBoxNode.tsx` — crop shapes 3:2 and 2:3 added (11 Dec 2026)
- `src/types/nodes.ts` `CropBoxNodeData` — optional `model` (`nb21` | `nb3`), the Crop node's model switch (21 Dec 2026);
  `CropBoxNode.tsx`, `CropKeeper.tsx`, `cropPasteExecutors.ts`, `cropBox.ts` pass it on; `ops.ts` `describe` gives
  Crop nodes `crop: {mode, model, box}` for lint.py
- `src/store/utils/connectedInputs.ts` — a paint (annotation) node with no strokes passes its input on, live (11 Dec 2026)
- `src/store/workflowStore.ts` — one store per page across hot reloads (`__nbWorkflowStore`, 15 Dec 2026): a code change no
  longer leaves the canvas on an empty "Untitled" while ops still change the old store; the tab saves, waits until
  nothing runs, reloads, and TabRestore reopens the project.
- `src/store/workflowStore.ts` — `regenerateNode` runs a paint node on its own (11 Dec 2026).
- `src/components/ConnectionDropMenu.tsx` — `ALL_NODE_OPTIONS` adds the Note, so node search finds it (11 Dec 2026)

Search for `fork-only` / `claude-canvas` after every upstream merge:

- `sceneCamera` node (18 Dec 2026): types/nodes.ts, nodeDefaults.ts, quickstart/validation.ts, WorkflowCanvas.tsx,
  FloatingActionBar.tsx, ConnectionDropMenu.tsx, connectedInputs.ts (outputs by handle), executeNode.ts,
  execution/index.ts, workflowStore.ts (image-source list, ref fields, the three run paths, paste clears the job),
  mediaStorage.ts (save as refs, reopen as links), ops.ts (FREE set, `output` handle), nb.py, lint.py

- `src/app/page.tsx` — mounts `<ClaudeCanvasBridge />`
- `src/types/nodes.ts` — `"script"` in `NodeType`, `ScriptNodeData`, union member
- `src/store/utils/nodeDefaults.ts` — dimensions + default data
- `src/components/nodes/index.ts`, `src/components/WorkflowCanvas.tsx` — registration, colour, handles, label, drop mapping
- `src/store/utils/connectedInputs.ts` — script output is an image
- `src/store/execution/executeNode.ts`, `index.ts`, `src/store/workflowStore.ts` — executor in the three run paths, image-source list
- `src/components/ConnectionDropMenu.tsx` — Script in both drop lists
- `src/lib/quickstart/validation.ts` — dimensions + defaults
- `src/components/nodes/GenerateImageNode.tsx`, `ImageInputNode.tsx` — preview `object-contain` instead of `object-cover`, so the whole image shows
- `cropBox` and `pasteBack` nodes: same files as `maskChanges` (types, defaults, index,
  WorkflowCanvas, connectedInputs — `cropBox` has three outputs chosen by source handle —,
  executeNode/index/workflowStore, ConnectionDropMenu, validation, mediaStorage, ops FREE set),
  plus `CropBoxNode.tsx`, `PasteBackNode.tsx`, `store/execution/cropPasteExecutors.ts`,
  `src/claude-canvas/cropBox.ts`, `cropDom.ts`
- `maskChanges` node: same files as `script` above (types, defaults, index, WorkflowCanvas,
  connectedInputs, executeNode/index/workflowStore, ConnectionDropMenu, validation), plus
  `src/components/nodes/MaskChangesNode.tsx`, `src/store/execution/maskChangesExecutor.ts`
- `src/utils/mediaStorage.ts` — `script` and `maskChanges` results are not saved (derived, free to
  re-run; inline they grew a project file to 311 MB)
- `src/app/api/generate/providers/kie.ts` `uploadMediaToKie` — images are compressed before upload
  (`src/claude-canvas/compressUpload.ts`: long side at most 4096, JPEG q92 under 8 MB, transparent
  images stay PNG and are scaled down if needed). Lossless crops of ~25 MB failed the 20 MB upload
  limit (30 Nov 2026); only the copy sent out changes. Test: `NB_TEST_IMAGES=<folder> npx vitest run
  src/claude-canvas/__tests__/compressUpload.test.ts`
- `src/components/nodes/ImageCompareNode.tsx` — reads its images through `getSourceOutput`, so
  every image output works (it listed four node types)
- `src/store/workflowStore.ts` `loadWorkflow` — `generationsPath` defaults to
  `<project>/generations` when the browser has no saved config (projects made on disk): the
  history arrows of generate nodes loaded nothing before
- `src/components/WorkflowCanvas.tsx` — `maxZoom` 16 instead of 4, to inspect full-resolution images
- `src/claude-canvas/ops.ts` — `maskChanges` in the FREE set
- `src/components/quickstart/WorkflowBrowserView.tsx` — "Recent" list (last 8 saved projects from any folder, full path) above the folder listing, read from the save registry in localStorage

## Troubleshooting

| Symptom | Fix |
|---|---|
| `status` says not connected | open or reload the Node Banana tab |
| A batch fails with "Cannot destructure … defaultNodeDimensions" | the tab runs older code: save, then reload the tab |
| "N Node Banana tabs are connected" | pass `--project <name>` (or set `NB_PROJECT`) |
| "No connected tab has project X open" | open that project in a tab, or check the spelling against `status` |
| Badge "another tab is active" (old bridge code) | reload that tab |
| `run` refused | paid node: needs Boek's yes, then `--yes` |
| Script error on the node | the message is the script's stderr; run the script by hand with a job.json to debug |
