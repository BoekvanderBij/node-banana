// End-to-end test of the 3D camera node (fork-only), in its own headless Chrome.
//
//   node claude-canvas/tests/e2e_scene_camera.mjs <empty work folder>
//
// Needs Node Banana running on :3000 (the code under test), Google Chrome and Blender (BLENDER_PATH or the default
// /Applications/Blender.app). Free: no model runs, only local Blender on a small test scene (make_test_scene.py,
// rendered with test_pass.py in about a second a pass). Builds its own project in the work folder, opens it in a
// headless Chrome with its own profile (never one of the user's tabs) and prints PASS/FAIL per check. Exit code 1 if
// any check fails.
import { writeFileSync, mkdirSync, existsSync, readFileSync, utimesSync } from "node:fs";
import path from "node:path";
import { BLENDER, BL_DIR, OVERLAY, checker, run, sleep, startCanvas, workFolder, camMove } from "./e2e_lib.mjs";

const S = workFolder(process.argv[2], "usage: node e2e_scene_camera.mjs <empty work folder>");
const NAME = "nb-cam-e2e";
const P = path.join(S, NAME);
const BLEND = path.join(BL_DIR, "fixtures", "test-room.blend");
const PASS = path.join(BL_DIR, "test_pass.py");
const CAM = "sceneCamera-1";
const OUTSIDE = "sceneCamera-2";
const { check, failed, results } = checker();

// ---------- the test scene and project ----------
const made = run(BLENDER, ["-b", "--factory-startup", "--python", path.join(BL_DIR, "make_test_scene.py"), "--", BLEND]);
if (!existsSync(BLEND)) { console.error("Blender did not make the test scene:\n" + made.stdout.slice(-2000) + made.stderr.slice(-2000)); process.exit(2); }
const passes = [
  { id: "room", label: "Room (Y01)", script: PASS, args: ["out={out}", "mode=room"], enabled: true },
  { id: "product", label: "Product (Y03)", script: PASS, args: ["out={out}", "mode=product", "res=3840"], enabled: true },
  { id: "unit", label: "Unit (Y12)", script: PASS, args: ["out={out}", "mode=unit", "res=3840"], enabled: true },
];
const camData = (blendPath, title) => ({
  blendPath, productCollections: ["TEST_PRODUCT", "TEST_HOSE"], sceneRef: null, sceneInfo: null, camera: null, passes,
  previewImage: null, roomImage: null, productImage: null, unitImage: null, renderKey: null, renderLogRef: null,
  jobId: null, progress: 0, message: null, status: "idle", error: null, customTitle: title,
});
mkdirSync(path.join(P, "inputs"), { recursive: true });
mkdirSync(path.join(P, "generations"), { recursive: true });
writeFileSync(path.join(P, `${NAME}.json`), JSON.stringify({
  version: 1, id: "wf_cam_e2e", name: NAME, directoryPath: P, edgeStyle: "curved",
  nodes: [
    { id: CAM, type: "sceneCamera", position: { x: 0, y: 0 }, style: { width: 640, height: 620 }, data: camData(BLEND, "T01 · 3D camera · test room") },
    { id: OUTSIDE, type: "sceneCamera", position: { x: 760, y: 0 }, style: { width: 640, height: 620 }, data: camData("/private/tmp/nb-outside-the-roots.blend", "T02 · 3D camera · path outside the roots") },
  ],
  edges: [],
}, null, 1));

// ---------- the browser ----------
const L = await startCanvas(S);
const { cmd, evaluate, shot, ops, waitFor, media, saveLink, inNode, click, text, fields, setFields, store, pageField, pngInfo, mouse, key, rect } = L;
const node = (id = CAM) => L.node(id);
/** Render the node's camera in Blender with the test pass (everything visible) and measure the viewer against it. */
const overlay = async (name) => {
  const v = path.join(S, `${name}-viewer.png`), b = path.join(S, `${name}-blender.png`);
  await saveLink(await pageField(CAM, "previewImage"), v);
  const cam = node().camera;
  writeFileSync(path.join(S, `${name}-cam.json`), JSON.stringify({ camera: cam, name: "NB_cam" }));
  run(BLENDER, ["-b", BLEND, "--python-exit-code", "1", "--python", path.join(BL_DIR, "nb_camera.py"), "--python", PASS, "--", `out=${b}`, "mode=all"], { NB_CAMERA_JOB: path.join(S, `${name}-cam.json`) });
  const r = run("python3", ["-I", OVERLAY, v, b, path.join(S, `${name}-overlay.png`)]);
  try { return JSON.parse(r.stdout.trim().split("\n").pop()); } catch { return { error: r.stdout + r.stderr }; }
};
const overlayOk = (m) => !m.error && m.within_2px >= 0.9 && Math.abs(m.mean_dx_inliers) <= 0.5 && Math.abs(m.mean_dy_inliers) <= 0.5;
const openProject = () => L.openProject(P, [CAM]);
/** A run as a workflow makes it (not the Render button): it may skip Blender. Waits until the node is done. */
const workflowRun = async () => {
  await store(`await s.getState().regenerateNode(${JSON.stringify(CAM)}); return true;`);
  return waitFor(() => { const x = node(); return x?.status === "complete" || x?.status === "error" ? x : null; }, 90000);
};
await openProject();

try {
  // 1. load scene
  check("the node loads in the project", (await text(CAM))?.includes("Load scene"));
  await click(CAM, "Load scene");
  let d = await waitFor(() => { const x = node(); return x?.sceneRef && x?.camera ? x : null; }, 60000);
  check("Load scene: export written, camera from the scene", !!d && existsSync(path.join(P, "inputs", `${d.sceneRef}.glb`)) && d.camera?.name === "cam_test",
    d ? `${d.sceneRef}, ${d.sceneInfo?.productObjects?.length} product objects` : (node()?.error ?? "timed out"));
  check("Load scene: product objects found", (d?.sceneInfo?.productObjects?.length ?? 0) >= 3 && (d?.sceneInfo?.productBoxes?.length ?? 0) >= 3);
  const info = d?.sceneRef ? JSON.parse(readFileSync(path.join(P, "inputs", `${d.sceneRef}-info.json`), "utf8")) : { objects: [] };
  const inst = info.objects.map((o) => o.name).filter((n) => /^(vase_table|vase_shelf|set_shelf)-/.test(n)).sort();
  check("Load scene: collection instances exported, nested ones too", inst.length === 7 && inst.includes("set_shelf-vase") && inst.includes("set_shelf-book"), inst.join(" "));

  // 2. live viewer and capture with the scene camera (Blender -> viewer)
  await click(CAM, "Click to fly");
  const live = await waitFor(async () => (await inNode(CAM, "const c = root.querySelector('canvas'); return !!c && !root.innerText.includes('Loading the scene');")) || null, 20000);
  check("viewer goes live and draws the scene", !!live);
  await sleep(800);
  await click(CAM, "Capture view");
  d = await waitFor(() => { const x = node(); return x?.previewImage ? x : null; }, 10000);
  const shotUrl = await pageField(CAM, "previewImage");
  const prev = shotUrl?.startsWith("data:") ? await pngInfo(Buffer.from(shotUrl.split(",")[1], "base64")).catch(() => null) : null;
  check("Capture view: picture at render size", prev?.w === 1920 && prev?.h === 1080, JSON.stringify(prev));
  check("Capture view: no 'earlier camera' warning", !(await text(CAM)).includes("from an earlier camera"));
  await shot("cam-1-captured");
  let m = await overlay("ov-scene-camera");
  check("overlay, scene camera: viewer = Blender within 2 px, no drift", overlayOk(m), JSON.stringify(m));

  // 3. a view set in the number fields (viewer -> Blender): turned, tilted, rolled, other lens, both shifts
  await setFields(CAM, { 0: 2.2, 1: -0.6, 2: 1.5, 3: 14, 4: -9, 5: 3, 6: 24, 7: 0.08, 8: -0.12 });
  await sleep(600);
  check("a field change shows the 'earlier camera' warning", (await text(CAM)).includes("from an earlier camera"));
  await click(CAM, "Capture view");
  await sleep(1200);
  d = node();
  m = await overlay("ov-field-view");
  check("overlay, view from the fields: viewer = Blender within 2 px, no drift", overlayOk(m), JSON.stringify(m));
  const fv = await fields(CAM);
  check("fields hold the typed view", Math.abs(fv[3] - 14) < 0.01 && Math.abs(fv[6] - 24) < 0.01 && Math.abs(fv[8] + 0.12) < 0.001, fv.join(" "));

  // 4. render
  await click(CAM, "Render");
  d = await waitFor(() => { const x = node(); return x?.status === "complete" || x?.status === "error" ? x : null; }, 90000);
  check("Render: three passes done", d?.status === "complete" && !!d.roomImage && !!d.productImage && !!d.unitImage, d?.error ?? d?.status);
  const room = d?.roomImage && await media(d.roomImage), prod = d?.productImage && await media(d.productImage), unit = d?.unitImage && await media(d.unitImage);
  const ri = room && await pngInfo(room), pi = prod && await pngInfo(prod), ui = unit && await pngInfo(unit);
  check("Render: room 1920 x 1080, product and unit 3840 x 2160 with alpha",
    ri?.w === 1920 && ri?.h === 1080 && pi?.w === 3840 && pi?.h === 2160 && pi?.alpha && ui?.alpha, JSON.stringify({ ri, pi, ui }));
  check("Render: log written", !!d?.renderLogRef && existsSync(path.join(P, "generations", `${d.renderLogRef}.json`)));
  check("Render: no stale warning", !(await text(CAM)).includes("renders are from an earlier view"));
  if (room && prod) {
    // the node's 4K product pass against a 1920 product pass Blender renders itself from the node's camera: the same
    // silhouette, so every pass of a render uses one camera at any size
    writeFileSync(path.join(S, "r-product.png"), prod);
    writeFileSync(path.join(S, "r-cam.json"), JSON.stringify({ camera: node().camera, name: "NB_cam" }));
    run(BLENDER, ["-b", BLEND, "--python-exit-code", "1", "--python", path.join(BL_DIR, "nb_camera.py"), "--python", PASS, "--", `out=${path.join(S, "r-product-1920.png")}`, "mode=product"], { NB_CAMERA_JOB: path.join(S, "r-cam.json") });
    const r = run("python3", ["-I", "-c", `
import numpy as np, cv2, sys
S = sys.argv[1]
a = cv2.imread(S + "/r-product.png", cv2.IMREAD_UNCHANGED)[..., 3].astype(np.float32) / 255
a = cv2.resize(a, (1920, 1080), interpolation=cv2.INTER_AREA)
b = cv2.imread(S + "/r-product-1920.png", cv2.IMREAD_UNCHANGED)[..., 3].astype(np.float32) / 255
ys, xs = np.nonzero((a > 0.5) | (b > 0.5)); y0, y1, x0, x1 = max(0, ys.min() - 32), ys.max() + 32, max(0, xs.min() - 32), xs.max() + 32
A, B = a[y0:y1, x0:x1], b[y0:y1, x0:x1]
(dx, dy), _ = cv2.phaseCorrelate(B, A, cv2.createHanningWindow((A.shape[1], A.shape[0]), cv2.CV_32F))
print(round(float(((A > 0.5) & (B > 0.5)).sum() / max(1, ((A > 0.5) | (B > 0.5)).sum())), 3), round(float(np.hypot(dx, dy)), 3))`, S]);
    const [iou, off] = r.stdout.trim().split(" ").map(Number);
    check("product pass: 4K and Blender's own 1920 pass match (offset <= 0.25 px, overlap >= 0.97)", off <= 0.25 && iou >= 0.97, `offset ${off} px, overlap ${iou} ${r.stderr.slice(-300)}`);
  }

  // 5. warnings: a changed view marks the renders stale, the old view clears it; the product out of view
  await setFields(CAM, { 3: 19 });
  await sleep(500);
  check("a changed view marks the renders stale", (await text(CAM)).includes("renders are from an earlier view"));
  await setFields(CAM, { 3: 14 });
  await sleep(500);
  check("the rendered view again: not stale", !(await text(CAM)).includes("renders are from an earlier view"));
  await setFields(CAM, { 3: 194 });
  await sleep(500);
  check("product out of view: warning before Render", (await text(CAM)).includes("product is out of view"));
  await setFields(CAM, { 3: 14 });
  await sleep(500);
  check("product in view again: no warning", !(await text(CAM)).includes("product is out of view"));

  // 6. cancel: a slow pass, cancelled while it runs; the earlier outputs stay
  const keep = node();
  ops([{ op: "update_node", id: CAM, data: { passes: passes.map((p) => (p.id === "product" ? { ...p, args: [...p.args, "sleep=20"] } : p)) } }]);
  await sleep(400);
  await click(CAM, "Render");
  const running = await waitFor(async () => (await text(CAM)).includes("Rendering product") || null, 20000);
  await sleep(1500);
  const cancelled = running && await click(CAM, "Cancel");
  d = await waitFor(() => { const x = node(); return x?.status !== "loading" ? x : null; }, 15000);
  const left = run("pgrep", ["-f", "test-room.blend"]).stdout.trim();
  check("Cancel: the run stops, Blender quits", !!cancelled && d?.status !== "loading" && !left, `status ${d?.status}, message ${d?.message}, blender pids ${left || "none"}`);
  check("Cancel: earlier outputs kept", d?.productImage === keep.productImage && d?.roomImage === keep.roomImage);
  ops([{ op: "update_node", id: CAM, data: { passes } }]);
  await sleep(400);
  check("passes back as rendered: not stale", !(await text(CAM)).includes("renders are from an earlier view"));

  // 7. copy-paste and undo
  const pasted = await store(`const st = s.getState();
    s.setState({ nodes: st.nodes.map((n) => ({ ...n, selected: n.id === "${CAM}" })) });
    s.getState().copySelectedNodes(); s.getState().pasteNodes();
    const copy = s.getState().nodes.find((n) => n.type === "sceneCamera" && n.id !== "${CAM}" && n.id !== "${OUTSIDE}");
    return copy ? { id: copy.id, jobId: copy.data.jobId, status: copy.data.status, same: JSON.stringify(copy.data.camera) === JSON.stringify(st.nodes.find((n) => n.id === "${CAM}").data.camera) } : null;`);
  check("copy-paste: the copy has the camera and no Blender job", !!pasted && pasted.same && pasted.jobId === null, JSON.stringify(pasted));
  const undone = await store(`s.getState().undo(); await new Promise((r) => setTimeout(r, 300)); return !s.getState().nodes.some((n) => n.id === ${JSON.stringify(pasted?.id ?? "")});`);
  check("undo removes the pasted node", undone);

  // 8. frame cost in the expanded view (needs no visible window)
  await click(CAM, "Expand");
  await sleep(2500);
  const ms = await evaluate("typeof window.__nbSceneCameraBench === 'function' ? window.__nbSceneCameraBench(60) : null");
  check("expanded view: one frame under 20 ms (50 fps)", typeof ms === "number" && ms < 20, `${ms?.toFixed?.(2)} ms per frame (headless Chrome)`);
  await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Close')?.click()`);
  await sleep(2500);
  // the node's own viewer takes over again: Capture works after the large view closed
  await store(`s.getState().updateNodeData(${JSON.stringify(CAM)}, { previewImage: null });`);
  await click(CAM, "Capture view");
  const recaptured = await waitFor(async () => (await pageField(CAM, "previewImage")) || null, 8000);
  check("Capture works after the large view closed", !!recaptured && !/not ready/.test(await text(CAM)), `${recaptured?.length ?? 0} chars`);
  // leaving a number field without typing does not move the camera
  const camBefore = JSON.stringify(await pageField(CAM, "camera"));
  await inNode(CAM, `for (const inp of root.querySelectorAll('input[type=number]')) { inp.focus(); await new Promise((r) => setTimeout(r, 30)); inp.blur(); await new Promise((r) => setTimeout(r, 60)); } return true;`);
  await sleep(300);
  check("leaving untouched number fields keeps the camera", JSON.stringify(await pageField(CAM, "camera")) === camBefore);

  // 9. a .blend outside the allowed folders is refused
  ops([{ op: "fit", ids: [OUTSIDE] }]);
  await sleep(600);
  await click(OUTSIDE, "Load scene");
  const refused = await waitFor(async () => /outside the folders/.test(await text(OUTSIDE)) || null, 15000);
  check("a .blend outside the allowed folders is refused", !!refused);

  // 10. save: refs in the file, no links, no pictures
  ops([{ op: "save" }]);
  await sleep(1500);
  const file = readFileSync(path.join(P, `${NAME}.json`), "utf8");
  const saved = JSON.parse(file).nodes.find((n) => n.id === CAM).data;
  check("save: refs written, no links or pictures in the file",
    !file.includes("/api/media") && !file.includes("data:image") && !!saved.previewImageRef && !!saved.roomImageRef && !!saved.productImageRef && !!saved.unitImageRef,
    `${(file.length / 1024).toFixed(0)} KB`);

  // 11. reload: every output back
  await L.reload();
  await openProject();
  d = node();
  const back = await Promise.all(["previewImage", "roomImage", "productImage", "unitImage"].map(async (k) => !!d?.[k] && !!(await media(d[k]))));
  check("reload: all four outputs back", back.every(Boolean), back.join(" "));
  const t = await text(CAM);
  check("reload: renders current, view current", !t.includes("renders are from an earlier view") && !t.includes("from an earlier camera"));
  const outCam = ops([{ op: "output", id: CAM, handle: "text-camera" }]).results[0].result;
  check("output by handle: text-camera is the node's camera", !!outCam?.outputText && JSON.parse(outCam.outputText).lens === d.camera.lens);
  await shot("cam-2-reloaded");

  // 12. a workflow run skips Blender while the renders match their files, and renders again once the .blend changed
  const log0 = node().renderLogRef;
  d = await workflowRun();
  check("workflow run: skips Blender while nothing changed", d?.status === "complete" && d.renderLogRef === log0, `${log0} -> ${d?.renderLogRef}`);
  const later = new Date(Date.now() + 5000);
  utimesSync(BLEND, later, later);
  await evaluate("window.dispatchEvent(new Event('focus'))");
  const flagged = await waitFor(async () => (await text(CAM)).includes("Changed after these renders: test-room.blend") || null, 8000);
  check("a changed .blend is named on the node", !!flagged);
  d = await workflowRun();
  check("workflow run: renders again after the .blend changed", d?.status === "complete" && d.renderLogRef !== log0, `${log0} -> ${d?.renderLogRef}`);
  await sleep(800);
  check("the changed-files warning clears after the new render", !(await text(CAM)).includes("Changed after these renders"));

  // 13. a render still running when the page reloads is picked up again
  const keep13 = node();
  ops([{ op: "update_node", id: CAM, data: { passes: passes.map((p) => (p.id === "product" ? { ...p, args: [...p.args, "sleep=30"] } : p)) } }]);
  await sleep(400);
  await click(CAM, "Render");
  const running13 = await waitFor(async () => (await text(CAM)).includes("Rendering product") || null, 20000);
  ops([{ op: "save" }]);
  await sleep(1500);
  const savedJob = JSON.parse(readFileSync(path.join(P, `${NAME}.json`), "utf8")).nodes.find((n) => n.id === CAM).data.jobId;
  await L.reload();
  await openProject();
  const following = await waitFor(async () => /Rendering product|still rendering/.test(await text(CAM)) || null, 10000);
  check("reload during a render: the node follows the running job", !!running13 && !!savedJob && !!following, `job ${savedJob}`);
  d = await waitFor(() => { const x = node(); return x?.status === "complete" && !x.jobId ? x : null; }, 90000);
  check("reload during a render: its results arrive", !!d && d.productImage !== keep13.productImage && d.renderLogRef !== keep13.renderLogRef && !!(await media(d.productImage)), d?.error ?? d?.status);
  ops([{ op: "update_node", id: CAM, data: { passes } }]);
  await sleep(400);

  // 14. keys in the large view: W moves, Option+W moves slower, and letting go of W while Option is down stops it
  await click(CAM, "Expand");
  await sleep(2500);
  const cv = await rect(".fixed.inset-0 canvas");
  await mouse("mousePressed", cv.x, cv.y);
  await mouse("mouseReleased", cv.x, cv.y);
  const capBig = async () => {
    await evaluate(`[...document.querySelectorAll('.fixed.inset-0 button')].find((b) => b.textContent.includes('Capture view'))?.click()`);
    await sleep(300);
    return pageField(CAM, "camera");
  };
  const W = { windowsVirtualKeyCode: 87 }, ALT = { windowsVirtualKeyCode: 18 };
  const c0 = await capBig();
  await key("keyDown", "w", "KeyW", W); await sleep(500); await key("keyUp", "w", "KeyW", W);
  const c1 = await capBig();
  await key("keyDown", "w", "KeyW", W); await key("keyDown", "Alt", "AltLeft", { ...ALT, modifiers: 1 }); await sleep(500);
  await key("keyUp", "∑", "KeyW", { ...W, modifiers: 1 }); await key("keyUp", "Alt", "AltLeft", ALT);
  const c2 = await capBig();
  await sleep(700);
  const c3 = await capBig();
  const plain = c0 && c1 ? camMove(c0, c1) : 0, slow = c1 && c2 ? camMove(c1, c2) : 0, drift = c2 && c3 ? camMove(c2, c3) : 1;
  check("keys: W moves the camera", plain > 0.05, `${plain.toFixed(3)} m in 0.5 s`);
  check("keys: Option+W moves slower", slow > 0.005 && slow < plain * 0.6, `${slow.toFixed(3)} m in 0.5 s`);
  check("keys: letting go of W with Option down stops the camera", drift < 1e-4, `${drift.toFixed(5)} m after release`);
  await key("keyDown", "Escape", "Escape", { windowsVirtualKeyCode: 27 }); await key("keyUp", "Escape", "Escape", { windowsVirtualKeyCode: 27 });
  await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Close')?.click()`);
  await sleep(1500);

  // 15. a portrait camera: the capture, the viewer against Blender, and the renders in the camera's shape
  const land = node().camera;
  const portraitPasses = passes.map((p) => ({ ...p, args: p.args.map((a) => (a.startsWith("res=") ? "res=1080" : a)) }));
  ops([{ op: "update_node", id: CAM, data: { camera: { ...land, resolutionX: 1080, resolutionY: 1920 }, passes: portraitPasses } }]);
  await sleep(1500);
  await click(CAM, "Capture view");
  await sleep(1200);
  const pShot = await pageField(CAM, "previewImage");
  const pInfo = pShot?.startsWith("data:") ? await pngInfo(Buffer.from(pShot.split(",")[1], "base64")) : null;
  check("portrait: Capture view at 1080 x 1920", pInfo?.w === 1080 && pInfo?.h === 1920, JSON.stringify(pInfo));
  m = await overlay("ov-portrait");
  check("overlay, portrait camera: viewer = Blender within 2 px, no drift", overlayOk(m), JSON.stringify(m));
  const log15 = node().renderLogRef;
  await click(CAM, "Render");
  d = await waitFor(() => { const x = node(); return (x?.renderLogRef !== log15 && x?.status === "complete") || x?.status === "error" ? x : null; }, 90000);
  const pr = d?.roomImage ? await pngInfo(await media(d.roomImage)) : null, pp = d?.productImage ? await pngInfo(await media(d.productImage)) : null;
  check("portrait: renders come back in the camera's shape", pr?.w === 1080 && pr?.h === 1920 && pp?.w === 1080 && pp?.h === 1920, JSON.stringify({ pr, pp, error: d?.error }));

  // 16. Re-export: the new export replaces the old one in inputs/
  const oldRef = node().sceneRef;
  await click(CAM, "Re-export");
  d = await waitFor(() => { const x = node(); return x?.sceneRef && x.sceneRef !== oldRef ? x : null; }, 60000);
  check("Re-export: the new export is there and the old one is removed",
    !!d && existsSync(path.join(P, "inputs", `${d.sceneRef}.glb`)) && !existsSync(path.join(P, "inputs", `${oldRef}.glb`)) && !existsSync(path.join(P, "inputs", `${oldRef}-info.json`)),
    `${oldRef} -> ${d?.sceneRef}`);

  // 17. a loose connection dropped on the canvas offers the 3D Camera, and picking it wires the camera's Room output
  const added = ops([{ op: "add_node", type: "output", x: 0, y: 1000 }]).results[0].result?.id;
  ops([{ op: "fit", ids: [added] }]);
  await sleep(1200);
  const h = await rect(`.react-flow__node[data-id="${added}"] .react-flow__handle[data-handleid="image"]`);
  if (h) {
    await mouse("mousePressed", h.x, h.y);
    for (let i = 1; i <= 12; i++) { await mouse("mouseMoved", h.x - 25 * i, h.y + 4 * i, { buttons: 1 }); await sleep(25); }
    await mouse("mouseReleased", h.x - 300, h.y + 48);
    await sleep(800);
  }
  const offered = await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '3D Camera'); if (!b) return false; b.click(); return true; })()`);
  await sleep(1500);
  const edge = await store(`const st = s.getState(); const e = st.edges.find((e) => e.target === ${JSON.stringify(added)}); const src = e && st.nodes.find((n) => n.id === e.source); return e ? { sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, type: src?.type } : null;`);
  check("loose connection: the menu offers 3D Camera and wires its Room output", !!h && !!offered && edge?.type === "sceneCamera" && edge?.sourceHandle === "image-room", JSON.stringify({ handle: !!h, offered, edge }));
} catch (e) {
  check("the test ran to the end", false, e.stack?.split("\n").slice(0, 3).join(" | "));
}

console.log(`\n${results.length - failed()} passed, ${failed()} failed. Pictures and overlays: ${S}`);
L.quit(failed() ? 1 : 0);
