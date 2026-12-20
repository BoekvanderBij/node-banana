/**
 * PhotoCraft live link (fork-only): the PhotoCraft window, through the Nano Banana PhotoCraft
 * add-on (~/Files/branch.studio/nano-banana-photocraft). The add-on holds the window's only
 * control-port connection and queues every window step, so Node Banana never talks to the
 * window itself. The add-on writes `nodebanana.token` ({url, token}) in its app-data folder
 * while it runs; without it the window state is unknown and the link works on the file only.
 */
import { promises as fs } from "fs";
import os from "os";
import path from "path";

export type WindowState =
  | { known: false; reason: string }
  | { known: true; open: boolean; dirty: boolean };

function addonHome(): string {
  if (process.env.NBPC_HOME) return process.env.NBPC_HOME;
  if (process.platform === "win32" && process.env.APPDATA) return path.join(process.env.APPDATA, "nano-banana-photocraft");
  return path.join(os.homedir(), "Library", "Application Support", "nano-banana-photocraft");
}

async function addon(): Promise<{ url: string; token: string } | null> {
  try {
    const t = JSON.parse(await fs.readFile(path.join(addonHome(), "nodebanana.token"), "utf8"));
    return t && t.url && t.token ? t : null;
  } catch {
    return null;
  }
}

async function call(method: "GET" | "POST", route: string, body?: unknown, timeoutMs = 8000): Promise<Record<string, unknown>> {
  const a = await addon();
  if (!a) throw new Error("the PhotoCraft add-on is not running (start PhotoCraft with the PhotoCraft + Nano Banana launcher)");
  const res = await fetch(a.url.replace(/\/$/, "") + route, {
    method,
    headers: { "x-nbpc": a.token, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(String(out.error ?? `the add-on answered ${res.status}`));
  return out;
}

/** Whether `doc` is open in the PhotoCraft window and has unsaved edits there. */
export async function windowState(doc: string): Promise<WindowState> {
  try {
    const r = await call("GET", `/api/link/state?path=${encodeURIComponent(doc)}`);
    if (r.known === false) return { known: false, reason: String(r.reason ?? "the window did not answer") };
    return { known: true, open: !!r.open, dirty: !!r.dirty };
  } catch (e) {
    return { known: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Reopens `doc` in the window so it shows the file (the add-on refuses when it has unsaved edits). */
export async function windowReload(doc: string): Promise<{ reloaded: boolean; reason?: string }> {
  try {
    const r = await call("POST", "/api/link/reload", { path: doc }, 90000);
    return { reloaded: !!r.reloaded, reason: r.reason ? String(r.reason) : undefined };
  } catch (e) {
    return { reloaded: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Opens `doc` in the PhotoCraft window (or brings its tab to the front when it is open already). */
export async function windowOpen(doc: string): Promise<{ opened: boolean; reason?: string }> {
  try {
    const r = await call("POST", "/api/link/open", { path: doc }, 90000);
    return { opened: !!r.opened, reason: r.reason ? String(r.reason) : undefined };
  } catch (e) {
    return { opened: false, reason: e instanceof Error ? e.message : String(e) };
  }
}
