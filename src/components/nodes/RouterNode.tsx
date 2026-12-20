"use client";

import { memo, useMemo, useEffect } from "react";
import { Handle, Position, useUpdateNodeInternals, useReactFlow, NodeProps } from "@xyflow/react";
import { BaseNode } from "./BaseNode";
import { useWorkflowStore } from "@/store/workflowStore";
import type { WorkflowNode, RouterNodeData } from "@/types";

const ALL_HANDLE_TYPES = ["image", "text", "video", "audio", "3d", "easeCurve"] as const;

const HANDLE_COLORS: Record<(typeof ALL_HANDLE_TYPES)[number], string> = {
  image: "#10b981",             // emerald — matches globals.css
  text: "#3b82f6",              // blue — matches globals.css
  video: "#ec4899",             // pink — video handle style
  audio: "rgb(167, 139, 250)", // violet — matches GenerateAudioNode/OutputNode
  "3d": "#f97316",              // orange — matches globals.css
  easeCurve: "#ffffff",         // white — default handle style
};

export const RouterNode = memo(({ id, data, selected }: NodeProps<WorkflowNode>) => {
  const nodeData = data as RouterNodeData;
  const edges = useWorkflowStore((state) => state.edges);
  const updateNodeData = useWorkflowStore((state) => state.updateNodeData);
  const updateNodeInternals = useUpdateNodeInternals();
  const { setNodes } = useReactFlow();

  // Derive active input types from incoming edge connections
  const activeInputTypes = useMemo(() => {
    const typeSet = new Set<(typeof ALL_HANDLE_TYPES)[number]>();

    edges
      .filter((edge) => edge.target === id)
      .forEach((edge) => {
        const handleType = edge.targetHandle;
        if (handleType && ALL_HANDLE_TYPES.includes(handleType as typeof ALL_HANDLE_TYPES[number])) {
          typeSet.add(handleType as typeof ALL_HANDLE_TYPES[number]);
        }
      });

    return Array.from(typeSet).sort();
  }, [edges, id]);

  // fork-only: the inputs in the order the router passes them on, labelled by their node title
  const nodes = useWorkflowStore((state) => state.nodes);
  const carried = useMemo(() => {
    return edges
      .filter((edge) => edge.target === id)
      .map((edge) => {
        const src = nodes.find((n) => n.id === edge.source);
        const title = (src?.data as { customTitle?: string } | undefined)?.customTitle;
        return { key: edge.id, label: (title || src?.type || edge.source).replace(/^\d+\s+/, "") }; // the row number is the router's own
      });
  }, [edges, nodes, id]);

  // Show generic handles when not all types are connected
  const showGenericHandles = activeInputTypes.length < ALL_HANDLE_TYPES.length;

  // Calculate handle positioning
  const handleSpacing = 24;
  const baseOffset = 38; // Clear the header bar

  // Dynamic height based on total handle count (active + placeholder)
  const totalHandleSlots = activeInputTypes.length + (showGenericHandles ? 1 : 0);
  const lastHandleTop = baseOffset + (Math.max(totalHandleSlots, 1) - 1) * handleSpacing;
  const minHeight = Math.max(lastHandleTop + 20, 34 + carried.length * 16 + 10);

  // Resize node and notify React Flow when handle count changes
  useEffect(() => {
    setNodes((nodes) =>
      nodes.map((node) => {
        if (node.id === id) {
          const currentHeight = (node.style?.height as number) || 0;
          if (currentHeight < minHeight) {
            return { ...node, style: { ...node.style, height: minHeight } };
          }
        }
        return node;
      })
    );
    updateNodeInternals(id);
  }, [activeInputTypes.length, id, minHeight, setNodes, updateNodeInternals]);

  return (
    <BaseNode
      id={id}
      selected={selected}
      minWidth={200}
      minHeight={minHeight}
      className="bg-neutral-800/80 border-neutral-600"
    >
      {/* Input handles (left) */}
      {activeInputTypes.map((type, index) => (
        <Handle
          key={`input-${type}`}
          type="target"
          position={Position.Left}
          id={type}
          data-handletype={type}
          style={{
            top: baseOffset + index * handleSpacing,
            backgroundColor: HANDLE_COLORS[type],
            width: 12,
            height: 12,
            border: "2px solid #1e1e1e",
          }}
        />
      ))}
      {showGenericHandles && (
        <Handle
          type="target"
          position={Position.Left}
          id="generic-input"
          style={{
            top: baseOffset + activeInputTypes.length * handleSpacing,
            backgroundColor: "#6b7280",
            width: 12,
            height: 12,
            border: "2px solid #1e1e1e",
          }}
        />
      )}

      {/* Output handles (right) */}
      {activeInputTypes.map((type, index) => (
        <Handle
          key={`output-${type}`}
          type="source"
          position={Position.Right}
          id={type}
          data-handletype={type}
          style={{
            top: baseOffset + index * handleSpacing,
            backgroundColor: HANDLE_COLORS[type],
            width: 12,
            height: 12,
            border: "2px solid #1e1e1e",
          }}
        />
      ))}

      {/* Body content. fork-only: list what the router carries, numbered in the order it passes
          them on (edge order), so "Image 2" in a prompt can be read off the router. */}
      {carried.length > 0 ? (
        <ol className="text-[10px] leading-[14px] text-neutral-300 px-2 py-1 space-y-0.5">
          {carried.map((c, i) => (
            <li key={c.key} className="flex gap-1.5 min-w-0">
              <span className="text-neutral-500 tabular-nums shrink-0">{i + 1}</span>
              <span className="truncate" title={c.label}>{c.label}</span>
            </li>
          ))}
        </ol>
      ) : (
        <div className="text-[10px] text-neutral-500 text-center py-1">Drop connections here</div>
      )}
    </BaseNode>
  );
});

RouterNode.displayName = "RouterNode";
