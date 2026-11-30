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
