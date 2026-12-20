"use client";

/**
 * Numbered image inputs for a node (fork-only, claude-canvas, Boek 15 Dec 2026): one input per image, stacked from
 * `top`, each labelled with its number and where the image comes from, plus one empty input below the last. The
 * prompt input goes below the stack: place it at `promptTop(...)`. Rule and numbering: imageSlots.ts.
 */
import { useEffect, useMemo } from "react";
import { Handle, Position, useUpdateNodeInternals } from "@xyflow/react";
import { useWorkflowStore } from "@/store/workflowStore";
import { NUMBERED, orderSlots } from "./imageSlots";

export const SLOT_STEP = 26; // px between image inputs

/** CSS top for the prompt input: its usual place, or below the image stack when that reaches it. */
export function promptTop(base: string, rows: number, normal: string) {
  return `max(${normal}, calc(${base} + ${rows * SLOT_STEP + 14}px))`;
}

const cleanTitle = (t: string) => t.replace(/^\d+\s+/, "");

export function useImageSlots(nodeId: string, nodeType: string) {
  const edges = useWorkflowStore((s) => s.edges);
  const nodes = useWorkflowStore((s) => s.nodes);
  return useMemo(() => {
    const { slots, empty } = orderSlots(nodeType, nodeId, edges);
    const titleOf = (id: string, depth = 0): string => {
      const n = nodes.find((x) => x.id === id);
      const own = cleanTitle(((n?.data as { customTitle?: string } | undefined)?.customTitle || "").trim());
      if (!n || depth > 3 || n.type !== "router") return own;
      // a router: name the image it carries as well
      const into = edges.find((e) => e.target === id && (e.targetHandle === "image" || e.targetHandle === "generic-input"));
      const carried = into ? titleOf(into.source, depth + 1) : "";
      return own && carried ? `${own} (${carried})` : own || carried;
    };
    const labels = NUMBERED[nodeType]?.labels;
    const rows = slots.map((s, i) => {
      const range = s.count > 1 ? `${s.number}–${s.number + s.count - 1}` : `${s.number}`;
      const role = labels?.[i];
      const src = s.edges.map((e) => titleOf(e.source)).filter(Boolean).join(", ");
      return { handle: s.handle, text: [role ? `${range} ${role}` : range, src].filter(Boolean).join(" · ") };
    });
    if (empty) {
      const nextNo = slots.length ? slots[slots.length - 1].number + slots[slots.length - 1].count : 1;
      const role = labels?.[slots.length];
      rows.push({ handle: empty, text: role ? `${nextNo} ${role}` : `${nextNo}`, empty: true } as never);
    }
    return rows as { handle: string; text: string; empty?: boolean }[];
  }, [edges, nodes, nodeId, nodeType]);
}

export function ImageSlotHandles({ nodeId, nodeType, top }: { nodeId: string; nodeType: string; top: string }) {
  const rows = useImageSlots(nodeId, nodeType);
  const updateNodeInternals = useUpdateNodeInternals();
  const key = rows.map((r) => r.handle).join("|");
  useEffect(() => {
    updateNodeInternals(nodeId); // React Flow caches handle positions; tell it the inputs changed
  }, [key, nodeId, updateNodeInternals]);

  return (
    <>
      {rows.map((r, i) => {
        const y = `calc(${top} + ${i * SLOT_STEP}px)`;
        return (
          <div key={r.handle}>
            <Handle
              type="target"
              position={Position.Left}
              id={r.handle}
              data-handletype="image"
              isConnectable={true}
              style={{ top: y, zIndex: 10, opacity: r.empty ? 0.55 : 1 }}
            />
            <div
              className="absolute -translate-y-1/2 text-[10px] font-medium whitespace-nowrap pointer-events-none truncate text-right"
              style={{
                right: "calc(100% + 10px)",
                top: y,
                maxWidth: 220,
                color: "var(--handle-color-image)",
                opacity: r.empty ? 0.45 : 0.95,
              }}
            >
              {r.text}
            </div>
          </div>
        );
      })}
    </>
  );
}
