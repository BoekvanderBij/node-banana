"use client";

/**
 * Crop node (fork-only, claude-canvas). Shows the input image; drag a selection in it.
 * Drag outside the box: a new box. Drag inside: move. Drag a corner: resize.
 * Shape: Free, Snap (to the nearest Nano Banana aspect, on release) or a fixed aspect, in the
 * model's own pixel ratio (cropBox.ts). Model: NB 2.1 or NB 3 (missing = 2.1), whose pixel shapes
 * the box takes; switching refits the box like a shape change does. Outputs: the crop (image),
 * the original (image-original) and the box (text-box, JSON) for the Paste back node.
 */
import { useEffect, useRef, useState } from "react";
import { Handle, Position, NodeProps, Node } from "@xyflow/react";
import { BaseNode } from "./BaseNode";
import { HandleLabel } from "./HandleLabel";
import { useWorkflowStore, nodeBusy } from "@/store/workflowStore";
import { useShowHandleLabels } from "@/hooks/useShowHandleLabels";
import type { CropBoxNodeData } from "@/types";
import { applyMode, aspectForMode, clampBox, CROP_MODEL_NAME, CROP_MODELS, CROP_MODES, dragCorner, moveBox, type Box, type CropMode, type CropModel } from "@/claude-canvas/cropBox";
import { loadImg } from "@/claude-canvas/cropDom";
import { syncCrops } from "@/claude-canvas/CropKeeper";
import { getSourceOutput } from "@/store/utils/connectedInputs";
import { OVERLAY_HOST } from "@/claude-canvas/imageOverlay"; // fork-only, 22 Dec 2026
import { ImageSizeBadge } from "@/claude-canvas/ImageSizeBadge"; // fork-only
import { displaySrc } from "@/utils/mediaLink"; // fork-only (media links): previews for display
import { useDisplayWidth } from "@/hooks/useDisplaySrc"; // fork-only (media links)

type CropBoxNodeType = Node<CropBoxNodeData, "cropBox">;
type Drag = { kind: "new" | "move" | "corner"; corner?: "nw" | "ne" | "sw" | "se"; start: { x: number; y: number }; startBox: Box };

const MODE_LABEL: Record<CropMode, string> = { free: "Free", snap: "Snap", "1:1": "1:1", "16:9": "16:9", "21:9": "21:9", "3:2": "3:2", "2:3": "2:3" };
const MODEL_LABEL: Record<CropModel, string> = { nb21: "NB 2.1", nb3: "NB 3" };

export function CropBoxNode({ id, data, selected }: NodeProps<CropBoxNodeType>) {
  const viewW = useDisplayWidth(id); // fork-only (media links): preview sized to the node on screen
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const isRunning = useWorkflowStore((s) => nodeBusy(s, id)) /* fork-only: per node */;
  const showLabels = useShowHandleLabels(selected);

  const areaRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [size, setSize] = useState<{ W: number; H: number } | null>(null);
  const [disp, setDisp] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [draft, setDraft] = useState<Box | null>(null);
  const dragRef = useRef<Drag | null>(null);

  const mode: CropMode = data.mode ?? "free";
  const model: CropModel = data.model ?? "nb21";
  const modelName = CROP_MODEL_NAME[model];
  const box = draft ?? data.box;

  // Backup for the app-wide CropKeeper: a visible Crop node asks for its crop itself whenever
  // its box, shape or input changes.
  const upstreamSig = useWorkflowStore((s) => {
    const e = s.edges.find((x) => x.target === id && x.targetHandle === "image");
    const n = e && s.nodes.find((x) => x.id === e.source);
    const v = n ? getSourceOutput(n, e.sourceHandle).value : null;
    return v ? `${v.length}:${v.slice(-32)}` : "none";
  });
  useEffect(() => {
    void syncCrops();
  }, [upstreamSig, data.box, data.mode, data.model]);

  // The picture, for display only. Input syncing, the default box and the crop itself are made
  // by CropKeeper (claude-canvas), so they also happen while this node is off screen.
  useEffect(() => {
    let cancelled = false;
    if (!data.sourceImage) {
      imgRef.current = null;
      setSize(null);
      return;
    }
    // fork-only (media links): the box maths need the real size; the keeper records it, so the
    // full file is only loaded when it is unknown (the picture itself is a preview).
    if (data.sourceWidth && data.sourceHeight) {
      setSize({ W: data.sourceWidth, H: data.sourceHeight });
      return;
    }
    loadImg(data.sourceImage).then((img) => {
      if (cancelled) return;
      imgRef.current = img;
      setSize({ W: img.naturalWidth, H: img.naturalHeight });
    });
    return () => {
      cancelled = true;
    };
  }, [data.sourceImage, data.sourceWidth, data.sourceHeight]);

  // Fit the picture into the node's preview area
  useEffect(() => {
    const el = areaRef.current;
    if (!el || !size) return;
    const fit = () => {
      const s = Math.min(el.clientWidth / size.W, el.clientHeight / size.H);
      setDisp({ w: Math.max(1, Math.floor(size.W * s)), h: Math.max(1, Math.floor(size.H * s)) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size]);

  const toImg = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * (size?.W ?? 1), y: ((e.clientY - r.top) / r.height) * (size?.H ?? 1) };
  };
  const fixedRatio = () => {
    if (mode === "free" || mode === "snap") return null;
    const a = aspectForMode(mode, { x0: 0, y0: 0, x1: 1, y1: 1 }, model);
    return a ? a.w / a.h : null;
  };

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!size || !data.box) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = toImg(e);
    const corner = (e.target as HTMLElement).dataset?.corner as Drag["corner"] | undefined;
    const b = data.box;
    const inside = p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
    dragRef.current = { kind: corner ? "corner" : inside ? "move" : "new", corner, start: p, startBox: b };
    draftRef.current = null;
    if (!corner && !inside) setDraft({ x0: p.x, y0: p.y, x1: p.x + 1, y1: p.y + 1 });
  };
  // The box under the pointer, from the drag's start and the pointer's position. Kept in a ref
  // as well: on release the last state update may not have rendered yet, and reading the state
  // then lost the end of the drag (the box stopped short of where the mouse was let go).
  const draftRef = useRef<Box | null>(null);
  const boxAt = (d: Drag, p: { x: number; y: number }): Box => {
    const r = fixedRatio();
    if (d.kind === "move") return moveBox(d.startBox, p.x - d.start.x, p.y - d.start.y, size!.W, size!.H);
    if (d.kind === "corner" && d.corner) return dragCorner(d.startBox, d.corner, p.x, p.y, r, size!.W, size!.H);
    // A new box grows from where the drag started (a point box is its own opposite corner)
    const corner = ((p.y < d.start.y ? "n" : "s") + (p.x < d.start.x ? "w" : "e")) as "nw" | "ne" | "sw" | "se";
    const anchor: Box = { x0: d.start.x, y0: d.start.y, x1: d.start.x, y1: d.start.y };
    return dragCorner(anchor, corner, p.x, p.y, r, size!.W, size!.H);
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || !size) return;
    e.stopPropagation();
    draftRef.current = boxAt(d, toImg(e));
    setDraft(draftRef.current);
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d || !size) return;
    const moved = draftRef.current !== null;
    const b = moved ? boxAt(d, toImg(e)) : data.box;   // the release point itself counts
    draftRef.current = null;
    setDraft(null);
    if (!b) return;
    const tooSmall = Math.abs(b.x1 - b.x0) < 8 || Math.abs(b.y1 - b.y0) < 8;
    const r = applyMode(mode, tooSmall ? data.box! : clampBox(b, size.W, size.H), size.W, size.H, model);
    updateNodeData(id, { box: r.box, cut: r.cut });
  };
  const setMode = (m: CropMode) => {
    if (!size || !data.box) return updateNodeData(id, { mode: m });
    const r = applyMode(m, data.box, size.W, size.H, model);
    updateNodeData(id, { mode: m, box: r.box, cut: r.cut });
  };
  // Another model: the box takes that model's shape, growing around its centre (never shrinks).
  const setModel = (m: CropModel) => {
    if (m === model) return;
    if (!size || !data.box) return updateNodeData(id, { model: m });
    const r = applyMode(mode, data.box, size.W, size.H, m);
    updateNodeData(id, { model: m, box: r.box, cut: r.cut });
  };

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const a = box ? aspectForMode(mode, box, model) : null;
  const bw = box ? box.x1 - box.x0 : 0, bh = box ? box.y1 - box.y0 : 0;

  return (
    <BaseNode id={id} selected={selected} isExecuting={isRunning} hasError={data.status === "error"} minWidth={360} minHeight={420}>
      <Handle type="target" position={Position.Left} id="image" data-handletype="image" style={{ top: "50%" }} />
      <HandleLabel label="Image" side="target" color="var(--handle-color-image)" top="calc(50% - 18px)" visible={showLabels} />
      <Handle type="source" position={Position.Right} id="image" data-handletype="image" style={{ top: "30%" }} />
      <HandleLabel label="Crop" side="source" color="var(--handle-color-image)" top="calc(30% - 18px)" visible={showLabels} />
      <Handle type="source" position={Position.Right} id="image-original" data-handletype="image" style={{ top: "50%" }} />
      <HandleLabel label="Original" side="source" color="var(--handle-color-image)" top="calc(50% - 18px)" visible={showLabels} />
      <Handle type="source" position={Position.Right} id="text-box" data-handletype="text" style={{ top: "70%" }} />
      <HandleLabel label="Box" side="source" color="var(--handle-color-text)" top="calc(70% - 18px)" visible={showLabels} />

      <div className="flex flex-col gap-1.5 w-full h-full p-1.5">
        <div className="flex gap-1">
          {CROP_MODELS.map((m) => (
            <button
              key={m}
              className={`nodrag flex-1 text-[11px] rounded py-1 ${model === m ? "bg-[#DDF247] text-black" : "bg-neutral-800 hover:bg-neutral-700 text-neutral-200"}`}
              title={`Shapes in the pixels ${CROP_MODEL_NAME[m]} returns`}
              onClick={() => setModel(m)}
            >
              {MODEL_LABEL[m]}
            </button>
          ))}
        </div>
        <div className="flex gap-1">
          {CROP_MODES.map((m) => (
            <button
              key={m}
              className={`nodrag flex-1 text-[11px] rounded py-1 ${mode === m ? "bg-[#DDF247] text-black" : "bg-neutral-800 hover:bg-neutral-700 text-neutral-200"}`}
              title={m === "snap" ? `Jumps to the nearest ${modelName} aspect when you let go` : m === "free" ? "Any shape" : `Exactly the pixels ${modelName} returns for ${m}`}
              onClick={() => setMode(m)}
            >
              {MODE_LABEL[m]}
            </button>
          ))}
        </div>

        <div ref={areaRef} className="relative flex-1 min-h-0 rounded bg-neutral-900/60 flex items-center justify-center overflow-hidden">
          {size && data.sourceImage ? (
            <div
              data-crop-area
              className={`nodrag nopan relative select-none ${OVERLAY_HOST}`} /* fork-only: size pill on hover */
              style={{ width: disp.w, height: disp.h, touchAction: "none", cursor: "crosshair" }}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={displaySrc(data.sourceImage, viewW)} alt="To crop" draggable={false} style={{ width: "100%", height: "100%", display: "block", pointerEvents: "none" }} />
              <ImageSizeBadge text={`${size.W} × ${size.H}`} />
              {box && (
                <div
                  className="absolute border border-[#DDF247]"
                  style={{ left: pct(Math.min(box.x0, box.x1), size.W), top: pct(Math.min(box.y0, box.y1), size.H), width: pct(Math.abs(bw), size.W), height: pct(Math.abs(bh), size.H), boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)", cursor: "move" }}
                >
                  <span className="absolute left-1.5 top-1 pointer-events-none select-none rounded bg-black/70 px-1 py-0.5 font-mono text-[10px] leading-none text-[#DDF247] whitespace-nowrap">
                    {Math.abs(bw)} × {Math.abs(bh)}
                  </span>
                  {(["nw", "ne", "sw", "se"] as const).map((c) => (
                    <div
                      key={c}
                      data-corner={c}
                      className="absolute w-2.5 h-2.5 bg-[#DDF247] border border-black"
                      style={{ [c.includes("n") ? "top" : "bottom"]: -5, [c.includes("w") ? "left" : "right"]: -5, cursor: c === "nw" || c === "se" ? "nwse-resize" : "nesw-resize" }}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-neutral-500 px-3 text-center">Connect an image, then drag a box in it</span>
          )}
        </div>

        <div className="text-[10px] text-neutral-400 leading-snug">
          {box && size ? (
            <>
              {Math.abs(bw)} × {Math.abs(bh)} px at {Math.min(box.x0, box.x1)},{Math.min(box.y0, box.y1)}
              {a ? <> · set {modelName} to <span className="text-[#DDF247]">{a.name}</span>{a.measured ? "" : " (ratio not measured yet)"}</> : " · free shape"}
              {data.cut && !draft ? <div className="text-amber-400">The image is too small for this shape: part of what you framed is cut off.</div> : null}
            </>
          ) : null}
        </div>
      </div>
    </BaseNode>
  );
}
