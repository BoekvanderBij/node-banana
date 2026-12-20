// fork-only (fold groups): store side of foldable groups — fold state, save/load, run group, move.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NodeChange } from "@xyflow/react";
import type { NodeGroup, WorkflowEdge, WorkflowNode } from "@/types";

// Node 25 ships its own (empty) localStorage global that shadows jsdom's; the store reads it at
// creation, so it has to exist before the store module is imported.
vi.hoisted(() => {
  const mem: Record<string, string> = {};
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => (k in mem ? mem[k] : null),
      setItem: (k: string, v: string) => { mem[k] = String(v); },
      removeItem: (k: string) => { delete mem[k]; },
      clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
    },
  });
});

const toast = vi.fn();
vi.mock("@/components/Toast", () => ({
  useToast: { getState: () => ({ show: toast }) },
}));
vi.mock("@/utils/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    startSession: vi.fn().mockResolvedValue(undefined),
    endSession: vi.fn().mockResolvedValue(undefined),
    getCurrentSession: vi.fn().mockReturnValue(null),
  },
}));

import { useWorkflowStore } from "../workflowStore";
import { computeFoldView, splitNodeChanges, isFoldNodeId, isFoldEdgeId, foldNodeId } from "@/utils/groupFold";

const prompt = (id: string, x: number, y: number, groupId?: string): WorkflowNode =>
  ({ id, type: "prompt", position: { x, y }, data: { prompt: id }, ...(groupId ? { groupId } : {}) }) as unknown as WorkflowNode;

function seed() {
  const nodes = [
    prompt("prompt-1", 0, 0),
    prompt("prompt-2", 400, 0, "group-1"),
    prompt("prompt-3", 400, 300, "group-1"),
    prompt("prompt-4", 900, 0),
  ];
  const edges: WorkflowEdge[] = [
    { id: "e1", source: "prompt-1", sourceHandle: "text", target: "prompt-2", targetHandle: "text" },
    { id: "e2", source: "prompt-2", sourceHandle: "text", target: "prompt-3", targetHandle: "text" },
    { id: "e3", source: "prompt-3", sourceHandle: "text", target: "prompt-4", targetHandle: "text" },
  ];
  const groups: Record<string, NodeGroup> = {
    "group-1": { id: "group-1", name: "Lane 1", color: "blue", position: { x: 380, y: -20 }, size: { width: 400, height: 600 } },
  };
  useWorkflowStore.setState({
    nodes, edges, groups,
    isRunning: false, currentNodeIds: [],
    workflowId: "wf-test", workflowName: "fold-test", saveDirectoryPath: "/tmp/fold-test",
    useExternalImageStorage: false, imageRefBasePath: null, hasUnsavedChanges: false,
  });
}

beforeEach(() => {
  toast.mockClear();
  seed();
});

describe("fold state", () => {
  it("folds and unfolds one group, deselecting its members", () => {
    useWorkflowStore.setState((s) => ({ nodes: s.nodes.map((n) => ({ ...n, selected: true })) }));
    useWorkflowStore.getState().setGroupCollapsed("group-1", true);
    let s = useWorkflowStore.getState();
    expect(s.groups["group-1"].collapsed).toBe(true);
    expect(s.nodes.filter((n) => n.groupId === "group-1").every((n) => !n.selected)).toBe(true);
    expect(s.nodes.find((n) => n.id === "prompt-1")!.selected).toBe(true);
    s.setGroupCollapsed("group-1", false);
    s = useWorkflowStore.getState();
    expect("collapsed" in s.groups["group-1"]).toBe(false);
  });

  it("fold all / unfold all", () => {
    useWorkflowStore.setState((s) => ({
      groups: { ...s.groups, "group-2": { ...s.groups["group-1"], id: "group-2", name: "Lane 2" } },
    }));
    useWorkflowStore.getState().setAllGroupsCollapsed(true);
    expect(Object.values(useWorkflowStore.getState().groups).every((g) => g.collapsed)).toBe(true);
    useWorkflowStore.getState().setAllGroupsCollapsed(false);
    expect(Object.values(useWorkflowStore.getState().groups).every((g) => !g.collapsed)).toBe(true);
  });
});

describe("save / load round trip", () => {
  it("keeps collapsed and never writes display nodes, display edges or hidden flags", async () => {
    const st = useWorkflowStore.getState();
    st.setGroupCollapsed("group-1", true);

    // What React Flow would hand back while the group is folded: a setNodes() caller mapping
    // over the displayed nodes (hidden members + the box) and a box selection/drag.
    const s1 = useWorkflowStore.getState();
    const view = computeFoldView(s1.nodes, s1.edges, s1.groups);
    const displayed = [
      ...s1.nodes.map((n) => (view.hiddenNodeIds.has(n.id) ? { ...n, hidden: true } : n)),
      ...(view.foldNodes as unknown as WorkflowNode[]),
    ];
    const changes = displayed.map((n) => ({ type: "replace", id: n.id, item: { ...n, selected: false } }) as NodeChange<WorkflowNode>);
    changes.push({ type: "select", id: foldNodeId("group-1"), selected: true } as NodeChange<WorkflowNode>);
    const { real } = splitNodeChanges(changes);
    st.onNodesChange(real);
    st.onEdgesChange(view.edges.filter((e) => !isFoldEdgeId(e.id)).map((e) => ({ type: "select", id: e.id, selected: false })));

    let body: { workflow: { nodes: WorkflowNode[]; edges: WorkflowEdge[]; groups: Record<string, NodeGroup> } } | null = null;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ success: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      await useWorkflowStore.getState().saveToFile();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(body).not.toBeNull();
    const saved = body!.workflow;
    expect(saved.groups["group-1"].collapsed).toBe(true);
    expect(saved.nodes.map((n) => n.id).sort()).toEqual(["prompt-1", "prompt-2", "prompt-3", "prompt-4"]);
    expect(saved.nodes.some((n) => isFoldNodeId(n.id) || "hidden" in n)).toBe(false);
    expect(saved.edges.map((e) => e.id).sort()).toEqual(["e1", "e2", "e3"]);
    expect(JSON.stringify(saved)).not.toContain("__fold");

    // Reopen: the group comes back folded; an old project without the field opens unfolded.
    await useWorkflowStore.getState().loadWorkflow(JSON.parse(JSON.stringify({ version: 1, name: "fold-test", ...saved })));
    expect(useWorkflowStore.getState().groups["group-1"].collapsed).toBe(true);
    const old = JSON.parse(JSON.stringify({ version: 1, name: "old", ...saved }));
    delete old.groups["group-1"].collapsed;
    await useWorkflowStore.getState().loadWorkflow(old);
    expect(useWorkflowStore.getState().groups["group-1"].collapsed).toBeUndefined();
  });
});

describe("run group", () => {
  it("calls executeSelectedNodes with exactly the members", async () => {
    const spy = vi.fn().mockResolvedValue(undefined);
    useWorkflowStore.setState({ executeSelectedNodes: spy });
    useWorkflowStore.getState().setGroupCollapsed("group-1", true);
    await useWorkflowStore.getState().runGroup("group-1");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(["prompt-2", "prompt-3"]);
  });

  it("does not start while another run is going", async () => {
    const spy = vi.fn().mockResolvedValue(undefined);
    useWorkflowStore.setState({ executeSelectedNodes: spy, isRunning: true });
    await useWorkflowStore.getState().runGroup("group-1");
    expect(spy).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalled();
  });
});

describe("move while folded", () => {
  it("moves the frame and every member by the same delta; unfolding keeps them there", () => {
    const st = useWorkflowStore.getState();
    st.setGroupCollapsed("group-1", true);
    st.moveGroup("group-1", { x: 120, y: -40 }, { checkpoint: true });
    let s = useWorkflowStore.getState();
    expect(s.groups["group-1"].position).toEqual({ x: 500, y: -60 });
    expect(s.nodes.find((n) => n.id === "prompt-2")!.position).toEqual({ x: 520, y: -40 });
    expect(s.nodes.find((n) => n.id === "prompt-3")!.position).toEqual({ x: 520, y: 260 });
    expect(s.nodes.find((n) => n.id === "prompt-1")!.position).toEqual({ x: 0, y: 0 });
    s.setGroupCollapsed("group-1", false);
    s = useWorkflowStore.getState();
    expect(s.nodes.find((n) => n.id === "prompt-2")!.position).toEqual({ x: 520, y: -40 });
    // one undo step brings the whole lane back
    s.undo();
    s = useWorkflowStore.getState();
    expect(s.groups["group-1"].position).toEqual({ x: 380, y: -20 });
    expect(s.nodes.find((n) => n.id === "prompt-2")!.position).toEqual({ x: 400, y: 0 });
  });
});
