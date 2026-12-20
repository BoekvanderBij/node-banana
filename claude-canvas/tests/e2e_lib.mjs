// Shared helpers for the 3D camera node's browser tests (fork-only): a headless Chrome with its own profile (never one
// of the user's tabs), connected to the Claude Canvas relay as its own tab, and helpers to read and drive nodes.
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(new URL("../../package.json", import.meta.url));
export const sharp = require("sharp");

export const BASE = process.env.NB_URL || "http://localhost:3000";
export const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const BLENDER = process.env.BLENDER_PATH || "/Applications/Blender.app/Contents/MacOS/Blender";
const HERE = path.dirname(new URL(import.meta.url).pathname);
export const BL_DIR = path.join(HERE, "..", "blender");
export const NB = path.join(HERE, "..", "nb.py");
export const OVERLAY = path.join(HERE, "scene_camera_overlay.py");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const run = (cmd, args, env = {}) => spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 64 << 20 });

/** PASS/FAIL lines and the tally. */
export function checker() {
  const results = [];
  const check = (name, ok, detail = "") => { results.push([name, !!ok]); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); return !!ok; };
  return { results, check, failed: () => results.filter(([, ok]) => !ok).length };
}

/** A work folder (made if needed), resolved through symlinks. */
export function workFolder(arg, usage) {
  if (!arg) { console.error(usage); process.exit(2); }
  mkdirSync(arg, { recursive: true });
  return realpathSync(arg);
}

/** Starts headless Chrome on Node Banana, joins the relay, and returns the helpers. Port: a free CDP port. */
export async function startCanvas(S, port = 9338) {
  const nb = (...a) => run("python3", [NB, ...a]).stdout;
  const before = new Set(JSON.parse(nb("status")).tabs.map((t) => t.client));
  mkdirSync(path.join(S, "cdp-profile"), { recursive: true });
  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(S, "cdp-profile")}`, "--window-size=1600,1100", "--enable-unsafe-swiftshader", "about:blank"], { stdio: "ignore" });
  let ws;
  const quit = (code) => { try { ws?.close(); } catch {} chrome.kill(); process.exit(code); };
  try {
    await sleep(2500);
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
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
  const evaluate = async (expr) => {
    const r = await cmd("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? JSON.stringify(r.result.exceptionDetails));
    return r.result?.result?.value;
  };
  const shot = async (name) => { const r = await cmd("Page.captureScreenshot", { format: "png" }); writeFileSync(path.join(S, `${name}.png`), Buffer.from(r.result.data, "base64")); };
  let me;
  const ops = (batch) => { writeFileSync(path.join(S, "cdp-ops.json"), JSON.stringify(batch)); return JSON.parse(nb("--project", me, "ops", "-f", path.join(S, "cdp-ops.json"))); };
  const node = (id) => { const r = ops([{ op: "get_node", id }]); return r.results[0].result?.data ?? r.results[0].result; };
  const waitFor = async (fn, ms = 30000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(700); } return fn(); };
  const media = async (link) => {
    const res = await fetch(BASE + link.replace(/^https?:\/\/[^/]+/, ""));
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  };
  const saveLink = async (link, file) => { const b = link.startsWith("data:") ? Buffer.from(link.split(",")[1], "base64") : await media(link); if (b) writeFileSync(file, b); return !!b; };
  const inNode = (id, body) => evaluate(`(async () => { const root = document.querySelector('.react-flow__node[data-id="${id}"]'); if (!root) return null; ${body} })()`);
  const click = (id, label) => inNode(id, `const b = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)} || b.textContent.includes(${JSON.stringify(label)})); if (!b || b.disabled) return false; b.click(); return true;`);
  const text = (id) => inNode(id, "return root.innerText;");
  const fields = (id) => inNode(id, "return [...root.querySelectorAll('input[type=number]')].map((i) => Number(i.value));");
  /** Number fields: 0 X, 1 Y, 2 Z, 3 Turn, 4 Tilt, 5 Roll, 6 Lens, 7 Shift X, 8 Shift Y. Typed, then left, as a user does. */
  const setFields = (id, vals) => inNode(id, `const ins = [...root.querySelectorAll('input[type=number]')]; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const [i, v] of Object.entries(${JSON.stringify(vals)})) { const inp = ins[i]; inp.focus(); set.call(inp, String(v)); inp.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 50)); inp.blur(); await new Promise((r) => setTimeout(r, 150)); }
    return true;`);
  const pickCamera = (id, name) => inNode(id, `const s = root.querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(name)}); s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  const store = (body) => evaluate(`(async () => { const s = globalThis.__nbWorkflowStore; ${body} })()`);
  /** A field of a node as the page holds it (the relay shortens data URLs in its replies). */
  const pageField = (id, key) => store(`return s.getState().nodes.find((n) => n.id === ${JSON.stringify(id)})?.data?.[${JSON.stringify(key)}] ?? null;`);
  const pngInfo = async (buf) => { const m = await sharp(buf).metadata(); return { w: m.width, h: m.height, alpha: !!m.hasAlpha }; };
  /** Real mouse and key events, as a user makes them (the page sees pointer events and e.code / e.key). */
  const mouse = (type, x, y, extra = {}) => cmd("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, ...extra });
  const key = (type, k, code, extra = {}) => cmd("Input.dispatchKeyEvent", { type, key: k, code, ...extra });
  const rect = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`);

  await cmd("Page.enable"); await cmd("Runtime.enable");
  // a headless page never has focus, so leaving a field would fire no blur: behave as a focused window
  await cmd("Emulation.setFocusEmulationEnabled", { enabled: true });
  await cmd("Page.navigate", { url: BASE });
  await sleep(5000);
  await evaluate(`localStorage.setItem('node-banana-ftux-completed','true')`);
  /** Reloads the page and joins the relay again as the new tab. */
  const reload = async () => {
    await cmd("Page.reload");
    await sleep(7000);
    me = JSON.parse(nb("status")).tabs.map((t) => t.client).filter((c) => !before.has(c)).pop() ?? me;
  };
  await reload();
  if (!me) { console.error("The headless tab did not connect to the Claude Canvas relay."); quit(2); }
  const openProject = async (dir, fitIds = []) => { ops([{ op: "open_project", path: dir }]); await sleep(5000); if (fitIds.length) ops([{ op: "fit", ids: fitIds }]); await sleep(800); };

  return { nb, cmd, evaluate, shot, ops, node, waitFor, media, saveLink, inNode, click, text, fields, setFields, pickCamera, store, pageField, pngInfo, mouse, key, rect, reload, openProject, quit };
}

/** Distance between the positions of two cameras (row-major matrixWorld). */
export const camMove = (a, b) => Math.hypot(a.matrixWorld[3] - b.matrixWorld[3], a.matrixWorld[7] - b.matrixWorld[7], a.matrixWorld[11] - b.matrixWorld[11]);
