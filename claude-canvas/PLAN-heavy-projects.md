# Heavy projects: image links and foldable groups

Written 9 Dec 2026, night, from Boek's brief. Goal: **sofa-swap (240 nodes, 87 images of up to
80 MB) opens tomorrow morning, stays smooth, and each sofa lane folds into one box that runs as a
whole.** Nothing here may start a paid generation: every check uses free nodes (crop, mask, paste
back, script, compare) or mocked providers.

Backup of the state before this work: `~/Files/dev/_backups/261209-night/` (uncommitted diff,
untracked files, HEAD, and `sofa-swap.json`).

## Why it is slow (measured)

1. **Open:** `loadMediaById` (`src/utils/mediaStorage.ts`) fetches every image as a base64 data
   URL and keeps it in the store. sofa-swap: 87 refs, 1.61 GB on disk, ~2.2 GB of JS strings. The
   tab freezes or crashes.
2. **Display:** every node is rendered; every visible `<img>` decodes its 8000 px source.
3. **Session:** new results arrive as data URLs and stay in memory.

## Part 1: images as links (fixes 1, eases 2)

- New route `GET /api/media?workflowPath=…&id=…[&w=…]`: streams the file from `inputs/`,
  `generations/` or legacy `.images/` (same lookup and path validation as `/api/workflow-images`
  GET). `w` returns a cached JPEG preview (sharp, already installed). Long cache headers.
- `loadMediaById` for images returns that link instead of fetching base64. Every node type that
  hydrates images gets links (one chokepoint).
- **Leaving Node Banana:** every server route that receives images turns a media link back into
  a data URL read from disk before using it: `/api/generate` (Kie, fal, all providers),
  `/api/llm`, `/api/claude-canvas/script`, `/api/save-generation`, `/api/comfy/run`. One shared
  server helper, deep-walks the body.
- **Saving:** a media link counts as stored media. Same project folder: keep its id, write the ref,
  never the link (the JSON stays portable between Mac and PC). Other folder (save-as): fetch it and
  save it there as before.
- **Client code that reads pixels or base64 directly:** `nodeDimensions`, `ImageSizeBadge`,
  `ops.ts` (nb.py output/summary), downloads, galleries: accept media links.
- Display uses the full link by default; optional follow-up: previews at low zoom.

## Part 2: foldable groups (fixes 2, and the canvas reads as a pipeline)

How it works for Boek:
- A group's header gets a fold button (and a shortcut). Folded, the group is one compact box at the
  group's top-left: name, colour, member count, status ("2 running · 9 done · 1 error"), and a Run
  button.
- **Ports:** every edge that crosses the group boundary is drawn to the folded box instead: inputs
  on the left (one port per outside source), outputs on the right (one port per inside source
  node + handle, so a lane with two paste-backs shows two output ports; three outgoing lines stay
  three lines). Edges inside the group are hidden.
- Member nodes are hidden (React Flow `hidden`), so they are not rendered and their images are
  never decoded.
- **Run group** = the existing `executeSelectedNodes` on the group's members (dependency order,
  same as selecting them and running). Works folded or unfolded. While it runs the box shows
  progress; errors are listed with the node name.
- Fold state is saved in the project file (`groups[id].collapsed`) so a project reopens as left.
  Old projects without the field open unfolded. Upstream compatibility: unknown field, ignored.
- Unfold restores positions exactly; moving the folded box moves the group and all its members.
- Optional: "Fold all groups" / "Unfold all" in the canvas menu.
- Hidden nodes still execute, still save, still answer nb.py (`state`, `node`, `run`, `output`).

## Part 3: sofa-swap layout

Per lane (groups 01-08): the group holds inputs, crop, prompt, both swaps, masks and paste-backs.
The checks (NB vs SD compare, before/after compares, product overlays) move out of the group into
one column to its right, so a folded lane is a box with its outputs going to those checks.

## Part 4 (lower priority): PhotoCraft look

Inspect PhotoCraft (Mac app `/Applications/PhotoCraft.app`, open source, ArtCraft) and the Nano
Banana PhotoCraft panel. Record its UI values, design an overhaul in the Restage system
(studio-design), and apply what can be applied without breaking the app: our own panel fully;
PhotoCraft itself only if its UI is themeable (web assets or a theme file), on a copy first.

## Done means

- sofa-swap opens in Chrome within seconds; memory stays reasonable; panning is smooth.
- Each lane folds and unfolds; edges show as described; fold state survives save and reopen.
- Run group runs members in order (tested on a free-only test project).
- Save → reopen round-trip keeps every image (refs unchanged, no links in the JSON).
- Crop, mask, paste-back and script nodes still produce full-resolution output from linked inputs.
- Existing test suite still passes; new tests for the media route, the save rules, port
  computation and run-group.

## Status 10 Dec, end of night
Done and checked in headless Chrome: Part 1 (links), 1b (derived results saved, trusted on reopen), 1c (display
previews), Part 2 (folding), Part 3 (sofa-swap layout, all groups folded, results computed once and saved), Part 4
(PhotoCraft panel restyled; theme JSON untested). Real sofa-swap: open 1.3 s, settled 7.5 s, 0 scripts on reopen,
Chrome 2.4 GB (1.7 after GC). Tests: no new failures (22 files fail, as baseline). Not committed.
Left: imageCompare/nanoBanana inputs can keep a stale ref after a re-run (old bug); undo history holds data URLs;
old result files pile up in generations/; keep-format resize on a linked JPEG gives PNG; fold port order = node y.
