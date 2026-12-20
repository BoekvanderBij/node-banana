// @vitest-environment node
// fork-only (3D camera node): the Blender job runner with Blender replaced by a small Node stub.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "child_process";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { NextRequest } from "next/server";
import { cancelJob, checkRender, parseProgress, pruneJobs, readJob, setSpawnerForTests, startRender, startExport, JobStatus } from "../blenderJobs";
import { DELETE, GET, POST } from "@/app/api/blender/route";

let root: string;
let project: string;
let blend: string;
let script: string;
let stub: string;

// The stub plays Blender: prints progress, writes the file after `out=` or the first argument after `--` (or the
// export's glb from NB_EXPORT_JOB), records its env, and fails or waits when the script's name says so.
const STUB = `
const fs = require("fs");
const a = process.argv.slice(2);
const i = a.indexOf("--");
const rest = i >= 0 ? a.slice(i + 1) : [];
const scripts = a.filter((x, k) => a[k - 1] === "--python");
const last = scripts[scripts.length - 1] || "";
if (last.includes("fail")) { console.error("Traceback: boom"); process.exit(1); }
const wait = last.includes("slow") ? 4000 : 50;
console.log("Fra:1 Sample 8/16");
setTimeout(() => {
  console.log("Fra:1 Sample 16/16");
  let out = (rest.find((x) => x.startsWith("out=")) || "").slice(4) || rest[0];
  if (process.env.NB_EXPORT_JOB) out = JSON.parse(fs.readFileSync(process.env.NB_EXPORT_JOB, "utf8")).glb;
  if (out && !last.includes("nofile")) {
    // "portrait" writes a PNG header of 1080 x 1920, so the frame-shape check can be tested
    if (last.includes("portrait")) {
      const b = Buffer.alloc(33); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(b); b.writeUInt32BE(13, 8);
      b.write("IHDR", 12, "ascii"); b.writeUInt32BE(1080, 16); b.writeUInt32BE(1920, 20); fs.writeFileSync(out, b);
    } else fs.writeFileSync(out, "x");
  }
  fs.writeFileSync(out + ".env.json", JSON.stringify({ cam: process.env.NB_CAMERA_JOB || null, args: a, t: Date.now() }));
  process.exit(0);
}, wait);
`;

async function waitDone(id: string, ms = 8000): Promise<JobStatus> {
  const t = Date.now();
  for (;;) {
    const j = await readJob(id);
    if (j && ["done", "error", "cancelled"].includes(j.state)) return j;
    if (Date.now() - t > ms) throw new Error(`job ${id} still ${j?.state}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}

const camera = { matrixWorld: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], lens: 35, resolutionX: 1920, resolutionY: 1080 };

beforeAll(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nb-blender-")));
  process.env.BLENDER_ALLOWED_ROOTS = root;
  process.env.NB_BLENDER_JOBS_DIR = path.join(root, "jobs");
  project = path.join(root, "nodebanana", "test-canvas");
  await fs.mkdir(project, { recursive: true });
  await fs.writeFile(path.join(project, "test-canvas.json"), "{}"); // Blender writes only into a project folder
  await fs.mkdir(path.join(root, "blender"));
  await fs.mkdir(path.join(root, "scripts"));
  blend = path.join(root, "blender", "room.blend");
  await fs.writeFile(blend, "blend");
  for (const n of ["flat.py", "fail.py", "slow.py", "nofile.py"]) await fs.writeFile(path.join(root, "scripts", n), "# stub");
  script = "../../scripts/flat.py";
  stub = path.join(root, "stub.js");
  await fs.writeFile(stub, STUB);
  setSpawnerForTests((_cmd, args, opts) => spawn(process.execPath, [stub, ...args], opts));
});

afterAll(async () => {
  setSpawnerForTests(null);
  delete process.env.BLENDER_ALLOWED_ROOTS;
  delete process.env.NB_BLENDER_JOBS_DIR;
  await fs.rm(root, { recursive: true, force: true });
});

describe("blenderJobs", () => {
  it("renders every pass into generations, with the camera file and a log", async () => {
    const r = await startRender({
      workflowPath: project, blendPath: "../../blender/room.blend", camera, key: "k1",
      passes: [{ id: "room", script, args: ["{out}"] }, { id: "product", script, args: ["out={out}", "res=7680"] }],
    });
    if (!r.ok) throw new Error(r.error);
    const j = await waitDone(r.job.id);
    expect(j.state).toBe("done");
    expect(j.progress).toBe(1);
    expect(j.key).toBe("k1");
    expect(j.results.map((x) => x.id)).toEqual(["room", "product"]);
    for (const res of j.results) {
      expect(res.file).toBe(path.join(project, "generations", `${res.ref}.png`));
      const env = JSON.parse(await fs.readFile(res.file + ".env.json", "utf-8"));
      expect(JSON.parse(await fs.readFile(env.cam, "utf-8")).camera).toEqual(camera);
      expect(env.args).toContain("--python-exit-code");
    }
    const log = JSON.parse(await fs.readFile(path.join(project, "generations", `${j.logRef}.json`), "utf-8"));
    expect(log.commands).toHaveLength(2);
    expect(log.camera).toEqual(camera);
  });

  it("runs one Blender at a time", async () => {
    const a = await startRender({ workflowPath: project, blendPath: blend, camera, key: "a", passes: [{ id: "a", script, args: ["{out}"] }] });
    const b = await startRender({ workflowPath: project, blendPath: blend, camera, key: "b", passes: [{ id: "b", script, args: ["{out}"] }] });
    if (!a.ok || !b.ok) throw new Error("start");
    const ja = await waitDone(a.job.id);
    const jb = await waitDone(b.job.id);
    const ta = JSON.parse(await fs.readFile(ja.results[0].file + ".env.json", "utf-8")).t;
    const startB = jb.createdAt;
    expect(startB).toBeLessThanOrEqual(ta); // b was queued while a ran...
    expect(jb.updatedAt).toBeGreaterThanOrEqual(ja.updatedAt); // ...and finished after it
  });

  it("refuses files outside the allowed folders, a pass without {out}, an unsaved project", async () => {
    const outside = await startRender({ workflowPath: project, blendPath: "/tmp/elsewhere.blend", camera, key: "x", passes: [{ id: "r", script, args: ["{out}"] }] });
    expect(outside.ok).toBe(false);
    const noOut = await startRender({ workflowPath: project, blendPath: blend, camera, key: "x", passes: [{ id: "r", script, args: ["res=1"] }] });
    expect(noOut.ok).toBe(false);
    const badScript = await startRender({ workflowPath: project, blendPath: blend, camera, key: "x", passes: [{ id: "r", script: "/usr/bin/evil.py", args: ["{out}"] }] });
    expect(badScript.ok).toBe(false);
    const unsaved = await startRender({ workflowPath: path.join(root, "nope"), blendPath: blend, camera, key: "x", passes: [{ id: "r", script, args: ["{out}"] }] });
    expect(unsaved.ok).toBe(false);
  });

  it("reports a failing script and a pass that wrote nothing", async () => {
    const f = await startRender({ workflowPath: project, blendPath: blend, camera, key: "f", passes: [{ id: "r", script: "../../scripts/fail.py", args: ["{out}"] }] });
    if (!f.ok) throw new Error(f.error);
    const jf = await waitDone(f.job.id);
    expect(jf.state).toBe("error");
    expect(jf.error).toMatch(/code 1/);
    const n = await startRender({ workflowPath: project, blendPath: blend, camera, key: "n", passes: [{ id: "r", script: "../../scripts/nofile.py", args: ["{out}"] }] });
    if (!n.ok) throw new Error(n.error);
    const jn = await waitDone(n.job.id);
    expect(jn.state).toBe("error");
    expect(jn.error).toMatch(/wrote no/);
  });

  it("cancels a running render", async () => {
    const s = await startRender({ workflowPath: project, blendPath: blend, camera, key: "s", passes: [{ id: "r", script: "../../scripts/slow.py", args: ["{out}"] }] });
    if (!s.ok) throw new Error(s.error);
    for (let k = 0; k < 100 && (await readJob(s.job.id))?.state !== "running"; k++) await new Promise((r) => setTimeout(r, 30));
    await cancelJob(s.job.id);
    const j = await waitDone(s.job.id);
    expect(j.state).toBe("cancelled");
  });

  it("cancels a queued render before its Blender starts", async () => {
    const a = await startRender({ workflowPath: project, blendPath: blend, camera, key: "qa", passes: [{ id: "slowfirst", script: "../../scripts/slow.py", args: ["{out}"] }] });
    const b = await startRender({ workflowPath: project, blendPath: blend, camera, key: "qb", passes: [{ id: "queued", script, args: ["{out}"] }] });
    if (!a.ok || !b.ok) throw new Error("start");
    const c = await cancelJob(b.job.id);
    expect(c?.state).toBe("cancelled");
    await cancelJob(a.job.id);
    await waitDone(a.job.id);
    const jb = await waitDone(b.job.id);
    expect(jb.state).toBe("cancelled");
    expect(jb.results).toHaveLength(0);
    // the queue still runs after cancels and failures
    const d = await startRender({ workflowPath: project, blendPath: blend, camera, key: "qd", passes: [{ id: "after", script, args: ["{out}"] }] });
    if (!d.ok) throw new Error(d.error);
    expect((await waitDone(d.job.id)).state).toBe("done");
  });

  it("fails a pass whose render has another frame shape than the camera", async () => {
    await fs.writeFile(path.join(root, "scripts", "portrait.py"), "");
    const s = await startRender({ workflowPath: project, blendPath: blend, camera, key: "p", passes: [{ id: "room", script: "../../scripts/portrait.py", args: ["{out}"] }] });
    if (!s.ok) throw new Error(s.error);
    const j = await waitDone(s.job.id);
    expect(j.state).toBe("error");
    expect(j.error).toContain("came back 1080 x 1920");
  });

  it("refuses a project folder without a project file", async () => {
    const empty = path.join(root, "nodebanana", "no-project");
    await fs.mkdir(empty, { recursive: true });
    const s = await startRender({ workflowPath: empty, blendPath: blend, camera, key: "n", passes: [{ id: "r", script, args: ["{out}"] }] });
    expect(s.ok).toBe(false);
  });

  it("exports a scene into inputs", async () => {
    const e = await startExport({ workflowPath: project, blendPath: blend, productCollections: ["BLIZZARD"] });
    if (!e.ok) throw new Error(e.error);
    const j = await waitDone(e.job.id);
    expect(j.state).toBe("done");
    expect(j.results[0].file).toBe(path.join(project, "inputs", `${j.sceneRef}.glb`));
    // a .blend outside the project folder is stored as an absolute path, so the project can move
    expect(j.blendRelative).toBe(blend);
  });

  it("tells which input files changed since a render", async () => {
    const s = await startRender({ workflowPath: project, blendPath: blend, camera, key: "c", passes: [{ id: "room", script, args: ["{out}"] }] });
    if (!s.ok) throw new Error(s.error);
    const j = await waitDone(s.job.id);
    expect(j.state).toBe("done");
    expect(await checkRender(project, j.logRef!)).toEqual({ ok: true, changed: [] });
    const later = new Date(Date.now() + 60_000);
    await fs.utimes(blend, later, later);
    await fs.writeFile(path.join(root, "scripts", "helper.py"), "# a module the pass script imports");
    const c = await checkRender(project, j.logRef!);
    expect(c.ok && c.changed).toEqual([blend]); // helper.py was not there at render time, so it is not an input
    await fs.utimes(path.join(root, "scripts", "flat.py"), later, later);
    const d = await checkRender(project, j.logRef!);
    expect(d.ok && d.changed.sort()).toEqual([blend, path.join(root, "scripts", "flat.py")].sort());
    expect((await checkRender(project, "../../etc/passwd")).ok).toBe(false);
    expect(await checkRender(project, "cam-log-zzzz-0000")).toEqual({ ok: true, changed: [] });
  });

  it("removes job folders older than three days, keeps recent ones and live ones", async () => {
    const jobs = process.env.NB_BLENDER_JOBS_DIR!;
    const mk = async (id: string, data: Partial<JobStatus>) => {
      await fs.mkdir(path.join(jobs, id), { recursive: true });
      await fs.writeFile(path.join(jobs, id, "status.json"), JSON.stringify({ id, ...data }));
    };
    const old = Date.now() - 4 * 24 * 3600 * 1000;
    await mk("render-old1-aaaaaa", { state: "done", updatedAt: old });
    await mk("render-new1-bbbbbb", { state: "done", updatedAt: Date.now() });
    await mk("render-live-cccccc", { state: "running", updatedAt: old, pid: process.pid });
    await fs.mkdir(path.join(jobs, "not-a-job"), { recursive: true });
    const removed = await pruneJobs();
    expect(removed).toEqual(["render-old1-aaaaaa"]);
    const left = await fs.readdir(jobs);
    expect(left).toEqual(expect.arrayContaining(["render-new1-bbbbbb", "render-live-cccccc", "not-a-job"]));
  });

  it("a re-export removes the export it replaces", async () => {
    const a = await startExport({ workflowPath: project, blendPath: blend });
    if (!a.ok) throw new Error(a.error);
    const ja = await waitDone(a.job.id);
    await fs.writeFile(path.join(project, "inputs", `${ja.sceneRef}-info.json`), "{}");
    const b = await startExport({ workflowPath: project, blendPath: blend, replaces: ja.sceneRef });
    if (!b.ok) throw new Error(b.error);
    const jb = await waitDone(b.job.id);
    const files = await fs.readdir(path.join(project, "inputs"));
    expect(files).toContain(`${jb.sceneRef}.glb`);
    expect(files).not.toContain(`${ja.sceneRef}.glb`);
    expect(files).not.toContain(`${ja.sceneRef}-info.json`);
    // only an export's own files: anything else named in replaces stays
    await fs.writeFile(path.join(project, "inputs", "photo.png"), "x");
    const c = await startExport({ workflowPath: project, blendPath: blend, replaces: "photo" });
    if (!c.ok) throw new Error(c.error);
    await waitDone(c.job.id);
    expect(await fs.readdir(path.join(project, "inputs"))).toContain("photo.png");
  });

  it("reads progress from Blender's output", () => {
    expect(parseProgress("Fra:1 Mem:2M | Sample 48/192")).toBe(0.25);
    expect(parseProgress("Rendered 3/4 Tiles")).toBe(0.75);
    expect(parseProgress("Saved: x.png")).toBeNull();
  });

  it("route: POST, GET and DELETE", async () => {
    const json = { "content-type": "application/json" };
    const post = await POST(new NextRequest("http://localhost/api/blender", {
      method: "POST", headers: json,
      body: JSON.stringify({ action: "render", workflowPath: project, blendPath: blend, camera, key: "r", passes: [{ id: "r", script, args: ["{out}"] }] }),
    }));
    const { job } = await post.json();
    expect(post.status).toBe(200);
    await waitDone(job.id);
    const get = await GET(new NextRequest(`http://localhost/api/blender?job=${job.id}`));
    expect((await get.json()).job.state).toBe("done");
    const del = await DELETE(new NextRequest(`http://localhost/api/blender?job=${job.id}`, { method: "DELETE" }));
    expect((await del.json()).job.state).toBe("done");
    const bad = await POST(new NextRequest("http://localhost/api/blender", { method: "POST", headers: json, body: JSON.stringify({ action: "x" }) }));
    expect(bad.status).toBe(400);
    // another site's page: refused, with or without a JSON body; a plain-text body is refused too
    const body = JSON.stringify({ action: "render", workflowPath: project, blendPath: blend, camera, key: "x", passes: [{ id: "r", script, args: ["{out}"] }] });
    const cross = await POST(new NextRequest("http://localhost/api/blender", { method: "POST", headers: { ...json, origin: "https://evil.example" }, body }));
    expect(cross.status).toBe(403);
    const plain = await POST(new NextRequest("http://localhost/api/blender", { method: "POST", headers: { "content-type": "text/plain" }, body }));
    expect(plain.status).toBe(415);
    const crossDel = await DELETE(new NextRequest(`http://localhost/api/blender?job=${job.id}`, { method: "DELETE", headers: { origin: "https://evil.example" } }));
    expect(crossDel.status).toBe(403);
    const same = await POST(new NextRequest("http://localhost/api/blender", { method: "POST", headers: { ...json, origin: "http://localhost" }, body }));
    expect(same.status).toBe(200);
    await waitDone((await same.json()).job.id);
    const missing = await GET(new NextRequest("http://localhost/api/blender?job=../../etc"));
    expect(missing.status).toBe(404);
  });
});
