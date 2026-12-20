/**
 * PhotoCraft live link node (fork-only): the node's data and its calls to /api/photocraft,
 * outside the component so the executor, the component and tests share them.
 * Design: docs/photocraft-live-link.md. Tests: docs/testing/photocraft-live-link.md.
 */
import type { BaseNodeData } from "@/types/annotation";

export type PhotoCraftLinkStatus = "empty" | "ready" | "waiting" | "shape" | "missingLayer" | "busy";

export interface PhotoCraftWindow {
  known: boolean;
  open?: boolean;
  dirty?: boolean;
  reason?: string;
}

export interface PhotoCraftLinkNodeData extends BaseNodeData {
  /** The node's document, relative to the project: photocraft/<node id>.pcraft. */
  docPath: string | null;
  /** Id of the layer "Input (Node Banana)" in the document. */
  layerId: number | null;
  /** The input the node wants in the document (hash of its bytes) and the link it came from. */
  inputHash: string | null;
  inputSource: string | null;
  /** The input the document holds now (differs from inputHash while a new input waits). */
  appliedInputHash: string | null;
  /** The document file's modification stamp when the output was made. */
  stamp: string | null;
  outputImage: string | null;
  outputImageRef?: string;
  outputSize: { width: number; height: number } | null;
  linkStatus: PhotoCraftLinkStatus | null;
  message: string | null;
  window: PhotoCraftWindow | null;
  status: "idle" | "loading" | "complete" | "error" | "skipped";
  error: string | null;
}

export const PHOTOCRAFT_LINK_DEFAULTS: PhotoCraftLinkNodeData = {
  docPath: null,
  layerId: null,
  inputHash: null,
  inputSource: null,
  appliedInputHash: null,
  stamp: null,
  outputImage: null,
  outputSize: null,
  linkStatus: null,
  message: null,
  window: null,
  status: "idle",
  error: null,
};

export const PHOTOCRAFT_LINK_DIMENSIONS = { width: 340, height: 420 };

/** The document a node with this id owns (mirrors nodeKey in src/lib/server/photocraftLink/link.ts). */
export function ownDocPath(nodeId: string): string {
  return `photocraft/${nodeId.replace(/[^A-Za-z0-9_-]/g, "_")}.pcraft`;
}

export interface SyncAnswer {
  success: boolean;
  error?: string;
  status: PhotoCraftLinkStatus;
  message: string | null;
  doc: string;
  wantInputHash: string | null;
  appliedInputHash: string | null;
  layerId: number | null;
  stamp: string | null;
  output: { id: string; width: number; height: number } | null;
  outputImage: string | null;
  window: PhotoCraftWindow;
}

/**
 * One sync with the document. `input` is the connected image when it is new (the run, or the
 * input changed); without it the server only follows saves in PhotoCraft.
 */
export async function syncPhotoCraftLink(opts: {
  workflowPath: string;
  nodeId: string;
  data: PhotoCraftLinkNodeData;
  input?: string | null;
  action?: "sync" | "rebase";
  signal?: AbortSignal;
}): Promise<SyncAnswer> {
  const { workflowPath, nodeId, data } = opts;
  const own = ownDocPath(nodeId);
  const res = await fetch("/api/photocraft", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: opts.signal,
    body: JSON.stringify({
      action: opts.action ?? "sync",
      workflowPath,
      nodeId,
      input: opts.input ?? undefined,
      wantInputHash: opts.input ? undefined : data.inputHash,
      // A copied node still names its original's document: the server copies it for this node.
      sourceDoc: data.docPath && data.docPath !== own ? data.docPath : undefined,
      layerId: data.docPath === own ? data.layerId : undefined,
    }),
  });
  const out = (await res.json().catch(() => ({ success: false, error: `PhotoCraft link answered ${res.status}` }))) as SyncAnswer;
  if (!res.ok || !out.success) throw new Error(out.error || `PhotoCraft link failed (${res.status}).`);
  return out;
}

/** The node data after a sync answer. */
export function dataFromAnswer(a: SyncAnswer, input?: string | null): Partial<PhotoCraftLinkNodeData> {
  const patch: Partial<PhotoCraftLinkNodeData> = {
    docPath: a.doc,
    layerId: a.layerId,
    inputHash: a.wantInputHash,
    appliedInputHash: a.appliedInputHash,
    stamp: a.stamp,
    linkStatus: a.status,
    message: a.message,
    window: a.window,
  };
  if (input !== undefined && input !== null) patch.inputSource = input;
  if (a.outputImage) {
    patch.outputImage = a.outputImage;
    patch.outputSize = a.output ? { width: a.output.width, height: a.output.height } : null;
  }
  return patch;
}

/** True when the answer changes what the node shows (so a quiet poll writes nothing to the store). */
export function answerChanges(d: PhotoCraftLinkNodeData, a: SyncAnswer): boolean {
  return (
    d.docPath !== a.doc ||
    d.layerId !== a.layerId ||
    d.appliedInputHash !== a.appliedInputHash ||
    d.stamp !== a.stamp ||
    d.linkStatus !== a.status ||
    d.message !== a.message ||
    (a.outputImage !== null && d.outputImage !== a.outputImage) ||
    JSON.stringify(d.window ?? null) !== JSON.stringify(a.window ?? null)
  );
}

/** Statuses that stop a run: the output does not follow the input. */
export function blocksRun(s: PhotoCraftLinkStatus): boolean {
  return s === "shape" || s === "missingLayer" || s === "empty";
}
