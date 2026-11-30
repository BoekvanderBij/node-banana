/**
 * Claude Canvas ops (browser side). One entry per op; see claude-canvas/README.md.
 *
 * Every op goes through the store's own actions, so undo, autosave and the project file keep
 * working. To add an op: add an entry to OPS and a line to the README table.
 */
import type { NodeChange, ReactFlowInstance } from "@xyflow/react";
import { useWorkflowStore, isFullRunActive } from "@/store/workflowStore";
import type { NodeType, WorkflowNode, WorkflowNodeData } from "@/types";

export interface OpContext {
  /** "$name" → node id, for refs made earlier in the same batch */
  refs: Map<string, string>;
  flow: ReactFlowInstance | null;
}

type Args = Record<string, unknown>;
type OpFn = (args: Args, ctx: OpContext) => Promise<unknown> | unknown;

const store = () => useWorkflowStore.getState();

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
  if (n.parentId || d.groupId) out.group = d.groupId ?? n.parentId;
  if (model?.modelId) out.model = `${model.provider}:${model.modelId}`;
  for (const key of ["prompt", "inputPrompt", "filename", "status", "error", "parameters", "script", "params"]) {
    if (d[key] !== undefined && d[key] !== null && d[key] !== "") out[key] = short(d[key]);
  }
  const hasOutput = !!(d.outputImage || d.outputImageRef || d.outputVideo || d.outputText);
  if (hasOutput) out.hasOutput = true;
  return out;
}

function ensureNotRunning(id: string) {
  const s = store();
  if (s.isRunning && (s.currentNodeIds ?? []).includes(id)) {
    throw new Error(`${id} is running right now; change it after the run.`);
  }
}

export const OPS: Record<string, OpFn> = {
  /** What is on the canvas. */
  state: () => {
    const s = store();
    return {
      project: s.workflowName,
      path: s.saveDirectoryPath,
      running: s.isRunning,
      runningNodes: s.currentNodeIds,
      nodes: s.nodes.map(describe),
      edges: s.edges.map((e) => ({ id: e.id, from: e.source, fromHandle: e.sourceHandle, to: e.target, toHandle: e.targetHandle })),
      groups: Object.values(s.groups ?? {}).map((g) => ({ id: g.id, name: g.name })),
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
    return { id };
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
    const targetHandle = (a.toHandle as string) || sourceHandle;
    store().onConnect({ source, target, sourceHandle, targetHandle });
    const edge = store().edges.find(
      (e) => e.source === source && e.target === target && e.sourceHandle === sourceHandle && e.targetHandle === targetHandle
    );
    if (!edge) throw new Error(`Node Banana refused the connection ${source}.${sourceHandle} → ${target}.${targetHandle}.`);
    return { edge: edge.id };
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
    return { group: groupId };
  },

  /** {ids} — selects these nodes (and only these) so Boek sees what changed */
  select: (a, ctx) => {
    const ids = new Set(((a.ids as unknown[]) ?? []).map((v) => nodeId(v, ctx)));
    store().onNodesChange(store().nodes.map((n) => ({ type: "select", id: n.id, selected: ids.has(n.id) }) as NodeChange<WorkflowNode>));
    return { selected: [...ids] };
  },

  /** {ids?} — zooms the view to these nodes, or to everything */
  fit: (a, ctx) => {
    const ids = ((a.ids as unknown[]) ?? []).map((v) => nodeId(v, ctx));
    ctx.flow?.fitView({ nodes: ids.length ? ids.map((id) => ({ id })) : undefined, padding: 0.25, duration: 400 });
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
    const FREE = new Set(["script", "maskChanges", "cropBox", "pasteBack", "imageResize", "prompt", "imageInput", "annotation"]);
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

  /** {id} — the node's current output: data URL, URL or a file ref */
  output: (a, ctx) => {
    const id = nodeId(a.id, ctx);
    const s = store();
    const d = s.nodes.find((n) => n.id === id)!.data as Record<string, unknown>;
    return {
      id,
      status: d.status,
      error: d.error,
      outputImage: d.outputImage ?? null,
      outputImageRef: d.outputImageRef ?? null,
      outputVideo: typeof d.outputVideo === "string" ? d.outputVideo : null,
      outputText: d.outputText ?? null,
      projectPath: s.saveDirectoryPath,
    };
  },

  save: async () => {
    const ok = await store().saveToFile();
    return { saved: ok };
  },

  open_project: async (a) => {
    const dir = String(a.path || "");
    if (!dir) throw new Error("open_project needs path: the project folder.");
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
  return results;
}
