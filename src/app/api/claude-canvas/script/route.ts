import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { parseMediaLink } from "@/utils/mediaLink"; // fork-only (media links)
import { readMediaLink } from "@/lib/server/resolveMediaLinks";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Script node backend (claude-canvas/PLAN.md, phase 3).
 *
 * GET  → the scripts in claude-canvas/scripts/ with their `# nb-script: {...}` header.
 * POST {script, images, text, params} → writes the images to a fresh temp folder, runs
 *      `py -I <script> <job.json>` there, returns {images: [data urls], text}.
 */
const SCRIPTS_DIR = path.join(process.cwd(), "claude-canvas", "scripts");
const PYTHON = process.platform === "win32" ? "py" : "python3";
const TIMEOUT_MS = 120_000;

interface ScriptMeta {
  name: string;
  title: string;
  description?: string;
  params?: Array<{ name: string; default?: string; options?: string[]; description?: string }>;
}

async function listScripts(): Promise<ScriptMeta[]> {
  let files: string[] = [];
  try {
    files = (await fs.readdir(SCRIPTS_DIR)).filter((f) => f.endsWith(".py") && !f.startsWith("_"));
  } catch {
    return [];
  }
  const out: ScriptMeta[] = [];
  for (const f of files.sort()) {
    const text = await fs.readFile(path.join(SCRIPTS_DIR, f), "utf-8");
    const m = text.match(/^#\s*nb-script:\s*(\{.*\})\s*$/m);
    let meta: Partial<ScriptMeta> = {};
    try {
      meta = m ? JSON.parse(m[1]) : {};
    } catch {
      meta = { description: "Header is not valid JSON" };
    }
    out.push({ name: f.replace(/\.py$/, ""), title: meta.title ?? f.replace(/\.py$/, ""), ...meta } as ScriptMeta);
  }
  return out;
}

async function toFile(src: string, dir: string, i: number): Promise<string> {
  let buf: Buffer;
  let ext = "png";
  if (parseMediaLink(src)) {
    // fork-only (media links): the stored file itself, straight from disk.
    const { media, buffer } = await readMediaLink(src);
    buf = buffer;
    ext = media.ext === "jpeg" ? "jpg" : media.ext;
  } else if (src.startsWith("data:")) {
    const [head, b64] = src.split(",", 2);
    ext = (head.match(/image\/(\w+)/)?.[1] ?? "png").replace("jpeg", "jpg");
    buf = Buffer.from(b64, "base64");
  } else if (/^https?:\/\//.test(src)) {
    const r = await fetch(src);
    if (!r.ok) throw new Error(`Could not download input image ${i + 1} (${r.status}).`);
    buf = Buffer.from(await r.arrayBuffer());
    ext = (r.headers.get("content-type")?.match(/image\/(\w+)/)?.[1] ?? "png").replace("jpeg", "jpg");
  } else {
    throw new Error(`Input image ${i + 1} is neither a data URL nor an http URL.`);
  }
  const file = path.join(dir, `input-${i + 1}.${ext}`);
  await fs.writeFile(file, buf);
  return file;
}

export async function GET() {
  return NextResponse.json({ success: true, scripts: await listScripts() });
}

export async function POST(request: NextRequest) {
  const body = (await request.json()) as { script?: string; images?: string[]; text?: string | null; params?: Record<string, string> };
  const name = body.script ?? "";
  if (!/^[a-z0-9_-]+$/i.test(name)) return NextResponse.json({ success: false, error: "Pick a script." }, { status: 400 });
  const scriptPath = path.join(SCRIPTS_DIR, `${name}.py`);
  try {
    await fs.access(scriptPath);
  } catch {
    return NextResponse.json({ success: false, error: `No script ${name}.py in claude-canvas/scripts.` }, { status: 404 });
  }

  // A script may ask for a longer limit in its header ("timeout": seconds, at most 15 min), e.g. one that waits on an API.
  const header = (await fs.readFile(scriptPath, "utf-8")).match(/^#\s*nb-script:\s*(\{.*\})\s*$/m);
  let timeoutMs = TIMEOUT_MS;
  try {
    const t = Number(header ? JSON.parse(header[1]).timeout : NaN);
    if (t > 0) timeoutMs = Math.min(t, 900) * 1000;
  } catch { /* keep the default */ }

  const work = await fs.mkdtemp(path.join(os.tmpdir(), "nb-script-"));
  try {
    const inputs = await Promise.all((body.images ?? []).map((src, i) => toFile(src, work, i)));
    const outDir = path.join(work, "out");
    await fs.mkdir(outDir);
    const job = { images: inputs, text: body.text ?? null, params: body.params ?? {}, outDir };
    const jobFile = path.join(work, "job.json");
    await fs.writeFile(jobFile, JSON.stringify(job, null, 2));

    const { code, stdout, stderr } = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(PYTHON, ["-I", scriptPath, jobFile], { cwd: work, windowsHide: true });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => child.kill(), timeoutMs);
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve({ code: -1, stdout, stderr: String(e) });
      });
    });

    if (code !== 0) {
      return NextResponse.json({ success: false, error: (stderr || stdout || `exit ${code}`).trim().split("\n").slice(-6).join("\n") }, { status: 500 });
    }
    const lastLine = stdout.trim().split("\n").pop() ?? "{}";
    let result: { images?: string[]; text?: string } = {};
    try {
      result = JSON.parse(lastLine);
    } catch {
      return NextResponse.json({ success: false, error: `The script's last line is not JSON: ${lastLine.slice(0, 200)}` }, { status: 500 });
    }
    const images: string[] = [];
    for (const f of result.images ?? []) {
      const buf = await fs.readFile(path.isAbsolute(f) ? f : path.join(outDir, f));
      const mime = /\.jpe?g$/i.test(f) ? "image/jpeg" : /\.webp$/i.test(f) ? "image/webp" : "image/png";
      images.push(`data:${mime};base64,${buf.toString("base64")}`);
    }
    return NextResponse.json({ success: true, images, text: result.text ?? null });
  } catch (e) {
    return NextResponse.json({ success: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  } finally {
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
