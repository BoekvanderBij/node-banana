/**
 * Compare node inputs (fork-only, claude-canvas, Boek 15 Dec 2026). Four fixed inputs, A B C D, one image each.
 * A wire goes into the letter it is dropped on and replaces what was there. The node shows the filled letters left to
 * right; an empty letter is skipped, one image is shown full. Pure, so the store, the node and the tests share it.
 */
import type { Connection } from "@xyflow/react";

export const COMPARE_SLOTS = ["image", "image-1", "image-2", "image-3"] as const; // A, B, C, D
export const COMPARE_LETTERS = ["A", "B", "C", "D"] as const;

type EdgeLike = { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; data?: Record<string, unknown> };

const letterOf = (h: string | null | undefined) => {
  const i = COMPARE_SLOTS.indexOf((h || "image") as (typeof COMPARE_SLOTS)[number]);
  return i < 0 ? 0 : i; // an unknown handle counts as A
};

/**
 * Where a new wire into a compare node goes: the letter it was dropped on. `connection` null = that same output is
 * already in that letter; `remove` = the wire it replaces.
 */
export function resolveCompareSlot(conn: Connection, edges: EdgeLike[]): { connection: Connection | null; remove: string[] } {
  const handle = COMPARE_SLOTS[letterOf(conn.targetHandle)];
  const on = edges.filter((e) => e.target === conn.target && !e.data?.isLoop && COMPARE_SLOTS[letterOf(e.targetHandle)] === handle);
  if (on.some((e) => e.source === conn.source && (e.sourceHandle || null) === (conn.sourceHandle || null))) {
    return { connection: null, remove: [] };
  }
  return { connection: { ...conn, targetHandle: handle }, remove: on.map((e) => e.id) };
}

/** First empty letter (for tools that connect without naming one), else A. */
export function firstFreeCompareSlot(nodeId: string, edges: EdgeLike[]): string {
  const taken = new Set(edges.filter((e) => e.target === nodeId).map((e) => COMPARE_SLOTS[letterOf(e.targetHandle)]));
  return COMPARE_SLOTS.find((h) => !taken.has(h)) ?? COMPARE_SLOTS[0];
}

/** The wire in each letter, A to D (null = empty); older projects could hold several on one letter: the newest shows. */
export function compareSlotEdges<E extends EdgeLike>(nodeId: string, edges: E[]): (E | null)[] {
  return COMPARE_SLOTS.map((h) => {
    const on = edges.filter((e) => e.target === nodeId && !e.data?.isLoop && COMPARE_SLOTS[letterOf(e.targetHandle)] === h);
    if (!on.length) return null;
    return on.reduce((a, b) => (((b.data?.createdAt as number) || 0) >= ((a.data?.createdAt as number) || 0) ? b : a));
  });
}
