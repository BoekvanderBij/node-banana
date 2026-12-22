"use client";

/**
 * Script node (fork-only, claude-canvas/PLAN.md phase 3): runs a local Python script from
 * claude-canvas/scripts/ on the connected images and text. A new tool is a new script file.
 */
import { ImageSlotHandles, useImageSlots, promptTop } from "@/claude-canvas/ImageSlotHandles"; // fork-only
import { useEffect, useState } from "react";
import { Handle, Position, NodeProps, Node } from "@xyflow/react";
import { BaseNode } from "./BaseNode";
import { HandleLabel } from "./HandleLabel";
import { useWorkflowStore, nodeBusy } from "@/store/workflowStore";
import { useShowHandleLabels } from "@/hooks/useShowHandleLabels";
import type { ScriptNodeData } from "@/types";
import { OVERLAY_BUTTON, OVERLAY_HOST, OVERLAY_HOVER } from "@/claude-canvas/imageOverlay"; // fork-only, 22 Dec 2026
import { ImageSizeBadge } from "@/claude-canvas/ImageSizeBadge"; // fork-only
import { displaySrc } from "@/utils/mediaLink"; // fork-only (media links): previews for display
import { useDisplayWidth } from "@/hooks/useDisplaySrc"; // fork-only (media links)
import { downloadMedia } from "@/utils/downloadMedia"; // fork-only: download the full-resolution result

type ScriptNodeType = Node<ScriptNodeData, "script">;

interface ScriptMeta {
  name: string;
  title: string;
  description?: string;
  params?: Array<{ name: string; default?: string; options?: string[]; description?: string }>;
}

let scriptCache: Promise<ScriptMeta[]> | null = null;
function loadScripts(): Promise<ScriptMeta[]> {
  scriptCache ??= fetch("/api/claude-canvas/script")
    .then((r) => r.json())
    .then((d) => d.scripts ?? [])
    .catch(() => []);
  return scriptCache;
}

export function ScriptNode({ id, data, selected }: NodeProps<ScriptNodeType>) {
  const viewW = useDisplayWidth(id); // fork-only (media links): preview sized to the node on screen
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const regenerateNode = useWorkflowStore((s) => s.regenerateNode);
  const isRunning = useWorkflowStore((s) => nodeBusy(s, id)) /* fork-only: per node */;
  const showLabels = useShowHandleLabels(selected);
  const slotRows = useImageSlots(id, "script").length; // fork-only: numbered image inputs
  const [scripts, setScripts] = useState<ScriptMeta[]>([]);

  useEffect(() => {
    void loadScripts().then(setScripts);
  }, []);

  const meta = scripts.find((s) => s.name === data.script);
  const params = data.params ?? {};

  const pick = (name: string) => {
    const m = scripts.find((s) => s.name === name);
    const defaults: Record<string, string> = {};
    for (const p of m?.params ?? []) if (p.default !== undefined) defaults[p.name] = String(p.default);
    updateNodeData(id, { script: name, params: defaults, customTitle: data.customTitle || m?.title });
  };

  const field = "nodrag nopan w-full rounded bg-neutral-900 border border-neutral-700 px-1.5 py-1 text-[11px] text-neutral-200";

  return (
    <BaseNode id={id} selected={selected} isExecuting={isRunning} hasError={data.status === "error"} minWidth={300} minHeight={340}>
      <ImageSlotHandles nodeId={id} nodeType="script" top="35%" />{/* fork-only: numbered image inputs */}
      <Handle type="target" position={Position.Left} id="text" data-handletype="text" style={{ top: promptTop("35%", slotRows, "65%") }} />
      <HandleLabel label="Text" side="target" color="var(--handle-color-text)" top={`calc(${promptTop("35%", slotRows, "65%")} - 18px)`} visible={showLabels} />
      <Handle type="source" position={Position.Right} id="image" data-handletype="image" style={{ top: "50%" }} />
      <HandleLabel label="Image" side="source" color="var(--handle-color-image)" visible={showLabels} />

      <div className="flex flex-col gap-1.5 w-full h-full p-1.5">
        <select className={field} value={data.script ?? ""} onChange={(e) => pick(e.target.value)}>
          <option value="">Pick a script…</option>
          {scripts.map((s) => (
            <option key={s.name} value={s.name}>{s.title}</option>
          ))}
        </select>
        {meta?.description && <div className="text-[10px] text-neutral-500 leading-snug">{meta.description}</div>}
        {(meta?.params ?? []).map((p) => (
          <label key={p.name} className="flex items-center gap-1.5 text-[10px] text-neutral-400" title={p.description}>
            <span className="w-20 shrink-0 truncate">{p.name}</span>
            {p.options ? (
              <select className={field} value={params[p.name] ?? p.default ?? ""} onChange={(e) => updateNodeData(id, { params: { ...params, [p.name]: e.target.value } })}>
                {p.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input className={field} value={params[p.name] ?? p.default ?? ""} onChange={(e) => updateNodeData(id, { params: { ...params, [p.name]: e.target.value } })} />
            )}
          </label>
        ))}
        <div className={`relative flex-1 min-h-0 rounded bg-neutral-900/60 overflow-hidden flex items-center justify-center ${OVERLAY_HOST}`} /* fork-only: overlays on hover */>
          {data.outputImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={displaySrc(data.outputImage, viewW)} alt="Script output" className="w-full h-full object-contain" />
          ) : null}
          {data.outputImage && (
            // fork-only: download the full-resolution file (outputImage, not the display preview)
            <button
              className={`nodrag absolute top-1 right-1 z-10 ${OVERLAY_BUTTON} hover:bg-neutral-700 ${OVERLAY_HOVER}`}
              title="Download image"
              onClick={() =>
                downloadMedia(
                  data.outputImage!,
                  "image",
                  (data.customTitle || data.script || "script").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || undefined,
                ).catch(() => {})
              }
            >
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
            </button>
          )}
          {data.outputImage ? (
            <ImageSizeBadge src={data.outputImage} />
          ) : (
            <span className="text-[11px] text-neutral-500">{data.status === "loading" ? "Running…" : data.error ? "" : "Run to see the result"}</span>
          )}
          {data.error && <div className="absolute inset-0 p-2 text-[11px] text-red-400 overflow-auto whitespace-pre-wrap">{data.error}</div>}
        </div>
        {data.outputText && <div className="text-[10px] text-neutral-400 max-h-16 overflow-auto whitespace-pre-wrap">{data.outputText}</div>}
        <button
          className="nodrag text-[11px] rounded bg-neutral-700 hover:bg-neutral-600 disabled:opacity-40 py-1 text-neutral-100"
          disabled={isRunning || !data.script}
          onClick={() => regenerateNode(id)}
        >
          {data.status === "loading" ? "Running…" : "Run script"}
        </button>
      </div>
    </BaseNode>
  );
}
