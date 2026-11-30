# Claude Canvas — Node Banana as Claude's working surface

Boek, 26 Nov 2026: "Node Banana becomes your canvas." Boek talks, Claude builds the graph in the
open Node Banana tab while Boek watches, and image experiments stop being hidden script chains.

This file is the plan and the map. `README.md` next to it is the operating manual (protocol,
commands, how to extend). The `node-banana` skill (`~/.claude/skills/node-banana/`) points here.

## Goals

1. **Live.** Every change Claude makes shows up on the open canvas within a second. No reload.
2. **Cheap per edit.** One terminal command can add, wire and configure many nodes at once.
3. **Safe.** Edits go through the store's own actions, so undo, autosave and the project file
   keep working. Nothing that costs money runs without Boek's yes.
4. **Extensible.** A new capability is one small file: a new op, or a new script.
5. **Merge-friendly.** All of it lives in its own folders. Upstream files are touched in as few
   places as possible (listed below), so `git merge <tag>` stays easy.

## Architecture

```
 Claude (terminal)                 Node Banana server (:3000)              Boek's open tab
 ─────────────────                 ──────────────────────────              ───────────────
 python claude-canvas/nb.py  ──►  POST /api/claude-canvas/ops   ──SSE──►  <ClaudeCanvasBridge/>
   (batch of ops, JSON)            queues the batch, waits                  applies each op via
                                   for the tab's answer          ◄──POST── useWorkflowStore actions
                             ◄──   returns per-op results         /result   and posts the results
```

- **One tab per project.** Every open tab connects and reports its project; each batch names
  its project (`nb.py --project`) and goes to that tab only, so several conversations can work
  in parallel (27 Nov 2026; before that the last-connected tab took everything). The badge on
  the canvas says "Claude connected · <project>".
- **Synchronous for Claude.** `nb.py` sends a batch and gets the results back in the same call
  (timeout 30 s). No polling, no second command.
- **State lives in the tab,** not on the server. The server only relays. Reading the canvas is an
  op too (`state`), answered by the tab, so Claude always sees what Boek sees.
- **The server keeps its relay in `globalThis`,** because Next.js may load each route module
  separately in dev.

## Where things live

| What | Path | Upstream file? |
|---|---|---|
| This plan + manual | `claude-canvas/PLAN.md`, `claude-canvas/README.md` | no (new folder) |
| Claude's CLI | `claude-canvas/nb.py` (Python, standard library only) | no |
| Script-node scripts | `claude-canvas/scripts/*.py` | no |
| Server relay routes | `src/app/api/claude-canvas/{stream,ops,result,script}/route.ts` | no |
| Relay state | `src/claude-canvas/relay.ts` | no |
| Browser bridge + badge | `src/claude-canvas/ClaudeCanvasBridge.tsx` | no |
| Op handlers | `src/claude-canvas/ops.ts` (one entry per op) | no |
| Script node | `src/components/nodes/ScriptNode.tsx`, `src/store/execution/scriptExecutor.ts` | new files |
| Mount point | `src/app/page.tsx` (one line) | **yes, 1 line** |
| Script node registration | types, defaults, canvas `nodeTypes`, executor switch, connected inputs, drop menu | **yes, small additive edits** |
| Skill | `~/.claude/skills/node-banana/SKILL.md` + `canvas.md` | outside the repo |
| Second-brain pointer | `D:\Files\second-brain\tools\node-banana.md` | outside the repo |

The fork (`origin` = `BoekvanderBij/node-banana`) carries all of this. It is never offered
upstream: it is Boek-specific tooling.

## Phase 1 — the live connection

1. `relay.ts`: one active client id, a queue of pending batches (id → resolver), an SSE
   writer per client. Heartbeat every 15 s so the connection stays open.
2. Routes:
   - `GET /api/claude-canvas/stream?client=<id>` — SSE. Registers the tab as active, sends
     `hello`, then `ops` events; tells the previous tab `superseded`.
   - `POST /api/claude-canvas/ops` — body `{ops:[...]}`. Rejects with 409 when no tab is
     connected. Otherwise pushes the batch and waits for the result.
   - `POST /api/claude-canvas/result` — body `{batchId, results}` from the tab.
   - `GET /api/claude-canvas/ops` — status: is a tab connected, which project is open.
3. `ClaudeCanvasBridge.tsx`: opens the EventSource, applies ops in order with the store's
   actions, collects per-op results, posts them back, renders the badge. Reconnects by itself.
4. Ops (first set):

   | op | does |
   |---|---|
   | `state` | nodes (id, type, label, position, key data, status, error, has output), edges, groups, project name/path, running flag |
   | `add_node` | `{type, x, y, data, ref}` — `ref` lets later ops in the same batch say `"$ref"` |
   | `update_node` | merge into a node's data |
   | `set_model` | pick a provider model on a generate node; fills name, capabilities and schema defaults, then your params |
   | `connect` / `disconnect` | wire by node id and handle (`image`, `text`, ...) |
   | `remove_node`, `move_node`, `group` | layout and cleanup |
   | `select` / `fit` | point Boek's eye at what changed |
   | `run` | run nodes (side by side, as "run selected"). Only with `--yes` from the CLI |
   | `stop` | stop the current run |
   | `output` | a node's current output image (data URL / URL); the CLI saves it to a file |
   | `save` | save the project file now |

5. `nb.py`: `status`, `state`, `ops <json|file>`, `add`, `model`, `connect`, `run --yes`,
   `output <id> -o file`, `save`. Plain JSON in, plain JSON out.

## Phase 2 — the way of working (behaviour, written into the skill)

- Boek describes; Claude builds. Each experiment gets a labelled group.
- Claude reads `state` before changing anything Boek may have touched.
- Claude never runs a paid node without Boek's yes for that run. `run` refuses without `--yes`.
- Claude judges results by saving outputs with `output` and looking at them.
- Prompts follow the same rules as on the Restage platform (`brain/prompt-rules.md`).

## Phase 3 — own nodes, starting with one general Script node

- **Script node**: inputs `image` (many) and `text`; output `image` (and text). A dropdown lists
  the scripts found in `claude-canvas/scripts/`. Each script declares itself in a header:

  ```python
  # nb-script: {"title": "Side by side", "params": [{"name": "columns", "default": "4"}]}
  ```

- **Protocol**: the route `POST /api/claude-canvas/script` writes the input images to a fresh
  temp folder, runs `py -I <script> <job.json>`; the script writes PNGs and prints
  `{"images": [...], "text": "..."}`. The route returns the images as data URLs. Scripts run
  with `-I` from their own folder and never see the repo as working directory.
- **First scripts**: `contact_sheet` (side-by-side comparison with labels), `red_dot` (mark a
  spot for a local edit), `crop` / `paste_back` (the tight-mask method), `diff` (pink where
  anything changed).
- A tool that needs its own UI later gets a real node type (upstream's 11-step list in
  `CLAUDE.md`).

## How to add a feature later (the extension outline)

- **New op** → add one entry to `src/claude-canvas/ops.ts` (`name: async (args, store) => result`),
  then a subcommand or just use `nb.py ops`. Document it in the README table.
- **New script** → drop `claude-canvas/scripts/<name>.py` with an `nb-script` header. It shows
  up in every Script node's dropdown after a page reload. No TypeScript.
- **New node type** → only when a script cannot do it (needs live UI, streaming, its own
  handles). Follow upstream's checklist.
- **New model** → the Kie SOP in upstream `CLAUDE.md` (five files).

## Risks and how they are handled

| Risk | Handling |
|---|---|
| Two tabs fight over the project | one active tab; the other shows it is inactive and applies nothing |
| Claude edits while a run is going | ops that change a running node are refused with a message |
| Autosave and Claude's edits | edits go through store actions, so autosave simply saves them |
| A merge from upstream breaks the mount or node registration | the touched upstream lines are listed above; re-apply after a merge, then run `nb.py status` |
| Cost | `run` needs `--yes`; the skill says it needs Boek's yes |
| Scripts are code | they live in the repo, run with `-I`, in a temp folder, with a 120 s timeout |

## Verification

- Phase 1: with a tab open, `nb.py status` → connected; a batch that adds a prompt node, a
  generate node with a Kie model and two connections appears on the canvas without reload;
  `state` reads it back; undo removes it; the project file has it after `save`.
- Phase 3: a Script node running `contact_sheet` on two image inputs produces one image, without
  any paid call.
