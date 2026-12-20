/**
 * Foldable groups (fork-only (fold groups), 9 Dec 2026).
 *
 * A folded group draws as one compact box at the group's top-left. Its members get React Flow
 * `hidden: true` (not rendered, images never decoded), edges with both ends inside are dropped
 * from the display, and every edge that crosses the boundary is redrawn to the box:
 *  - inputs (left): one port per distinct outside source (node + handle);
 *  - outputs (right): one port per distinct inside source (node + handle), each keeping all its
 *    outgoing lines (three lines out stay three lines).
 *
 * Everything here is display-only and derived from store state. The box node and the redrawn
 * edges carry the prefixes below and must never reach the store, the saved workflow, undo
 * snapshots or the claude-canvas bridge — the saved nodes/edges stay the user's real graph.
 */
import type { Edge, EdgeChange, Node, NodeChange } from "@xyflow/react";
import { Position } from "@xyflow/react";
import type { NodeGroup, WorkflowEdge, WorkflowNode } from "@/types";

type NodeHandle = NonNullable<Node["handles"]>[number];

export const FOLD_NODE_TYPE = "groupCollapsed";
export const FOLD_NODE_PREFIX = "__fold__:";
export const FOLD_EDGE_PREFIX = "__fold-edge__:";

export const foldNodeId = (groupId: string): string => `${FOLD_NODE_PREFIX}${groupId}`;
export const isFoldNodeId = (id: string | null | undefined): boolean =>
  typeof id === "string" && id.startsWith(FOLD_NODE_PREFIX);
export const isFoldEdgeId = (id: string | null | undefined): boolean =>
  typeof id === "string" && id.startsWith(FOLD_EDGE_PREFIX);
export const groupIdFromFoldNodeId = (id: string): string => id.slice(FOLD_NODE_PREFIX.length);

/** Box geometry (flow units). Handles are placed explicitly so edges never wait for a DOM measure. */
export const FOLD_BOX = {
  width: 300,
  header: 92,
  row: 24,
  padBottom: 10,
  handle: 14, // matches .react-flow__handle in globals.css (14 px, offset 7 px outside the box)
} as const;

export interface FoldPort {
  /** Handle id on the box: `<type>-<index>`, so edge colouring by handle type keeps working. */
  id: string;
  /** The real node the port stands for (outside source for inputs, inside source for outputs). */
  nodeId: string;
  /** That node's real handle. */
  handle: string | null;
  /** Base handle type ("image", "text", ...), used for colour. */
  kind: string;
  label: string;
}

export interface GroupPorts {
  inputs: FoldPort[];
  outputs: FoldPort[];
}

export interface FoldNodeData extends Record<string, unknown> {
  groupId: string;
  name: string;
  color: NodeGroup["color"];
  memberCount: number;
  inputs: FoldPort[];
  outputs: FoldPort[];
}

const baseHandleType = (handle: string | null | undefined): string =>
  (handle || "default").replace(/-\d+$/, "");

const portKey = (nodeId: string, handle: string | null | undefined): string =>
  `${nodeId}\u0000${handle ?? ""}`;

function nodeLabel(node: WorkflowNode | undefined): string {
  if (!node) return "?";
  const data = node.data as { customTitle?: string } | undefined;
  return data?.customTitle || node.type || node.id;
}

/** Ids of groups that are folded and still exist. */
export function collapsedGroupIds(groups: Record<string, NodeGroup>): Set<string> {
  const ids = new Set<string>();
  for (const g of Object.values(groups ?? {})) if (g?.collapsed) ids.add(g.id);
  return ids;
}

/**
 * Ports of one group computed from the real edges. Ordered by the y position of the node they
 * stand for, so lines leave the box in roughly the order the nodes sat on the canvas.
 */
export function computeGroupPorts(
  groupId: string,
  nodes: WorkflowNode[],
  edges: WorkflowEdge[]
): GroupPorts {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const inside = (id: string) => byId.get(id)?.groupId === groupId;

  const ins = new Map<string, { nodeId: string; handle: string | null }>();
  const outs = new Map<string, { nodeId: string; handle: string | null }>();
  for (const e of edges) {
    const sIn = inside(e.source);
    const tIn = inside(e.target);
    if (sIn === tIn) continue; // fully inside (hidden) or fully outside
    if (tIn) {
      const k = portKey(e.source, e.sourceHandle);
      if (!ins.has(k)) ins.set(k, { nodeId: e.source, handle: e.sourceHandle ?? null });
    } else {
      const k = portKey(e.source, e.sourceHandle);
      if (!outs.has(k)) outs.set(k, { nodeId: e.source, handle: e.sourceHandle ?? null });
    }
  }

  const toPorts = (m: Map<string, { nodeId: string; handle: string | null }>): FoldPort[] =>
    [...m.values()]
      .sort((a, b) => {
        const pa = byId.get(a.nodeId)?.position;
        const pb = byId.get(b.nodeId)?.position;
        return (pa?.y ?? 0) - (pb?.y ?? 0) || (pa?.x ?? 0) - (pb?.x ?? 0);
      })
      .map((p, i) => {
        const kind = baseHandleType(p.handle);
        return {
          id: `${kind}-${i}`,
          nodeId: p.nodeId,
          handle: p.handle,
          kind,
          label: nodeLabel(byId.get(p.nodeId)) + (p.handle && kind !== "default" ? ` · ${kind}` : ""),
        };
      });

  return { inputs: toPorts(ins), outputs: toPorts(outs) };
}

export function foldBoxHeight(ports: GroupPorts): number {
  const rows = Math.max(1, ports.inputs.length, ports.outputs.length);
  return FOLD_BOX.header + rows * FOLD_BOX.row + FOLD_BOX.padBottom;
}

/** y (relative to the box) of the centre of port row i. */
export const foldPortCenterY = (i: number): number => FOLD_BOX.header + i * FOLD_BOX.row + FOLD_BOX.row / 2;

export interface FoldView {
  /** Members of folded groups (rendered with hidden: true). */
  hiddenNodeIds: Set<string>;
  /** One display box per folded group. Never saved. */
  foldNodes: Node<FoldNodeData>[];
  /** Real edges that need no change, plus redrawn display edges (prefixed ids). Never saved. */
  edges: Edge[];
}

/**
 * Derives what the canvas shows from the real graph. Returns the input edges array itself when
 * nothing is folded so callers can keep referential identity.
 */
export function computeFoldView(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  groups: Record<string, NodeGroup>
): FoldView {
  const folded = collapsedGroupIds(groups);
  if (folded.size === 0) return { hiddenNodeIds: new Set(), foldNodes: [], edges };

  const groupOf = new Map<string, string>();
  const members = new Map<string, number>();
  for (const n of nodes) {
    if (n.groupId && folded.has(n.groupId)) {
      groupOf.set(n.id, n.groupId);
      members.set(n.groupId, (members.get(n.groupId) ?? 0) + 1);
    }
  }

  const portsByGroup = new Map<string, GroupPorts>();
  const inPortIndex = new Map<string, Map<string, string>>(); // group -> source key -> port id
  const outPortIndex = new Map<string, Map<string, string>>(); // group -> inside source key -> port id
  for (const gid of folded) {
    const ports = computeGroupPorts(gid, nodes, edges);
    portsByGroup.set(gid, ports);
    inPortIndex.set(gid, new Map(ports.inputs.map((p) => [portKey(p.nodeId, p.handle), p.id])));
    outPortIndex.set(gid, new Map(ports.outputs.map((p) => [portKey(p.nodeId, p.handle), p.id])));
  }

  const foldNodes: Node<FoldNodeData>[] = [];
  for (const gid of folded) {
    const g = groups[gid];
    const ports = portsByGroup.get(gid)!;
    const height = foldBoxHeight(ports);
    const h = FOLD_BOX.handle;
    const handles: NodeHandle[] = [
      ...ports.inputs.map((p, i) => ({
        id: p.id, type: "target" as const, position: Position.Left,
        x: -h, y: foldPortCenterY(i) - h / 2, width: h, height: h,
      })),
      ...ports.outputs.map((p, i) => ({
        id: p.id, type: "source" as const, position: Position.Right,
        x: FOLD_BOX.width, y: foldPortCenterY(i) - h / 2, width: h, height: h,
      })),
    ];
    foldNodes.push({
      id: foldNodeId(gid),
      type: FOLD_NODE_TYPE,
      position: { ...g.position },
      data: {
        groupId: gid,
        name: g.name,
        color: g.color,
        memberCount: members.get(gid) ?? 0,
        inputs: ports.inputs,
        outputs: ports.outputs,
      },
      width: FOLD_BOX.width,
      height,
      measured: { width: FOLD_BOX.width, height },
      handles,
      selectable: false,
      deletable: false,
      connectable: false,
      draggable: true,
      zIndex: 5,
    });
  }

  const out: Edge[] = [];
  const seen = new Set<string>();
  for (const e of edges) {
    const sg = groupOf.get(e.source);
    const tg = groupOf.get(e.target);
    if (!sg && !tg) {
      out.push(e);
      continue;
    }
    if (sg && sg === tg) continue; // both ends inside one folded group
    const srcKey = portKey(e.source, e.sourceHandle);
    const source = sg ? foldNodeId(sg) : e.source;
    const sourceHandle = sg ? outPortIndex.get(sg)!.get(srcKey) ?? null : e.sourceHandle ?? null;
    const target = tg ? foldNodeId(tg) : e.target;
    const targetHandle = tg ? inPortIndex.get(tg)!.get(srcKey) ?? null : e.targetHandle ?? null;
    const key = `${source}|${sourceHandle ?? ""}|${target}|${targetHandle ?? ""}`;
    if (seen.has(key)) continue; // several lines from one outside source into the group: one line
    seen.add(key);
    out.push({
      id: `${FOLD_EDGE_PREFIX}${key}`,
      // an explicit `type: undefined` would beat React Flow's defaultEdgeOptions (editable)
      ...(e.type ? { type: e.type } : {}),
      source,
      sourceHandle,
      target,
      targetHandle,
      data: { isLoop: e.data?.isLoop, hasPause: e.data?.hasPause },
      selectable: false,
      deletable: false,
      focusable: false,
      reconnectable: false,
    });
  }

  const hiddenNodeIds = new Set(groupOf.keys());
  return { hiddenNodeIds, foldNodes, edges: out };
}

/** Member ids of a group, in store order. */
export function groupMemberIds(nodes: WorkflowNode[], groupId: string): string[] {
  return nodes.filter((n) => n.groupId === groupId).map((n) => n.id);
}

export interface FoldMove {
  groupId: string;
  position: { x: number; y: number };
  dragging?: boolean;
}

/**
 * Splits React Flow node changes into the ones meant for the store and fold-box moves. Changes to
 * a display box (select, dimensions, remove, replace) are dropped; a `hidden` flag that React
 * Flow hands back through setNodes() callers is stripped so it can never be saved.
 */
export function splitNodeChanges<N extends Node>(
  changes: NodeChange<N>[]
): { real: NodeChange<N>[]; foldMoves: FoldMove[] } {
  const real: NodeChange<N>[] = [];
  const foldMoves: FoldMove[] = [];
  for (const c of changes) {
    const id = "id" in c ? c.id : c.item.id;
    if (isFoldNodeId(id)) {
      if (c.type === "position" && c.position) {
        foldMoves.push({ groupId: groupIdFromFoldNodeId(id), position: c.position, dragging: c.dragging });
      }
      continue;
    }
    if ((c.type === "replace" || c.type === "add") && "hidden" in c.item) {
      const { hidden: _hidden, ...item } = c.item;
      real.push({ ...c, item: item as N });
      continue;
    }
    real.push(c);
  }
  return { real, foldMoves };
}

/** Drops changes to display-only (redrawn) edges. */
export function filterEdgeChanges<E extends Edge>(changes: EdgeChange<E>[]): EdgeChange<E>[] {
  return changes.filter((c) => !isFoldEdgeId("id" in c ? c.id : c.item.id));
}
