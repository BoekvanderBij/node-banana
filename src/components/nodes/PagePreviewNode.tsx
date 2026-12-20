"use client";

// fork-only (11 Dec 2026, Boek): how the images would sit on a product page. The first image
// wired in fills the width; the others sit side by side under it, same height, each at its own
// shape. White page, nothing else. Live from its wires (routers read through), never runs.

import { useMemo, useState } from "react";
import { Handle, Position, NodeProps, Node } from "@xyflow/react";
import { BaseNode } from "./BaseNode";
import { useWorkflowStore } from "@/store/workflowStore";
import type { PagePreviewNodeData } from "@/types";
import { getSourceOutput } from "@/store/utils/connectedInputs";
import { displaySrc } from "@/utils/mediaLink";
import { useDisplayWidth } from "@/hooks/useDisplaySrc";

type PagePreviewNodeType = Node<PagePreviewNodeData, "pagePreview">;

export function PagePreviewNode({ id, selected }: NodeProps<PagePreviewNodeType>) {
  const edges = useWorkflowStore((s) => s.edges);
  const nodes = useWorkflowStore((s) => s.nodes);
  const viewW = useDisplayWidth(id);
  const [ratio, setRatio] = useState<Record<string, number>>({});

  const images = useMemo(() => {
    const out: string[] = [];
    const viaRouter = (routerId: string, seen: Set<string>) => {
      if (seen.has(routerId)) return;
      seen.add(routerId);
      for (const e of edges.filter((x) => x.target === routerId && (x.targetHandle === "image" || x.targetHandle === "generic-input"))) {
        const src = nodes.find((n) => n.id === e.source);
        if (!src) continue;
        if (src.type === "router") { viaRouter(src.id, seen); continue; }
        const o = getSourceOutput(src, e.sourceHandle, e.data as Record<string, unknown> | undefined);
        if (o.type === "image" && o.value) out.push(o.value);
      }
    };
    edges
      .filter((e) => e.target === id)
      .sort((a, b) => ((a.data?.createdAt as number) || 0) - ((b.data?.createdAt as number) || 0))
      .forEach((e) => {
        const src = nodes.find((n) => n.id === e.source);
        if (!src) return;
        if (src.type === "router") { viaRouter(src.id, new Set()); return; }
        const o = getSourceOutput(src, e.sourceHandle, e.data as Record<string, unknown> | undefined);
        if (o.type === "image" && o.value) out.push(o.value);
      });
    return out;
  }, [edges, nodes, id]);

  const onLoad = (src: string) => (e: React.SyntheticEvent<HTMLImageElement>) => {
    const im = e.currentTarget;
    if (im.naturalWidth && im.naturalHeight) setRatio((r) => ({ ...r, [src]: im.naturalWidth / im.naturalHeight }));
  };

  const [hero, ...rest] = images;

  return (
    <BaseNode id={id} selected={selected} className="min-w-[200px]">
      <Handle type="target" position={Position.Left} id="image" data-handletype="image" style={{ top: "50%" }} />
      {hero ? (
        <div className="flex-1 overflow-auto nowheel bg-white p-3 flex flex-col gap-3 rounded-sm">
          <img src={displaySrc(hero, viewW)} alt="" draggable={false} className="block w-full h-auto" onLoad={onLoad(hero)} />
          {rest.length > 0 && (
            <div className="flex gap-3">
              {rest.map((src, i) => (
                <div key={i} style={{ flex: `${ratio[src] ?? 1} 1 0`, minWidth: 0 }}>
                  <img src={displaySrc(src, viewW)} alt="" draggable={false} className="block w-full h-auto" onLoad={onLoad(src)} />
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="w-full flex-1 min-h-[200px] border border-dashed border-neutral-600 rounded flex items-center justify-center">
          <span className="text-neutral-500 text-[10px] text-center px-4">Connect the main image first, then the close-ups</span>
        </div>
      )}
    </BaseNode>
  );
}
