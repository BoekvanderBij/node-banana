"use client";

/**
 * PhotoCraft live link node (fork-only). The node owns a PhotoCraft document whose bottom layer
 * holds the connected image. "Open in PhotoCraft" opens it in the PhotoCraft window; the user
 * edits on layers above it and saves; the node shows the flattened document as its output.
 * A new input goes into the bottom layer and the edits stay. Design: docs/photocraft-live-link.md.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Handle, Position, NodeProps, Node } from "@xyflow/react";
import { BaseNode } from "./BaseNode";
import { HandleLabel } from "./HandleLabel";
import { useWorkflowStore, nodeBusy } from "@/store/workflowStore";
import { useShowHandleLabels } from "@/hooks/useShowHandleLabels";
import { ImageSizeBadge } from "@/claude-canvas/ImageSizeBadge";
import { displaySrc } from "@/utils/mediaLink";
import { useDisplayWidth } from "@/hooks/useDisplaySrc";
import { OVERLAY_HOST } from "@/claude-canvas/imageOverlay"; // fork-only, 22 Dec 2026
import {
  syncPhotoCraftLink, dataFromAnswer, answerChanges, type PhotoCraftLinkNodeData,
} from "@/claude-canvas/photocraftLink/photocraftLinkNode";

type PhotoCraftLinkNodeType = Node<PhotoCraftLinkNodeData, "photocraftLink">;

/** How often the node looks for a save in PhotoCraft while the tab is visible. */
const POLL_MS = 2000;

const plain =
  "nodrag rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 border border-neutral-700 px-2 py-1 text-[11px] text-neutral-200";

function statusLine(d: PhotoCraftLinkNodeData): string {
  if (d.status === "loading") return "Updating the PhotoCraft document…";
  switch (d.linkStatus) {
    case "ready": return "In step with PhotoCraft";
    case "waiting": return "New input waiting for your save in PhotoCraft";
    case "shape": return "Input has another shape: not applied";
    case "missingLayer": return "Input layer missing in the document";
    case "busy": return "PhotoCraft is saving…";
    default: return d.docPath ? "" : "Connect an image and run the node";
  }
}

function windowLine(d: PhotoCraftLinkNodeData): string {
  const w = d.window;
  if (!w || !w.known) return "";
  if (!w.open) return "Not open in PhotoCraft";
  return w.dirty ? "Open in PhotoCraft, unsaved edits" : "Open in PhotoCraft, saved";
}

export function PhotoCraftLinkNode({ id, data, selected }: NodeProps<PhotoCraftLinkNodeType>) {
  const viewW = useDisplayWidth(id);
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const regenerateNode = useWorkflowStore((s) => s.regenerateNode);
  const workflowPath = useWorkflowStore((s) => s.saveDirectoryPath);
  const isRunning = useWorkflowStore((s) => nodeBusy(s, id));
  const input = useWorkflowStore((s) => s.getConnectedInputs(id).images[0] ?? null);
  const showLabels = useShowHandleLabels(selected);
  const [note, setNote] = useState<string | null>(null);
  const inFlight = useRef(false);
  // An input that arrives while a sync runs waits here and goes in right after it.
  const queuedInput = useRef<string | null>(null);

  /** One sync; `withInput` sends the connected image (it changed). Quiet polls write nothing when nothing changed. */
  const sync = useCallback(
    async (withInput: string | null, action: "sync" | "rebase" = "sync") => {
      if (!workflowPath) return;
      if (inFlight.current) {
        if (withInput) queuedInput.current = withInput;
        return;
      }
      inFlight.current = true;
      const current = () => useWorkflowStore.getState().nodes.find((n) => n.id === id)?.data as PhotoCraftLinkNodeData | undefined;
      let next = withInput;
      let act = action;
      try {
        for (;;) {
          const d = current();
          if (!d) return;
          try {
            const a = await syncPhotoCraftLink({ workflowPath, nodeId: id, data: d, input: next, action: act });
            if (next || act === "rebase" || answerChanges(d, a)) {
              updateNodeData(id, { ...dataFromAnswer(a, next), error: null, status: a.status === "shape" || a.status === "missingLayer" ? "error" : "complete" });
            }
          } catch (e) {
            updateNodeData(id, { error: e instanceof Error ? e.message : String(e) });
          }
          const q = queuedInput.current;
          queuedInput.current = null;
          if (!q || q === current()?.inputSource) return;
          next = q;
          act = "sync";
        }
      } finally {
        inFlight.current = false;
      }
    },
    [id, workflowPath, updateNodeData]
  );

  // A new image on the input goes into the document by itself once the node has a document.
  useEffect(() => {
    if (!data.docPath || !input || input === data.inputSource || isRunning) return;
    sync(input);
  }, [input, data.docPath, data.inputSource, isRunning, sync]);

  // Follow saves in PhotoCraft (and a waiting input) while the tab is visible.
  useEffect(() => {
    if (!data.docPath || !workflowPath) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && !nodeBusy(useWorkflowStore.getState(), id)) sync(null);
    }, POLL_MS);
    return () => clearInterval(t);
  }, [data.docPath, workflowPath, id, sync]);

  const open = async () => {
    setNote(null);
    try {
      const res = await fetch("/api/photocraft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "open", workflowPath, nodeId: id }),
      });
      const out = await res.json();
      setNote(out.success ? "Opened in PhotoCraft" : out.error || "Could not open it in PhotoCraft");
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
  };

  const copyPath = async () => {
    if (!workflowPath || !data.docPath) return;
    await navigator.clipboard.writeText(`${workflowPath.replace(/\/$/, "")}/${data.docPath}`).catch(() => {});
    setNote("Path copied");
  };

  const status = statusLine(data);
  const win = windowLine(data);

  return (
    <BaseNode id={id} selected={selected} isExecuting={isRunning} hasError={data.status === "error"} minWidth={300} minHeight={360} aspectFitMedia={data.outputImage}>
      <Handle type="target" position={Position.Left} id="image" data-handletype="image" style={{ top: "45%" }} />
      <HandleLabel label="Image" side="target" color="var(--handle-color-image)" top="calc(45% - 18px)" visible={showLabels} />
      <Handle type="source" position={Position.Right} id="image" data-handletype="image" style={{ top: "45%" }} />
      <HandleLabel label="Image" side="source" color="var(--handle-color-image)" top="calc(45% - 18px)" visible={showLabels} />

      <div className="flex flex-col gap-1.5 w-full h-full p-1.5" data-testid="photocraft-link">
        <div className="flex items-center gap-1.5">
          <button className={plain + " flex-1"} disabled={isRunning} onClick={() => regenerateNode(id)} data-testid="pcl-run">
            {data.docPath ? "Apply input" : "Create document"}
          </button>
          <button className={plain + " flex-1"} disabled={!data.docPath} onClick={open} data-testid="pcl-open">
            Open in PhotoCraft
          </button>
        </div>

        <div className={`relative flex-1 min-h-0 rounded bg-neutral-900/60 overflow-hidden flex items-center justify-center ${OVERLAY_HOST}`} /* fork-only: overlays on hover */>
          <ImageSizeBadge src={data.outputImage} />
          {data.outputImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={displaySrc(data.outputImage, viewW)} alt="PhotoCraft result" className="max-w-full max-h-full object-contain" data-testid="pcl-output" />
          ) : (
            <span className="text-[11px] text-neutral-500 px-3 text-center">{status}</span>
          )}
          {data.error && <div className="absolute inset-0 p-2 text-[11px] text-red-400 bg-black/60 overflow-auto whitespace-pre-wrap">{data.error}</div>}
        </div>

        <div className="text-[10px] text-neutral-300 flex justify-between gap-2" data-testid="pcl-status" data-link-status={data.linkStatus ?? ""}>
          <span className={data.linkStatus === "waiting" || data.linkStatus === "shape" ? "text-amber-300" : ""}>{status}</span>
          <span className="text-neutral-500">{win}</span>
        </div>
        {data.message && <div className="text-[10px] text-neutral-400" data-testid="pcl-message">{data.message}</div>}
        {data.linkStatus === "shape" && (
          <button className={plain} onClick={() => sync(input, "rebase")} title="The old document is kept next to the new one">
            Start a new document from this input
          </button>
        )}
        {data.docPath && (
          <button className="nodrag text-left text-[10px] text-neutral-500 hover:text-neutral-300 truncate" title="Copy the document's full path" onClick={copyPath}>
            {data.docPath}
          </button>
        )}
        {note && <div className="text-[10px] text-neutral-400">{note}</div>}
      </div>
    </BaseNode>
  );
}
