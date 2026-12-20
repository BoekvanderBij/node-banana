# Testing the PhotoCraft live link node

Run these after any change to the node, its server code, the add-on's `/api/link` routes or a
PhotoCraft update. Steps 1 to 3 need no PhotoCraft window and cost nothing. Step 4 needs the user
at the PhotoCraft window.

Code under test:

| Part | Files |
|---|---|
| Server (headless PhotoCraft, the document, the output) | `src/lib/server/photocraftLink/` and `src/app/api/photocraft/route.ts` |
| Node (data, calls, component, executor) | `src/claude-canvas/photocraftLink/`, `src/components/nodes/PhotoCraftLinkNode.tsx`, `src/store/execution/photocraftLinkExecutor.ts` |
| Window routes | `~/Files/branch.studio/nano-banana-photocraft`: `server.mjs` (`/api/link/*`), `lib/photocraft.mjs` (`linkState`, `openForLink`) |

## 1. Automated tests (about 15 s)

```bash
cd ~/Files/dev/nodebanana && npx vitest run src/lib/server/photocraftLink src/claude-canvas/photocraftLink
```

Pass: every test passes; the window test shows as skipped (it needs step 2).
The server tests run the real `photocraft-cli` on throwaway projects in the system temp folder.
They check: the first input makes the document; a new input replaces the bottom layer while
the user's layer, the input layer's mask and the layer ids stay; a bigger input of the same shape
grows the document and the edit and mask follow; another shape is refused and the file is left
alone; a new input waits while the window has unsaved edits and goes in after the save; a save
that brought an older input back is corrected; a copied node gets its own document; a deleted
input layer is reported.

## 2. The add-on's window routes, without a window (about 10 s)

This starts a second add-on server on port 7897, pointed at a control port where nothing listens,
so it can never reach the user's PhotoCraft.

```bash
H=$(mktemp -d) && echo 0000000000000000000000000000000000000000000000000000000000000000 > $H/fake.token && (cd ~/Files/branch.studio/nano-banana-photocraft && NBPC_HOME=$H NBPC_DATA_DIR=$H NBPC_TOKEN_FILE=$H/fake.token NBPC_PORT=7999 NBPC_PANEL_PORT=7897 node server.mjs --no-open > $H/server.log 2>&1 &) && sleep 2 && cd ~/Files/dev/nodebanana && NB_PCL_ADDON_HOME=$H npx vitest run src/lib/server/photocraftLink/__tests__/window.test.ts; kill $(lsof -ti tcp:7897 -sTCP:LISTEN)
```

Pass: 3 tests pass (the state is "unknown" with the add-on's reason; open and reload report a
failure instead of crashing; no add-on means "not running").

## 3. End to end in Node Banana (about 1.5 min)

Needs Node Banana running on port 3000. The script opens its own headless Chrome with its own
profile and its own test project; it never touches the user's tabs or projects.

```bash
cd ~/Files/dev/nodebanana && node claude-canvas/tests/e2e_photocraft_link.mjs "$(mktemp -d)"
```

Pass: every line says PASS and the last line says `11/11 passed`. Screenshots are written to the
work folder. The checks: the node loads; the first run makes the document and shows the input;
a save in PhotoCraft (written headless, as Cmd+S writes it) updates the output without a run; a
new input goes in without a run and the edit stays; another shape is refused and changes nothing;
a fitting input clears that; the project file holds a ref and no image; after reopening the
output is back.

## 4. At the PhotoCraft window (the user, about 10 min)

Start PhotoCraft with the PhotoCraft + Nano Banana launcher. Use a test project, not a client one.

1. In Node Banana, add a PhotoCraft node, connect an image, press **Create document**.
   Pass: the output shows the image; the line under it says "In step with PhotoCraft".
2. Press **Open in PhotoCraft**. Pass: the document opens in PhotoCraft with one locked layer,
   "Input (Node Banana)"; the node says "Open in PhotoCraft, saved".
3. Paint on a new layer, do not save. Pass: the node says "unsaved edits"; the output is unchanged.
4. Save (Cmd+S). Pass: within about 3 seconds the node's output shows the paint.
5. With the document still open and saved, change the node's input (another image of the same
   size). Pass: the PhotoCraft tab reloads with the new bottom layer and the paint on top; the
   node's output shows both. (The reload clears PhotoCraft's undo history for that document.)
6. Paint again without saving, then change the input again. Pass: the node says "New input
   waiting for your save in PhotoCraft"; nothing changes in PhotoCraft. Save: the new input goes
   in, PhotoCraft reloads the document, the output updates.
7. Change the input to an image twice the size (same shape). Pass: the document grows, the paint
   scales with it.
8. Change the input to another shape. Pass: the node refuses with a message; "Start a new
   document from this input" makes a new document and keeps the old one beside it.

Report each step as pass or fail, with what the node and PhotoCraft showed on a failure.
