"use client";

// fork-only (11 Dec 2026, Boek): images side by side in bands. 15 Dec 2026: four fixed inputs A B C D, one image each;
// a wire goes into the letter it is dropped on and replaces what was there; the filled letters show left to right,
// empty ones skipped; one image shows full. Rule: claude-canvas/compareSlots.ts.
// One divider between each pair, starting at equal widths. Dividers never cross: dragging one
// past another pushes it along, so the middle image can be slid against either neighbour.
// Each divider's knob sits at its own height (1/N, 2/N ...) so knobs on top of each other stay
// apart, and each knob names the two images it splits.

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { Handle, Position, NodeProps, Node } from "@xyflow/react";
import { BaseNode } from "./BaseNode";
import { useWorkflowStore } from "@/store/workflowStore";
import { ImageCompareNodeData } from "@/types";
import { getSourceOutput } from "@/store/utils/connectedInputs"; // fork-only
import { useImageSize } from "@/claude-canvas/ImageSizeBadge"; // fork-only
import { displaySrc } from "@/utils/mediaLink"; // fork-only (media links): previews for display
import { useDisplayWidth } from "@/hooks/useDisplaySrc"; // fork-only (media links)
import { compareSlotEdges, COMPARE_SLOTS } from "@/claude-canvas/compareSlots"; // fork-only

type ImageCompareNodeType = Node<ImageCompareNodeData, "imageCompare">;

const LETTERS = "ABCDEFGHIJ";
const HANDLES = COMPARE_SLOTS; // A, B, C, D: one image each, always there (claude-canvas/compareSlots.ts)
type Item = { src: string; title: string; letter: string };

function BandLabel({ letter, title, src, left, width }: { letter: string; title: string; src: string; left: number; width: number }) {
  const size = useImageSize(src);
  return (
    <div
      className="absolute top-2 truncate bg-black/60 text-white text-[10px] font-medium px-2 py-1 rounded pointer-events-none"
      style={{ left: `calc(${left * 100}% + 8px)`, maxWidth: `calc(${width * 100}% - 16px)` }}
    >
      {letter}
      {title ? <span className="font-normal"> · {title}</span> : null}
      {size ? <span className="font-mono font-normal text-neutral-300"> · {size}</span> : null}
    </div>
  );
}

export function ImageCompareNode({
  id,
  selected,
}: NodeProps<ImageCompareNodeType>) {
  const viewW = useDisplayWidth(id); // fork-only (media links): preview sized to the node on screen
  const edges = useWorkflowStore((state) => state.edges);
  const nodes = useWorkflowStore((state) => state.nodes);

  // One image per slot, A B C, in real time from the wire in that slot (a router gives its first image).
  const items = useMemo(() => {
    const out: Item[] = [];
    const titleOf = (nodeId: string) => {
      const n = nodes.find((x) => x.id === nodeId);
      const t = (n?.data as { customTitle?: string } | undefined)?.customTitle || "";
      return t.replace(/^\d+\s+/, "");
    };
    // a router passes on what is wired into it, in that order
    const viaRouter = (routerId: string, seen: Set<string>): { src: string; title: string }[] => {
      if (seen.has(routerId)) return [];
      seen.add(routerId);
      const found: { src: string; title: string }[] = [];
      for (const e of edges.filter((x) => x.target === routerId && (x.targetHandle === "image" || x.targetHandle === "generic-input"))) {
        const src = nodes.find((n) => n.id === e.source);
        if (!src) continue;
        if (src.type === "router") { found.push(...viaRouter(src.id, seen)); continue; }
        const o = getSourceOutput(src, e.sourceHandle, e.data as Record<string, unknown> | undefined);
        if (o.type === "image" && o.value) found.push({ src: o.value, title: titleOf(src.id) });
      }
      return found;
    };
    compareSlotEdges(id, edges as never[]).forEach((edge: { source: string; sourceHandle?: string | null; data?: Record<string, unknown> } | null, i) => {
      if (!edge) return;
      const sourceNode = nodes.find((n) => n.id === edge.source);
      if (!sourceNode) return;
      if (sourceNode.type === "router") {
        const first = viaRouter(sourceNode.id, new Set())[0];
        if (first) out.push({ ...first, letter: LETTERS[i] });
        return;
      }
      const o = getSourceOutput(sourceNode, edge.sourceHandle, edge.data);
      if (o.type === "image" && o.value) out.push({ src: o.value, title: titleOf(sourceNode.id), letter: LETTERS[i] });
    });

    // only what is wired in now: no fallback to images a past run stored (they showed with nothing connected)
    return out;
  }, [edges, nodes, id]);

  const n = items.length;

  // Divider positions, 0..1, always in order. Reset to equal bands when the count changes.
  const [pos, setPos] = useState<number[]>([]);
  useEffect(() => {
    setPos(n > 1 ? Array.from({ length: n - 1 }, (_, i) => (i + 1) / n) : []);
  }, [n]);

  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);

  const moveTo = useCallback((k: number, clientX: number) => {
    const box = boxRef.current;
    if (!box) return;
    const r = box.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    // the dragged divider goes to x; any divider it passes is pushed along with it
    setPos((p) => p.map((v, j) => (j === k ? x : j > k ? Math.max(v, x) : Math.min(v, x))));
  }, []);

  const onDown = (k: number) => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    boxRef.current?.setPointerCapture(e.pointerId);
    drag.current = k;
    moveTo(k, e.clientX);
  };
  const onMove = (e: React.PointerEvent) => {
    if (drag.current !== null) moveTo(drag.current, e.clientX);
  };
  const onUp = (e: React.PointerEvent) => {
    drag.current = null;
    try { boxRef.current?.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
  };

  const edgeOf = (i: number) => ({
    left: i === 0 ? 0 : pos[i - 1] ?? i / n,
    right: i === n - 1 ? 1 : pos[i] ?? (i + 1) / n,
  });

  return (
    <BaseNode
      id={id}
      selected={selected}
      className="min-w-[200px]"
    >
      {HANDLES.map((h, i) => (
        <div key={h}>
          <Handle
            type="target"
            position={Position.Left}
            id={h}
            data-handletype="image"
            style={{ top: `${20 + i * 20}%` }}
          />
          <div
            className="absolute left-[-8px] -translate-y-1/2 -translate-x-full mr-1 text-[9px] text-neutral-400 font-medium"
            style={{ top: `${20 + i * 20}%`, pointerEvents: "none" }}
          >
            {LETTERS[i]}
          </div>
        </div>
      ))}

      {n >= 2 && pos.length === n - 1 ? (
        <div
          ref={boxRef}
          className="flex-1 relative nodrag nopan nowheel overflow-hidden select-none"
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          {items.map((it, i) => {
            const { left, right } = edgeOf(i);
            return (
              <img
                key={i}
                src={displaySrc(it.src, viewW)}
                alt={`Image ${it.letter}`}
                draggable={false}
                className="absolute inset-0 w-full h-full pointer-events-none"
                style={{
                  objectFit: "contain",
                  clipPath: `inset(0 ${(1 - right) * 100}% 0 ${left * 100}%)`,
                }}
              />
            );
          })}

          {items.map((it, i) => {
            const { left, right } = edgeOf(i);
            return right - left > 0.06 ? (
              <BandLabel key={`l${i}`} letter={it.letter} title={it.title} src={it.src} left={left} width={right - left} />
            ) : null;
          })}

          {pos.map((p, k) => (
            <div key={`d${k}`} className="absolute top-0 bottom-0 w-0" style={{ left: `${p * 100}%` }}>
              {/* the line: a wide invisible strip to grab, a thin white line to see */}
              <div
                className="absolute top-0 bottom-0 -translate-x-1/2 w-3 cursor-ew-resize z-10"
                onPointerDown={onDown(k)}
              >
                <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[2px] bg-white/90 shadow-[0_0_3px_rgba(0,0,0,.6)]" />
              </div>
              {/* the knob, at its own height, naming the two images it splits */}
              <div
                className="absolute z-20 -translate-x-1/2 -translate-y-1/2 flex items-center gap-1 rounded-full bg-white text-neutral-900 text-[11px] font-semibold px-2 py-1 shadow-md cursor-ew-resize whitespace-nowrap"
                style={{ top: `${((k + 1) / n) * 100}%` }}
                onPointerDown={onDown(k)}
              >
                <span aria-hidden>‹</span>
                {items[k]?.letter}|{items[k + 1]?.letter}
                <span aria-hidden>›</span>
              </div>
            </div>
          ))}
        </div>
      ) : n === 1 ? (
        <div className="flex-1 relative overflow-hidden select-none">
          <img
            src={displaySrc(items[0].src, viewW)}
            alt={`Image ${items[0].letter}`}
            draggable={false}
            className="absolute inset-0 w-full h-full pointer-events-none"
            style={{ objectFit: "contain" }}
          />
          <BandLabel letter={items[0].letter} title={items[0].title} src={items[0].src} left={0} width={1} />
        </div>
      ) : (
        <div className="w-full flex-1 min-h-[200px] border border-dashed border-neutral-600 rounded flex flex-col items-center justify-center gap-2">
          <span className="text-neutral-500 text-[10px] text-center px-4">
            Connect images to A, B, C or D
          </span>
        </div>
      )}
    </BaseNode>
  );
}
