"use client";

/**
 * Paste back node (fork-only, claude-canvas): the reverse of the Crop node. Inputs: the
 * original (from the Crop's Original output), the edited crop, and the Crop's Box. Puts the
 * edit back at exactly that box with claude-canvas/scripts/paste_back.py: aligned to the
 * original and colour-matched (skipped when the edit is already prepared, e.g. by Mask to
 * changes), feathered at the edge. Outside the box the original stays pixel for pixel.
 */
import { Handle, Position, NodeProps, Node } from "@xyflow/react";
import { BaseNode } from "./BaseNode";
import { HandleLabel } from "./HandleLabel";
import { useWorkflowStore, nodeBusy } from "@/store/workflowStore";
import { useShowHandleLabels } from "@/hooks/useShowHandleLabels";
import type { PasteBackNodeData } from "@/types";
import { OVERLAY_HOST } from "@/claude-canvas/imageOverlay"; // fork-only, 22 Dec 2026
import { ImageSizeBadge } from "@/claude-canvas/ImageSizeBadge"; // fork-only
import { displaySrc } from "@/utils/mediaLink"; // fork-only (media links): previews for display
import { useDisplayWidth } from "@/hooks/useDisplaySrc"; // fork-only (media links)

type PasteBackNodeType = Node<PasteBackNodeData, "pasteBack">;

export function PasteBackNode({ id, data, selected }: NodeProps<PasteBackNodeType>) {
  const viewW = useDisplayWidth(id); // fork-only (media links): preview sized to the node on screen
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const regenerateNode = useWorkflowStore((s) => s.regenerateNode);
  const isRunning = useWorkflowStore((s) => nodeBusy(s, id)) /* fork-only: per node */;
  const showLabels = useShowHandleLabels(selected);

  // Runs by itself when an input changes: see autoRun in claude-canvas/CropKeeper.tsx.
  const plain = "nodrag text-[11px] rounded bg-neutral-700 hover:bg-neutral-600 disabled:opacity-40 py-1 px-2 text-neutral-100";

  return (
    <BaseNode id={id} selected={selected} isExecuting={isRunning} hasError={data.status === "error"} minWidth={320} minHeight={380}>
      <Handle type="target" position={Position.Left} id="image-original" data-handletype="image" style={{ top: "30%" }} />
      <HandleLabel label="Original" side="target" color="var(--handle-color-image)" top="calc(30% - 18px)" visible={showLabels} />
      <Handle type="target" position={Position.Left} id="image-edit" data-handletype="image" style={{ top: "50%" }} />
      <HandleLabel label="Edited crop" side="target" color="var(--handle-color-image)" top="calc(50% - 18px)" visible={showLabels} />
      <Handle type="target" position={Position.Left} id="text-box" data-handletype="text" style={{ top: "70%" }} />
      <HandleLabel label="Box" side="target" color="var(--handle-color-text)" top="calc(70% - 18px)" visible={showLabels} />
      <Handle type="source" position={Position.Right} id="image" data-handletype="image" style={{ top: "50%" }} />
      <HandleLabel label="Image" side="source" color="var(--handle-color-image)" top="calc(50% - 18px)" visible={showLabels} />

      <div className="flex flex-col gap-1.5 w-full h-full p-1.5">
        <div className={`relative flex-1 min-h-0 rounded bg-neutral-900/60 overflow-hidden flex items-center justify-center ${OVERLAY_HOST}`} /* fork-only: overlays on hover */>
          {data.outputImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={displaySrc(data.outputImage, viewW)} alt="Pasted back" className="w-full h-full object-contain" />
          ) : null}
          {data.outputImage ? (
            <ImageSizeBadge src={data.outputImage} />
          ) : (
            <span className="text-[11px] text-neutral-500 px-3 text-center">
              {data.status === "loading" ? "Pasting back…" : data.error ? "" : "Connect the Crop's Original and Box, and the edited crop"}
            </span>
          )}
          {data.error && <div className="absolute inset-0 p-2 text-[11px] text-red-400 overflow-auto whitespace-pre-wrap">{data.error}</div>}
        </div>
        <label className="flex items-center gap-1.5 text-[10px] text-neutral-400" title="Softness of the box edge, per mille of the box's short side">
          <span className="w-12 shrink-0">Feather</span>
          <input type="range" min={0} max={100} value={data.feather ?? 30} className="nodrag flex-1" onChange={(e) => updateNodeData(id, { feather: Number(e.target.value) })} />
          <span className="w-8 text-right">{data.feather ?? 30}</span>
        </label>
        <div className="flex items-center gap-1.5">
          <label className="flex items-center gap-1 text-[10px] text-neutral-300 flex-1" title="Fit the edit onto the original's background (shift, scale, slight skew) before pasting">
            <input type="checkbox" className="nodrag" checked={data.align ?? true} onChange={(e) => updateNodeData(id, { align: e.target.checked })} />
            Align to the original
          </label>
          <button className={plain} disabled={isRunning} onClick={() => regenerateNode(id)}>
            {data.status === "loading" ? "Pasting…" : "Paste back"}
          </button>
        </div>
        {data.info && <div className="text-[10px] text-neutral-500 truncate" title={data.info}>{data.info}</div>}
      </div>
    </BaseNode>
  );
}
