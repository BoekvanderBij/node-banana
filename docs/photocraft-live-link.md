# PhotoCraft live link: design

Status: investigation only (18 Dec 2026). Nothing is built.

Conclusion: the node keeps its input as an embedded Smart Object at the bottom of a `.pcraft` and
swaps that layer's contents without opening the PhotoCraft window. PhotoCraft's own linked layers
are not used: automation can neither create nor refresh them. Five choices for the user are in
section 7.

Every PhotoCraft fact below was tested on PhotoCraft 0.24.6 without a window
(`photocraft-cli serve`, called "headless" below) on scratch copies, unless it says "not tested".
The test scripts are in
`~/Library/Application Support/Claude/side-session-notes/local_1ecbabb5-01f0-4e79-94c5-35fab14859da/photocraft-live-link-spikes/`.

## 1. What the node does

A **PhotoCraft** node takes one image input and gives one image output.

1. The node owns one PhotoCraft document (`.pcraft`) in the project folder. The document's bottom
   layer, "Input (Node Banana)", holds the node's input image.
2. "Open in PhotoCraft" opens that document in the PhotoCraft window. The user edits on layers above
   the input layer.
3. When the user saves in PhotoCraft (Cmd+S), the node's output shows the flattened document.
4. When the input changes upstream (a new Nano Banana run), the node puts the new image into the
   bottom layer. The layers above it, their masks and the input layer's own mask stay as they are.

"The bridge" below is the server code that does this work: it lives partly in Node Banana and
partly in the Nano Banana PhotoCraft add-on (section 4).

## 2. Findings

### 2.1 Linked layers exist, but automation cannot create or refresh them

PhotoCraft has Photoshop-style linked Smart Objects (Place Linked, Relink to File, Update Modified
Content). The command help for `layer.smartObjects.updateChanged` says the desktop app re-reads a
changed linked file by itself every two seconds while the document is open. That is the "live link"
the user described, built into PhotoCraft. It cannot be used as the main route:

| Tested | Result |
|---|---|
| `file.placeLinked`, `layer.smartObjects.convertToLinked`, `relinkToFile` | Refused: "uses ambient filesystem paths and is disabled" |
| `updateChanged`, `updateModifiedContent`, `updateAllModifiedContent` | Refused the same way, so headless PhotoCraft never re-reads a linked file |
| A `.pcraft` whose manifest was edited by hand to `"source": {"kind": "linked", "path": "<abs>"}` | PhotoCraft opens and saves it headless, and the layer stays linked. The file format does not document this edit |
| Opening that file after the linked PNG changed on disk | PhotoCraft shows the old image it stored and does not read the changed file |
| The window's own two-second refresh | Not tested (no PhotoCraft window may be opened in this investigation) |

A linked layer also keeps its transform at the image's pixel size, so a bigger input would grow past
the canvas and the window's refresh cannot fit it back (section 2.3).

### 2.2 Replacing the bottom layer: embedded Smart Object plus `doc.replaceSmartObject`

The input layer is an embedded Smart Object, placed with `doc.place`. The headless method
`doc.replaceSmartObject {path, layer}` swaps its contents in one history step.

Tested on a document with the input layer (masked: a 100 px strip hidden), a painted layer
"Edit 1" and a Curves adjustment layer above it:

1. The input pixels change to the new image.
2. The input layer keeps its id (6), its name, its mask and its place in the stack.
3. "Edit 1" and the Curves layer are unchanged (same pixels, same ids).
4. Layer ids survive saving and reopening, so the node can find the input layer by id.
5. A replacement on a 17-megapixel document (5504×3072) takes 0.32 s.
6. Replacing a *linked* layer this way works too, but turns it into an embedded one.
7. The input layer can be locked (position and pixels) so the user cannot move or paint on it by
   accident; the replacement still works on a locked layer.

### 2.3 When the input's size changes

`doc.replaceSmartObject` keeps the layer's transform at 1 document pixel per image pixel, so a
1600×1200 input in an 800×600 document becomes a 1600×1200 layer that overflows the canvas.
`layer.smartObjects.resetTransform` is refused. What works:

| Case | Steps (all tested) | Result |
|---|---|---|
| Same size | replace | Identical to the input |
| Same shape, other size (2K to 4K) | `image.imageSize` to the new size; unlink the input's mask; replace; `edit.transform` with `quad` = the canvas corners; link the mask again | PhotoCraft scales the edits and the mask with the document (mask edge at 700 px moved to 1400 px); input fills the canvas. 0.16 s on 800×600 |
| Other shape (16:9 to 4:3) | Replace | The new image no longer fits the canvas; the user chooses a rule (section 7, Q3) |

Two traps found:

1. The mask must be unlinked before the fit transform: a linked mask scales with the layer, and the
   hidden strip moved from 700 px to 350 px in the test.
2. A locked input layer refuses `edit.transform`, so the fit unlocks it, transforms and locks it again.

Pixel edits scale with `image.imageSize`, so a patch made at 2K is resampled (softer) at 4K.

### 2.4 Getting the flattened result back without the window

| Route | Time on 17 MP | Notes |
|---|---|---|
| `photocraft-cli convert doc.pcraft out.png` | 0.28 s | Same pixels as the next route (compared, no difference) |
| Headless `doc.save {path: "out.png"}` | 0.15 s (plus opening) | Flat export; the document stays dirty, which does not matter headless |
| Headless `doc.render` | 0.05 s | Capped at 2048 px on the long side: thumbnail only |
| `composite/preview.png` inside the `.pcraft` zip | no PhotoCraft needed | 1024 px on the long side; also present in `.pcraft` files the window saved (checked in existing project files). Good for the node's thumbnail |
| `doc.save` with `pcraftFullComposite: true` | 0.98 s save | Adds `composite/full.png` to the file (55 MB more on the noise test). Only headless saves can ask for it; the window's Cmd+S does not |
### 2.5 What the window can and cannot do over the control port

From the add-on's code and notes (`~/Files/branch.studio/nano-banana-photocraft`, `README.md`,
`NOTES.md`, `lib/photocraft.mjs`); the window was not touched in this investigation.

1. `ui.inspect` lists the open documents with their `path` and `dirty` flag.
2. `app.open` and `app.save` work beneath the automation root (`~/Files/branch.studio`, set by the
   add-on's launcher). File › Revert is refused, so the add-on reloads a document by opening it again
   and closing the old tab (`reloadForAgent`). That drops the window's undo history for the document.
3. `layer.smartObjects.replaceContents` and `doc_replace_smart_object` are refused in the window, so
   the bottom layer cannot be replaced in an open document over the port.
4. The window answers only while it draws frames (not covered, minimised or on another Space).

## 3. Answers to the questions

### 3.1 Linked layer or replace?

PhotoCraft has linked layers, but automation can neither create nor refresh them, and they break on a
size change. The node therefore uses an embedded Smart Object and replaces its contents headless with
`doc.replaceSmartObject` (section 2.2), which keeps the layer's id, mask, order and every layer above
it. No delete-and-place is needed.

### 3.2 How the node learns about edits and gets the result

1. The bridge (section 4) watches the node's `.pcraft` file: modification time and size, polled every
   two seconds (Drive-synced folders make file-system events unreliable). A change that stays stable
   for one poll and opens as a valid zip counts as a save.
2. On a save, the bridge runs `photocraft-cli convert` to a PNG in the project's `generations/`
   folder and gives the node a media link (`/api/media?...`), as other nodes store their output.
   The thumbnail comes from `composite/preview.png` at once.
3. The tab learns about it through the existing server-sent event channel
   (`/api/claude-canvas/stream`), with a new event type, or by polling a status route.
4. Unsaved edits in the window are not shown. Showing them live would need the window to export on
   every change (`app.save` to a PNG while it draws frames); that is a later option (Q2).

### 3.3 Conflicts

| Situation | Behaviour |
|---|---|
| Input changes, document not open in the window | Replace headless in the file, render, done |
| Input changes, document open and saved in the window | Replace headless in the file, then reload the window's document (open again, close the old tab). The window's undo history for it is lost |
| Input changes, document open with unsaved edits | The bridge writes nothing. The node shows "new input waiting" and the window shows a notice. When the user saves, the bridge sees the save, applies the waiting input to the saved file and reloads the window. Alternative: save the window's document automatically first (Q1) |
| The user saves while a replacement runs | One queue per document; the bridge checks the file's modification time before writing and starts again if it changed |
| Input size changes, same shape | Document resized, input fitted (section 2.3); the node says the edits were scaled |
| Input shape changes | The bridge does not apply the input; the node asks the user (Q3) |
| Input layer deleted in PhotoCraft | The bridge looks for the layer by id, then by name; if neither exists, the node stops and offers "Add input layer again" (placed at the bottom) |
| Two nodes point at the same document | Each node's document is named after the node's id. A copied or duplicated node that still points at another node's file gets its own copy on its first run. The node sees it because its data names a document other than its own |
| PhotoCraft or the add-on is not running | The headless work still runs; only "Open in PhotoCraft" and the window reload wait |

## 4. Where the code lives and the data flow

Two parts, because the window and the headless engine have different owners.

1. **Node Banana: the node and the headless work.** A new node type `photocraftLink` (component,
   executor, store defaults, as the existing fork-only `maskChanges` node is added) and a server module
   with API routes `/api/photocraft/*`. The module starts its own `photocraft-cli serve` with the
   project's `photocraft/` folder as read and write root, creates documents, replaces the input layer,
   watches the files and renders the output. This works with no PhotoCraft window and no add-on
   running.
2. **The add-on's server: the window.** It already holds the only control-port connection, one queue
   for every window step, the save and reload code and the "not drawing" handling. A second client on
   the port could interleave with a running Nano Banana task. New add-on routes: open a document,
   report whether a file is open and has unsaved edits, reload it, post a notice. Node Banana calls them with a
   per-launch token the add-on writes for it (not Claude's token, which marks paid runs as Claude's).

Data flow:

```
upstream node ──image──▶ PhotoCraft node (tab)
                            │ input changed (new media link)
                            ▼
                  /api/photocraft/input  (Node Banana server)
                            │ asks the add-on: is the file open, is it dirty?
                 ┌──────────┴───────────┐
          closed or clean            dirty in the window
                 │                        │ keep input as "waiting", notice in window
   headless: replaceSmartObject,          │ user saves ─┐
   fit if size changed, save              ◀─────────────┘
                 │
   add-on: reload in window (if open)
                 │
   photocraft-cli convert ─▶ generations/<id>.png ─▶ node output (media link) ─▶ downstream
```

Files the node keeps in the project folder: `photocraft/<node id>.pcraft`, the inputs it received
in `photocraft/inputs/` (the last three), and its outputs in `generations/` (the last three). Node data keeps: the document path, the input layer id, the hash of the last
input applied, the file's last seen modification time, and the output media link.

## 5. Build order, each step with its check

1. **Headless core** (Node Banana server module): create a document from an image (new document at the
   image size, place, delete Background, rename, lock), replace the input, render. Check: a test that
   runs the steps of section 2.2 and compares pixels and layer ids, as the spike scripts did. Risk: low.
2. **Size handling**: same shape resizes and fits; other shape refuses with a clear message. Check: the
   2× and 4:3-to-2:1 cases from section 2.3, including the mask edge position. Risk: low.
3. **Node type** `photocraftLink`: input and output handles, thumbnail, status line, "Open in
   PhotoCraft" and "Refresh" buttons, executor that creates or replaces and renders. Check: add it on a
   test project with `nb.py`, run it, read the output with `nb.py output`, save and reopen the project.
   Risk: medium (store wiring in `workflowStore.ts` touches upstream code; keep it marked fork-only).
4. **File watch and output update**: poll, convert, push to the tab. Check: change the `.pcraft`
   headless (as a save from the window would) and see the node's output change within three seconds;
   check that downstream nodes are marked out of date and that no paid node runs by itself. Risk: medium.
5. **Window routes in the add-on**: open, state, reload, notice. Check: on the user's own PhotoCraft
   with the user present (the add-on's own rule: tests start no PhotoCraft window). Risk: medium.
6. **Conflict handling**: waiting input applied on the user's save; changed file during a write; copied
   nodes. Check: file side scripted headless; window side on the user's PhotoCraft. Risk: medium.
7. **Optional: linked-layer trial** in the window, to see whether the two-second refresh works on a
   hand-made linked file and whether it keeps unsaved edits. Check: with the user present. Risk: high
   (undocumented file format edit).

Claude's PhotoCraft work fits in without extra code: `pc.py agent start --file <node>.pcraft` edits
the node's document headless, `agent finish` writes it back, and the node's file watch picks it up.

## 6. Risks

1. **Window reload loses the undo history** of that document in PhotoCraft each time a new input
   arrives while it is open.
2. **The window must be drawing** for open, state and reload. When it is covered, the input is
   applied to the file and the reload waits until the window draws again (the add-on already retries).
3. **Large files in Google Drive**: a `.pcraft` stores the input twice (source and rendered cache),
   120 MB for a 17 MP test image, and the Drive mirror uploads it on every save.
4. **Upstream PhotoCraft changes**: methods used here (`doc.replaceSmartObject`, `image.imageSize`,
   `edit.transform` with `quad`, `layer.layerMask.linked`) could change in a PhotoCraft update; the
   test from step 1 catches that.
5. **Softer edits after an upscale**: when the input grows (2K to 4K), PhotoCraft resamples painted
   and generated patches and they look softer.
6. **Upstream merges** of Node Banana: the new node touches `workflowStore.ts` and
   `WorkflowCanvas.tsx`; mark every line `fork-only`.

## 7. Open choices for the user

Q1. When a new input arrives while the document has unsaved edits in PhotoCraft: wait until you save
    (nothing of yours is saved for you), or save your document automatically and apply at once?
    Proposed: wait until you save.

Q2. Is "the node updates when you save in PhotoCraft" enough, or must it follow every brush stroke
    live (more load on the window, only while it is in front)?
    Proposed: on save first; live later if saving feels slow.

Q3. When the input's shape changes (for example 16:9 to 4:3): refuse and ask, fit inside with empty
    borders, or fill the canvas and crop?
    Proposed: refuse and ask.

Q4. When the input grows (2K to 4K upscale): resize the whole document so the edits follow (they get
    softer), or keep the document size and scale the new input down to it?
    Proposed: resize the whole document.

Q5. Should the linked-layer trial (section 5, step 7) be run with you at the PhotoCraft window? It is
    the only route that could update the window without a reload, but it relies on an undocumented
    edit of the `.pcraft` file.
    Proposed: yes, after steps 1 to 6 work.
