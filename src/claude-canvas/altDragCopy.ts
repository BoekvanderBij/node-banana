/**
 * Alt-drag copies (fork-only, claude-canvas, 30 Nov 2026).
 *
 * Hold Alt while dragging a node (or a selection): the originals go back to where they were and
 * copies land where you let go. The copies keep every input of the originals (each incoming
 * connection is made again to the copy) and the connections between the copied nodes; outgoing
 * connections stay with the originals, so nothing downstream gets a second input.
 *
 * Built on the store's own copy/paste (new ids, cloned data, one undo step); the user's
 * clipboard is put back afterwards.
 */
import type { Node, XYPosition } from "@xyflow/react";
import { useWorkflowStore } from "@/store/workflowStore";
import type { WorkflowEdge, WorkflowNode } from "@/types";

let start: Map<string, XYPosition> | null = null;

export function altDragStart(event: { altKey?: boolean }, dragged: Node[]): void {
  start = null;
  if (!event.altKey || !dragged.length) return;
  const nodes = useWorkflowStore.getState().nodes;
  start = new Map();
  for (const d of dragged) {
    const n = nodes.find((x) => x.id === d.id);
    if (n) start.set(n.id, { ...n.position });
  }
}

/** Returns true when this drag was an Alt-drag copy (the caller can skip its own drop logic). */
export function altDragStop(dragged: Node[]): boolean {
  const from = start;
  start = null;
  if (!from || !from.size) return false;
  const st = useWorkflowStore.getState();
  const ids = new Set(from.keys());
  const drop = new Map(dragged.filter((d) => ids.has(d.id)).map((d) => [d.id, { ...d.position }]));
  const anchor = [...ids][0];
  const a0 = from.get(anchor)!, a1 = drop.get(anchor) ?? a0;
  const offset = { x: a1.x - a0.x, y: a1.y - a0.y };
  if (Math.abs(offset.x) < 1 && Math.abs(offset.y) < 1) return true; // Alt-click, no move

  // 1. Originals back to where they were, selected so copy/paste takes exactly them.
  useWorkflowStore.setState((s) => ({
    nodes: s.nodes.map((n) => (ids.has(n.id) ? { ...n, position: from.get(n.id)!, selected: true } : { ...n, selected: false })) as WorkflowNode[],
  }));

  // 2. Copy + paste at the offset (new ids, internal connections, one undo step).
  const keepClipboard = useWorkflowStore.getState().clipboard;
  const before = new Set(useWorkflowStore.getState().nodes.map((n) => n.id));
  st.copySelectedNodes();
  const order = (useWorkflowStore.getState().clipboard?.nodes ?? []).map((n) => n.id);
  st.pasteNodes(offset);
  const after = useWorkflowStore.getState().nodes.filter((n) => !before.has(n.id));
  useWorkflowStore.setState({ clipboard: keepClipboard });
  if (after.length !== order.length) return true;
  const map = new Map(order.map((oldId, i) => [oldId, after[i].id]));

  // 3. Copies get the originals' sizes and their incoming connections from outside the copy.
  const s2 = useWorkflowStore.getState();
  const sizeOf = new Map(s2.nodes.filter((n) => ids.has(n.id)).map((n) => [n.id, n]));
  const extra: WorkflowEdge[] = s2.edges
    .filter((e) => ids.has(e.target) && !ids.has(e.source))
    .map((e) => {
      const target = map.get(e.target)!;
      return {
        ...e,
        id: `edge-${e.source}-${target}-${e.sourceHandle || "default"}-${e.targetHandle || "default"}`,
        target,
        selected: false,
      };
    });
  useWorkflowStore.setState((s) => ({
    nodes: s.nodes.map((n) => {
      const orig = [...map.entries()].find(([, c]) => c === n.id)?.[0];
      const o = orig ? sizeOf.get(orig) : undefined;
      if (!o) return n;
      const w = (o.width as number) ?? (o.style?.width as number) ?? o.measured?.width;
      const h = (o.height as number) ?? (o.style?.height as number) ?? o.measured?.height;
      return w && h ? { ...n, width: w, height: h, style: { ...n.style, width: w, height: h } } : n;
    }) as WorkflowNode[],
    edges: [...s.edges, ...extra],
    hasUnsavedChanges: true,
  }));
  return true;
}
