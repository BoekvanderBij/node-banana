/**
 * PhotoCraft live link (fork-only): a headless PhotoCraft session (`photocraft-cli serve` on
 * stdio, no window). One session per operation: it starts in milliseconds and ends with the
 * operation, so nothing keeps running when Node Banana is idle.
 */
import { spawn, execFile, type ChildProcessWithoutNullStreams } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export const PHOTOCRAFT_CLI =
  process.env.NB_PHOTOCRAFT_CLI ||
  (process.platform === "win32"
    ? "photocraft-cli.exe"
    : "/Applications/PhotoCraft.app/Contents/MacOS/photocraft-cli");

const CALL_TIMEOUT_MS = 120_000;

export class HeadlessSession {
  private proc: ChildProcessWithoutNullStreams;
  private buf = "";
  private nextId = 1;
  private waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private stderr = "";

  /** root: the one folder the session may read and write (its real path: PhotoCraft compares paths as text). */
  constructor(root: string) {
    this.proc = spawn(PHOTOCRAFT_CLI, ["serve", "--automation-read-root", root, "--automation-write-root", root], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (d: string) => this.onData(d));
    this.proc.stderr.on("data", (d) => { this.stderr = (this.stderr + String(d)).slice(-2000); });
    const fail = (why: string) => {
      for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(new Error(why)); }
      this.waiting.clear();
    };
    this.proc.on("error", (e) => fail(`PhotoCraft (headless) could not start: ${e.message}`));
    this.proc.on("exit", (code) => fail(`PhotoCraft (headless) stopped (exit ${code}). ${this.stderr.trim()}`));
  }

  private onData(d: string) {
    this.buf += d;
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      if (!line.trim()) continue;
      let msg: { id?: number; ok?: boolean; result?: unknown; error?: string };
      try { msg = JSON.parse(line); } catch { continue; }
      const w = msg.id != null ? this.waiting.get(msg.id) : undefined;
      if (!w) continue;
      this.waiting.delete(msg.id!);
      clearTimeout(w.timer);
      if (msg.ok) w.resolve(msg.result);
      else w.reject(new Error(msg.error || "PhotoCraft error"));
    }
  }

  call<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`PhotoCraft (headless) gave no answer to ${method} in ${CALL_TIMEOUT_MS / 1000} s`));
      }, CALL_TIMEOUT_MS);
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.proc.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
  }

  exec<T = Record<string, unknown>>(command: string, params: Record<string, unknown> = {}): Promise<T> {
    return this.call<T>("engine.execute", { command, params });
  }

  close(): void {
    try { this.proc.stdin.end(); } catch { /* gone */ }
    const p = this.proc;
    setTimeout(() => { if (p.exitCode == null) p.kill(); }, 5000).unref();
  }
}

/** Runs fn with a fresh session rooted at root, and always ends the session. */
export async function withSession<T>(root: string, fn: (s: HeadlessSession) => Promise<T>): Promise<T> {
  const s = new HeadlessSession(root);
  try {
    return await fn(s);
  } finally {
    s.close();
  }
}

/** The flattened document as an image file (`photocraft-cli convert`; full size, no window). */
export async function convertFlat(input: string, output: string): Promise<void> {
  await execFileAsync(PHOTOCRAFT_CLI, ["convert", input, output], { timeout: CALL_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 });
}
