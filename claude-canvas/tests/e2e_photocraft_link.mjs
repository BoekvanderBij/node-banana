// End-to-end test of the PhotoCraft live link node (fork-only), in its own headless Chrome.
//
//   node claude-canvas/tests/e2e_photocraft_link.mjs <empty work folder>
//
// Needs Node Banana running on :3000 (the code under test), Google Chrome, and PhotoCraft's
// photocraft-cli. Builds its own test project in the work folder (Image -> PhotoCraft), opens it
// in a headless Chrome with its own profile (never one of the user's tabs), and checks:
// the first run makes the document and shows the input; a save in PhotoCraft (done headless, the
// way Cmd+S in the window writes the file) shows up in the node's output by itself; a new input
// goes into the bottom layer by itself and the edit stays; an input of another shape is refused
// and changes nothing; save + reopen keeps the output without images in the project file.
// Prints PASS/FAIL per check; exit code 1 if any check fails. Free: no model runs, no window.
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync, existsSync, readFileSync, statSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(new URL("../../package.json", import.meta.url));
const sharp = require("sharp");

const WORK = process.argv[2];
if (!WORK) { console.error("usage: node e2e_photocraft_link.mjs <empty work folder>"); process.exit(2); }
mkdirSync(WORK, { recursive: true });
const S = realpathSync(WORK);
const NAME = "nb-pcl-e2e";
const P = path.join(S, NAME);
const BASE = process.env.NB_URL || "http://localhost:3000";
const IS_WIN = process.platform === "win32";
const CHROME = process.env.CHROME || (IS_WIN ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" : "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
const CLI = process.env.NB_PHOTOCRAFT_CLI || (IS_WIN ? "photocraft-cli.exe" : "/Applications/PhotoCraft.app/Contents/MacOS/photocraft-cli");
const PY = IS_WIN ? "py" : "python3";
const NB = new URL("../nb.py", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const NODE = "photocraftLink-2";
const DOC = path.join(P, "photocraft", `${NODE}.pcraft`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => { results.push([name, ok]); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };

// ---------- the test project ----------
mkdirSync(path.join(P, "inputs"), { recursive: true });
const solid = async (file, w, h, rgb) => {
  const square = await sharp({ create: { width: w / 4, height: h / 4, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
  await sharp({ create: { width: w, height: h, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } })
    .composite([{ input: square, left: w / 4, top: h / 4 }]).png().toFile(file);
};
await solid(path.join(P, "inputs", "img-pcla.png"), 800, 600, [200, 40, 40]);
await solid(path.join(P, "inputs", "img-pclb.png"), 800, 600, [40, 40, 200]);
await solid(path.join(P, "inputs", "img-pclc.png"), 1000, 500, [160, 160, 40]);
writeFileSync(path.join(P, `${NAME}.json`), JSON.stringify({
  version: 1, id: "wf_pcl_e2e", name: NAME, directoryPath: P, edgeStyle: "curved",
  nodes: [
    { id: "imageInput-1", type: "imageInput", position: { x: 0, y: 0 }, style: { width: 320, height: 280 }, data: { image: null, filename: "a.png", dimensions: { width: 800, height: 600 }, customTitle: "A01 · Input", imageRef: "img-pcla" } },
    { id: NODE, type: "photocraftLink", position: { x: 420, y: 0 }, style: { width: 340, height: 420 }, data: { docPath: null, layerId: null, inputHash: null, inputSource: null, appliedInputHash: null, stamp: null, outputImage: null, outputSize: null, linkStatus: null, message: null, window: null, status: "idle", error: null, customTitle: "A02 · PhotoCraft" } },
  ],
  edges: [{ id: "e1", source: "imageInput-1", sourceHandle: "image", target: NODE, targetHandle: "image" }],
}, null, 1));

// ---------- the browser ----------
const nb = (...a) => spawnSync(PY, [NB, ...a], { encoding: "utf8" }).stdout;
const before = new Set(JSON.parse(nb("status")).tabs.map((t) => t.client));
mkdirSync(path.join(S, "cdp-profile"), { recursive: true });
const PORT = 9336;
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(S, "cdp-profile")}`, "--window-size=1600,1100", "about:blank"], { stdio: "ignore" });
const quit = (code) => { try { ws?.close(); } catch {} chrome.kill(); process.exit(code); };
let ws;
try {
  await sleep(2500);
  const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
} catch (e) {
  console.error("Could not start headless Chrome: " + e.message);
  quit(2);
}
let cid = 0;
const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
const cmd = (method, params = {}) => new Promise((r) => { const i = ++cid; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => (await cmd("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const shot = async (name) => { const r = await cmd("Page.captureScreenshot", { format: "png" }); writeFileSync(path.join(S, `${name}.png`), Buffer.from(r.result.data, "base64")); };
let me;
const ops = (batch) => { writeFileSync(path.join(S, "cdp-ops.json"), JSON.stringify(batch)); return JSON.parse(nb("--project", me, "ops", "-f", path.join(S, "cdp-ops.json"))); };
const node = (id = NODE) => { const r = ops([{ op: "get_node", id }]); return r.results[0].result?.data ?? r.results[0].result; };
const waitFor = async (fn, ms = 20000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = fn(); if (v) return v; await sleep(1000); } return fn(); };
/** [r, g, b] of the node's output at x, y (the full image from /api/media). */
const outPixel = async (link, x, y) => {
  const buf = Buffer.from(await (await fetch(BASE + link.replace(/^https?:\/\/[^/]+/, ""))).arrayBuffer());
  const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
};
const same = (a, b, tol = 2) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const mediaLink = (id) => `/api/media?${new URLSearchParams({ workflowPath: P, id })}`;

await cmd("Page.enable"); await cmd("Runtime.enable");
await cmd("Page.navigate", { url: BASE });
await sleep(5000);
await evaluate(`localStorage.setItem('node-banana-ftux-completed','true')`);
await cmd("Page.reload");
await sleep(7000);
me = JSON.parse(nb("status")).tabs.map((t) => t.client).filter((c) => !before.has(c)).pop();
if (!me) { console.error("The headless tab did not connect to the Claude Canvas relay."); quit(2); }
ops([{ op: "open_project", path: P }]);
await sleep(6000);
ops([{ op: "fit" }]);

// 1. the node type exists and the first run makes the document
let d = node();
check("the PhotoCraft node loads in the project", !!d && "docPath" in d, d ? `status ${d.status}` : "node missing");
ops([{ op: "run", ids: [NODE] }]);
d = await waitFor(() => { const x = node(); return x?.status === "complete" || x?.status === "error" ? x : null; }, 30000);
check("first run: document created", existsSync(DOC), DOC);
check("first run: output shows the input", !!d?.outputImage && same(await outPixel(d.outputImage, 50, 500), [200, 40, 40]), d?.error || d?.linkStatus);
await shot("pcl-1-first-run");

// 2. a save in PhotoCraft shows in the node by itself
const stampBefore = d?.stamp;
const edit = spawnSync(CLI, ["serve", "--automation-read-root", path.dirname(DOC), "--automation-write-root", path.dirname(DOC)], {
  input: [
    { id: 1, method: "doc.open", params: { path: DOC } },
    { id: 2, method: "engine.execute", params: { command: "layer.new.layer", params: { name: "Edit 1" } } },
    { id: 3, method: "engine.execute", params: { command: "select.rect", params: { x: 500, y: 350, width: 150, height: 150, antiAlias: false } } },
    { id: 4, method: "engine.execute", params: { command: "edit.fill", params: { contents: "color", color: "#ffd400" } } },
    { id: 5, method: "doc.save", params: {} },
  ].map((m) => JSON.stringify(m)).join("\n") + "\n",
  encoding: "utf8",
});
const editOk = edit.stdout.trim().split("\n").every((l) => JSON.parse(l).ok);
d = await waitFor(() => { const x = node(); return x?.stamp && x.stamp !== stampBefore ? x : null; }, 15000);
check("a save in PhotoCraft updates the output without a run", editOk && !!d && same(await outPixel(d.outputImage, 550, 400), [255, 212, 0]), editOk ? (d ? "" : "no update within 15 s") : edit.stdout + edit.stderr);
await shot("pcl-2-after-save");

// 3. a new input goes into the bottom layer by itself; the edit stays
ops([{ op: "update_node", id: "imageInput-1", data: { imageRef: "img-pclb", filename: "b.png", dimensions: { width: 800, height: 600 }, image: mediaLink("img-pclb") } }]);
d = await waitFor(() => { const x = node(); return x?.inputSource?.includes("img-pclb") && x.linkStatus === "ready" && x.appliedInputHash === x.inputHash ? x : null; }, 20000);
check("a new input is applied without a run", !!d, d ? "" : JSON.stringify(node()).slice(0, 300));
if (d) {
  check("new input shows; the edit on top stays", same(await outPixel(d.outputImage, 50, 500), [40, 40, 200]) && same(await outPixel(d.outputImage, 550, 400), [255, 212, 0]));
}
await shot("pcl-3-new-input");

// 4. an input of another shape is refused and changes nothing
const docStamp = statSync(DOC).mtimeMs;
const outBefore = node().outputImage;
ops([{ op: "update_node", id: "imageInput-1", data: { imageRef: "img-pclc", filename: "c.png", dimensions: { width: 1000, height: 500 }, image: mediaLink("img-pclc") } }]);
d = await waitFor(() => { const x = node(); return x?.linkStatus === "shape" ? x : null; }, 20000);
check("another shape is refused with a message", !!d && /different shape/.test(d.message ?? ""), d?.message ?? JSON.stringify(node()).slice(0, 300));
check("another shape leaves document and output alone", statSync(DOC).mtimeMs === docStamp && node().outputImage === outBefore);
await shot("pcl-4-shape");

// 5. back to a fitting input, then save and reopen
ops([{ op: "update_node", id: "imageInput-1", data: { imageRef: "img-pclb", filename: "b.png", dimensions: { width: 800, height: 600 }, image: mediaLink("img-pclb") } }]);
d = await waitFor(() => { const x = node(); return x?.inputSource?.includes("img-pclb") && x.linkStatus === "ready" ? x : null; }, 20000);
check("a fitting input clears the shape refusal", !!d, d ? "" : JSON.stringify(node()).slice(0, 300));
ops([{ op: "save" }]);
await sleep(2500);
const fileText = readFileSync(path.join(P, `${NAME}.json`), "utf8");
const saved = JSON.parse(fileText).nodes.find((n) => n.id === NODE)?.data ?? {};
check("project file keeps the output as a ref, no images inside", !!saved.outputImageRef && !fileText.includes("data:image") && !fileText.includes("/api/media"), `outputImageRef ${saved.outputImageRef}, ${fileText.length} bytes`);
ops([{ op: "open_project", path: P }]);
await sleep(7000);
d = await waitFor(() => { const x = node(); return x?.outputImage ? x : null; }, 15000);
check("after reopening: the output is back", !!d && same(await outPixel(d.outputImage, 50, 500), [40, 40, 200]));
await shot("pcl-5-reopened");

const fails = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - fails}/${results.length} passed  (screenshots in ${S})`);
quit(fails ? 1 : 0);
