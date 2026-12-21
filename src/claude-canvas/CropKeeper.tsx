"use client";

/**
 * Keeps every Crop node's outputs current (fork-only, claude-canvas), whether or not the node
 * is on screen. React Flow does not mount nodes outside the view, so a crop made by the node
 * component alone was missing after a project was reopened with the node out of sight (30 Nov
 * 2026). `syncCrops` runs from here (mounted once, from ClaudeCanvasBridge) on every store
 * change, and every visible Crop node calls it too, so a page with half-reloaded code still crops.
 *
 * The box belongs to the node (resolveBox): reconnecting or reloading keeps it; a new image of
 * another size scales it along. The crop's model (missing = Nano Banana 2.1) is part of what a
 * crop is made for, so switching it re-crops; it never refits a box the user set.
 */
import { useEffect } from "react";
import { useWorkflowStore, isFullRunActive } from "@/store/workflowStore";
import type { CropBoxNodeData } from "@/types";
import { aspectForMode, boxText, resolveBox } from "./cropBox";
import { getSourceOutput } from "@/store/utils/connectedInputs";
import { cropToDataUrl, loadImg } from "./cropDom";
import { isMediaLink } from "@/utils/mediaLink"; // fork-only (media links)

const imgCache = new Map<string, Promise<HTMLImageElement>>();
function cached(src: string) {
  let p = imgCache.get(src);
  if (!p) {
    p = loadImg(src);
    imgCache.set(src, p);
    if (imgCache.size > 12) imgCache.delete(imgCache.keys().next().value as string);
  }
  return p;
}

const done = new Map<string, string>();      // node id -> what it was last cropped for
let busy = false;
let again = false;
const srcSig = (s: string | null) => (s ? `${s.length}:${s.slice(-64)}` : "none");

/**
 * fork-only (media links): a saved result comes back from disk as a media link. The first time a
 * node's output is a link the keeper has not seen, it is trusted: the current inputs are recorded
 * as what it was made from, nothing is recomputed (a reopen, or a save that swapped results for
 * links). Any later change of inputs, box, shape or painting recomputes as before.
 */
const seenOutput = new Map<string, string>(); // node id -> signature of the output last seen
export function trustsSavedOutput(nodeId: string, output: string | null | undefined): boolean {
  if (!isMediaLink(output)) return false;
  if (seenOutput.get(nodeId) === output) return false;
  seenOutput.set(nodeId, output);
  return true;
}
/** The picture to drag the box on is the input itself (not saved): no undo step, no unsaved mark. */
function showSource(nodeId: string, src: string) {
  useWorkflowStore.setState((s) => ({
    nodes: s.nodes.map((n) => (n.id === nodeId ? ({ ...n, data: { ...n.data, sourceImage: src } } as typeof n) : n)),
  }));
}

/** Test hook: forget every recorded signature. */
export function resetKeeper(): void {
  done.clear();
  lastInputs.clear();
  seenOutput.clear();
}

export async function syncCrops(): Promise<void> {
  if (busy) { again = true; return; }
  busy = true;
  try {
    const st = useWorkflowStore.getState();
    for (const node of st.nodes) {
      if (node.type !== "cropBox") continue;
      const d = node.data as CropBoxNodeData;
      const src = st.getConnectedInputs(node.id).images[0] ?? null;
      const sig = `${srcSig(src)}|${JSON.stringify(d.box)}|${d.mode}|${d.model ?? "nb21"}`;
      if (src && trustsSavedOutput(node.id, d.outputImage)) {
        done.set(node.id, sig);
        if (d.sourceImage !== src) showSource(node.id, src);
        continue;
      }
      if (done.get(node.id) === sig && (d.outputImage || !src)) {
        // fork-only (media links): a reopen in the same tab finds the crop trusted already
        if (src && !d.sourceImage && isMediaLink(d.outputImage)) showSource(node.id, src);
        continue;
      }
      done.set(node.id, sig);
      if (!src) {
        // Disconnected: the outputs go, the box stays in the node.
        if (d.sourceImage || d.outputImage) st.updateNodeData(node.id, { sourceImage: null, outputImage: null, boxText: null, status: "idle" });
        continue;
      }
      const img = await cached(src);
      const W = img.naturalWidth, H = img.naturalHeight;
      const mode = d.mode ?? "free";
      const r = resolveBox(d.box, d.sourceWidth, d.sourceHeight, mode, W, H, d.model);
      const a = aspectForMode(mode, r.box, d.model);
      useWorkflowStore.getState().updateNodeData(node.id, {
        sourceImage: src, sourceWidth: W, sourceHeight: H,
        ...(r.changed ? { box: r.box, cut: r.cut } : {}),
        outputImage: cropToDataUrl(img, r.box), boxText: boxText(r.box, W, H, a, d.model), aspect: a?.name ?? null,
        status: "complete", error: null,
      });
      done.set(node.id, `${srcSig(src)}|${JSON.stringify(r.box)}|${mode}|${d.model ?? "nb21"}`);
    }
  } catch (e) {
    console.warn("CropKeeper:", e);
  } finally {
    busy = false;
    if (again) { again = false; void syncCrops(); }
  }
}

/**
 * Free local steps that follow their inputs by themselves, visible or not: Mask to changes
 * ("Find changes") and Paste back. They run when an input changed since their last run, or when
 * they have no result yet (a project saved before results were saved; see trustsSavedOutput).
 * Never a paid node.
 */
const lastInputs = new Map<string, string>();
const queue: string[] = [];
let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function inputsOf(nodeId: string, type: string): (string | null)[] {
  const st = useWorkflowStore.getState();
  const on = (handle: string) => {
    const e = st.edges.find((x) => x.target === nodeId && x.targetHandle === handle);
    const n = e && st.nodes.find((x) => x.id === e.source);
    return n ? getSourceOutput(n, e.sourceHandle, e.data as Record<string, unknown> | undefined).value : null;
  };
  if (type === "pasteBack") return [on("image-original"), on("image-edit"), on("text-box")];
  const imgs = st.getConnectedInputs(nodeId).images;
  return [imgs[0] ?? null, imgs[1] ?? null];
}

export function scheduleAutoRun() { // fork-only (media links): exported for tests
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    const st = useWorkflowStore.getState();
    for (const node of st.nodes) {
      if (node.type !== "maskChanges" && node.type !== "pasteBack") continue;
      const vals = inputsOf(node.id, node.type);
      if (vals.some((v) => !v)) continue;
      const sig = vals.map((v) => srcSig(v)).join("|");
      const d = node.data as { outputImage?: string | null; status?: string };
      const prev = lastInputs.get(node.id);
      lastInputs.set(node.id, sig);
      if (trustsSavedOutput(node.id, d.outputImage)) continue; // fork-only (media links)
      // Changed inputs, or no result yet and not failed: a reopened project has no results
      // (they are not saved) while its inputs can be the very same as before.
      const stale = prev !== sig || (!d.outputImage && d.status !== "error");
      if (stale && d.status !== "loading" && !queue.includes(node.id)) queue.push(node.id);
    }
    void drain();
  }, 700);
}

async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const st = useWorkflowStore.getState();
      // Single-node runs may overlap (a paid generation can be going): wait only for a whole-
      // workflow run, or while this very node is still running.
      if (isFullRunActive(st) || st.currentNodeIds.includes(queue[0])) { setTimeout(() => { running = false; void drain(); }, 1500); return; }
      const id = queue.shift()!;
      try {
        await st.regenerateNode(id);
      } catch (e) {
        console.warn("auto-run", id, e);
      }
    }
  } finally {
    running = false;
  }
}

export function CropKeeper() {
  useEffect(() => {
    void syncCrops();
    scheduleAutoRun();
    const unsub = useWorkflowStore.subscribe((s, prev) => {
      if (s.nodes !== prev.nodes || s.edges !== prev.edges) {
        void syncCrops();
        scheduleAutoRun();
      }
    });
    return () => unsub();
  }, []);
  return null;
}
