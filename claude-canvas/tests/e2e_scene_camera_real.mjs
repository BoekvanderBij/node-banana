// The 3D camera node on a real client scene (fork-only), landscape and portrait, in its own headless Chrome.
//
//   node claude-canvas/tests/e2e_scene_camera_real.mjs <empty work folder> <scene.blend> [--scripts <dir>] [--product A,B]
//
// Never give a project's own .blend: the script copies it first (copy_scene.py) into claude-canvas/blender/fixtures,
// where Blender may run it, and works on the copy. Free: local Blender only. Checks, with the scene's active camera:
// the export; the viewer against Blender's flat render in landscape and with the camera turned portrait; a portrait
// render through the node; and, with --scripts (a project's scripts folder, e.g. Blizzard's), that the project's room
// and product passes either come back in the camera's shape or fail with the node's frame-shape message.
import { writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { BLENDER, BL_DIR, OVERLAY, checker, run, startCanvas, workFolder, sleep } from "./e2e_lib.mjs";

const S = workFolder(process.argv[2], "usage: node e2e_scene_camera_real.mjs <empty work folder> <scene.blend> [--scripts <dir>] [--product A,B]");
const SRC = process.argv[3];
const opt = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const SCRIPTS = opt("--scripts");
const PRODUCT = (opt("--product") ?? "BLIZZARD,HOSE_AND_WINDOW_KIT").split(",");
if (!SRC || !existsSync(SRC)) { console.error("Give the scene's .blend."); process.exit(2); }
const COPY = path.join(BL_DIR, "fixtures", `real-${path.basename(SRC, ".blend")}-copy.blend`);
const PASS = path.join(BL_DIR, "test_pass.py");
const NAME = "nb-cam-real";
const P = path.join(S, NAME);
const CAM = "sceneCamera-1";
const { check, failed, results } = checker();

const copied = run(BLENDER, ["-b", SRC, "--python", path.join(BL_DIR, "copy_scene.py"), "--", COPY]);
const copyLine = copied.stdout.split("\n").find((l) => l.startsWith("NB_COPY"));
if (!copyLine || !existsSync(COPY)) { console.error("The copy failed:\n" + copied.stdout.slice(-1500) + copied.stderr.slice(-1500)); process.exit(2); }
console.log(copyLine);

const testPasses = [{ id: "room", label: "Room (Y01)", script: PASS, args: ["out={out}", "mode=all"], enabled: true }];
mkdirSync(path.join(P, "inputs"), { recursive: true });
mkdirSync(path.join(P, "generations"), { recursive: true });
writeFileSync(path.join(P, `${NAME}.json`), JSON.stringify({
  version: 1, id: "wf_cam_real", name: NAME, directoryPath: P, edgeStyle: "curved",
  nodes: [{ id: CAM, type: "sceneCamera", position: { x: 0, y: 0 }, style: { width: 640, height: 640 }, data: {
    blendPath: COPY, productCollections: PRODUCT, sceneRef: null, sceneInfo: null, camera: null, passes: testPasses,
    previewImage: null, roomImage: null, productImage: null, unitImage: null, renderKey: null, renderLogRef: null,
    jobId: null, progress: 0, message: null, status: "idle", error: null, customTitle: "R01 · 3D camera · real scene copy",
  } }],
  edges: [],
}, null, 1));

const L = await startCanvas(S, 9339);
const { ops, waitFor, media, saveLink, click, text, pageField, pngInfo } = L;
const node = () => L.node(CAM);
const overlay = async (name) => {
  const v = path.join(S, `${name}-viewer.png`), b = path.join(S, `${name}-blender.png`);
  await saveLink(await pageField(CAM, "previewImage"), v);
  writeFileSync(path.join(S, `${name}-cam.json`), JSON.stringify({ camera: node().camera, name: "NB_cam" }));
  // the scene as it renders; the product's box is left out (the viewer shows a simplified product, only for framing)
  const bl = run(BLENDER, ["-b", COPY, "--python-exit-code", "1", "--python", path.join(BL_DIR, "nb_camera.py"), "--python", PASS, "--", `out=${b}`, "mode=render", `bbox=${PRODUCT.join(",")}`], { NB_CAMERA_JOB: path.join(S, `${name}-cam.json`) });
  const box = bl.stdout.split("\n").find((l) => l.startsWith("NB_BBOX"))?.split(" ")[1];
  const r = run("python3", ["-I", OVERLAY, v, b, path.join(S, `${name}-overlay.png`), ...(box ? ["--exclude", box] : [])]);
  try { return JSON.parse(r.stdout.trim().split("\n").pop()); } catch { return { error: r.stdout + r.stderr }; }
};
const overlayOk = (m) => !m.error && m.within_2px >= 0.9 && Math.abs(m.mean_dx_inliers) <= 0.5 && Math.abs(m.mean_dy_inliers) <= 0.5;
const capture = async (w, h) => {
  await click(CAM, "Capture view");
  await sleep(1500);
  const u = await pageField(CAM, "previewImage");
  const i = u?.startsWith("data:") ? await pngInfo(Buffer.from(u.split(",")[1], "base64")) : null;
  return i?.w === w && i?.h === h;
};
/** Renders with these passes through the node's Render button; returns the node when it is done or failed. */
const render = async (passes) => {
  ops([{ op: "update_node", id: CAM, data: { passes, error: null } }]);
  await sleep(500);
  const log = node().renderLogRef;
  await click(CAM, "Render");
  await waitFor(() => node()?.status === "loading" || null, 10000);
  return waitFor(() => { const x = node(); return (x?.status === "complete" && x.renderLogRef !== log) || x?.status === "error" ? x : null; }, 900000);
};

await L.openProject(P, [CAM]);
try {
  await click(CAM, "Load scene");
  let d = await waitFor(() => { const x = node(); return x?.sceneRef && x?.camera ? x : x?.error ? x : null; }, 300000);
  check("Load scene: the copy exports", !!d?.sceneRef, d?.error ?? `${d?.sceneInfo?.cameras?.length} cameras, ${d?.sceneInfo?.productObjects?.length} product objects, camera ${d?.camera?.name}`);
  await click(CAM, "Click to fly");
  await waitFor(async () => (await L.inNode(CAM, "return !!root.querySelector('canvas') && !root.innerText.includes('Loading the scene');")) || null, 60000);
  await sleep(3000);
  const land = node().camera;
  check("landscape: Capture view at the camera's size", await capture(land.resolutionX, land.resolutionY), `${land.resolutionX} x ${land.resolutionY}`);
  let m = await overlay("real-landscape");
  check("landscape: viewer = Blender within 2 px, no drift", overlayOk(m), JSON.stringify(m));

  ops([{ op: "update_node", id: CAM, data: { camera: { ...land, resolutionX: 1080, resolutionY: 1920 } } }]);
  await sleep(2500);
  check("portrait: Capture view at 1080 x 1920", await capture(1080, 1920));
  m = await overlay("real-portrait");
  check("portrait: viewer = Blender within 2 px, no drift", overlayOk(m), JSON.stringify(m));
  d = await render(testPasses);
  const pr = d?.roomImage && d.status === "complete" ? await pngInfo(await media(d.roomImage)) : null;
  check("portrait: the node renders the real scene at 1080 x 1920", pr?.w === 1080 && pr?.h === 1920, JSON.stringify({ pr, error: d?.error }));

  if (SCRIPTS) {
    for (const [id, script, args] of [
      ["room", "flat_noproduct.py", ["{out}"]],
      ["product", "product_pass_mip_v4.py", ["out={out}", "res=1920", "border=auto", "cam=NB_cam"]],
    ]) {
      d = await render([{ id, label: id, script: path.join(SCRIPTS, script), args, enabled: true }]);
      const out = d?.status === "complete" ? await pngInfo(await media(d[id === "room" ? "roomImage" : "productImage"])) : null;
      const portrait = out && out.w * 1920 === out.h * 1080;
      const named = d?.status === "error" && /came back \d+ x \d+, but the camera is 1080 x 1920/.test(d.error ?? "");
      check(`portrait with the project's ${script}: the camera's shape, or the node's frame-shape message`, portrait || named,
        portrait ? `${out.w} x ${out.h}` : (d?.error ?? d?.status));
    }
  }
} catch (e) {
  check("the test ran to the end", false, e.stack?.split("\n").slice(0, 3).join(" | "));
}
rmSync(COPY, { force: true });
console.log(`\n${results.length - failed()} passed, ${failed()} failed. Pictures and overlays: ${S}`);
L.quit(failed() ? 1 : 0);
