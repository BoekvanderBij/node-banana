/**
 * One image per input (fork-only, claude-canvas, Boek 15 Dec 2026). Pure, so the store, the nodes and the tests share it.
 *
 * - Numbered nodes (generate image, LLM, script, mask to changes) take a list of images. Each image has its own input:
 *   `image` is image 1, `image-s2` image 2, and so on, with one empty input below the last. A wire dropped on a filled
 *   input replaces that input's wire in place (same input, same number), as in Figma Weave; a wire dropped on the empty
 *   input, or sent with IMAGE_APPEND (a drop on the node body, a tool that names no input), goes below the last image.
 *   The same output may feed two inputs of one node. The number shown is the rank, so removing image 2 moves the ones
 *   below it up without rewriting any wire. The model receives the images in that order. (Boek, 15 Dec 2026)
 * - Compare keeps its own A/B/C rule (compareSlots.ts).
 * - Every other node's image input, a router's included, holds one image: a new wire replaces the old one.
 * - Nodes whose inputs are built from a model schema or that collect many images (video, 3D, GIF, gallery, video
 *   stitch, ComfyUI) are left as they are.
 */
import type { Connection } from "@xyflow/react";
import { resolveCompareSlot } from "./compareSlots";

type EdgeLike = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  data?: Record<string, unknown>;
};
type NodeLike = { id: string; type?: string };

/** Nodes with numbered image inputs; `max` and `labels` where the node gives them a role. */
export const NUMBERED: Record<string, { max?: number; labels?: string[] }> = {
  nanoBanana: {},
  llmGenerate: {},
  script: {},
  maskChanges: { max: 2, labels: ["Original", "Edit"] },
};

/** Left alone: inputs from a model schema, or collectors of many images. */
const EXEMPT = new Set(["generateVideo", "generate3d", "gifEncoder", "outputGallery", "videoStitch", "comfyApp"]);

export const isNumbered = (type: string | undefined) => !!type && type in NUMBERED;

/** `image` → 1, `image-s7` → 7, anything else → 0 (not a numbered image input). */
export function slotIndex(handle: string | null | undefined): number {
  if (!handle || handle === "image") return 1;
  const m = /^image-s(\d+)$/.exec(handle);
  return m ? Number(m[1]) : 0;
}
export const slotHandle = (k: number) => (k <= 1 ? "image" : `image-s${k}`);

/** fork-only: ask for "below the last image" on a numbered node (never rendered as a handle). */
export const IMAGE_APPEND = "image-append";

const isImageInput = (h: string | null | undefined) => !!h && (h === "image" || h.startsWith("image-"));
const isLoop = (e: EdgeLike) => !!e.data?.isLoop;
const sameSource = (e: EdgeLike, c: Connection) =>
  e.source === c.source && (e.sourceHandle || null) === (c.sourceHandle || null);

/**
 * Where a new wire goes. `connection` null = nothing to do (the same output is already wired into that input);
 * `remove` = edges to take out first.
 */
export function routeImageConnection(
  conn: Connection,
  nodes: NodeLike[],
  edges: EdgeLike[]
): { connection: Connection | null; remove: string[] } {
  const type = nodes.find((n) => n.id === conn.target)?.type;
  if (!type || EXEMPT.has(type)) return { connection: conn, remove: [] };
  if (type === "imageCompare") return resolveCompareSlot(conn, edges);

  // a router's generic input takes the type of what is wired in
  let handle = conn.targetHandle;
  if (type === "router" && handle === "generic-input" && isImageInput(conn.sourceHandle)) handle = "image";
  if (!isImageInput(handle)) return { connection: conn, remove: [] };

  const into = edges.filter((e) => e.target === conn.target && !isLoop(e));

  if (isNumbered(type) && (handle === IMAGE_APPEND || slotIndex(handle) > 0)) {
    const used = into.map((e) => slotIndex(e.targetHandle)).filter((k) => k > 0);
    if (handle !== IMAGE_APPEND) {
      const k = slotIndex(handle);
      const on = into.filter((e) => slotIndex(e.targetHandle) === k);
      if (on.some((e) => sameSource(e, conn))) return { connection: null, remove: [] }; // already there
      // a filled input: the new wire takes its place, same input, same number
      if (on.length) return { connection: { ...conn, targetHandle: slotHandle(k) }, remove: on.map((e) => e.id) };
      // the empty input: append below the last
    }
    const max = NUMBERED[type].max;
    if (max && used.length >= max) {
      // full: the new image replaces the last one
      const last = Math.max(...used);
      const lastHandle = slotHandle(last);
      return {
        connection: { ...conn, targetHandle: lastHandle },
        remove: into.filter((e) => slotIndex(e.targetHandle) === last).map((e) => e.id),
      };
    }
    const next = used.length ? Math.max(...used) + 1 : 1;
    return { connection: { ...conn, targetHandle: slotHandle(next) }, remove: [] };
  }

  // one image per input: replace what is there
  const on = into.filter((e) => (e.targetHandle || "image") === handle);
  if (on.some((e) => sameSource(e, conn))) return { connection: null, remove: [] };
  return { connection: { ...conn, targetHandle: handle }, remove: on.map((e) => e.id) };
}

export type Slot = { handle: string; number: number; count: number; edges: EdgeLike[] };

/**
 * The image inputs of a numbered node in order, with the number each starts at (several wires on one input, from
 * before this rule, count as a range) and the handle for the next empty input (null when the node is full).
 */
export function orderSlots(nodeType: string | undefined, nodeId: string, edges: EdgeLike[]): { slots: Slot[]; empty: string | null } {
  const into = edges.filter((e) => e.target === nodeId && !isLoop(e) && slotIndex(e.targetHandle) > 0);
  const byHandle = new Map<string, EdgeLike[]>();
  for (const e of into) {
    const h = slotHandle(slotIndex(e.targetHandle));
    byHandle.set(h, [...(byHandle.get(h) || []), e]);
  }
  const handles = [...byHandle.keys()].sort((a, b) => slotIndex(a) - slotIndex(b));
  let n = 1;
  const slots = handles.map((h) => {
    const es = byHandle.get(h)!;
    const s = { handle: h, number: n, count: es.length, edges: es };
    n += es.length;
    return s;
  });
  const max = nodeType ? NUMBERED[nodeType]?.max : undefined;
  const top = handles.length ? slotIndex(handles[handles.length - 1]) : 0;
  const empty = max && slots.length >= max ? null : slotHandle(top + 1);
  return { slots, empty };
}

/** Edges into a numbered node, sorted so images arrive in slot order (stable within a slot). */
export function sortBySlot<E extends EdgeLike>(edges: E[]): E[] {
  return edges
    .map((e, i) => ({ e, i, k: slotIndex(e.targetHandle) || Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.e);
}

/**
 * On load: wires that share one image input of a numbered node are spread over image 1, 2, 3 in their saved order,
 * which is the order the model received them in. Other edges are returned as they were.
 */
export function migrateImageSlots<E extends EdgeLike>(nodes: NodeLike[], edges: E[]): E[] {
  const numbered = new Set(nodes.filter((n) => isNumbered(n.type)).map((n) => n.id));
  const next = new Map<string, number>();
  const seenHandle = new Map<string, Set<string>>();
  let changed = false;
  const out = edges.map((e) => {
    if (!numbered.has(e.target) || isLoop(e) || slotIndex(e.targetHandle) === 0) return e;
    const k = slotIndex(e.targetHandle);
    const seen = seenHandle.get(e.target) || new Set<string>();
    seenHandle.set(e.target, seen);
    const h = slotHandle(k);
    if (!seen.has(h)) {
      seen.add(h);
      next.set(e.target, Math.max(next.get(e.target) || 0, k));
      return e;
    }
    // a second wire on the same input: give it the next free number
    const free = (next.get(e.target) || 0) + 1;
    next.set(e.target, free);
    const nh = slotHandle(free);
    seen.add(nh);
    changed = true;
    return { ...e, targetHandle: nh, id: `edge-${e.source}-${e.target}-${e.sourceHandle || "default"}-${nh}` };
  });
  return changed ? out : edges;
}
