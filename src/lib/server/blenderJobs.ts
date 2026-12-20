/**
 * Blender in the background for the 3D camera node (fork-only).
 *
 * A job is one or more `blender -b` runs, one at a time across the whole server. Each job keeps its state in
 * <tmp>/nb-blender-jobs/<id>/status.json, so a page reload or a code reload of the dev server does not lose it; the
 * node polls GET /api/blender?job=<id>. Cancel kills the running Blender.
 *
 *   export  claude-canvas/blender/nb_export_scene.py on the .blend: <project>/inputs/<id>.glb and <id>-info.json
 *   render  per pass: blender -b <scene> --python nb_camera.py --python <pass script> -- <pass args>
 *           with the camera in NB_CAMERA_JOB; results in <project>/generations/, plus a log JSON (camera, commands)
 *
 * Only a .blend and scripts under the allowed roots run (BLENDER_ALLOWED_ROOTS, ':'-separated; default
 * ~/Files/branch.studio/projects), and the node's own scripts in claude-canvas/blender (scenes from its fixtures).
 * Paths are resolved through symlinks before the check. The project folder must hold a project file. Blender comes
 * from BLENDER_PATH (.env.local); the default is the Mac's application. Each render is checked against the camera's
 * frame shape: a script that sets its own size (16:9 Blizzard scripts with a portrait camera) fails the pass.
 *
 * Each render's log records the modified time and size of its inputs (the .blend, and every .py next to the pass
 * scripts and the node's own), so checkRender can tell when a render no longer matches its files. Job folders
 * older than three days are removed when a new job starts; a re-export removes the export it replaces.
 */
import { spawn, ChildProcess } from "child_process";
import { createHash, randomBytes } from "crypto";
import { existsSync, readdirSync, realpathSync, promises as fs } from "fs";
import os from "os";
import path from "path";
import { validateWorkflowPath } from "@/utils/pathValidation";

export const NB_BLENDER_DIR = path.join(process.cwd(), "claude-canvas", "blender");
/** Job folders; tests may point it elsewhere. */
function jobsRoot() {
  return process.env.NB_BLENDER_JOBS_DIR || path.join(os.tmpdir(), "nb-blender-jobs");
}
const JOB_KEEP_MS = 3 * 24 * 3600 * 1000;
const JOB_ID = /^(export|render)-[a-z0-9]+-[0-9a-f]{6}$/;
const SCENE_REF = /^scene-[0-9a-f]{8}-[a-z0-9]+$/;
const LOG_REF = /^cam-log-[a-z0-9]+-[0-9a-f]{4}$/;

export function blenderPath(): string {
  return process.env.BLENDER_PATH || "/Applications/Blender.app/Contents/MacOS/Blender";
}

export function allowedRoots(): string[] {
  const env = process.env.BLENDER_ALLOWED_ROOTS;
  const roots = env ? env.split(path.delimiter) : [path.join(os.homedir(), "Files", "branch.studio", "projects")];
  return roots.filter(Boolean).map((r) => real(path.resolve(r)));
}

/** The path with symlinks resolved, as far as it exists. */
function real(p: string): string {
  try { return realpathSync(p); } catch { return p; }
}

function inside(file: string, root: string): boolean {
  const rel = path.relative(root, file);
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** A path the node stored (absolute, or relative to the project folder) as an absolute path, or an error. */
export function resolveAllowed(p: string, workflowPath: string, ext: ".blend" | ".py"): { ok: true; file: string } | { ok: false; error: string } {
  if (!p) return { ok: false, error: `No ${ext} file given.` };
  const file = real(path.resolve(path.isAbsolute(p) ? p : path.join(workflowPath, p)));
  if (path.extname(file).toLowerCase() !== ext) return { ok: false, error: `${path.basename(file)} is not a ${ext} file.` };
  // scripts may also come from claude-canvas/blender, scenes from its test fixtures (the end-to-end test scene)
  const roots = ext === ".py" ? [...allowedRoots(), real(NB_BLENDER_DIR)] : [...allowedRoots(), real(path.join(NB_BLENDER_DIR, "fixtures"))];
  if (!roots.some((r) => inside(file, r))) return { ok: false, error: `${file} is outside the folders Blender may run from (${roots.join(", ")}).` };
  if (!existsSync(file)) return { ok: false, error: `${file} does not exist.` };
  return { ok: true, file };
}

// ---------------------------------------------------------------------------------------------------------------

export type JobState = "queued" | "running" | "done" | "error" | "cancelled";

export interface PassResult {
  id: string;
  /** Media id in the project folder (file name without extension). */
  ref?: string;
  file?: string;
  seconds?: number;
}

export interface JobStatus {
  id: string;
  kind: "export" | "render";
  state: JobState;
  workflowPath: string;
  /** 0..1 over the whole job. */
  progress: number;
  message: string;
  pass?: string;
  results: PassResult[];
  /** export: the scene's media id (inputs/<sceneRef>.glb and .json). */
  sceneRef?: string;
  /** export: the .blend relative to the project folder, and the project's render scripts found next to it. */
  blendRelative?: string;
  suggestedScripts?: { room?: string; productPass?: string };
  /** render: the key of the camera and settings the results were made from. */
  key?: string;
  logRef?: string;
  error?: string;
  log: string[];
  pid?: number;
  createdAt: number;
  updatedAt: number;
}

export interface RenderPass {
  id: string;
  script: string;
  args: string[];
}

interface Run {
  args: string[];
  env: Record<string, string>;
  cwd: string;
  /** Expected output file (absolute). */
  out?: string;
  pass: string;
}

type Spawner = (cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => ChildProcess;
let spawner: Spawner = (cmd, args, opts) => spawn(cmd, args, { ...opts, windowsHide: true });
/** Tests replace Blender with a stub. */
export function setSpawnerForTests(s: Spawner | null) {
  spawner = s ?? ((cmd, args, opts) => spawn(cmd, args, { ...opts, windowsHide: true }));
}

const running = new Map<string, ChildProcess>();
let queue: Promise<void> = Promise.resolve();

function jobDir(id: string) {
  return path.join(jobsRoot(), id);
}

/** Removes job folders that ended (or were left behind) more than three days ago. Never throws. */
export async function pruneJobs(now = Date.now()): Promise<string[]> {
  const removed: string[] = [];
  let names: string[] = [];
  try { names = await fs.readdir(jobsRoot()); } catch { return removed; }
  for (const id of names) {
    if (!JOB_ID.test(id) || active.has(id)) continue;
    try {
      const st = await readJob(id);
      const t = st?.updatedAt ?? (await fs.stat(jobDir(id))).mtimeMs;
      if (now - t < JOB_KEEP_MS) continue;
      if (st?.pid && (st.state === "running" || st.state === "queued")) {
        try { process.kill(st.pid, 0); continue; } catch { /* its Blender is gone */ }
      }
      await fs.rm(jobDir(id), { recursive: true, force: true });
      removed.push(id);
    } catch { /* leave it */ }
  }
  return removed;
}

/** The files a render reads: the .blend, every .py next to each pass script, and the node's own scripts. */
function renderInputs(blend: string, scripts: string[]): string[] {
  const files = new Set([blend, path.join(NB_BLENDER_DIR, "nb_camera.py"), path.join(NB_BLENDER_DIR, "nb_common.py")]);
  for (const s of scripts) {
    files.add(s);
    try { for (const f of readdirSync(path.dirname(s))) if (f.endsWith(".py")) files.add(path.join(path.dirname(s), f)); } catch { /* gone */ }
  }
  return [...files];
}

/** Modified time and size per file, "missing" for a file that is gone. */
async function stamps(files: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const f of files) {
    try { const st = await fs.stat(f); out[f] = `${Math.round(st.mtimeMs)}:${st.size}`; } catch { out[f] = "missing"; }
  }
  return out;
}

/** Which of a render's input files changed since it ran (empty for a log written before inputs were recorded). */
export async function checkRender(workflowPath: string, logRef: string): Promise<{ ok: true; changed: string[] } | { ok: false; error: string }> {
  const bad = checkProject(workflowPath);
  if (bad) return { ok: false, error: bad };
  if (!LOG_REF.test(logRef)) return { ok: false, error: "Bad render log id." };
  let log: { inputs?: Record<string, string> };
  try { log = JSON.parse(await fs.readFile(path.join(workflowPath, "generations", `${logRef}.json`), "utf-8")); } catch { return { ok: true, changed: [] }; }
  if (!log.inputs) return { ok: true, changed: [] };
  const now = await stamps(Object.keys(log.inputs));
  return { ok: true, changed: Object.keys(log.inputs).filter((f) => now[f] !== log.inputs![f]) };
}

const writes = new Map<string, Promise<void>>();
/** Writes the status; writes of one job run one after another, so status.json is never half written. Never throws. */
function write(status: JobStatus): Promise<void> {
  const next = (writes.get(status.id) ?? Promise.resolve()).then(async () => {
    status.updatedAt = Date.now();
    await fs.mkdir(jobDir(status.id), { recursive: true });
    const f = path.join(jobDir(status.id), "status.json");
    const tmp = `${f}.${randomBytes(3).toString("hex")}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(status, null, 1));
    await fs.rename(tmp, f);
  }).catch(() => { /* the next write carries the state */ });
  writes.set(status.id, next);
  return next;
}

/** Jobs of this server process, so a cancel reaches the loop between passes too. */
const active = new Map<string, JobStatus>();

/** Width and height of a PNG from its header, or null. */
async function pngSize(file: string): Promise<{ w: number; h: number } | null> {
  try {
    const fh = await fs.open(file, "r");
    const b = Buffer.alloc(24);
    await fh.read(b, 0, 24, 0);
    await fh.close();
    if (b.toString("ascii", 12, 16) !== "IHDR") return null;
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  } catch {
    return null;
  }
}

export async function readJob(id: string): Promise<JobStatus | null> {
  if (!/^[a-z0-9-]+$/.test(id)) return null;
  try {
    return JSON.parse(await fs.readFile(path.join(jobDir(id), "status.json"), "utf-8"));
  } catch {
    return null;
  }
}

function newId(kind: string) {
  return `${kind}-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

/** Sample 12/192, or Blender's "Rendered 3/8 Tiles": the fraction of the current pass. */
export function parseProgress(line: string): number | null {
  const s = line.match(/Sample (\d+)\/(\d+)/);
  if (s) return Number(s[1]) / Math.max(1, Number(s[2]));
  const t = line.match(/Rendered (\d+)\/(\d+) Tiles/);
  if (t) return Number(t[1]) / Math.max(1, Number(t[2]));
  return null;
}

function runBlender(status: JobStatus, run: Run, index: number, total: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawner(blenderPath(), run.args, { cwd: run.cwd, env: { ...process.env, ...run.env } });
    running.set(status.id, child);
    status.pid = child.pid;
    status.pass = run.pass;
    // Blender 5 prints no sample counts in background mode, so the bar moves per pass; sample lines refine it if any
    status.progress = index / total;
    let buf = "";
    let lastWrite = 0;
    const onData = (d: Buffer | string) => {
      buf += d.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        status.log.push(line.slice(0, 300));
        if (status.log.length > 40) status.log.splice(0, status.log.length - 40);
        const f = parseProgress(line);
        if (f !== null) status.progress = (index + f) / total;
      }
      if (Date.now() - lastWrite > 500) {
        lastWrite = Date.now();
        void write(status);
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("error", (e) => {
      running.delete(status.id);
      reject(new Error(`Blender did not start (${blenderPath()}): ${e.message}. Set BLENDER_PATH in .env.local.`));
    });
    child.on("close", (code, signal) => {
      running.delete(status.id);
      status.pid = undefined;
      if (signal === "SIGTERM" || signal === "SIGKILL" || status.state === "cancelled") return reject(new Error("cancelled"));
      if (code !== 0) return reject(new Error(`Blender stopped with code ${code} in pass "${run.pass}": ${status.log.slice(-4).join(" | ")}`));
      if (run.out && !existsSync(run.out)) return reject(new Error(`Pass "${run.pass}" finished but wrote no ${path.basename(run.out)}. ${status.log.slice(-3).join(" | ")}`));
      resolve();
    });
  });
}

function enqueue(status: JobStatus, work: () => Promise<void>) {
  active.set(status.id, status);
  queue = queue.then(async () => {
    const fresh = await readJob(status.id);
    if (fresh?.state === "cancelled" || status.state === "cancelled") { active.delete(status.id); return; }
    status.state = "running";
    status.message = "Blender is running";
    await write(status);
    try {
      await work();
      status.state = "done";
      status.progress = 1;
      status.message = "Done";
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      status.state = msg === "cancelled" ? "cancelled" : "error";
      status.error = msg === "cancelled" ? undefined : msg;
      status.message = msg === "cancelled" ? "Cancelled" : "Failed";
    }
    status.pid = undefined;
    active.delete(status.id);
    await write(status);
  }).catch(() => { /* a failed job never stops the queue */ });
}

function stopIfCancelled(status: JobStatus) {
  if (status.state === "cancelled") throw new Error("cancelled");
}

function checkProject(workflowPath: string): string | null {
  const v = validateWorkflowPath(workflowPath);
  if (!v.valid) return v.error ?? "Invalid project folder";
  if (!existsSync(workflowPath)) return "Save the project first: Blender writes its files into the project folder.";
  // Blender writes only into a Node Banana project folder: one that holds its project file
  let hasProject = false;
  try { hasProject = readdirSync(workflowPath).some((f) => f.endsWith(".json")); } catch { /* not a folder */ }
  if (!hasProject) return `${workflowPath} holds no project file: save the project first.`;
  return null;
}

/** Inside the project folder: relative, so the project can move; anywhere else: absolute. */
function stored(file: string, workflowPath: string): string {
  const rel = path.relative(workflowPath, file);
  return !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : file;
}

// ---------------------------------------------------------------------------------------------------------------

export interface ExportRequest {
  workflowPath: string;
  blendPath: string;
  productCollections?: string[];
  productRatio?: number;
  /** The export this one replaces: removed once the new one is written (the node sends it only when no other node uses it). */
  replaces?: string;
}

export async function startExport(req: ExportRequest): Promise<{ ok: true; job: JobStatus } | { ok: false; error: string }> {
  const bad = checkProject(req.workflowPath);
  if (bad) return { ok: false, error: bad };
  const blend = resolveAllowed(req.blendPath, req.workflowPath, ".blend");
  if (!blend.ok) return blend;
  void pruneJobs();
  const id = newId("export");
  const sceneRef = `scene-${createHash("sha1").update(blend.file).digest("hex").slice(0, 8)}-${Date.now().toString(36)}`;
  const inputs = path.join(req.workflowPath, "inputs");
  await fs.mkdir(inputs, { recursive: true });
  const glb = path.join(inputs, `${sceneRef}.glb`);
  const json = path.join(inputs, `${sceneRef}-info.json`); // its own media id: <sceneRef>-info
  const jobFile = path.join(jobDir(id), "export.json");
  await fs.mkdir(jobDir(id), { recursive: true });
  await fs.writeFile(jobFile, JSON.stringify({ glb, json, product: req.productCollections ?? [], productRatio: req.productRatio ?? 0.02 }));
  // Blizzard layout: <project>/blender/<scene>.blend and <project>/scripts/*.py
  const scriptsDir = path.join(path.dirname(blend.file), "..", "scripts");
  const rel = (f: string) => stored(f, req.workflowPath);
  const suggestedScripts: { room?: string; productPass?: string } = {};
  if (existsSync(path.join(scriptsDir, "flat_noproduct.py"))) suggestedScripts.room = rel(path.join(scriptsDir, "flat_noproduct.py"));
  if (existsSync(path.join(scriptsDir, "product_pass_mip_v4.py"))) suggestedScripts.productPass = rel(path.join(scriptsDir, "product_pass_mip_v4.py"));
  const status: JobStatus = {
    id, kind: "export", state: "queued", workflowPath: req.workflowPath, progress: 0, message: "Waiting for Blender",
    results: [], sceneRef, blendRelative: rel(blend.file), suggestedScripts, log: [], createdAt: Date.now(), updatedAt: Date.now(),
  };
  await write(status);
  enqueue(status, async () => {
    await runBlender(status, {
      args: ["-b", blend.file, "--python-exit-code", "1", "--python", path.join(NB_BLENDER_DIR, "nb_export_scene.py")],
      env: { NB_EXPORT_JOB: jobFile }, cwd: path.dirname(blend.file), out: glb, pass: "export",
    }, 0, 1);
    status.results = [{ id: "scene", ref: sceneRef, file: glb }];
    if (req.replaces && SCENE_REF.test(req.replaces) && req.replaces !== sceneRef) {
      for (const f of [`${req.replaces}.glb`, `${req.replaces}-info.json`]) await fs.rm(path.join(inputs, f), { force: true }).catch(() => {});
    }
  });
  return { ok: true, job: status };
}

export interface RenderRequest {
  workflowPath: string;
  blendPath: string;
  camera: Record<string, unknown>;
  passes: RenderPass[];
  key: string;
}

/** `{out}` in a pass's arguments becomes its output file. */
export function fillArgs(args: string[], out: string): string[] {
  return args.map((a) => a.split("{out}").join(out));
}

export async function startRender(req: RenderRequest): Promise<{ ok: true; job: JobStatus } | { ok: false; error: string }> {
  const bad = checkProject(req.workflowPath);
  if (bad) return { ok: false, error: bad };
  const blend = resolveAllowed(req.blendPath, req.workflowPath, ".blend");
  if (!blend.ok) return blend;
  if (!req.passes?.length) return { ok: false, error: "No render passes." };
  const scripts: string[] = [];
  for (const p of req.passes) {
    if (!/^[a-z0-9_-]+$/i.test(p.id)) return { ok: false, error: `Bad pass id ${p.id}.` };
    const s = resolveAllowed(p.script, req.workflowPath, ".py");
    if (!s.ok) return s;
    if (!p.args.some((a) => a.includes("{out}"))) return { ok: false, error: `Pass "${p.id}" has no {out} in its arguments.` };
    scripts.push(s.file);
  }
  void pruneJobs();
  const id = newId("render");
  await fs.mkdir(jobDir(id), { recursive: true });
  const camJob = path.join(jobDir(id), "camera.json");
  await fs.writeFile(camJob, JSON.stringify({ camera: req.camera, name: "NB_cam" }));
  const gens = path.join(req.workflowPath, "generations");
  await fs.mkdir(gens, { recursive: true });
  const stamp = `${Date.now().toString(36)}-${randomBytes(2).toString("hex")}`;
  const status: JobStatus = {
    id, kind: "render", state: "queued", workflowPath: req.workflowPath, progress: 0, message: "Waiting for Blender",
    results: [], key: req.key, log: [], createdAt: Date.now(), updatedAt: Date.now(),
  };
  await write(status);
  enqueue(status, async () => {
    const commands: string[] = [];
    const inputs = await stamps(renderInputs(blend.file, scripts));
    for (let i = 0; i < req.passes.length; i++) {
      const p = req.passes[i];
      const ref = `cam-${p.id}-${stamp}`;
      const out = path.join(gens, `${ref}.png`);
      const args = ["-b", blend.file, "--python-exit-code", "1", "--python", path.join(NB_BLENDER_DIR, "nb_camera.py"),
        "--python", scripts[i], "--", ...fillArgs(p.args, out)];
      commands.push([blenderPath(), ...args].map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" "));
      const t = Date.now();
      stopIfCancelled(status);
      status.message = `Rendering ${p.id} (${i + 1}/${req.passes.length})`;
      await write(status);
      await runBlender(status, { args, env: { NB_CAMERA_JOB: camJob }, cwd: path.dirname(blend.file), out, pass: p.id }, i, req.passes.length);
      stopIfCancelled(status);
      // the render must have the camera's frame shape, or it does not show the view
      const size = await pngSize(out);
      const rx = Number(req.camera.resolutionX), ry = Number(req.camera.resolutionY);
      if (size && rx > 0 && ry > 0 && Math.abs(size.w / size.h - rx / ry) > 0.005 * (rx / ry)) {
        throw new Error(`Pass "${p.id}" came back ${size.w} x ${size.h}, but the camera is ${rx} x ${ry}: the script sets its own frame size, so this render does not show the view. Use a ${rx > ry ? "landscape" : "portrait"}-capable script or a camera of the script's shape.`);
      }
      status.results.push({ id: p.id, ref, file: out, seconds: Math.round((Date.now() - t) / 100) / 10 });
      await write(status);
    }
    const logRef = `cam-log-${stamp}`;
    await fs.writeFile(path.join(gens, `${logRef}.json`), JSON.stringify({
      blend: blend.file, camera: req.camera, key: req.key, passes: req.passes, results: status.results, commands, inputs,
      env: { NB_CAMERA_JOB: "camera.json with the camera above" },
    }, null, 1));
    status.logRef = logRef;
  });
  return { ok: true, job: status };
}

export async function cancelJob(id: string): Promise<JobStatus | null> {
  // a job of this process: mark it, so the loop stops before the next pass, then stop its Blender
  const own = active.get(id);
  const status = own ?? (await readJob(id));
  if (!status) return null;
  const child = running.get(id);
  if (own) {
    if (own.state === "queued" || own.state === "running") { own.state = "cancelled"; own.message = "Cancelled"; }
    child?.kill("SIGTERM");
    await write(own);
    return own;
  }
  // a job left by an earlier server process (a code reload): stop the Blender it recorded, if it still runs
  if (child) child.kill("SIGTERM");
  else if (status.pid && status.state === "running") {
    try { process.kill(status.pid, "SIGTERM"); } catch { /* already gone */ }
  }
  if (status.state === "queued" || status.state === "running") {
    status.state = "cancelled";
    status.message = "Cancelled";
    await write(status);
  }
  return status;
}

/** The .blend's modified time (seconds, as Blender's os.path.getmtime), to tell the node its export is out of date. */
export async function statBlend(workflowPath: string, blendPath: string): Promise<{ ok: true; mtime: number; file: string } | { ok: false; error: string }> {
  const blend = resolveAllowed(blendPath, workflowPath, ".blend");
  if (!blend.ok) return blend;
  const st = await fs.stat(blend.file);
  return { ok: true, mtime: st.mtimeMs / 1000, file: blend.file };
}
