/**
 * PhotoCraft live link (fork-only): one sync of a PhotoCraft node with its document.
 *
 * 1. A new input is kept under its hash. When the document holds another input, the new one goes
 *    into the bottom layer, unless the document has unsaved edits in the PhotoCraft window: then
 *    it waits ("waiting") and is applied on the first sync after the user saved.
 * 2. When the document changed on disk (the user saved in PhotoCraft, or step 1 wrote it), the
 *    flattened document is rendered to generations/ as the node's output.
 * Syncs of one document run one at a time.
 */
import { promises as fs, existsSync } from "fs";
import path from "path";
import {
  linkPaths, stageInput, findStagedInput, pruneInputs, readDocInfo, createDocument, applyInput, renderOutput,
  settledStamp, ShapeChangedError, InputLayerMissingError, DocumentChangedError, nodeKey, type LinkPaths,
} from "./link";
import { windowState, windowReload, type WindowState } from "./window";

export type LinkStatus = "empty" | "ready" | "waiting" | "shape" | "missingLayer" | "busy";

export interface SyncRequest {
  projectDir: string;
  nodeId: string;
  /** New input bytes (the executor sends them); a poll sends only wantInputHash. */
  input?: Buffer | null;
  /** The input the node wants in the document (its hash). */
  wantInputHash?: string | null;
  /** The document file a copied node came from (node data of the original): forked on first sync. */
  sourceDoc?: string | null;
  /** The input layer id the node knows. */
  layerId?: number | null;
  /** The output the node shows now (its id), so a sync that changes nothing renders nothing. */
  outputId?: string | null;
  /** Start a new document from the wanted input; the old one is kept beside it (after a shape change). */
  rebase?: boolean;
}

export interface SyncResult {
  status: LinkStatus;
  message: string | null;
  doc: string; // relative to the project
  wantInputHash: string | null;
  appliedInputHash: string | null;
  layerId: number | null;
  stamp: string | null;
  output: { id: string; width: number; height: number } | null;
  window: WindowState;
  resized: { from: [number, number]; to: [number, number] } | null;
  reload: { reloaded: boolean; reason?: string } | null;
}

export interface SyncDeps {
  windowState: (doc: string) => Promise<WindowState>;
  windowReload: (doc: string) => Promise<{ reloaded: boolean; reason?: string }>;
}

const defaultDeps: SyncDeps = { windowState, windowReload };

const queues = new Map<string, Promise<unknown>>();

function exclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const p = prev.then(fn, fn);
  const tail = p.catch(() => {});
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return p;
}

export async function syncLink(req: SyncRequest, deps: SyncDeps = defaultDeps): Promise<SyncResult> {
  const paths = await linkPaths(req.projectDir, req.nodeId);
  return exclusive(paths.doc, () => syncLocked(paths, req, deps));
}

async function syncLocked(paths: LinkPaths, req: SyncRequest, deps: SyncDeps): Promise<SyncResult> {
  const rel = path.relative(paths.project, paths.doc);
  const result: SyncResult = {
    status: "empty", message: null, doc: rel, wantInputHash: req.wantInputHash ?? null, appliedInputHash: null,
    layerId: req.layerId ?? null, stamp: null, output: null, window: { known: false, reason: "not asked" },
    resized: null, reload: null,
  };

  // A copied node starts from a copy of its original's document.
  if (!existsSync(paths.doc) && req.sourceDoc) {
    const src = path.resolve(paths.project, req.sourceDoc);
    if (src !== paths.doc && src.startsWith(paths.project + path.sep) && existsSync(src)) {
      await fs.copyFile(src, paths.doc);
      result.message = `Copied ${path.basename(src)} for this node.`;
    }
  }

  let staged = null;
  if (req.input && req.input.length) {
    staged = await stageInput(paths, req.input);
    result.wantInputHash = staged.hash;
  } else if (result.wantInputHash) {
    staged = await findStagedInput(paths, result.wantInputHash);
  }

  if (req.rebase && existsSync(paths.doc)) {
    const kept = paths.doc.replace(/\.pcraft$/, `.before-${new Date().toISOString().replace(/[:.]/g, "-")}.pcraft`);
    await fs.rename(paths.doc, kept);
    result.message = `The old document is kept as ${path.basename(kept)}.`;
  }

  if (!existsSync(paths.doc)) {
    if (!staged) {
      result.message = result.wantInputHash ? "The input image is missing: run the node again." : "Connect an image and run the node.";
      return result;
    }
    const info = await createDocument(paths, staged);
    result.layerId = info.inputLayer?.id ?? null;
  }

  // The window must not be written under: wait until a save in progress is done.
  const settled = await settledStamp(paths.doc);
  if (!settled) {
    result.status = "busy";
    result.message = "The document is being saved; trying again shortly.";
    return result;
  }

  let info = await readDocInfo(paths.doc, result.layerId);
  result.layerId = info.inputLayer?.id ?? null;
  result.appliedInputHash = info.inputLayer?.hash ?? null;
  result.status = "ready";

  if (!info.inputLayer) {
    result.status = "missingLayer";
    result.message = `The layer "Input (Node Banana)" is gone from the document. Add it again from the node, or start a new document.`;
  } else if (result.wantInputHash && info.inputLayer.hash !== result.wantInputHash) {
    if (!staged) {
      result.message = "The new input image is missing: run the node again.";
    } else {
      result.window = await deps.windowState(paths.doc);
      if (result.window.known && result.window.open && result.window.dirty) {
        result.status = "waiting";
        result.message = "A new input is waiting: save your edits in PhotoCraft and it goes in.";
      } else {
        try {
          let applied;
          try {
            applied = await applyInput(paths, staged, info.inputLayer.id);
          } catch (e) {
            if (!(e instanceof DocumentChangedError)) throw e;
            await settledStamp(paths.doc); // saved meanwhile: once more on the new file
            applied = await applyInput(paths, staged, info.inputLayer.id);
          }
          result.resized = applied.resized;
          info = await readDocInfo(paths.doc, applied.layerId);
          result.appliedInputHash = info.inputLayer?.hash ?? null;
          if (result.window.known && result.window.open) result.reload = await deps.windowReload(paths.doc);
          if (applied.resized) {
            result.message = `The document grew from ${applied.resized.from.join("×")} to ${applied.resized.to.join("×")}; the edits were scaled with it.`;
          }
        } catch (e) {
          if (e instanceof ShapeChangedError) {
            result.status = "shape";
            result.message = `${e.message} Nothing was changed. Start a new document from it, or crop the input to ${e.from.join("×")}'s shape.`;
          } else if (e instanceof InputLayerMissingError) {
            result.status = "missingLayer";
            result.message = e.message;
          } else {
            throw e;
          }
        }
      }
    }
  }

  result.stamp = info.stamp;
  const out = await renderOutput(paths, info.stamp);
  result.output = { id: out.id, width: out.width, height: out.height };
  await pruneInputs(paths, [result.wantInputHash, result.appliedInputHash]);
  return result;
}

/** The document path a node's data names, relative to the project. */
export function docRelPath(nodeId: string): string {
  return path.join("photocraft", `${nodeKey(nodeId)}.pcraft`);
}
