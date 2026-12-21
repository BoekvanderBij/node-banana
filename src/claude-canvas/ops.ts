/**
 * Claude Canvas ops (browser side). One entry per op; see claude-canvas/README.md.
 *
 * Every op goes through the store's own actions, so undo, autosave and the project file keep
 * working. To add an op: add an entry to OPS and a line to the README table.
 */
import { firstFreeCompareSlot } from "./compareSlots"; // fork-only
import { IMAGE_APPEND, isNumbered } from "./imageSlots"; // fork-only
import type { NodeGroup } from "@/types";
import type { NodeChange, ReactFlowInstance } from "@xyflow/react";
import { useWorkflowStore, isFullRunActive } from "@/store/workflowStore";
import type { NodeType, WorkflowNode, WorkflowNodeData } from "@/types";
import { getMediaDimensions } from "@/utils/nodeDimensions"; // fork-only: normalize
import { getSourceOutput } from "@/store/utils/connectedInputs"; // fork-only: output by handle
import { IMAGE_NODE_WIDTH, isImageNode, checkImageWidth } from "./imageWidth"; // fork-only: one width for image nodes

export interface OpContext {
  /** "$name" → node id, for refs made earlier in the same batch */
  refs: Map<string, string>;
  flow: ReactFlowInstance | null;
}

type Args = Record<string, unknown>;
type OpFn = (args: Args, ctx: OpContext) => Promise<unknown> | unknown;

const store = () => useWorkflowStore.getState();

/** fork-only: the standard width of image nodes, and the height each type adds below its image */
const STD_W = IMAGE_NODE_WIDTH;
const CHROME: Record<string, number> = { imageInput: 0, nanoBanana: 2, imageCompare: 50 };
function parseRatio(v: unknown): number {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(v ?? ""));
  return m ? Number(m[1]) / Number(m[2]) : 1.5;
}

function nodeId(value: unknown, ctx: OpContext): string {
  if (typeof value !== "string" || !value) throw new Error("A node id is required.");
  const id = value.startsWith("$") ? ctx.refs.get(value.slice(1)) : value;
  if (!id) throw new Error(`Unknown ref ${value}.`);
  if (!store().nodes.some((n) => n.id === id)) throw new Error(`No node ${id} on the canvas.`);
  return id;
}

function short(v: unknown): unknown {
  if (typeof v === "string") {
    if (v.startsWith("data:")) return `<data url, ${Math.round(v.length / 1024)} kB>`;
    return v.length > 400 ? v.slice(0, 400) + "…" : v;
  }
  return v;
}

/** The compact view of one node that `state` returns. */
function describe(n: WorkflowNode) {
  const d = n.data as Record<string, unknown>;
  const model = d.selectedModel as { provider?: string; modelId?: string } | undefined;
  const out: Record<string, unknown> = {
    id: n.id,
    type: n.type,
    title: d.customTitle || undefined,
    x: Math.round(n.position.x),
    y: Math.round(n.position.y),
  };
  // fork-only: drawn size, so claude-canvas/lint.py can check overlaps and gaps
  // the set size first: React Flow measures only nodes drawn on screen, so `measured` is stale off screen (16 Dec)
  const w = n.width ?? (n.style?.width as number | undefined) ?? n.measured?.width;
  const h = n.height ?? (n.style?.height as number | undefined) ?? n.measured?.height;
  if (typeof w === "number") out.w = Math.round(w);
  if (typeof h === "number") out.h = Math.round(h);
  if (isImageNode(n.type)) out.std = IMAGE_NODE_WIDTH; // fork-only (20 Dec 2026): lint.py checks image nodes against it
  if (n.parentId || n.groupId || d.groupId) out.group = n.groupId ?? d.groupId ?? n.parentId; // fork-only (fold groups): groupId lives on the node
  if (model?.modelId) out.model = `${model.provider}:${model.modelId}`;
  for (const key of ["prompt", "inputPrompt", "filename", "status", "error", "parameters", "script", "params"]) {
    if (d[key] !== undefined && d[key] !== null && d[key] !== "") out[key] = short(d[key]);
  }
  if (n.type === "cropBox") { // fork-only: lint.py checks the crop's shape against the model it feeds (21 Dec 2026)
    out.crop = { mode: d.mode ?? "free", model: d.model ?? "nb21", box: d.box ?? null };
  }
  if (n.type === "note") { // fork-only: notes are read in full
    out.text = d.text ?? "";
    out.color = d.color;
  }
  const hasOutput = !!(d.outputImage || d.outputImageRef || d.outputVideo || d.outputText);
  if (hasOutput) out.hasOutput = true;
  const shown = (d.imageHistory as { warning?: string }[] | undefined)?.[(d.selectedHistoryIndex as number) ?? 0];
  if (shown?.warning) out.warning = shown.warning; // fork-only: a Kie file that may hold less detail (21 Dec 2026)
  return out;
}

function ensureNotRunning(id: string) {
  const s = store();
  if (s.isRunning && (s.currentNodeIds ?? []).includes(id)) {
    throw new Error(`${id} is running right now; change it after the run.`);
  }
}

// fork-only (fold groups): unfolds the folded groups these nodes are in, so they can be seen.
function unfoldGroupsOf(ids: string[]): boolean {
  const s = store();
  const gids = new Set<string>();
  for (const id of ids) {
    const g = s.nodes.find((n) => n.id === id)?.groupId;
    if (g && s.groups[g]?.collapsed) gids.add(g);
  }
  if (gids.size) s.setAllGroupsCollapsed(false, [...gids]);
  return gids.size > 0;
}

export const OPS: Record<string, OpFn> = {
  /** What is on the canvas. */
  state: () => {
    const s = store();
    return {
      project: s.workflowName,
      path: s.saveDirectoryPath,
      edgeStyle: s.edgeStyle,
      generationsPath: s.generationsPath, // fork-only (21 Dec 2026): where this project's runs are saved
      running: s.isRunning,
      runningNodes: s.currentNodeIds,
      nodes: s.nodes.map(describe),
      edges: s.edges.map((e) => ({ id: e.id, from: e.source, fromHandle: e.sourceHandle, to: e.target, toHandle: e.targetHandle })),
      groups: Object.values(s.groups ?? {}).map((g) => ({ id: g.id, name: g.name, ...(g.collapsed ? { collapsed: true } : {}) })), // fork-only (fold groups)
    };
  },

  /** Full data of one node (data URLs shortened). */
  get_node: (a, ctx) => {
    const id = nodeId(a.id, ctx);
    const n = store().nodes.find((x) => x.id === id)!;
    const data = Object.fromEntries(Object.entries(n.data as Record<string, unknown>).map(([k, v]) => [k, short(v)]));
    return { id, type: n.type, position: n.position, data };
  },

  /** {type, x, y, data, ref, title} */
  add_node: (a, ctx) => {
    const type = a.type as NodeType;
    if (!type) throw new Error("add_node needs a type.");
    const data = { ...((a.data as Partial<WorkflowNodeData>) ?? {}) } as Record<string, unknown>;
    if (a.title) data.customTitle = a.title;
    const id = store().addNode(type, { x: Number(a.x ?? 0), y: Number(a.y ?? 0) }, data as Partial<WorkflowNodeData>);
    if (typeof a.ref === "string") ctx.refs.set(a.ref, id);
    if (isImageNode(type)) {         // fork-only: image nodes arrive at the standard width (ImageFit sets the height)
      const z = { width: STD_W, height: Math.round(STD_W / 1.5 + (CHROME[type as string] ?? 0)) };
      useWorkflowStore.setState((s) => ({
        nodes: s.nodes.map((n) => (n.id === id ? { ...n, ...z, style: { ...n.style, ...z } } : n)),
      }));
    }
    return { id };
  },

  /** {id, width, height} — sets a node's size (fork-only, 11 Dec 2026) */
  resize: (a, ctx) => {
    const id = nodeId(a.id, ctx);
    const w = Number(a.width), h = Number(a.height);
    if (!(w > 0) || !(h > 0)) throw new Error("resize needs width and height in pixels.");
    checkImageWidth(store().nodes.find((n) => n.id === id)?.type, w, id);
    const z = { width: Math.round(w), height: Math.round(h) };
    useWorkflowStore.setState((s) => ({
      nodes: s.nodes.map((n) => (n.id === id ? { ...n, ...z, style: { ...n.style, ...z } } : n)),
    }));
    return { id, ...z };
  },

  /** {id, data, title} — merges into the node's data */
  update_node: (a, ctx) => {
    const id = nodeId(a.id, ctx);
    ensureNotRunning(id);
    const data = { ...((a.data as Record<string, unknown>) ?? {}) };
    if (a.title !== undefined) data.customTitle = a.title;
    store().updateNodeData(id, data as Partial<WorkflowNodeData>);
    return { id };
  },

  /** {id, provider='kie', modelId, params} — picks a model on a generate node, schema defaults + params */
  set_model: async (a, ctx) => {
    const id = nodeId(a.id, ctx);
    ensureNotRunning(id);
    const provider = (a.provider as string) || "kie";
    const modelId = a.modelId as string;
    if (!modelId) throw new Error("set_model needs a modelId.");
    const list = await fetch(`/api/models?provider=${provider}`).then((r) => r.json());
    const model = (list.models ?? []).find((m: { id: string }) => m.id === modelId);
    if (!model) throw new Error(`Model ${provider}:${modelId} is not in Node Banana's list.`);
    const schema = await fetch(`/api/models/${encodeURIComponent(modelId)}?provider=${provider}`).then((r) => r.json());
    const defaults: Record<string, unknown> = {};
    for (const p of schema.parameters ?? []) if (p.default !== undefined) defaults[p.name] = p.default;
    const parameters = { ...defaults, ...((a.params as Record<string, unknown>) ?? {}) };
    store().updateNodeData(id, {
      selectedModel: { provider, modelId, displayName: model.name, capabilities: model.capabilities },
      parameters,
    } as Partial<WorkflowNodeData>);
    return { id, model: model.name, parameters };
  },

  /** {from, to, fromHandle='image', toHandle=fromHandle} */
  connect: (a, ctx) => {
    const source = nodeId(a.from, ctx);
    const target = nodeId(a.to, ctx);
    const sourceHandle = (a.fromHandle as string) || "image";
    const targetType = store().nodes.find((n) => n.id === target)?.type;
    const isCompare = targetType === "imageCompare";
    // no input named: a compare gets the first empty letter, a numbered node appends below the last image; a named
    // input is used as given (a filled one is replaced, imageSlots.ts)
    const targetHandle = (a.toHandle as string) || (isCompare ? firstFreeCompareSlot(target, store().edges)
      : isNumbered(targetType) && sourceHandle === "image" ? IMAGE_APPEND : sourceHandle);
    const before = new Set(store().edges.map((e) => e.id));
    store().onConnect({ source, target, sourceHandle, targetHandle });
    // an image wire's input is chosen by the store: take the wire just made, else the one already there
    const isImg = (h: string | null | undefined) => !!h && (h === "image" || h.startsWith("image-") || h === "generic-input");
    const match = (e: { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }) =>
      e.source === source && e.target === target && e.sourceHandle === sourceHandle &&
      (e.targetHandle === targetHandle || (isImg(targetHandle) && isImg(e.targetHandle)));
    const edge = store().edges.find((e) => !before.has(e.id) && match(e)) ??
      store().edges.find((e) => match(e) && (targetHandle === IMAGE_APPEND || e.targetHandle === targetHandle)) ??
      store().edges.find(match);
    if (!edge) throw new Error(`Node Banana refused the connection ${source}.${sourceHandle} → ${target}.${targetHandle}.`);
    return { edge: edge.id, toHandle: edge.targetHandle };
  },

  /** {edge} or {from, to} */
  disconnect: (a, ctx) => {
    const s = store();
    const edges = a.edge
      ? s.edges.filter((e) => e.id === a.edge)
      : s.edges.filter((e) => e.source === nodeId(a.from, ctx) && e.target === nodeId(a.to, ctx));
    edges.forEach((e) => s.removeEdge(e.id));
    return { removed: edges.map((e) => e.id) };
  },

  remove_node: (a, ctx) => {
    const id = nodeId(a.id, ctx);
    ensureNotRunning(id);
    store().removeNode(id);
    return { removed: id };
  },

  /** {id, x, y} */
  move_node: (a, ctx) => {
    const id = nodeId(a.id, ctx);
    store().onNodesChange([{ type: "position", id, position: { x: Number(a.x), y: Number(a.y) } } as NodeChange<WorkflowNode>]);
    return { id };
  },

  /** {nodes:[{id, x, y, w?, h?}]} — places (and sizes) many nodes in one step */
  layout: (a, ctx) => {
    const items = ((a.nodes as Record<string, unknown>[]) ?? []).map((n) => ({
      id: nodeId(n.id, ctx), x: Number(n.x), y: Number(n.y),
      w: n.w == null ? null : Number(n.w), h: n.h == null ? null : Number(n.h),
    }));
    const types = new Map(store().nodes.map((n) => [n.id, n.type]));
    for (const i of items) checkImageWidth(types.get(i.id), i.w, i.id); // fork-only (20 Dec 2026): one width
    const byId = new Map(items.map((i) => [i.id, i]));
    useWorkflowStore.setState((s) => ({
      nodes: s.nodes.map((n) => {
        const i = byId.get(n.id);
        if (!i) return n;
        const cur = (k: "width" | "height") => (n[k] as number) ?? (n.style?.[k] as number) ?? (n.measured?.[k] as number);
        const w = i.w ?? cur("width"), h = i.h ?? cur("height");
        const size = i.w != null || i.h != null ? { width: w, height: h, style: { ...n.style, width: w, height: h } } : {};
        return { ...n, position: { x: i.x, y: i.y }, ...size };
      }),
      hasUnsavedChanges: true,
    }));
    return { placed: items.length };
  },

  /** {width=960, ids?} — one width for every image node, height from its own image (fork-only, 10 Dec 2026).
   *  Image, generate and compare nodes get `width`; the height follows the image they show, or the
   *  aspect-ratio setting of a generate node that has no output yet (3:2 when unknown). Prompts get 640 x 300. */
  normalize: async (a, ctx) => {
    const W = Number(a.width ?? STD_W);
    if (W !== STD_W) throw new Error(`normalize: every image node is ${STD_W} wide; leave width out.`); // fork-only (20 Dec 2026)
    const ids = a.ids ? new Set((a.ids as unknown[]).map((i) => nodeId(i, ctx))) : null;
    const sizes = new Map<string, { width: number; height: number }>();
    for (const n of store().nodes) {
      if (ids && !ids.has(n.id)) continue;
      if (n.type === "prompt") { sizes.set(n.id, { width: 480, height: 300 }); continue; } // compact layout, 21 Dec 2026
      if (!((n.type as string) in CHROME)) continue; // the other image node types: ImageFit sizes them
      const d = n.data as Record<string, unknown>;
      const media = (d.image ?? d.outputImage ?? d.imageA ?? d.imageB) as string | null | undefined;
      const dims = await getMediaDimensions(media).catch(() => null);
      const params = (d.parameters ?? {}) as Record<string, unknown>;
      const ar = dims ? dims.width / dims.height : parseRatio(params.aspect_ratio ?? d.aspectRatio);
      sizes.set(n.id, { width: W, height: Math.round(W / ar + CHROME[n.type as string]) });
    }
    useWorkflowStore.setState((s) => ({
      nodes: s.nodes.map((n) => {
        const z = sizes.get(n.id);
        return z ? { ...n, width: z.width, height: z.height, style: { ...n.style, ...z } } : n;
      }),
      hasUnsavedChanges: true,
    }));
    return { sized: sizes.size, width: W };
  },

  /** {id} or {all:true} — removes groups; their nodes stay where they are */
  ungroup: (a) => {
    const s = store();
    const ids = a.all ? Object.keys(s.groups ?? {}) : [String(a.id)];
    for (const id of ids) s.deleteGroup(id);
    return { removed: ids };
  },

  /** {ids, name} */
  group: (a, ctx) => {
    const ids = ((a.ids as unknown[]) ?? []).map((v) => nodeId(v, ctx));
    const groupId = store().createGroup(ids);
    if (a.name) store().updateGroup(groupId, { name: String(a.name) });
    if (a.color) store().updateGroup(groupId, { color: String(a.color) as NodeGroup["color"] }); // fork-only
    if (a.collapsed) store().setGroupCollapsed(groupId, true); // fork-only (fold groups)
    return { group: groupId, ...(a.color ? { color: a.color } : {}) };
  },

  /** {style="angular"} — the project's wires: elbow lines (angular) or curved (fork-only, 21 Dec 2026) */
  edge_style: (a) => {
    store().setEdgeStyle(a.style === "curved" ? "curved" : "angular");
    return { edgeStyle: store().edgeStyle };
  },

  /** {ids?, padding=40} — fits each group's frame to its own nodes; a group with no nodes is removed (fork-only, 16 Dec 2026) */
  fit_groups: (a) => {
    const pad = Number(a.padding ?? 40);
    const s = store();
    const want = a.ids ? new Set((a.ids as unknown[]).map(String)) : null;
    const fitted: string[] = [], removed: string[] = [];
    for (const g of Object.values(s.groups ?? {})) {
      if (want && !want.has(g.id)) continue;
      const ns = s.nodes.filter((n) => (n.groupId ?? (n.data as Record<string, unknown>)?.groupId) === g.id);
      if (!ns.length) { s.deleteGroup(g.id); removed.push(g.id); continue; }
      // the set size first: React Flow measures only nodes drawn on screen
      const w = (n: (typeof ns)[number]) => (n.width ?? (n.style?.width as number) ?? n.measured?.width ?? 300) as number;
      const h = (n: (typeof ns)[number]) => (n.height ?? (n.style?.height as number) ?? n.measured?.height ?? 280) as number;
      const x0 = Math.min(...ns.map((n) => n.position.x)), y0 = Math.min(...ns.map((n) => n.position.y));
      const x1 = Math.max(...ns.map((n) => n.position.x + w(n))), y1 = Math.max(...ns.map((n) => n.position.y + h(n)));
      s.updateGroup(g.id, { position: { x: x0 - pad, y: y0 - pad }, size: { width: x1 - x0 + 2 * pad, height: y1 - y0 + 2 * pad } });
      fitted.push(g.id);
    }
    return { fitted: fitted.length, removed };
  },

  /** {ids, group} — puts these nodes into an existing group (fork-only) */
  add_to_group: (a, ctx) => {
    const ids = ((a.ids as unknown[]) ?? []).map((v) => nodeId(v, ctx));
    const groupId = String(a.group ?? "");
    if (!store().groups[groupId]) throw new Error(`No group ${groupId}.`);
    store().addNodesToGroup(ids, groupId);
    return { group: groupId, added: ids.length };
  },

  /** {ids} — selects these nodes (and only these) so Boek sees what changed */
  select: (a, ctx) => {
    const ids = new Set(((a.ids as unknown[]) ?? []).map((v) => nodeId(v, ctx)));
    unfoldGroupsOf([...ids]); // fork-only (fold groups): a hidden node is never selected
    store().onNodesChange(store().nodes.map((n) => ({ type: "select", id: n.id, selected: ids.has(n.id) }) as NodeChange<WorkflowNode>));
    return { selected: [...ids] };
  },

  /** {ids?} — zooms the view to these nodes, or to everything */
  fit: (a, ctx) => {
    const ids = ((a.ids as unknown[]) ?? []).map((v) => nodeId(v, ctx));
    const fit = () => ctx.flow?.fitView({ nodes: ids.length ? ids.map((id) => ({ id })) : undefined, padding: 0.25, duration: 400 });
    // fork-only (fold groups): fold boxes hide their nodes; fit once the unfolded nodes are drawn
    if (unfoldGroupsOf(ids)) setTimeout(fit, 120); else fit();
    return { fitted: ids.length || "all" };
  },

  /** {ids, confirmed:true} — runs these nodes side by side. Costs money: the CLI asks --yes. */
  run: (a, ctx) => {
    const s = store();
    const ids = ((a.ids as unknown[]) ?? []).map((v) => nodeId(v, ctx));
    if (ids.length === 0) throw new Error("run needs ids.");
    // One node runs on its own and may overlap other single-node runs; several go as one
    // selection run, which needs the canvas idle.
    if (ids.length === 1 ? isFullRunActive(s) || s.currentNodeIds.includes(ids[0]) : s.isRunning) {
      throw new Error("A run is already going; wait for it or stop it.");
    }
    // Only local, free node types may run without Boek's yes
    const FREE = new Set(["script", "maskChanges", "cropBox", "pasteBack", "imageResize", "prompt", "imageInput", "annotation", "array", "router", "promptConstructor", "sceneCamera", "photocraftLink"]); // sceneCamera: local Blender, photocraftLink: local PhotoCraft (fork-only)
    const paid = ids.filter((id) => !FREE.has(s.nodes.find((n) => n.id === id)?.type ?? ""));
    if (paid.length && a.confirmed !== true) {
      throw new Error(`${paid.join(", ")} can cost money: send confirmed:true (nb.py run --yes) only after Boek's yes.`);
    }
    if (ids.length === 1) void s.regenerateNode(ids[0]);
    else void s.executeSelectedNodes(ids);
    return { started: ids };
  },

  stop: () => {
    store().stopWorkflow();
    return { stopped: true };
  },

  /** {id, handle?} — the node's current output: data URL, URL or a file ref; `handle` picks one of several outputs */
  output: (a, ctx) => {
    const id = nodeId(a.id, ctx);
    const s = store();
    const node = s.nodes.find((n) => n.id === id)!;
    const d = node.data as Record<string, unknown>;
    const byHandle = typeof a.handle === "string" && a.handle ? getSourceOutput(node, a.handle) : null; // fork-only: 3D camera node
    return {
      id,
      status: d.status,
      error: d.error,
      outputImage: byHandle ? (byHandle.type === "image" ? byHandle.value : null) : d.outputImage ?? null,
      outputImageRef: d.outputImageRef ?? null,
      outputVideo: typeof d.outputVideo === "string" ? d.outputVideo : null,
      outputText: byHandle ? (byHandle.type === "text" ? byHandle.value : null) : d.outputText ?? null,
      projectPath: s.saveDirectoryPath,
    };
  },

  // fork-only (20 Dec 2026): a failed save is an error, never {saved:false} that looks like success.
  save: async () => {
    const s = store();
    if (!s.saveDirectoryPath || !s.workflowName || !s.workflowId) {
      throw new Error("This tab has no project folder, so it cannot save. Open the project first (open_project).");
    }
    const ok = await s.saveToFile();
    if (!ok) throw new Error(`Save failed while ${store().lastSaveError ?? "saving (no reason given)"}. The changes are only in the tab.`);
    return { saved: true, at: new Date(store().lastSavedAt ?? Date.now()).toISOString() };
  },

  /** fork-only (20 Dec 2026): compares the project file on disk with this canvas — nodes, positions,
   *  sizes, titles, prompts, image links and wires. Run it after a save and before any reload. */
  verify: async () => {
    const live = store();
    if (!live.saveDirectoryPath) throw new Error("This tab has no project folder to compare with.");
    const res = await fetch(`/api/workflow?path=${encodeURIComponent(live.saveDirectoryPath)}&load=true`);
    const out = await res.json();
    if (!out.success) throw new Error(out.error || "Could not read the project file.");
    const disk = out.workflow as { nodes: WorkflowNode[]; edges: { id: string }[] };
    const diffs: string[] = [];
    const size = (n: WorkflowNode, k: "width" | "height") => Math.round(Number(n[k] ?? n.style?.[k] ?? 0));
    const byId = new Map(disk.nodes.map((n) => [n.id, n]));
    for (const n of live.nodes) {
      const d = byId.get(n.id);
      if (!d) { diffs.push(`${n.id}: on the canvas, not in the file`); continue; }
      byId.delete(n.id);
      if (Math.round(n.position.x) !== Math.round(d.position.x) || Math.round(n.position.y) !== Math.round(d.position.y)) diffs.push(`${n.id}: position`);
      if (size(n, "width") !== size(d, "width") || size(n, "height") !== size(d, "height")) diffs.push(`${n.id}: size`);
      const ld = n.data as Record<string, unknown>, dd = d.data as Record<string, unknown>;
      for (const k of ["customTitle", "prompt", "imageRef", "outputImageRef"]) {
        if (typeof ld[k] === "string" && ld[k] !== dd[k]) diffs.push(`${n.id}: ${k}`);
      }
    }
    for (const id of byId.keys()) diffs.push(`${id}: in the file, not on the canvas`);
    const de = new Set(disk.edges.map((e) => e.id)), le = new Set(live.edges.map((e) => e.id));
    for (const id of le) if (!de.has(id)) diffs.push(`wire ${id}: on the canvas, not in the file`);
    for (const id of de) if (!le.has(id)) diffs.push(`wire ${id}: in the file, not on the canvas`);
    if (diffs.length) throw new Error(`The project file does not match the canvas (${diffs.length}): ${diffs.slice(0, 20).join("; ")}`);
    return { matches: true, nodes: live.nodes.length, wires: live.edges.length };
  },

  open_project: async (a) => {
    const dir = String(a.path || "");
    if (!dir) throw new Error("open_project needs path: the project folder.");
    // fork-only (20 Dec 2026): opening replaces the canvas with the file on disk; unsaved work is saved
    // first, and when that fails the open is refused (force: true throws the changes away).
    const cur = store();
    if (cur.saveDirectoryPath && (cur.hasUnsavedChanges || cur.lastSaveError) && !a.force) {
      const ok = await cur.saveToFile();
      if (!ok) {
        throw new Error(`Refused: this tab has changes that are not saved, and saving failed while ${store().lastSaveError}. Opening would replace them with the file on disk. Fix the save first, or pass force: true to throw the changes away.`);
      }
    }
    const res = await fetch(`/api/workflow?path=${encodeURIComponent(dir)}&load=true`);
    const out = await res.json();
    if (!out.success) throw new Error(out.error || `No workflow file found in ${dir}`);
    await store().loadWorkflow(out.workflow, dir);
    return { project: store().workflowName, path: store().saveDirectoryPath };
  },

  undo: () => {
    const s = store() as unknown as { undo?: () => void };
    if (!s.undo) throw new Error("This Node Banana version has no undo action.");
    s.undo();
    return { undone: true };
  },
};

export async function runBatch(ops: Array<Record<string, unknown>>, flow: ReactFlowInstance | null) {
  const ctx: OpContext = { refs: new Map(), flow };
  const results = [];
  for (const raw of ops) {
    const { op, ...args } = raw as { op: string } & Args;
    const fn = OPS[op];
    try {
      if (!fn) throw new Error(`Unknown op "${op}". Known: ${Object.keys(OPS).join(", ")}.`);
      results.push({ ok: true, op, result: await fn(args, ctx) });
    } catch (e) {
      results.push({ ok: false, op, error: e instanceof Error ? e.message : String(e) });
    }
  }
  // fork-only (20 Dec 2026): every answer says whether the canvas is saved, so a failing save shows up at once.
  const s = useWorkflowStore.getState();
  const saved = { unsaved: s.hasUnsavedChanges, lastSavedAt: s.lastSavedAt ? new Date(s.lastSavedAt).toISOString() : null };
  results.push(s.lastSaveError
    ? { ok: false, op: "save_status", error: `The canvas is not saved: the last save failed while ${s.lastSaveError}.`, result: saved }
    : { ok: true, op: "save_status", result: saved });
  return results;
}
