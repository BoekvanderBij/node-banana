"use client";

/**
 * 3D camera node (fork-only). Loads a Blender scene, lets the user fly to a view, and renders that view in Blender:
 * the room (Y01), the product pass (Y03) and the unit pass (Y12), plus the viewer's own picture and the camera.
 * Render is the node's run step (Run, Run group and nb.py run work). A workflow run skips Blender when the outputs
 * already belong to the current view; the Render button always renders. A render still running when the page
 * reloads is picked up again. One viewer is live at a time across the canvas; the others show their last picture.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { Handle, Position, NodeProps, Node } from "@xyflow/react";
import { create } from "zustand";
import { BaseNode } from "./BaseNode";
import { HandleLabel } from "./HandleLabel";
import { useWorkflowStore, nodeBusy } from "@/store/workflowStore";
import { useShowHandleLabels } from "@/hooks/useShowHandleLabels";
import type { SceneCameraNodeData, SceneCameraPass } from "@/types";
import { buildMediaLink, displaySrc } from "@/utils/mediaLink";
import { downloadMedia } from "@/utils/downloadMedia";
import type { BlenderCamera } from "@/claude-canvas/sceneCamera/cameraMath";
import { cameraKey } from "@/claude-canvas/sceneCamera/cameraKey";
import { anyBoxInFrame, matrixFromPose, poseFromMatrix, CameraPose } from "@/claude-canvas/sceneCamera/cameraMath";
import type { ViewerHandle } from "@/claude-canvas/sceneCamera/SceneViewer";
import { changedSinceRender, pollSceneCameraJob, sceneCameraJobPatch } from "@/store/execution/sceneCameraExecutor";
import {
  SCENE_CAMERA_OUTPUTS, baseName, defaultPasses, passWarnings, previewStale, rendersStale,
} from "@/claude-canvas/sceneCamera/sceneCameraNode";

const SceneViewer = dynamic(() => import("@/claude-canvas/sceneCamera/SceneViewer").then((m) => m.SceneViewer), { ssr: false });

type SceneCameraNodeType = Node<SceneCameraNodeData, "sceneCamera">;

/** Which camera node has the live 3D view, and whether it is expanded over the canvas. */
const useLiveViewer = create<{ live: string | null; expanded: boolean; set: (live: string | null, expanded?: boolean) => void }>((set) => ({
  live: null,
  expanded: false,
  set: (live, expanded = false) => set({ live, expanded }),
}));

/** Frames per second of the live viewer, for the smoothness check (window.__nbSceneCameraFps()). */
const fpsRef = { current: 0 };
if (typeof window !== "undefined") (window as unknown as { __nbSceneCameraFps: () => number }).__nbSceneCameraFps = () => fpsRef.current;

async function pollJob(id: string, onUpdate?: (j: { progress: number; message: string }) => void) {
  for (;;) {
    const r = await fetch(`/api/blender?job=${id}`).then((x) => x.json());
    if (!r.success) throw new Error(r.error || "Lost the Blender job.");
    onUpdate?.(r.job);
    if (r.job.state === "done") return r.job;
    if (r.job.state === "error") throw new Error(r.job.error || "Blender failed.");
    if (r.job.state === "cancelled") throw new Error("Cancelled");
    await new Promise((res) => setTimeout(res, 600));
  }
}

const round = (x: number, n = 3) => Math.round(x * 10 ** n) / 10 ** n;

/** Render jobs this page follows after a reload (see the node's resume effect). */
const following = new Set<string>();

function NumberField({ label, value, step, onChange, digits = 3 }: { label: string; value: number; step: number; onChange: (v: number) => void; digits?: number }) {
  const [text, setText] = useState(String(round(value, digits)));
  useEffect(() => setText(String(round(value, digits))), [value, digits]);
  return (
    <label className="flex flex-col gap-0.5 min-w-0">
      <span className="text-[9px] text-neutral-500">{label}</span>
      <input
        type="number"
        step={step}
        value={text}
        onChange={(e) => setText(e.target.value)}
        // only a changed number moves the camera: the rounded text of an untouched field must not
        onBlur={() => {
          const v = Number(text);
          if (!Number.isFinite(v) || text.trim() === "") setText(String(round(value, digits)));
          else if (v !== round(value, digits)) onChange(v);
        }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
        className="nodrag nopan w-full bg-neutral-900 border border-neutral-700 rounded px-1 py-0.5 text-[10px] text-neutral-200"
      />
    </label>
  );
}

export function SceneCameraNode({ id, data, selected }: NodeProps<SceneCameraNodeType>) {
  const d = data as SceneCameraNodeData;
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const regenerateNode = useWorkflowStore((s) => s.regenerateNode);
  const workflowPath = useWorkflowStore((s) => s.saveDirectoryPath);
  const isRunning = useWorkflowStore((s) => nodeBusy(s, id));
  const showLabels = useShowHandleLabels(selected);
  const live = useLiveViewer((s) => s.live === id);
  const expanded = useLiveViewer((s) => s.live === id && s.expanded);
  const setLive = useLiveViewer((s) => s.set);
  const viewerRef = useRef<ViewerHandle | null>(null);
  const [blendInput, setBlendInput] = useState(d.blendPath ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [blendChanged, setBlendChanged] = useState(false);
  const [showPasses, setShowPasses] = useState(false);
  const [argsText, setArgsText] = useState<Record<string, string>>({});

  const update = useCallback((patch: Partial<SceneCameraNodeData>) => updateNodeData(id, patch), [id, updateNodeData]);

  // ---- scene export -------------------------------------------------------------------------------------------
  const loadScene = useCallback(async () => {
    setLocalError(null);
    if (!workflowPath) { setLocalError("Save the project first: the scene is exported into its folder."); return; }
    const blendPath = blendInput.trim();
    if (!blendPath) { setLocalError("Give the .blend file's path."); return; }
    setBusy("Exporting the scene from Blender…");
    try {
      // the old export goes once the new one is written, unless another node (a copy) still shows it
      const shared = useWorkflowStore.getState().nodes.some((n) => n.id !== id && (n.data as { sceneRef?: string | null }).sceneRef === d.sceneRef);
      const r = await fetch("/api/blender", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "export", workflowPath, blendPath, productCollections: d.productCollections, replaces: d.sceneRef && !shared ? d.sceneRef : undefined }),
      }).then((x) => x.json());
      if (!r.success) throw new Error(r.error);
      const job = await pollJob(r.job.id);
      const info = await fetch(buildMediaLink(workflowPath, `${job.sceneRef}-info`)).then((x) => x.json());
      const cameras: BlenderCamera[] = info.cameras ?? [];
      const active = cameras.find((c) => c.name === info.activeCamera) ?? cameras[0] ?? null;
      update({
        blendPath: job.blendRelative,
        sceneRef: job.sceneRef,
        sceneInfo: {
          blend: info.blend, blendMtime: info.blendMtime, activeCamera: info.activeCamera, cameras,
          productCollections: info.productCollections ?? [],
          productObjects: (info.objects ?? []).filter((o: { product: boolean }) => o.product).map((o: { name: string }) => o.name),
          productBoxes: (info.objects ?? []).filter((o: { product: boolean }) => o.product).map((o: { min: number[]; max: number[] }) => [o.min, o.max]),
        },
        camera: d.camera ?? active,
        passes: d.passes?.length ? d.passes : defaultPasses(job.suggestedScripts ?? {}),
      });
      setBlendInput(job.blendRelative);
      setBlendChanged(false);
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }, [id, workflowPath, blendInput, d.productCollections, d.sceneRef, d.camera, d.passes, update]);

  // has the .blend changed since the export?
  useEffect(() => {
    if (!workflowPath || !d.blendPath || !d.sceneInfo) return;
    let alive = true;
    const check = () => fetch(`/api/blender?stat=1&workflowPath=${encodeURIComponent(workflowPath)}&blendPath=${encodeURIComponent(d.blendPath!)}`)
      .then((x) => x.json()).then((r) => { if (alive && r.success) setBlendChanged(r.mtime > d.sceneInfo!.blendMtime + 1); }).catch(() => {});
    void check();
    window.addEventListener("focus", check);
    return () => { alive = false; window.removeEventListener("focus", check); };
  }, [workflowPath, d.blendPath, d.sceneInfo]);

  // have the .blend or a pass script changed since the renders?
  const [inputsChanged, setInputsChanged] = useState<string[]>([]);
  useEffect(() => {
    if (!workflowPath || !d.renderLogRef) { setInputsChanged([]); return; }
    let alive = true;
    const check = () => void changedSinceRender(workflowPath, d.renderLogRef).then((c) => { if (alive) setInputsChanged(c); });
    check();
    window.addEventListener("focus", check);
    return () => { alive = false; window.removeEventListener("focus", check); };
  }, [workflowPath, d.renderLogRef]);

  // ---- camera ---------------------------------------------------------------------------------------------------
  const commit = useCallback((cam: BlenderCamera) => update({ camera: cam }), [update]);
  const pose: CameraPose | null = useMemo(() => (d.camera ? poseFromMatrix(d.camera.matrixWorld) : null), [d.camera]);
  const setPose = (p: Partial<CameraPose>) => {
    if (!d.camera || !pose) return;
    update({ camera: { ...d.camera, matrixWorld: matrixFromPose({ ...pose, ...p }) } });
  };
  const setCam = (p: Partial<BlenderCamera>) => d.camera && update({ camera: { ...d.camera, ...p } });

  const capture = () => {
    const shot = viewerRef.current?.capture();
    // the picture and the camera output always belong together
    if (shot) { setLocalError(null); update({ previewImage: shot.url, previewImageRef: undefined, camera: shot.camera, previewKey: cameraKey(shot.camera) }); }
    else setLocalError("The live view is not ready yet: wait until the scene shows, then capture.");
  };

  const render = () => {
    update({ forceRender: true });
    void regenerateNode(id);
  };

  const cancel = async () => {
    if (d.jobId) await fetch(`/api/blender?job=${d.jobId}`, { method: "DELETE" }).catch(() => {});
  };

  // a render that was still running when the page reloaded: follow it and take its results. The follow is kept per
  // job, outside the component, so a remount (React runs effects twice in development) neither stops nor doubles it.
  useEffect(() => {
    const jobId = d.jobId;
    if (!jobId || isRunning || !workflowPath || following.has(jobId)) return;
    following.add(jobId);
    const stillMine = () => (useWorkflowStore.getState().nodes.find((n) => n.id === id)?.data as SceneCameraNodeData | undefined)?.jobId === jobId;
    update({ status: "loading", message: "Blender is still rendering" });
    pollSceneCameraJob(jobId, undefined, (j) => { if (stillMine()) update({ progress: j.progress, message: j.message }); })
      .then((job) => { if (stillMine()) update(sceneCameraJobPatch(job, workflowPath)); })
      .catch((e) => {
        if (!stillMine()) return;
        const msg = e instanceof Error ? e.message : String(e);
        update({ status: msg === "Cancelled" ? "idle" : "error", error: msg === "Cancelled" ? null : msg, jobId: null, message: null });
      })
      .finally(() => following.delete(jobId));
    // only when a job id appears that this page did not start
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.jobId, workflowPath]);

  const setPass = (i: number, patch: Partial<SceneCameraPass>) => {
    const passes = d.passes.map((p, k) => (k === i ? { ...p, ...patch } : p));
    update({ passes });
  };

  const stale = rendersStale(d) || inputsChanged.length > 0;
  const viewStale = previewStale(d);
  const productOut = useMemo(() => {
    const boxes = d.sceneInfo?.productBoxes;
    const productPass = d.passes.some((p) => p.enabled && p.id !== "room");
    return !!(d.camera && boxes?.length && productPass && !anyBoxInFrame(d.camera, boxes));
  }, [d.camera, d.sceneInfo, d.passes]);
  const warnings = passWarnings(d);
  const glbUrl = workflowPath && d.sceneRef ? buildMediaLink(workflowPath, d.sceneRef) : null;
  const productNames = useMemo(() => d.sceneInfo?.productObjects ?? [], [d.sceneInfo]);
  const error = localError ?? d.error;

  const viewer = glbUrl && d.camera ? (
    <SceneViewer
      url={glbUrl}
      productNames={productNames}
      camera={d.camera}
      onCommit={commit}
      handleRef={viewerRef}
      fpsRef={fpsRef}
      className="w-full"
    />
  ) : null;

  const viewport = (
    <div className="nodrag nopan nowheel nokey relative w-full bg-neutral-900 rounded overflow-hidden" style={{ aspectRatio: d.camera ? `${d.camera.resolutionX} / ${d.camera.resolutionY}` : "16 / 9" }}>
      {live && !expanded ? viewer : d.previewImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={displaySrc(d.previewImage) ?? undefined} alt="Last view" className="absolute inset-0 w-full h-full object-cover" />
      ) : null}
      {!live && (
        <button onClick={() => setLive(id)} className="absolute inset-0 flex items-center justify-center text-[11px] text-neutral-200 bg-black/30 hover:bg-black/10">
          Click to fly
        </button>
      )}
      {live && expanded && <div className="absolute inset-0 flex items-center justify-center text-[11px] text-neutral-400">Flying in the large view</div>}
    </div>
  );

  return (
    <BaseNode id={id} selected={selected} isExecuting={isRunning || !!busy} hasError={!!error} contentClassName="flex-1 min-h-0 flex flex-col gap-2 overflow-y-auto">
      {/* scene */}
      <div className="flex items-center gap-1">
        <input
          value={blendInput}
          onChange={(e) => setBlendInput(e.target.value)}
          placeholder="Path to the .blend (absolute, or relative to the project)"
          className="nodrag nopan flex-1 min-w-0 bg-neutral-900 border border-neutral-700 rounded px-1.5 py-1 text-[10px] text-neutral-200"
          title={d.sceneInfo?.blend ?? ""}
        />
        <button onClick={loadScene} disabled={!!busy} className="px-2 py-1 text-[10px] rounded bg-neutral-700 hover:bg-neutral-600 text-neutral-100 disabled:opacity-50">
          {d.sceneRef ? "Re-export" : "Load scene"}
        </button>
      </div>
      {blendChanged && <div className="text-[10px] text-amber-400">The .blend was saved after this export. Re-export to fly the current scene.</div>}
      {busy && <div className="text-[10px] text-neutral-400">{busy}</div>}

      {d.sceneRef && d.camera && (
        <>
          {viewport}
          <div className="flex items-center gap-1 flex-wrap">
            <select
              value=""
              onChange={(e) => { const c = d.sceneInfo?.cameras.find((x) => x.name === e.target.value); if (c) update({ camera: c }); }}
              className="nodrag bg-neutral-900 border border-neutral-700 rounded px-1 py-0.5 text-[10px] text-neutral-200"
            >
              <option value="">Start from a scene camera…</option>
              {d.sceneInfo?.cameras.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
            </select>
            <button onClick={() => setLive(id, true)} className="px-2 py-0.5 text-[10px] rounded bg-neutral-700 hover:bg-neutral-600 text-neutral-100">Expand</button>
            <button onClick={capture} disabled={!live} className="px-2 py-0.5 text-[10px] rounded bg-neutral-700 hover:bg-neutral-600 text-neutral-100 disabled:opacity-40">Capture view</button>
            <span className="flex-1" />
            {d.jobId ? (
              <button onClick={cancel} className="px-2 py-0.5 text-[10px] rounded bg-red-900 hover:bg-red-800 text-neutral-100">Cancel</button>
            ) : (
              <button onClick={render} disabled={isRunning} className="px-2 py-0.5 text-[10px] rounded bg-[#DDF247] text-black font-medium disabled:opacity-50">Render</button>
            )}
          </div>
          {pose && (
            <div className="grid grid-cols-9 gap-1">
              <NumberField label="X m" value={pose.position[0]} step={0.05} onChange={(v) => setPose({ position: [v, pose.position[1], pose.position[2]] })} />
              <NumberField label="Y m" value={pose.position[1]} step={0.05} onChange={(v) => setPose({ position: [pose.position[0], v, pose.position[2]] })} />
              <NumberField label="Z m" value={pose.position[2]} step={0.05} onChange={(v) => setPose({ position: [pose.position[0], pose.position[1], v] })} />
              <NumberField label="Turn °" value={pose.heading} step={1} digits={2} onChange={(v) => setPose({ heading: v })} />
              <NumberField label="Tilt °" value={pose.tilt} step={1} digits={2} onChange={(v) => setPose({ tilt: v })} />
              <NumberField label="Roll °" value={pose.roll} step={1} digits={2} onChange={(v) => setPose({ roll: v })} />
              <NumberField label="Lens mm" value={d.camera.lens} step={1} digits={2} onChange={(v) => v > 1 && setCam({ lens: v })} />
              <NumberField label="Shift X" value={d.camera.shiftX} step={0.01} onChange={(v) => setCam({ shiftX: v })} />
              <NumberField label="Shift Y" value={d.camera.shiftY} step={0.01} onChange={(v) => setCam({ shiftY: v })} />
            </div>
          )}
          {(isRunning || !!d.jobId) && d.message && (
            <div className="flex items-center gap-2">
              <div className="flex-1 h-1 bg-neutral-800 rounded"><div className="h-1 bg-[#DDF247] rounded" style={{ width: `${Math.round((d.progress ?? 0) * 100)}%` }} /></div>
              <span className="text-[10px] text-neutral-400">{d.message}</span>
            </div>
          )}
          {productOut && <div className="text-[10px] text-amber-400">The product is out of view, so the product passes will fail. Turn the camera towards it first.</div>}
          {viewStale && <div className="text-[10px] text-amber-400">The View picture is from an earlier camera. Capture the view again.</div>}
          {rendersStale(d) && <div className="text-[10px] text-amber-400">The renders are from an earlier view or other settings. Render again before they go into lane Y.</div>}
          {inputsChanged.length > 0 && <div className="text-[10px] text-amber-400">Changed after these renders: {inputsChanged.map(baseName).join(", ")}. Render again before they go into lane Y.</div>}
          {warnings.map((w) => <div key={w} className="text-[10px] text-amber-400">{w}</div>)}
          {/* outputs */}
          <div className="grid grid-cols-4 gap-1">
            {SCENE_CAMERA_OUTPUTS.map((o) => {
              const v = d[o.field] as string | null;
              return (
                <div key={o.handle} className="flex flex-col gap-0.5 min-w-0">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] text-neutral-400">{o.label}</span>
                    {v && <button onClick={() => downloadMedia(v, "image")} className="text-[9px] text-neutral-500 hover:text-neutral-300">↓</button>}
                  </div>
                  <div className={`relative aspect-video bg-neutral-900 rounded overflow-hidden ${v && (o.handle === "image-preview" ? viewStale : stale) ? "opacity-50" : ""}`}
                    style={{ backgroundImage: "repeating-conic-gradient(#333 0% 25%, #222 0% 50%)", backgroundSize: "8px 8px" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {v && <img src={displaySrc(v, 512) ?? undefined} alt={o.label} className="absolute inset-0 w-full h-full object-contain" />}
                  </div>
                </div>
              );
            })}
          </div>
          {/* passes */}
          <button onClick={() => setShowPasses(!showPasses)} className="self-start text-[10px] text-neutral-400 hover:text-neutral-200">
            {showPasses ? "▾" : "▸"} Blender passes ({d.passes.filter((p) => p.enabled).length} on)
          </button>
          {showPasses && d.passes.map((p, i) => (
            <div key={p.id} className="flex flex-col gap-0.5 border border-neutral-800 rounded p-1">
              <label className="flex items-center gap-1 text-[10px] text-neutral-300">
                <input type="checkbox" className="nodrag" checked={p.enabled} onChange={(e) => setPass(i, { enabled: e.target.checked })} />
                {p.label} <span className="text-neutral-500 truncate">{baseName(p.script)}</span>
              </label>
              <input value={p.script} onChange={(e) => setPass(i, { script: e.target.value })}
                className="nodrag nopan bg-neutral-900 border border-neutral-700 rounded px-1 py-0.5 text-[10px] text-neutral-300" />
              <textarea value={argsText[p.id] ?? p.args.join(" ")} rows={2}
                onChange={(e) => { setArgsText({ ...argsText, [p.id]: e.target.value }); setPass(i, { args: e.target.value.split(/\s+/).filter(Boolean) }); }}
                onBlur={() => { const { [p.id]: _, ...rest } = argsText; void _; setArgsText(rest); }}
                className="nodrag nopan nowheel bg-neutral-900 border border-neutral-700 rounded px-1 py-0.5 text-[10px] text-neutral-300 font-mono" />
            </div>
          ))}
        </>
      )}
      {error && <div className="text-[10px] text-red-400 whitespace-pre-wrap">{error}</div>}

      {expanded && viewer && createPortal(
        <div className="fixed inset-0 z-[1000] bg-black/90 flex flex-col items-center justify-center gap-2 p-6 nokey">
          {/* as wide as fits, in the camera's own frame shape (landscape or portrait) */}
          <div className="w-full" style={{ maxWidth: `min(96vw, calc(84vh * ${d.camera ? d.camera.resolutionX / d.camera.resolutionY : 16 / 9}))` }}>{viewer}</div>
          <div className="flex gap-2 text-[11px]">
            <span className="text-neutral-400">Drag to look · W A S D Q E to move · Shift faster · scroll for the lens · Esc to stop</span>
            <button onClick={capture} className="px-2 py-0.5 rounded bg-neutral-700 text-neutral-100">Capture view</button>
            <button onClick={() => setLive(id, false)} className="px-2 py-0.5 rounded bg-neutral-200 text-black">Close</button>
          </div>
        </div>,
        document.body,
      )}

      {SCENE_CAMERA_OUTPUTS.map((o, i) => (
        <span key={o.handle}>
          <Handle type="source" position={Position.Right} id={o.handle} data-handletype="image" style={{ top: `${22 + i * 14}%` }} />
          <HandleLabel label={o.label} side="source" color="var(--handle-color-image)" top={`calc(${22 + i * 14}% - 18px)`} visible={showLabels} />
        </span>
      ))}
      <Handle type="source" position={Position.Right} id="text-camera" data-handletype="text" style={{ top: "78%" }} />
      <HandleLabel label="Camera" side="source" color="var(--handle-color-text)" top="calc(78% - 18px)" visible={showLabels} />
    </BaseNode>
  );
}
