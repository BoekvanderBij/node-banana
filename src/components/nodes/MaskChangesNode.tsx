"use client";

/**
 * Mask to changes node (fork-only, claude-canvas). Image 1 = the original, image 2 = its edit.
 * "Find changes" makes the automatic mask; paint on top of it with hard edges (Paint adds,
 * Erase removes). The feather slider softens the combined mask. Undo / Clear painting go back
 * towards the automatic mask. Overlay: red = automatic, blue = painted.
 */
import { ImageSlotHandles } from "@/claude-canvas/ImageSlotHandles"; // fork-only
import { useCallback, useEffect, useRef, useState } from "react";
import { Handle, Position, NodeProps, Node } from "@xyflow/react";
import { BaseNode } from "./BaseNode";
import { HandleLabel } from "./HandleLabel";
import { useWorkflowStore, nodeBusy } from "@/store/workflowStore";
import { useShowHandleLabels } from "@/hooks/useShowHandleLabels";
import { compositeMask, featherMask, loadImage } from "@/claude-canvas/maskComposite";
import type { MaskChangesNodeData } from "@/types";
import { OVERLAY_HOST } from "@/claude-canvas/imageOverlay"; // fork-only, 22 Dec 2026
import { ImageSizeBadge } from "@/claude-canvas/ImageSizeBadge"; // fork-only
import { displaySrc } from "@/utils/mediaLink"; // fork-only (media links): previews for display
import { useDisplayWidth } from "@/hooks/useDisplaySrc"; // fork-only (media links)

type MaskChangesNodeType = Node<MaskChangesNodeData, "maskChanges">;
type Mode = "view" | "paint" | "erase";
const UNDO_LIMIT = 30;

export function MaskChangesNode({ id, data, selected }: NodeProps<MaskChangesNodeType>) {
  const viewW = useDisplayWidth(id); // fork-only (media links): preview sized to the node on screen
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const regenerateNode = useWorkflowStore((s) => s.regenerateNode);
  const isRunning = useWorkflowStore((s) => nodeBusy(s, id)) /* fork-only: per node */;
  const showLabels = useShowHandleLabels(selected);

  const [mode, setMode] = useState<Mode>("view");
  const [brush, setBrush] = useState(40);
  const [undoCount, setUndoCount] = useState(0);
  const [busy, setBusy] = useState(false);

  const viewRef = useRef<HTMLCanvasElement>(null);   // what Boek sees (mask resolution)
  const paintRef = useRef<HTMLCanvasElement | null>(null); // the painting layer
  const autoRef = useRef<ImageData | null>(null);
  const outRef = useRef<HTMLImageElement | null>(null);
  const undoRef = useRef<ImageData[]>([]);
  const strokeRef = useRef<{ x: number; y: number } | null>(null);

  const feather = data.feather ?? 15;
  // View: "mask" = result with red (automatic) / blue (painted) on top; "result" = result only;
  // "difference" = |original - aligned edit|, Photoshop's Difference: black is identical,
  // bright outlines are misalignment, bright areas are real change.
  const view: "mask" | "result" | "difference" = data.view ?? (data.showOverlay === false ? "result" : "mask");
  const showOverlay = view === "mask";
  const origRef = useRef<HTMLImageElement | null>(null);
  const matchedRef = useRef<HTMLImageElement | null>(null);

  // The automatic mask sets the working size; load it and the painting.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!data.autoMask) {
        autoRef.current = null;
        return;
      }
      const a = await loadImage(data.autoMask);
      if (cancelled) return;
      const w = a.naturalWidth;
      const h = a.naturalHeight;
      const ac = document.createElement("canvas");
      ac.width = w;
      ac.height = h;
      const actx = ac.getContext("2d")!;
      actx.drawImage(a, 0, 0);
      autoRef.current = actx.getImageData(0, 0, w, h);
      if (!paintRef.current || paintRef.current.width !== w || paintRef.current.height !== h) {
        const pc = document.createElement("canvas");
        pc.width = w;
        pc.height = h;
        if (data.paint) pc.getContext("2d")!.drawImage(await loadImage(data.paint), 0, 0, w, h);
        paintRef.current = pc;
        undoRef.current = [];
        setUndoCount(0);
      }
      if (viewRef.current) {
        viewRef.current.width = w;
        viewRef.current.height = h;
      }
      redraw();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.autoMask]);

  const redraw = useCallback(() => {
    const cv = viewRef.current;
    const auto = autoRef.current;
    if (!cv || !auto) return;
    const ctx = cv.getContext("2d")!;
    const w = cv.width;
    const h = cv.height;
    ctx.clearRect(0, 0, w, h);
    if (view === "difference") {
      if (origRef.current && matchedRef.current) {
        ctx.drawImage(origRef.current, 0, 0, w, h);
        ctx.globalCompositeOperation = "difference";
        ctx.drawImage(matchedRef.current, 0, 0, w, h);
        ctx.globalCompositeOperation = "source-over";
      }
      return;
    }
    if (outRef.current) ctx.drawImage(outRef.current, 0, 0, w, h);
    if (!showOverlay) return;
    // The overlay shows the mask as it is used: feathered. Red = automatic, blue = painted,
    // blended across the soft edge.
    const mk = () => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
    const hard = mk();
    const hctx = hard.getContext("2d")!;
    hctx.putImageData(auto, 0, 0);
    if (paintRef.current) hctx.drawImage(paintRef.current, 0, 0, w, h);
    const F = featherMask(hard, feather).getContext("2d")!.getImageData(0, 0, w, h).data;
    let Bl: Uint8ClampedArray | null = null;
    const P = paintRef.current?.getContext("2d")!.getImageData(0, 0, w, h).data;
    if (P) {
      const add = mk();
      const actx = add.getContext("2d")!;
      const AD = actx.createImageData(w, h);
      for (let i = 0; i < P.length; i += 4) {
        const v = P[i + 3] > 0 && P[i] > 127 ? 255 : 0;
        AD.data[i] = AD.data[i + 1] = AD.data[i + 2] = v;
        AD.data[i + 3] = 255;
      }
      actx.putImageData(AD, 0, 0);
      Bl = featherMask(add, feather).getContext("2d")!.getImageData(0, 0, w, h).data;
    }
    const ov = ctx.createImageData(w, h);
    for (let i = 0; i < F.length; i += 4) {
      const a = F[i + 3];
      if (!a) continue;
      const t = Bl ? Math.min(1, Bl[i + 3] / a) : 0;   // share that is painted
      ov.data[i] = 230 * (1 - t) + 40 * t;
      ov.data[i + 1] = 40 * (1 - t) + 90 * t;
      ov.data[i + 2] = 40 * (1 - t) + 230 * t;
      ov.data[i + 3] = a * 0.45;
    }
    const oc = document.createElement("canvas");
    oc.width = w;
    oc.height = h;
    oc.getContext("2d")!.putImageData(ov, 0, 0);
    ctx.drawImage(oc, 0, 0);
  }, [showOverlay, view, feather]);

  // The two pictures the Difference view compares (the edit as aligned and colour-matched).
  useEffect(() => {
    let cancelled = false;
    if (!data.original || !data.matched) {
      origRef.current = matchedRef.current = null;
      return;
    }
    // fork-only (media links): drawn scaled into the mask-size view: previews are enough
    Promise.all([loadImage(displaySrc(data.original, viewW)), loadImage(displaySrc(data.matched, viewW))]).then(([o, m]) => {
      if (cancelled) return;
      origRef.current = o;
      matchedRef.current = m;
      redraw();
    });
    return () => {
      cancelled = true;
    };
  }, [data.original, data.matched, redraw, viewW]);

  // The blended result: shown underneath the overlay.
  useEffect(() => {
    let cancelled = false;
    if (!data.outputImage) {
      outRef.current = null;
      redraw();
      return;
    }
    loadImage(displaySrc(data.outputImage, viewW)).then((img) => {
      if (cancelled) return;
      outRef.current = img;
      redraw();
    });
    return () => {
      cancelled = true;
    };
  }, [data.outputImage, redraw, viewW]);

  useEffect(() => redraw(), [view, redraw]);

  // Recomposite when the painting, feather or light changes (not on a run: the executor does that).
  const light = data.light ?? 100;
  const recompose = useCallback(
    async (paint: string | null, f: number, l: number = light) => {
      if (!data.autoMask || !data.matched || !data.original) return;
      setBusy(true);
      try {
        const outputImage = await compositeMask({ original: data.original, matched: data.matched, autoMask: data.autoMask, paint, feather: f, light: l });
        updateNodeData(id, { outputImage });
      } finally {
        setBusy(false);
      }
    },
    [data.autoMask, data.matched, data.original, id, updateNodeData, light]
  );
  const featherTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setFeather = (f: number) => {
    updateNodeData(id, { feather: f });
    if (featherTimer.current) clearTimeout(featherTimer.current);
    featherTimer.current = setTimeout(() => void recompose(data.paint ?? null, f), 250);
  };
  const setLight = (l: number) => {
    updateNodeData(id, { light: l });
    if (featherTimer.current) clearTimeout(featherTimer.current);
    featherTimer.current = setTimeout(() => void recompose(data.paint ?? null, feather, l), 300);
  };

  const savePaint = (empty = false) => {
    const pc = paintRef.current;
    const paint = !pc || empty ? null : pc.toDataURL("image/png");
    updateNodeData(id, { paint });
    redraw();
    void recompose(paint, feather);
  };

  // Painting: hard round brush on the painting layer, in mask pixels.
  const toMask = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * e.currentTarget.width, y: ((e.clientY - r.top) / r.height) * e.currentTarget.height };
  };
  const strokeTo = (p: { x: number; y: number }) => {
    const pc = paintRef.current;
    const view = viewRef.current;
    if (!pc || !view || !strokeRef.current) return;
    const from = strokeRef.current;
    for (const [ctx, colour] of [
      [pc.getContext("2d")!, mode === "paint" ? "#ffffff" : "#000000"],
      [view.getContext("2d")!, mode === "paint" ? "rgba(40,90,230,0.55)" : "rgba(20,20,20,0.55)"],
    ] as const) {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = colour;
      ctx.fillStyle = colour;
      ctx.lineWidth = brush;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(p.x + 0.01, p.y);
      ctx.stroke();
    }
    strokeRef.current = p;
  };
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode === "view" || !paintRef.current) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pc = paintRef.current;
    undoRef.current.push(pc.getContext("2d")!.getImageData(0, 0, pc.width, pc.height));
    if (undoRef.current.length > UNDO_LIMIT) undoRef.current.shift();
    setUndoCount(undoRef.current.length);
    const p = toMask(e);
    strokeRef.current = p;
    strokeTo(p);
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!strokeRef.current) return;
    e.stopPropagation();
    strokeTo(toMask(e));
  };
  const onUp = () => {
    if (!strokeRef.current) return;
    strokeRef.current = null;
    savePaint();
  };
  const undo = () => {
    const pc = paintRef.current;
    const prev = undoRef.current.pop();
    setUndoCount(undoRef.current.length);
    if (!pc || !prev) return;
    pc.getContext("2d")!.putImageData(prev, 0, 0);
    const empty = !prev.data.some((v, i) => i % 4 === 3 && v > 0);
    savePaint(empty);
  };
  const clearPaint = () => {
    const pc = paintRef.current;
    if (!pc) return;
    undoRef.current.push(pc.getContext("2d")!.getImageData(0, 0, pc.width, pc.height));
    setUndoCount(undoRef.current.length);
    pc.getContext("2d")!.clearRect(0, 0, pc.width, pc.height);
    savePaint(true);
  };

  const btn = (active: boolean) =>
    `nodrag flex-1 text-[11px] rounded py-1 ${active ? "bg-red-500/80 text-white" : "bg-neutral-800 hover:bg-neutral-700 text-neutral-200"}`;
  const plain = "nodrag text-[11px] rounded bg-neutral-700 hover:bg-neutral-600 disabled:opacity-40 py-1 px-2 text-neutral-100";
  const ready = !!data.autoMask;

  return (
    <BaseNode id={id} selected={selected} isExecuting={isRunning} hasError={data.status === "error"} minWidth={380} minHeight={480}>
      <ImageSlotHandles nodeId={id} nodeType="maskChanges" top="40%" />{/* fork-only: 1 Original, 2 Edit */}
      <Handle type="source" position={Position.Right} id="image" data-handletype="image" style={{ top: "40%" }} />
      <HandleLabel label="Image" side="source" color="var(--handle-color-image)" top="calc(40% - 18px)" visible={showLabels} />

      <div className="flex flex-col gap-1.5 w-full h-full p-1.5">
        <div className="flex items-center gap-1.5">
          <button className={plain + " flex-1"} disabled={isRunning} onClick={() => regenerateNode(id)}>
            {data.status === "loading" ? "Finding changes…" : ready ? "Find changes again" : "Find changes"}
          </button>
          <select
            className="nodrag rounded bg-neutral-900 border border-neutral-700 px-1 py-0.5 text-[11px] text-neutral-200"
            title="Smart: aligns the edit, ignores relighting and drift, finds whole objects. Colour: the first version."
            value={data.method ?? "smart"}
            onChange={(e) => updateNodeData(id, { method: e.target.value as "smart" | "colour" })}
          >
            <option value="smart">Smart</option>
            <option value="colour">Colour</option>
          </select>
          <label className="flex items-center gap-1 text-[10px] text-neutral-400" title="Sensitivity: lower finds more (35 = default). Applies on the next Find changes.">
            sens.
            <input
              type="number"
              className="nodrag w-12 rounded bg-neutral-900 border border-neutral-700 px-1 py-0.5 text-[11px] text-neutral-200"
              value={data.threshold ?? 35}
              onChange={(e) => updateNodeData(id, { threshold: Number(e.target.value) || 35 })}
            />
          </label>
        </div>

        <div className={`relative flex-1 min-h-0 rounded bg-neutral-900/60 overflow-hidden flex items-center justify-center ${OVERLAY_HOST}`} /* fork-only: overlays on hover */>
          <ImageSizeBadge src={data.outputImage} />
          <canvas
            ref={viewRef}
            className={mode === "view" ? "" : "nodrag nopan"}
            style={{ maxWidth: "100%", maxHeight: "100%", display: ready ? "block" : "none", cursor: mode === "view" ? "default" : "crosshair", touchAction: "none" }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          />
          {!ready && (
            <span className="text-[11px] text-neutral-500 px-3 text-center">
              {data.status === "loading" ? "Finding changes…" : data.error ? "" : "Connect the original, then its edit, and press Find changes"}
            </span>
          )}
          {busy && <span className="absolute top-1 right-1 text-[10px] text-neutral-300 bg-black/50 rounded px-1">updating…</span>}
          {data.error && <div className="absolute inset-0 p-2 text-[11px] text-red-400 overflow-auto whitespace-pre-wrap">{data.error}</div>}
        </div>

        <div className="flex gap-1">
          <button className={btn(mode === "view")} onClick={() => setMode("view")}>View</button>
          <button className={btn(mode === "paint")} disabled={!ready} onClick={() => setMode("paint")}>Paint</button>
          <button className={btn(mode === "erase")} disabled={!ready} onClick={() => setMode("erase")}>Erase</button>
        </div>
        <label className="flex items-center gap-1.5 text-[10px] text-neutral-400">
          <span className="w-12 shrink-0">Brush</span>
          <input type="range" min={2} max={400} value={brush} className="nodrag flex-1" onChange={(e) => setBrush(Number(e.target.value))} />
          <span className="w-8 text-right">{brush}</span>
        </label>
        <label className="flex items-center gap-1.5 text-[10px] text-neutral-400" title="Softens the edge of the whole mask, painted parts included">
          <span className="w-12 shrink-0">Feather</span>
          <input type="range" min={0} max={150} value={feather} className="nodrag flex-1" onChange={(e) => setFeather(Number(e.target.value))} />
          <span className="w-8 text-right">{feather}</span>
        </label>
        <label className="flex items-center gap-1.5 text-[10px] text-neutral-400" title="Carries the edit's broad light (a window's glow on the floor) past the mask, fading with distance. 0 = outside the mask stays exactly the original.">
          <span className="w-12 shrink-0">Light</span>
          <input type="range" min={0} max={100} value={light} className="nodrag flex-1" onChange={(e) => setLight(Number(e.target.value))} />
          <span className="w-8 text-right">{light}</span>
        </label>
        <div className="flex items-center gap-1.5">
          <label className="flex items-center gap-1 text-[10px] text-neutral-300 flex-1" title="Mask: red = automatic, blue = painted. Difference: original minus the aligned edit (black = identical).">
            View
            <select
              className="nodrag rounded bg-neutral-900 border border-neutral-700 px-1 py-0.5 text-[11px] text-neutral-200"
              value={view}
              onChange={(e) => updateNodeData(id, { view: e.target.value as "mask" | "result" | "difference", showOverlay: e.target.value === "mask" })}
            >
              <option value="mask">Mask (red auto, blue painted)</option>
              <option value="result">Result</option>
              <option value="difference">Difference</option>
            </select>
          </label>
          <button className={plain} disabled={!undoCount} onClick={undo}>Undo</button>
          <button className={plain} disabled={!ready || !data.paint} onClick={clearPaint}>Clear painting</button>
        </div>
        {data.info && <div className="text-[10px] text-neutral-500 truncate" title={data.info}>{data.info}</div>}
      </div>
    </BaseNode>
  );
}
