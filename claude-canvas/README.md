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
| `set_model` | `id, modelId, provider='kie', params?` | name, capabilities and schema defaults filled in, then `params` |
| `connect` | `from, to, fromHandle='image', toHandle=fromHandle` | `{edge}`; fails if Node Banana refuses the wire |
| `disconnect` | `edge` or `from, to` | removed edge ids |
| `remove_node` | `id` | |
| `move_node` | `id, x, y` | |
| `group` | `ids, name?` | `{group}` |
| `select` | `ids` | selects exactly these |
| `fit` | `ids?` | zooms Boek's view |
| `run` | `ids, confirmed?` | starts them side by side; paid node types need `confirmed: true` |
| `stop` | – | stops the current run |
| `output` | `id` | outputImage (data URL / URL), ref, status, error |
| `save` | – | writes the project file |
| `open_project` | `path` (project folder) | loads that project into the tab |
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
| `paste_back` | puts an edited crop (image 2) back into the original (image 1): aligned, colour-matched, feathered |
| `diff` | image 1 with pink wherever image 2 differs, plus the % changed |
| `mask_auto` | used by the **Mask to changes** node (below): solid regions of strong change (no hull) + the colour-matched edit |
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
  release the box jumps to the nearest Nano Banana aspect), **1:1**, **16:9**, **21:9**. Shapes
  are the model's PIXELS, not its names (Nano Banana 2.1 at 2K: 2752x1536 for 16:9, 3168x1344
  for 21:9), so the result comes back without stretch; the line under the image says which
  aspect to set on the Nano Banana node. Outputs: **Crop** (`image`), **Original**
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
rounding: half up, like `Math.round`). Keep the ratio tables of both in step.

## Tests (run after every change to these nodes)

1. `npx vitest run src/claude-canvas/__tests__/cropBox.test.ts`: box maths, 11 tests.
2. `npx tsc --noEmit -p .`: no errors outside test files.
3. `npx vitest run`: compare with the baseline. On 30 Nov 2026 the committed version already
   failed 138 tests in 20 files (`localStorage` missing in the test environment on Node 26);
   with these nodes: the same 138, plus the 11 new ones passing.
4. With Node Banana running: `node claude-canvas/tests/e2e_crop_paste.mjs <image.jpg> <empty
   folder>`: 13 end-to-end checks in headless Chrome (drawing, moving, resizing, every shape,
   crop size, exact round trip, save + reopen, project file size). Free.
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

## Canvas behaviour (fork-only, 30 Nov 2026)

- **Several nodes at once.** `regenerateNode` runs may overlap: each registers its node with its
  own AbortController (`nodeRuns` in `workflowStore.ts`); Stop aborts them all. A whole-workflow
  or multi-node selection run still runs alone. Node UIs read `nodeBusy(state, id)` instead of the
  global `isRunning`, so only the running node shows busy. The `run` op with one id overlaps too.
- **Size badge.** `ImageSizeBadge.tsx`: the full image's pixel size top left on every image node
  (read from the file header for data URLs, so free for 8000 px photos); the Crop node also shows
  its box size, the Compare node both sizes.
- **Image nodes take the image's shape.** `ImageFit.tsx` (mounted in the bridge): width kept,
  height = measured chrome + width × image h/w. A new result in an Image or Nano Banana node goes
  back to 300 px wide. Upstream's `useAutoResizeOnMedia` (changed the width) is off for Nano Banana.

## Extending

- **New op**: add an entry to `OPS` in `src/claude-canvas/ops.ts`, add a row above. Ops run in
  the tab and use `useWorkflowStore.getState()` actions; never edit the store's arrays directly.
- **New script**: a file in `scripts/` (see above).
- **New node type**: only when a script cannot do it. Upstream's checklist in `CLAUDE.md`
  ("Adding New Node Types"); the Script node (`src/components/nodes/ScriptNode.tsx`) is a small
  worked example. Mark every upstream line you touch with `fork-only`.

## Upstream lines this fork touches

Search for `fork-only` / `claude-canvas` after every upstream merge:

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
