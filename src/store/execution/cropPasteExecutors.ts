/**
 * Executors for the Crop and Paste back nodes (fork-only, claude-canvas). Both are local and
 * free. The Crop node also crops live in its component; this makes "Run" work without it.
 */
import type { NodeExecutionContext } from "./types";
import type { CropBoxNodeData, PasteBackNodeData } from "@/types";
import { aspectForMode, boxText, parseBoxText, resolveBox } from "@/claude-canvas/cropBox";
import { cropToDataUrl, loadImg } from "@/claude-canvas/cropDom";
import { getSourceOutput } from "@/store/utils/connectedInputs";

export async function executeCropBox(ctx: NodeExecutionContext): Promise<void> {
  const { node, getConnectedInputs, updateNodeData, getFreshNode } = ctx;
  try {
    const d = (getFreshNode(node.id)?.data ?? node.data) as CropBoxNodeData;
    const src = getConnectedInputs(node.id).images[0] ?? d.sourceImage;
    if (!src) throw new Error("Connect an image to crop.");
    const img = await loadImg(src);
    const W = img.naturalWidth, H = img.naturalHeight;
    const r = resolveBox(d.box, d.sourceWidth, d.sourceHeight, d.mode ?? "free", W, H, d.model);
    const a = aspectForMode(d.mode ?? "free", r.box, d.model);
    updateNodeData(node.id, {
      sourceImage: src, sourceWidth: W, sourceHeight: H, box: r.box, cut: r.cut,
      outputImage: cropToDataUrl(img, r.box), boxText: boxText(r.box, W, H, a, d.model), aspect: a?.name ?? null,
      status: "complete", error: null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateNodeData(node.id, { status: "error", error: message });
    throw err instanceof Error ? err : new Error(message);
  }
}

/** The type of the node feeding one of this node's input handles. */
function sourceTypeOn(ctx: NodeExecutionContext, handle: string): string | null {
  const edge = ctx.getEdges().find((e) => e.target === ctx.node.id && e.targetHandle === handle);
  return (edge && ctx.getNodes().find((n) => n.id === edge.source)?.type) || null;
}

/** The value arriving on one of this node's input handles. */
function inputOn(ctx: NodeExecutionContext, handle: string): string | null {
  const edge = ctx.getEdges().find((e) => e.target === ctx.node.id && e.targetHandle === handle);
  if (!edge) return null;
  const source = ctx.getNodes().find((n) => n.id === edge.source);
  if (!source) return null;
  return getSourceOutput(source, edge.sourceHandle, edge.data as Record<string, unknown> | undefined).value;
}

export async function executePasteBack(ctx: NodeExecutionContext): Promise<void> {
  const { node, updateNodeData, getFreshNode } = ctx;
  updateNodeData(node.id, { status: "loading", error: null });
  try {
    const d = (getFreshNode(node.id)?.data ?? node.data) as PasteBackNodeData;
    const original = inputOn(ctx, "image-original");
    const edit = inputOn(ctx, "image-edit");
    const box = parseBoxText(inputOn(ctx, "text-box"));
    if (!original) throw new Error("Connect the original (the Crop node's Original output).");
    if (!edit) throw new Error("Connect the edited crop.");
    if (!box) throw new Error("Connect the box (the Crop node's Box output).");
    const res = await fetch("/api/claude-canvas/script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        script: "paste_back",
        images: [original, edit],
        text: null,
        params: {
          box_px: `${box.x0},${box.y0},${box.x1},${box.y1}`, feather: String(d.feather ?? 30), align: d.align === false ? "no" : "yes",
          // An edit from Mask to changes is already aligned and colour-matched to the crop.
          prepared: sourceTypeOn(ctx, "image-edit") === "maskChanges" ? "yes" : "no",
        },
      }),
    });
    const out = await res.json();
    if (!out.success) throw new Error(out.error || `Paste back failed (${res.status}).`);
    updateNodeData(node.id, { outputImage: out.images?.[0] ?? null, info: out.text ?? null, status: "complete", error: null });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateNodeData(node.id, { status: "error", error: message });
    throw err instanceof Error ? err : new Error(message);
  }
}
