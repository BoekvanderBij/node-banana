// fork-only (fold groups): port computation and display-only filtering for folded groups.
import { describe, it, expect } from "vitest";
import type { NodeChange, EdgeChange } from "@xyflow/react";
import type { NodeGroup, WorkflowEdge, WorkflowNode } from "@/types";
import {
  computeGroupPorts,
  computeFoldView,
  foldNodeId,
  isFoldNodeId,
  isFoldEdgeId,
  splitNodeChanges,
  filterEdgeChanges,
  FOLD_NODE_TYPE,
} from "../groupFold";

const node = (id: string, y: number, groupId?: string): WorkflowNode =>
  ({ id, type: "prompt", position: { x: 0, y }, data: {}, ...(groupId ? { groupId } : {}) }) as unknown as WorkflowNode;
const edge = (source: string, sh: string, target: string, th: string): WorkflowEdge => ({
  id: `edge-${source}-${target}-${sh}-${th}`,
  source,
  sourceHandle: sh,
  target,
  targetHandle: th,
});
const group = (id: string, collapsed?: boolean): NodeGroup => ({
  id,
  name: id,
  color: "blue",
  position: { x: 100, y: 200 },
  size: { width: 500, height: 400 },
  ...(collapsed ? { collapsed: true } : {}),
});

// Outside: srcA, srcB, out1, out2, out3. Inside g: a, b, c.
const nodes = [
  node("srcA", 0),
  node("srcB", 50),
  node("a", 10, "g"),
  node("b", 20, "g"),
  node("c", 30, "g"),
  node("out1", 0),
  node("out2", 10),
  node("out3", 20),
];
const edges = [
  edge("srcA", "image", "a", "image"),
  edge("srcA", "image", "b", "image"), // same outside source again: still one input port
  edge("srcB", "text", "a", "text"),
  edge("a", "image", "b", "image-1"), // fully inside: hidden
  edge("b", "image", "c", "image"), // fully inside: hidden
  edge("c", "image", "out1", "image"),
  edge("c", "image", "out2", "image"), // same inside source: one output port, its own line
  edge("c", "image", "out3", "image"),
  edge("b", "text", "out3", "text"), // second inside source: second output port
  edge("srcA", "image", "out1", "image-1"), // entirely outside: untouched
];

describe("computeGroupPorts", () => {
  it("one input port per distinct outside source (node + handle)", () => {
    const p = computeGroupPorts("g", nodes, edges);
    expect(p.inputs.map((x) => [x.nodeId, x.handle])).toEqual([
      ["srcA", "image"],
      ["srcB", "text"],
    ]);
  });

  it("one output port per distinct inside source (node + handle)", () => {
    const p = computeGroupPorts("g", nodes, edges);
    expect(p.outputs.map((x) => [x.nodeId, x.handle])).toEqual([
      ["b", "text"],
      ["c", "image"],
    ]);
  });

  it("port ids keep the handle type so edge colours still work", () => {
    const p = computeGroupPorts("g", nodes, edges);
    expect(p.inputs.map((x) => x.id)).toEqual(["image-0", "text-1"]);
    expect(p.outputs.map((x) => x.kind)).toEqual(["text", "image"]);
  });

  it("a group with only internal edges has no ports", () => {
    const p = computeGroupPorts("g", nodes, edges.filter((e) => e.source !== "srcA" && e.source !== "srcB" && !e.target.startsWith("out")));
    expect(p).toEqual({ inputs: [], outputs: [] });
  });
});

describe("computeFoldView", () => {
  it("does nothing when no group is folded", () => {
    const v = computeFoldView(nodes, edges, { g: group("g") });
    expect(v.foldNodes).toEqual([]);
    expect(v.hiddenNodeIds.size).toBe(0);
    expect(v.edges).toBe(edges);
  });

  it("hides members, adds one box, redraws crossing edges and drops inside edges", () => {
    const v = computeFoldView(nodes, edges, { g: group("g", true) });
    expect([...v.hiddenNodeIds].sort()).toEqual(["a", "b", "c"]);
    expect(v.foldNodes).toHaveLength(1);
    const box = v.foldNodes[0];
    expect(box.id).toBe(foldNodeId("g"));
    expect(box.type).toBe(FOLD_NODE_TYPE);
    expect(box.position).toEqual({ x: 100, y: 200 });
    expect(box.data.memberCount).toBe(3);
    expect(box.deletable).toBe(false);
    expect(box.selectable).toBe(false);
    expect(box.handles).toHaveLength(4);

    // no visible edge touches a hidden member
    for (const e of v.edges) {
      expect(v.hiddenNodeIds.has(e.source)).toBe(false);
      expect(v.hiddenNodeIds.has(e.target)).toBe(false);
    }
    const display = v.edges.filter((e) => isFoldEdgeId(e.id));
    const into = display.filter((e) => e.target === box.id);
    const outOf = display.filter((e) => e.source === box.id);
    // srcA reaches two inside nodes: one line; srcB: one line
    expect(into.map((e) => [e.source, e.targetHandle])).toEqual([
      ["srcA", "image-0"],
      ["srcB", "text-1"],
    ]);
    // c's three lines out stay three lines, all from the same port; b's line from its own port
    expect(outOf.filter((e) => e.sourceHandle === "image-1").map((e) => e.target).sort()).toEqual(["out1", "out2", "out3"]);
    expect(outOf.filter((e) => e.sourceHandle === "text-0").map((e) => e.target)).toEqual(["out3"]);
    // the outside-only edge is passed through untouched (same object)
    expect(v.edges).toContain(edges[edges.length - 1]);
    // display edges are inert
    for (const e of display) {
      expect(e.deletable).toBe(false);
      expect(e.selectable).toBe(false);
    }
  });

  it("connects two folded groups box to box", () => {
    const ns = [node("a", 0, "g1"), node("b", 0, "g2")];
    const es = [edge("a", "image", "b", "image")];
    const v = computeFoldView(ns, es, { g1: group("g1", true), g2: group("g2", true) });
    expect(v.edges).toHaveLength(1);
    expect(v.edges[0]).toMatchObject({ source: foldNodeId("g1"), sourceHandle: "image-0", target: foldNodeId("g2"), targetHandle: "image-0" });
  });
});

describe("change filtering", () => {
  it("drops display box changes, reports box moves and strips hidden from replace items", () => {
    const changes = [
      { type: "select", id: foldNodeId("g"), selected: true },
      { type: "dimensions", id: foldNodeId("g"), dimensions: { width: 1, height: 1 } },
      { type: "remove", id: foldNodeId("g") },
      { type: "position", id: foldNodeId("g"), position: { x: 140, y: 260 }, dragging: true },
      { type: "replace", id: "a", item: { ...nodes[2], hidden: true, selected: false } },
      { type: "select", id: "srcA", selected: true },
    ] as NodeChange<WorkflowNode>[];
    const { real, foldMoves } = splitNodeChanges(changes);
    expect(foldMoves).toEqual([{ groupId: "g", position: { x: 140, y: 260 }, dragging: true }]);
    expect(real.every((c) => !isFoldNodeId("id" in c ? c.id : c.item.id))).toBe(true);
    expect(real).toHaveLength(2);
    const rep = real[0] as { item: Record<string, unknown> };
    expect("hidden" in rep.item).toBe(false);
  });

  it("drops changes to display edges", () => {
    const v = computeFoldView(nodes, edges, { g: group("g", true) });
    const changes = v.edges.map((e) => ({ type: "remove", id: e.id }) as EdgeChange<WorkflowEdge>);
    const real = filterEdgeChanges(changes);
    expect(real.length).toBe(v.edges.filter((e) => !isFoldEdgeId(e.id)).length);
    expect(real.every((c) => !isFoldEdgeId("id" in c ? c.id : c.item.id))).toBe(true);
  });
});
