/**
 * 3D camera node executor (fork-only): renders the node's view in Blender through /api/blender and puts the files
 * back as media links. A workflow run skips Blender when the outputs already belong to the current view and settings
 * and no input file (the .blend, a pass script) changed since; the node's Render button sets forceRender and always
 * renders. Outputs of
 * passes that are switched off are cleared, so no output holds a render of another view. Local only; never calls a
 * paid API.
 */
import type { NodeExecutionContext } from "./types";
import type { SceneCameraNodeData } from "@/types";
import { buildMediaLink } from "@/utils/mediaLink";
import { PASS_FIELDS, renderKey, rendersCurrent } from "@/claude-canvas/sceneCamera/sceneCameraNode";

const POLL_MS = 700;

interface JobResult { id: string; ref?: string }
export interface SceneCameraJob {
  id: string; state: string; progress: number; message: string; error?: string;
  results: JobResult[]; key?: string; logRef?: string;
}

type Job = SceneCameraJob;

/** The input files (the .blend, pass scripts) that changed since the render with this log; empty when unknown. */
export async function changedSinceRender(workflowPath: string, logRef: string | null | undefined): Promise<string[]> {
  if (!logRef) return [];
  try {
    const r = await fetch(`/api/blender?check=${encodeURIComponent(logRef)}&workflowPath=${encodeURIComponent(workflowPath)}`).then((x) => x.json());
    return r.success ? r.changed : [];
  } catch {
    return [];
  }
}

/** Polls a render job until it ends; throws on error or cancel. Also used by the node to pick a job up after a reload. */
export async function pollSceneCameraJob(id: string, signal: AbortSignal | undefined, onProgress: (j: Job) => void): Promise<Job> {
  for (;;) {
    if (signal?.aborted) {
      await fetch(`/api/blender?job=${id}`, { method: "DELETE" }).catch(() => {});
      throw new Error("Cancelled");
    }
    const res = await fetch(`/api/blender?job=${id}`);
    const out = await res.json();
    if (!out.success) throw new Error(out.error || "Lost the Blender job.");
    const job = out.job as Job;
    onProgress(job);
    if (job.state === "done") return job;
    if (job.state === "error") throw new Error(job.error || "Blender failed.");
    if (job.state === "cancelled") throw new Error("Cancelled");
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/** The node data a finished render job gives: its outputs, and empty outputs for passes it did not render. */
export function sceneCameraJobPatch(job: Job, saveDirectoryPath: string): Partial<SceneCameraNodeData> {
  const patch: Partial<SceneCameraNodeData> = {
    renderKey: job.key ?? null, renderLogRef: job.logRef ?? null, jobId: null, progress: 1, message: null,
    status: "complete", error: null,
  };
  for (const [passId, field] of Object.entries(PASS_FIELDS)) {
    const r = job.results.find((x) => x.id === passId);
    (patch as Record<string, unknown>)[field] = r?.ref ? buildMediaLink(saveDirectoryPath, r.ref) : null;
    (patch as Record<string, unknown>)[`${field}Ref`] = undefined;
  }
  return patch;
}

export async function executeSceneCamera(ctx: NodeExecutionContext): Promise<void> {
  const { node, updateNodeData, getFreshNode, saveDirectoryPath, signal } = ctx;
  const d = (getFreshNode(node.id)?.data ?? node.data) as SceneCameraNodeData;
  if (d.forceRender) updateNodeData(node.id, { forceRender: false });
  else if (rendersCurrent(d) && !(saveDirectoryPath && (await changedSinceRender(saveDirectoryPath, d.renderLogRef)).length)) {
    updateNodeData(node.id, { status: "complete", error: null });
    return;
  }
  try {
    if (!saveDirectoryPath) throw new Error("Save the project first: Blender writes its renders into the project folder.");
    if (!d.blendPath || !d.camera) throw new Error("Pick a .blend scene and a view first.");
    const passes = (d.passes ?? []).filter((p) => p.enabled);
    if (!passes.length) throw new Error("No render pass is switched on.");
    const key = renderKey(d);
    updateNodeData(node.id, { status: "loading", error: null, progress: 0, message: "Starting Blender" });
    const res = await fetch("/api/blender", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "render", workflowPath: saveDirectoryPath, blendPath: d.blendPath, camera: d.camera, key,
        passes: passes.map((p) => ({ id: p.id, script: p.script, args: p.args })),
      }),
    });
    const started = await res.json();
    if (!started.success) throw new Error(started.error || `Blender did not start (${res.status}).`);
    updateNodeData(node.id, { jobId: started.job.id });
    const job = await pollSceneCameraJob(started.job.id, signal, (j) =>
      updateNodeData(node.id, { progress: j.progress, message: j.message }),
    );
    updateNodeData(node.id, sceneCameraJobPatch({ ...job, key: job.key ?? key ?? undefined }, saveDirectoryPath));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateNodeData(node.id, { status: "error", error: message, jobId: null, message: null });
    throw err instanceof Error ? err : new Error(message);
  }
}
