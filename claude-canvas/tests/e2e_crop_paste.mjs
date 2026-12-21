// End-to-end test of the Crop and Paste back nodes (fork-only, claude-canvas), in headless Chrome.
//
//   node claude-canvas/tests/e2e_crop_paste.mjs <image.jpg> <empty work folder>
//
// Needs Node Banana running (the code under test; NB_URL, default http://localhost:3000) and Chrome. Builds its own test
// project in the work folder (Image -> Crop -> Paste back, all three wires), then checks:
// default box, drawing / moving / corner-resizing with the mouse, every shape mode (exact model
// pixel ratio, snap to the nearest aspect), the NB 2.1 | NB 3 model switch, crop size, an exact round trip (unedited crop pasted
// back = the original, pixel for pixel), save + reopen (box kept, crop made again, no images in
// the project file). Prints PASS/FAIL per check; exit code 1 if any check fails. Free: no model runs.
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync, copyFileSync } from "node:fs";

const BASE = process.env.NB_URL || "http://localhost:3000";
const IMG = process.argv[2];
const S = process.argv[3];
if (!IMG || !S) { console.error("usage: node e2e_crop_paste.mjs <image> <empty work folder>"); process.exit(2); }
mkdirSync(`${S}/nb-croptest/inputs`, { recursive: true });
copyFileSync(IMG, `${S}/nb-croptest/inputs/img-room.jpg`);
spawnSync("py", ["-c", `from PIL import Image;im=Image.open(r'${IMG}');im.resize((im.width//2,im.height//2)).save(r'${S}/nb-croptest/inputs/img-half.jpg',quality=95)`]);
const BS = String.fromCharCode(92);
writeFileSync(`${S}/nb-croptest/nb-croptest.json`, JSON.stringify({
  version: 1, id: "wf_croptest", name: "nb-croptest", directoryPath: S.replaceAll("/", BS) + BS + "nb-croptest", edgeStyle: "curved",
  nodes: [
    { id: "imageInput-1", type: "imageInput", position: { x: 0, y: 0 }, style: { width: 300, height: 280 }, data: { image: null, filename: "room.jpg", dimensions: null, customTitle: "Room", imageRef: "img-room" } },
    { id: "cropBox-2", type: "cropBox", position: { x: 360, y: 0 }, style: { width: 560, height: 520 }, data: { sourceImage: null, sourceWidth: null, sourceHeight: null, box: null, mode: "free", aspect: null, cut: false, outputImage: null, boxText: null, status: "idle", error: null } },
    { id: "pasteBack-3", type: "pasteBack", position: { x: 1000, y: 0 }, style: { width: 380, height: 420 }, data: { feather: 30, align: true, outputImage: null, info: null, status: "idle", error: null } },
    { id: "imageInput-4", type: "imageInput", position: { x: 0, y: 600 }, style: { width: 300, height: 280 }, data: { image: null, filename: "half.jpg", dimensions: null, customTitle: "Half size", imageRef: "img-half" } },
    { id: "imageCompare-5", type: "imageCompare", position: { x: 1450, y: 0 }, style: { width: 400, height: 360 }, data: { imageA: null, imageB: null } },
  ],
  edges: [
    { id: "e1", source: "imageInput-1", sourceHandle: "image", target: "cropBox-2", targetHandle: "image" },
    { id: "e2", source: "cropBox-2", sourceHandle: "image-original", target: "pasteBack-3", targetHandle: "image-original" },
    { id: "e3", source: "cropBox-2", sourceHandle: "image", target: "pasteBack-3", targetHandle: "image-edit" },
    { id: "e4", source: "cropBox-2", sourceHandle: "text-box", target: "pasteBack-3", targetHandle: "text-box" },
    { id: "e5", source: "imageInput-1", sourceHandle: "image", target: "imageCompare-5", targetHandle: "image", data: { createdAt: 1 } },
    { id: "e6", source: "pasteBack-3", sourceHandle: "image", target: "imageCompare-5", targetHandle: "image", data: { createdAt: 2 } },
  ],
}, null, 1));
const NB = new URL("../nb.py", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => { results.push([name, ok]); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };
mkdirSync(`${S}/cdp-profile2`, { recursive: true });

const nb = (...a) => spawnSync("python", [NB, ...a], { encoding: "utf8" }).stdout;
const before = new Set(JSON.parse(nb("status")).tabs.map((t) => t.client));
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=9334", `--user-data-dir=${S}/cdp-profile2`, "--window-size=1600,1100", "about:blank"], { stdio: "ignore" });
await sleep(2500);
const page = (await (await fetch("http://127.0.0.1:9334/json")).json()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => (await cmd("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const shot = async (name) => { const r = await cmd("Page.captureScreenshot", { format: "png" }); writeFileSync(`${S}/${name}.png`, Buffer.from(r.result.data, "base64")); };
const mouse = (type, x, y, buttons = 0) => cmd("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
const drag = async (x0, y0, x1, y1, steps = 12) => {
  await mouse("mousePressed", x0, y0, 1);
  for (let i = 1; i <= steps; i++) await mouse("mouseMoved", x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1);
  await mouse("mouseReleased", x1, y1, 0);
  await sleep(700);
};
const rectOf = async (js) => JSON.parse(await evaluate(`(()=>{const e=${js};if(!e)return 'null';const r=e.getBoundingClientRect();return JSON.stringify({x:r.x,y:r.y,w:r.width,h:r.height})})()`));
const clickRect = async (r) => { await mouse("mousePressed", r.x + r.w / 2, r.y + r.h / 2, 1); await mouse("mouseReleased", r.x + r.w / 2, r.y + r.h / 2, 0); await sleep(600); };
const modeBtn = (label) => rectOf(`[...document.querySelectorAll('.react-flow__node-cropBox button')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`);
let me;
const ops = (batch) => { writeFileSync(`${S}/cdp-ops.json`, JSON.stringify(batch)); return JSON.parse(nb("--project", me, "ops", "-f", `${S}/cdp-ops.json`)); };
const cropData = () => {
  const r = ops([{ op: "get_node", id: "cropBox-2" }]);
  return r.results[0].result?.data ?? r.results[0].result;
};

await cmd("Page.enable"); await cmd("Runtime.enable");
await cmd("Page.navigate", { url: BASE });
await sleep(5000);
await evaluate(`localStorage.setItem('node-banana-ftux-completed','true')`);
await cmd("Page.reload");
await sleep(7000);
me = JSON.parse(nb("status")).tabs.map((t) => t.client).filter((c) => !before.has(c)).pop();
const b = String.fromCharCode(92);
ops([{ op: "open_project", path: S.replaceAll("/", b) + b + "nb-croptest" }]);
await sleep(6000);
ops([{ op: "fit" }]);
await sleep(1500);

const setBox = async (bx, mode = "free") => { ops([{ op: "update_node", id: "cropBox-2", data: { box: bx, mode } }]); await sleep(1200); };
// 1. default box + crop
let d = cropData();
check("crop node made a default box and a crop", !!(d?.box && d?.outputImage && d?.boxText), d?.box ? JSON.stringify(d.box) : "no box");
await shot("crop-1-default");

// 2. draw a new box with the mouse (free)
await setBox({ x0: 800, y0: 100, x1: 1200, y1: 300 });
const area = await rectOf(`document.querySelector('.react-flow__node-cropBox [data-crop-area]')`);
await drag(area.x + area.w * 0.05, area.y + area.h * 0.35, area.x + area.w * 0.92, area.y + area.h * 0.92);
d = cropData();
const W = d.sourceWidth, H = d.sourceHeight;
const fx = (d.box.x0 / W), fx1 = d.box.x1 / W, fy = d.box.y0 / H, fy1 = d.box.y1 / H;
check("drawing a new box follows the mouse", Math.abs(fx - 0.05) < 0.02 && Math.abs(fx1 - 0.92) < 0.02 && Math.abs(fy - 0.35) < 0.02 && Math.abs(fy1 - 0.92) < 0.02, `box ${JSON.stringify(d.box)} on ${W}x${H}`);

// 3. move it
await setBox({ x0: 300, y0: 500, x1: 1700, y1: 1200 });
d = cropData();
const before3 = d.box;
await drag(area.x + area.w * 0.5, area.y + area.h * 0.6, area.x + area.w * 0.45, area.y + area.h * 0.55);
d = cropData();
const dw = (d.box.x1 - d.box.x0) - (before3.x1 - before3.x0);
check("moving keeps the size and moves the box", dw === 0 && d.box.x0 < before3.x0 && d.box.y0 < before3.y0, `${JSON.stringify(before3)} -> ${JSON.stringify(d.box)}`);

// 4. corner resize (se corner)
const se = await rectOf(`document.querySelector('.react-flow__node-cropBox [data-corner="se"]')`);
const b4 = d.box;
await drag(se.x + se.w / 2, se.y + se.h / 2, se.x + se.w / 2 - area.w * 0.1, se.y + se.h / 2 - area.h * 0.05);
d = cropData();
check("dragging a corner resizes, opposite corner stays", d.box.x0 === b4.x0 && d.box.y0 === b4.y0 && d.box.x1 < b4.x1, `${JSON.stringify(b4)} -> ${JSON.stringify(d.box)}`);

// 5. modes
const ratioOf = (bx) => (bx.x1 - bx.x0) / (bx.y1 - bx.y0);
for (const [label, target] of [["21:9", 3168 / 1344], ["16:9", 2752 / 1536], ["1:1", 1]]) {
  await clickRect(await modeBtn(label));
  d = cropData();
  const r = ratioOf(d.box);
  const cropImgOk = d.outputImage && d.boxText && JSON.parse(d.boxText).aspect === label;
  check(`mode ${label}: box is the model's pixel ratio`, Math.abs(r - target) / target < 0.003 && cropImgOk, `ratio ${r.toFixed(4)} vs ${target.toFixed(4)}, box ${JSON.stringify(d.box)}`);
}
await clickRect(await modeBtn("21:9"));
// resize with a fixed ratio keeps the ratio
const se2 = await rectOf(`document.querySelector('.react-flow__node-cropBox [data-corner="se"]')`);
await drag(se2.x + se2.w / 2, se2.y + se2.h / 2, se2.x + se2.w / 2 - 60, se2.y + se2.h / 2 + 10);
d = cropData();
check("21:9: resizing a corner keeps 21:9", Math.abs(ratioOf(d.box) - 3168 / 1344) / (3168 / 1344) < 0.003, `ratio ${ratioOf(d.box).toFixed(4)}`);
// 5b. model switch: NB 3 refits the 21:9 box to NB3's pixels (grows, never shrinks); NB 2.1 back to 2.1's
{
  const b5 = cropData().box;
  await clickRect(await modeBtn("NB 3"));
  d = cropData();
  const bt = JSON.parse(d.boxText);
  check("NB 3: the 21:9 box takes Nano Banana 3's pixels and grows", d.model === "nb3" && Math.abs(ratioOf(d.box) - 6122 / 2624) / (6122 / 2624) < 0.003
    && d.box.x1 - d.box.x0 >= b5.x1 - b5.x0 && d.box.y1 - d.box.y0 >= b5.y1 - b5.y0 && bt.model === "nb3" && bt.modelPixels === "6122x2624",
    `ratio ${ratioOf(d.box).toFixed(4)} vs ${(6122 / 2624).toFixed(4)}, ${JSON.stringify(b5)} -> ${JSON.stringify(d.box)}, text ${d.boxText}`);
  await clickRect(await modeBtn("16:9"));
  d = cropData();
  check("NB 3: 16:9 is 2720x1530", Math.abs(ratioOf(d.box) - 2720 / 1530) / (2720 / 1530) < 0.003, `ratio ${ratioOf(d.box).toFixed(4)}`);
  await clickRect(await modeBtn("NB 2.1"));
  d = cropData();
  check("NB 2.1: back to 2.1's 16:9 (2752x1536)", d.model === "nb21" && Math.abs(ratioOf(d.box) - 2752 / 1536) / (2752 / 1536) < 0.003, `ratio ${ratioOf(d.box).toFixed(4)}`);
}
await clickRect(await modeBtn("Snap"));
await setBox({ x0: 1500, y0: 50, x1: 1900, y1: 200 }, "snap");
await drag(area.x + area.w * 0.1, area.y + area.h * 0.2, area.x + area.w * 0.6, area.y + area.h * 0.8);  // ~ 1000x800 -> 5:4
d = cropData();
const snapAspect = JSON.parse(d.boxText).aspect;
check("snap: jumps to the nearest Nano Banana aspect on release", ["5:4", "4:3"].includes(snapAspect), `aspect ${snapAspect}, ratio ${ratioOf(d.box).toFixed(3)}`);
await clickRect(await modeBtn("Free"));
await drag(area.x + area.w * 0.06, area.y + area.h * 0.37, area.x + area.w * 0.91, area.y + area.h * 0.93);
await shot("crop-2-free-box");

// 6. crop output has the box's exact size
const crop = JSON.parse(nb("--project", me, "output", "cropBox-2", "-o", `${S}/e2e-crop.png`));
d = cropData();
const sz = spawnSync("py", ["-c", `from PIL import Image;print(*Image.open(r'${S}/e2e-crop.png').size)`], { encoding: "utf8" }).stdout.trim().split(" ").map(Number);
check("the crop output is exactly the box", sz[0] === d.box.x1 - d.box.x0 && sz[1] === d.box.y1 - d.box.y0, `crop ${sz.join("x")}, box ${d.box.x1 - d.box.x0}x${d.box.y1 - d.box.y0}`);

// 7. round trip: paste the unedited crop back -> identical to the original
ops([{ op: "run", ids: ["pasteBack-3"] }]);
await sleep(20000);
nb("--project", me, "output", "pasteBack-3", "-o", `${S}/e2e-paste.png`);
const same = spawnSync("py", ["-c", `
import numpy as np
from PIL import Image
a=np.asarray(Image.open(r'${S}/nb-croptest/inputs/img-room.jpg').convert('RGB')).astype(int)
b=np.asarray(Image.open(r'${S}/e2e-paste.png').convert('RGB')).astype(int)
print(a.shape==b.shape, int(np.abs(a-b).max()) if a.shape==b.shape else -1)`], { encoding: "utf8" }).stdout.trim();
check("round trip: unedited crop pasted back = the original, pixel for pixel", same === "True 0", same);
await shot("crop-3-pasted");

// 7b. Paste back follows by itself: change the box, press nothing
await setBox({ x0: 500, y0: 300, x1: 1300, y1: 900 });
let auto = "";
for (let i = 0; i < 20 && !auto.includes("500,300-1300,900"); i++) {
  await sleep(1500);
  const r = ops([{ op: "get_node", id: "pasteBack-3" }]);
  auto = String((r.results[0].result?.data ?? r.results[0].result)?.info ?? "");
}
check("Paste back runs by itself when its inputs change", auto.includes("500,300-1300,900"), auto.slice(0, 90));

// 7c. Compare node shows Paste back's output
const cmpImgs = await evaluate(`document.querySelectorAll('.react-flow__node-imageCompare img').length`);
check("a Compare node shows Paste back's output", cmpImgs >= 2, `${cmpImgs} images in the Compare node`);

// 7d. disconnect and reconnect the image: the box stays
const keep = cropData().box;
ops([{ op: "disconnect", from: "imageInput-1", to: "cropBox-2" }]);
await sleep(2000);
ops([{ op: "connect", from: "imageInput-1", to: "cropBox-2", fromHandle: "image", toHandle: "image" }]);
await sleep(3000);
d = cropData();
check("reconnecting the image keeps the box", JSON.stringify(d.box) === JSON.stringify(keep) && !!d.outputImage, `${JSON.stringify(keep)} -> ${JSON.stringify(d.box)}`);

// 7e. an image of another size: the box scales along
ops([{ op: "disconnect", from: "imageInput-1", to: "cropBox-2" }, { op: "connect", from: "imageInput-4", to: "cropBox-2", fromHandle: "image", toHandle: "image" }]);
await sleep(3500);
d = cropData();
const sc = (v) => Math.round(v / 2);
check("a half-size image keeps the same framing (box scaled)", Math.abs(d.box.x0 - sc(keep.x0)) <= 1 && Math.abs(d.box.y1 - sc(keep.y1)) <= 1, `${JSON.stringify(keep)} -> ${JSON.stringify(d.box)}`);
ops([{ op: "disconnect", from: "imageInput-4", to: "cropBox-2" }, { op: "connect", from: "imageInput-1", to: "cropBox-2", fromHandle: "image", toHandle: "image" }]);
await sleep(3500);
d = cropData();
check("back to the full image: back to the original box", Math.abs(d.box.x0 - keep.x0) <= 2 && Math.abs(d.box.y1 - keep.y1) <= 2, `${JSON.stringify(d.box)}`);

// 7e2. image nodes take the image's shape: the image box matches the image (no blank band)
await sleep(2000);
const fitJs = (nid) => `(()=>{const el=document.querySelector('.react-flow__node[data-id="${nid}"]');const im=el&&el.querySelector('img');if(!im)return 'null';const b=im.parentElement;return JSON.stringify({nodeW:el.offsetWidth,boxW:b.offsetWidth,boxH:b.offsetHeight,want:Math.round(b.offsetWidth*im.naturalHeight/im.naturalWidth)})})()`;
for (const nid of ["imageInput-1", "imageInput-4", "pasteBack-3"]) {
  const f = JSON.parse(await evaluate(fitJs(nid)));
  check(`${nid} is shaped like its image`, f && Math.abs(f.boxH - f.want) <= 3, JSON.stringify(f));
}

// 7f. every image shows its own pixel size, the crop its box size
const badges = await evaluate(`JSON.stringify(Object.fromEntries(['imageInput','cropBox','pasteBack'].map(t=>[t,[...document.querySelectorAll('.react-flow__node-'+t+' span')].map(e=>e.textContent.trim()).filter(x=>/^\\d+ × \\d+$/.test(x))])))`);
const bj = JSON.parse(badges || "{}");
d = cropData();
const want = `${d.sourceWidth} × ${d.sourceHeight}`, boxWant = `${Math.abs(d.box.x1 - d.box.x0)} × ${Math.abs(d.box.y1 - d.box.y0)}`;
check("size badges: image, crop source, crop box, paste back", bj.imageInput?.includes(want) && bj.cropBox?.includes(want) && bj.cropBox?.includes(boxWant) && bj.pasteBack?.includes(want), badges);
await shot("crop-7f-badges");

// 7g. two single-node runs at the same time (the second used to be refused while one ran)
const both = ops([{ op: "run", ids: ["pasteBack-3"] }, { op: "run", ids: ["cropBox-2"] }, { op: "state" }]);
const errs = both.results.map((r) => r.error).filter(Boolean);
const runningNow = both.results[2].result?.runningNodes ?? [];
check("a second node starts while another runs", errs.length === 0 && runningNow.includes("pasteBack-3") && runningNow.includes("cropBox-2"), errs.join("; ") || `running ${JSON.stringify(runningNow)}`);
let idle = false;
for (let i = 0; i < 20 && !idle; i++) { await sleep(1000); idle = ops([{ op: "state" }]).results[0].result?.running === false; }
const pbd = ops([{ op: "get_node", id: "pasteBack-3" }]).results[0].result;
const pbData = pbd?.data ?? pbd;
check("both runs finish and the canvas is idle again", idle && pbData?.status !== "error" && !!pbData?.outputImage, `idle ${idle}, paste ${pbData?.status} ${pbData?.error ?? ""}`);

// 7h. Alt-drag copies a node with its inputs; the original stays, outputs stay with it
{
  const before = ops([{ op: "state" }]).results[0].result;
  const r = await rectOf(`document.querySelector('.react-flow__node[data-id="pasteBack-3"]')`);
  const x0 = r.x + r.w * 0.5, y0 = r.y + r.h * 0.25, dy = 520;
  const m = (type, x, y, buttons) => cmd("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1, modifiers: 1 });
  await m("mousePressed", x0, y0, 1);
  for (let i = 1; i <= 14; i++) await m("mouseMoved", x0, y0 + (dy * i) / 14, 1);
  await m("mouseReleased", x0, y0 + dy, 0);
  await sleep(1500);
  const after = ops([{ op: "state" }]).results[0].result;
  const fresh = after.nodes.filter((n) => !before.nodes.some((b) => b.id === n.id));
  const copy = fresh.find((n) => n.type === "pasteBack");
  const orig = after.nodes.find((n) => n.id === "pasteBack-3"), orig0 = before.nodes.find((n) => n.id === "pasteBack-3");
  const ins = (id) => after.edges.filter((e) => e.to === id).map((e) => `${e.from}:${e.toHandle}`).sort().join(",");
  const outs = (id) => after.edges.filter((e) => e.from === id).length;
  check("Alt-drag: a copy lands, the original stays put", !!copy && fresh.length === 1 && Math.abs(orig.x - orig0.x) < 1 && Math.abs(orig.y - orig0.y) < 1 && copy.y > orig.y + 200,
    `copy ${copy ? copy.id + " at " + copy.x + "," + copy.y : "none"}, original ${orig0.x},${orig0.y} -> ${orig.x},${orig.y}`);
  check("Alt-drag: the copy has the same inputs, no outputs", !!copy && ins(copy.id) === ins("pasteBack-3") && outs(copy.id) === 0 && outs("pasteBack-3") === before.edges.filter((e) => e.from === "pasteBack-3").length,
    copy ? `in ${ins(copy.id)} vs ${ins("pasteBack-3")}, out ${outs(copy.id)}` : "");
  if (copy) ops([{ op: "remove_node", id: copy.id }]);
  await sleep(800);
}

// 8. save, reopen: box kept, crop made again, derived images not in the file
const boxBefore = JSON.stringify(cropData().box);
ops([{ op: "save" }]);
await sleep(2500);
const fileText = spawnSync("py", ["-c", `import os;print(os.path.getsize(r'${S}/nb-croptest/nb-croptest.json'))`], { encoding: "utf8" }).stdout.trim();
ops([{ op: "open_project", path: S.replaceAll("/", b) + b + "nb-croptest" }]);
await sleep(7000);
d = cropData();
check("after reopening: same box, crop made again", JSON.stringify(d.box) === boxBefore && !!d.outputImage, `box ${JSON.stringify(d.box)}, crop ${d.outputImage ? "yes" : "no"}`);
let pb = "";
for (let i = 0; i < 15 && !pb; i++) { await sleep(2000); const r = ops([{ op: "get_node", id: "pasteBack-3" }]); pb = (r.results[0].result?.data ?? r.results[0].result)?.outputImage ? "yes" : ""; }
check("after reopening: Paste back rebuilt by itself", pb === "yes", pb || "no result");
check("project file stays small (no images inside)", Number(fileText) < 50000, `${fileText} bytes`);

const fails = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - fails}/${results.length} passed`);
ws.close(); chrome.kill(); process.exit(fails ? 1 : 0);
