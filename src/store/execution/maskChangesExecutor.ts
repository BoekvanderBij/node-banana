/**
 * Mask to changes executor (fork-only, claude-canvas). Finds the automatic mask and the
 * colour-matched edit with claude-canvas/scripts/mask_auto.py (local, free), then blends with
 * the node's painting and feather. The node recomposites by itself when those change.
 */
import type { NodeExecutionContext } from "./types";
import type { MaskChangesNodeData } from "@/types";
import { compositeMask } from "@/claude-canvas/maskComposite";

export async function executeMaskChanges(ctx: NodeExecutionContext): Promise<void> {
  const { node, getConnectedInputs, updateNodeData, getFreshNode } = ctx;
  updateNodeData(node.id, { status: "loading", error: null });
  try {
    const fresh = (getFreshNode(node.id)?.data ?? node.data) as MaskChangesNodeData;
    const { images } = getConnectedInputs(node.id);
    if (images.length < 2) throw new Error("Connect two images: the original first, then its edit.");
    const res = await fetch("/api/claude-canvas/script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        script: "mask_auto",
        images: images.slice(0, 2),
        text: null,
        params: { threshold: String(fresh.threshold ?? 35), method: fresh.method ?? "smart" },
      }),
    });
    const out = await res.json();
    if (!out.success) throw new Error(out.error || `Mask failed (${res.status}).`);
    const [autoMask, matched] = out.images as string[];
    const outputImage = await compositeMask({
      original: images[0],
      matched,
      autoMask,
      paint: fresh.paint ?? null,
      feather: fresh.feather ?? 15,
      light: fresh.light ?? 100,
    });
    updateNodeData(node.id, {
      autoMask,
      matched,
      original: images[0],
      outputImage,
      info: out.text ?? null,
      status: "complete",
      error: null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateNodeData(node.id, { status: "error", error: message });
    throw err instanceof Error ? err : new Error(message);
  }
}
