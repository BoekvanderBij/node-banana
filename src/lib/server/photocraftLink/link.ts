/**
 * PhotoCraft live link (fork-only): the document a PhotoCraft node owns, and the headless steps
 * on it. Design: docs/photocraft-live-link.md.
 *
 * Per node, in the project folder:
 *   photocraft/<node id>.pcraft          the document; its bottom layer "Input (Node Banana)" is an
 *                                         embedded Smart Object holding the node's input
 *   photocraft/inputs/input-<hash>.<ext>  each input as it arrived; <hash> also names the Smart
 *                                         Object's source file, so the document says which input it holds
 *   generations/pcl-<node id>-<stamp>.png the flattened document (the node's output; a media id)
 */
import { promises as fs, existsSync } from "fs";
import path from "path";
import crypto from "crypto";
import sharp from "sharp";
import { withSession, convertFlat, type HeadlessSession } from "./headless";
import { readZipEntry } from "./zipEntry";

export const INPUT_LAYER_NAME = "Input (Node Banana)";
export const LINK_FOLDER = "photocraft";
const KEEP_OUTPUTS = 3;
const KEEP_INPUTS = 3;
/** Two sizes count as the same shape when their aspect ratios differ by less than this share. */
const SAME_SHAPE_TOLERANCE = 0.01;

export class ShapeChangedError extends Error {
  constructor(public from: [number, number], public to: [number, number]) {
    super(`The new input is ${to[0]}×${to[1]}, a different shape from the document (${from[0]}×${from[1]}).`);
  }
}
export class InputLayerMissingError extends Error {
  constructor() {
    super(`The document has no layer "${INPUT_LAYER_NAME}" any more.`);
  }
}
export class DocumentChangedError extends Error {
  constructor() {
    super("The document was saved by someone else while the input was being replaced.");
  }
}

export interface LinkPaths {
  project: string;
  root: string; // <project>/photocraft, real path
  inputsDir: string;
  generations: string;
  doc: string;
  nodeKey: string;
}

export function nodeKey(nodeId: string): string {
  return nodeId.replace(/[^A-Za-z0-9_-]/g, "_");
}

export async function linkPaths(projectDir: string, nodeId: string): Promise<LinkPaths> {
  const project = await fs.realpath(projectDir);
  const root = path.join(project, LINK_FOLDER);
  await fs.mkdir(path.join(root, "inputs"), { recursive: true });
  const generations = path.join(project, "generations");
  await fs.mkdir(generations, { recursive: true });
  const key = nodeKey(nodeId);
  return { project, root, inputsDir: path.join(root, "inputs"), generations, doc: path.join(root, `${key}.pcraft`), nodeKey: key };
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface StagedInput {
  hash: string;
  file: string;
  width: number;
  height: number;
}

const INPUT_NAME = /^input-([0-9a-f]{16})\.[A-Za-z0-9]+$/;

/** Keeps an input image in photocraft/inputs under its content hash. */
export async function stageInput(paths: LinkPaths, bytes: Buffer): Promise<StagedInput> {
  const hash = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const existing = await findStagedInput(paths, hash);
  if (existing) return existing;
  const meta = await sharp(bytes).metadata();
  if (!meta.width || !meta.height) throw new Error("The input is not an image PhotoCraft can read.");
  const native = meta.format === "png" || meta.format === "jpeg" || meta.format === "webp";
  const ext = meta.format === "jpeg" ? "jpg" : native ? meta.format! : "png";
  const file = path.join(paths.inputsDir, `input-${hash}.${ext}`);
  await fs.writeFile(file, native ? bytes : await sharp(bytes).png().toBuffer());
  return { hash, file, width: meta.width, height: meta.height };
}

export async function findStagedInput(paths: LinkPaths, hash: string): Promise<StagedInput | null> {
  const names = await fs.readdir(paths.inputsDir).catch(() => [] as string[]);
  const name = names.find((n) => INPUT_NAME.exec(n)?.[1] === hash);
  if (!name) return null;
  const file = path.join(paths.inputsDir, name);
  const meta = await sharp(file).metadata();
  return { hash, file, width: meta.width ?? 0, height: meta.height ?? 0 };
}

/** Removes staged inputs other than the ones named, keeping the newest few. */
export async function pruneInputs(paths: LinkPaths, keep: Array<string | null | undefined>): Promise<void> {
  const names = (await fs.readdir(paths.inputsDir).catch(() => [] as string[])).filter((n) => INPUT_NAME.test(n));
  const stats = await Promise.all(names.map(async (n) => ({ n, t: (await fs.stat(path.join(paths.inputsDir, n))).mtimeMs })));
  stats.sort((a, b) => b.t - a.t);
  const wanted = new Set(keep.filter(Boolean));
  for (const [i, s] of stats.entries()) {
    if (i < KEEP_INPUTS || wanted.has(INPUT_NAME.exec(s.n)![1])) continue;
    await fs.rm(path.join(paths.inputsDir, s.n), { force: true });
  }
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

export interface DocInfo {
  width: number;
  height: number;
  inputLayer: { id: number; hash: string | null; linked: boolean } | null;
  stamp: string;
}

export async function fileStamp(file: string): Promise<string | null> {
  try {
    const s = await fs.stat(file);
    return `${Math.round(s.mtimeMs)}-${s.size}`;
  } catch {
    return null;
  }
}

interface ManifestLayer {
  id: number;
  name: string;
  content?: { kind?: string; source?: { kind?: string; file_name?: string; path?: string } };
  [k: string]: unknown;
}

function* walkLayers(value: unknown): Generator<ManifestLayer> {
  if (Array.isArray(value)) {
    for (const v of value) yield* walkLayers(v);
  } else if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (typeof o.id === "number" && typeof o.name === "string" && "content" in o) yield o as ManifestLayer;
    for (const [k, v] of Object.entries(o)) {
      if (k === "layers" || k === "children" || k === "content") yield* walkLayers(v);
    }
  }
}

/** What the document holds, read from its manifest (no PhotoCraft needed). */
export async function readDocInfo(doc: string, layerId?: number | null): Promise<DocInfo> {
  const stamp = await fileStamp(doc);
  if (!stamp) throw new Error(`No document at ${doc}`);
  const raw = await readZipEntry(doc, "manifest.json");
  if (!raw) throw new Error("The document has no manifest (not a .pcraft?)");
  const m = JSON.parse(raw.toString("utf8")) as { document: { size: { width: number; height: number }; layers: unknown } };
  const smart = [...walkLayers(m.document.layers)].filter((l) => l.content?.kind === "smart");
  const layer =
    (layerId != null ? smart.find((l) => l.id === layerId) : undefined) ?? smart.find((l) => l.name === INPUT_LAYER_NAME) ?? null;
  let inputLayer: DocInfo["inputLayer"] = null;
  if (layer) {
    const src = layer.content?.source ?? {};
    const name = src.kind === "linked" ? path.basename(src.path ?? "") : src.file_name ?? "";
    inputLayer = { id: layer.id, hash: INPUT_NAME.exec(name)?.[1] ?? null, linked: src.kind === "linked" };
  }
  return { width: m.document.size.width, height: m.document.size.height, inputLayer, stamp };
}

/** Waits until the file stops changing (a save in progress), then checks it opens as a zip. */
export async function settledStamp(file: string, waitMs = 300): Promise<string | null> {
  for (let i = 0; i < 10; i++) {
    const a = await fileStamp(file);
    await new Promise((r) => setTimeout(r, waitMs));
    const b = await fileStamp(file);
    if (a && a === b) {
      try {
        if (await readZipEntry(file, "manifest.json")) return b;
      } catch {
        /* still being written */
      }
    }
  }
  return null;
}

/** Saves the session's active document over `target`, only when target has not changed since `stamp`. */
async function saveOver(s: HeadlessSession, paths: LinkPaths, target: string, stamp: string | null): Promise<void> {
  const tmp = path.join(paths.root, `.${path.basename(target, ".pcraft")}.${process.pid}-${Date.now()}.pcraft`);
  try {
    await s.call("doc.save", { path: tmp });
    if ((await fileStamp(target)) !== stamp) throw new DocumentChangedError();
    await fs.rename(tmp, target);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

function sameShape(a: [number, number], b: [number, number]): boolean {
  const ra = a[0] / a[1];
  const rb = b[0] / b[1];
  return Math.abs(ra - rb) / ra < SAME_SHAPE_TOLERANCE;
}

/** A new document at the input's size: the input as a locked Smart Object at the bottom, nothing else. */
export async function createDocument(paths: LinkPaths, input: StagedInput): Promise<DocInfo> {
  if (existsSync(paths.doc)) throw new Error(`${path.basename(paths.doc)} exists already.`);
  await withSession(paths.root, async (s) => {
    await s.call("doc.new", { width: input.width, height: input.height, mode: "rgb", background: "white", name: path.basename(paths.doc, ".pcraft") });
    const d = await s.call<{ layers: Array<{ id: number }> }>("doc.inspect");
    const background = d.layers[0].id;
    const placed = await s.call<{ layer: number }>("doc.place", { path: input.file, fit: false, scale: 100 });
    await s.exec("layer.renameLayer", { layer: placed.layer, name: INPUT_LAYER_NAME });
    await s.exec("layer.delete", { layer: background });
    await s.exec("layer.select", { layer: placed.layer, mode: "replace" });
    await s.exec("layer.lockLayers", { position: true, pixels: true });
    await saveOver(s, paths, paths.doc, null);
  });
  return readDocInfo(paths.doc);
}

export interface ApplyResult {
  layerId: number;
  resized: { from: [number, number]; to: [number, number] } | null;
  fitted: boolean;
}

/**
 * Puts `input` into the document's input layer. The layers above, their masks and the input
 * layer's own mask stay. A bigger or smaller input of the same shape resizes the whole document
 * first (the edits scale with it); another shape is refused (ShapeChangedError).
 */
export async function applyInput(paths: LinkPaths, input: StagedInput, layerId?: number | null): Promise<ApplyResult> {
  const info = await readDocInfo(paths.doc, layerId);
  if (!info.inputLayer) throw new InputLayerMissingError();
  const from: [number, number] = [info.width, info.height];
  const to: [number, number] = [input.width, input.height];
  const resize = from[0] !== to[0] || from[1] !== to[1];
  if (resize && !sameShape(from, to)) throw new ShapeChangedError(from, to);
  const id = info.inputLayer.id;
  let fitted = false;
  await withSession(paths.root, async (s) => {
    await s.call("doc.open", { path: paths.doc });
    if (resize) await s.exec("image.imageSize", { width: to[0], height: to[1] });
    await s.call("doc.replaceSmartObject", { path: input.file, layer: id });
    const d = await s.call<{ width: number; height: number; layers: Array<{ id: number; bounds: number[]; hasMask: boolean }> }>("doc.inspect");
    const l = findLayer(d.layers, id);
    if (!l) throw new InputLayerMissingError();
    const [x, y, w, h] = l.bounds;
    if (x !== 0 || y !== 0 || w !== d.width || h !== d.height) {
      // The Smart Object keeps its transform; fit it to the canvas. Its mask is unlinked first,
      // or it would move with the layer, and the lock is lifted for the transform.
      await s.exec("layer.select", { layer: id, mode: "replace" });
      if (l.hasMask) await s.exec("layer.layerMask.linked", { layer: id, linked: false });
      await s.exec("layer.lockLayers", { position: false, pixels: false });
      await s.exec("edit.transform", { layer: id, quad: [[0, 0], [d.width, 0], [d.width, d.height], [0, d.height]] });
      await s.exec("layer.lockLayers", { position: true, pixels: true });
      if (l.hasMask) await s.exec("layer.layerMask.linked", { layer: id, linked: true });
      fitted = true;
    }
    await saveOver(s, paths, paths.doc, info.stamp);
  });
  return { layerId: id, resized: resize ? { from, to } : null, fitted };
}

function findLayer<T extends { id: number }>(layers: T[], id: number): T | undefined {
  for (const l of layers) {
    if (l.id === id) return l;
    const kids = (l as unknown as { layers?: T[]; children?: T[] }).layers ?? (l as unknown as { children?: T[] }).children;
    if (Array.isArray(kids)) {
      const k = findLayer(kids, id);
      if (k) return k;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

export interface RenderedOutput {
  id: string;
  file: string;
  width: number;
  height: number;
  stamp: string;
}

const outputPrefix = (paths: LinkPaths) => `pcl-${paths.nodeKey}-`;

/** The flattened document in generations/ (reused when this version was rendered before). */
export async function renderOutput(paths: LinkPaths, stamp: string): Promise<RenderedOutput> {
  const id = outputPrefix(paths) + crypto.createHash("sha256").update(stamp).digest("hex").slice(0, 12);
  const file = path.join(paths.generations, `${id}.png`);
  if (!existsSync(file)) {
    const tmp = path.join(paths.generations, `.${id}.partial.png`);
    try {
      await convertFlat(paths.doc, tmp);
      await fs.rename(tmp, file);
    } finally {
      await fs.rm(tmp, { force: true });
    }
  }
  const meta = await sharp(file).metadata();
  await pruneOutputs(paths, id);
  return { id, file, width: meta.width ?? 0, height: meta.height ?? 0, stamp };
}

async function pruneOutputs(paths: LinkPaths, current: string): Promise<void> {
  const prefix = outputPrefix(paths);
  const names = (await fs.readdir(paths.generations).catch(() => [] as string[])).filter((n) => n.startsWith(prefix) && n.endsWith(".png"));
  const stats = await Promise.all(names.map(async (n) => ({ n, t: (await fs.stat(path.join(paths.generations, n))).mtimeMs })));
  stats.sort((a, b) => b.t - a.t);
  for (const [i, s] of stats.entries()) {
    if (i < KEEP_OUTPUTS || s.n === `${current}.png`) continue;
    await fs.rm(path.join(paths.generations, s.n), { force: true });
  }
}

/** The document's own 1024 px preview (stored in every .pcraft), as PNG bytes. */
export async function readPreview(doc: string): Promise<Buffer | null> {
  return readZipEntry(doc, "composite/preview.png");
}
