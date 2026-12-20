"use client";

/**
 * Image nodes take their image's shape (fork-only, claude-canvas, 30 Nov 2026; one width since 20 Dec).
 *
 * Every image node (imageWidth.ts) is IMAGE_NODE_WIDTH wide, always, also one opened from an older
 * project file (Boek 20 Dec 2026: "All images are the same width and only height can change"; this
 * replaces the 16 Dec rule that kept a width set by hand: the resize handles are hidden on these nodes,
 * so nothing jumps back). The height follows the image: what is around the image (header, controls;
 * measured, so it works for every layout) + width x image h/w. A node whose image is not drawn yet
 * keeps its proportions at the new width.
 *
 * It runs on a light timer and writes only real changes.
 */
import { useEffect } from "react";
import { useWorkflowStore } from "@/store/workflowStore";
import { IMAGE_NODE_WIDTH, isImageNode } from "./imageWidth";

export { IMAGE_NODE_WIDTH } from "./imageWidth";

/** Nodes whose height follows their image: where the image is. The image's parent is the image box. */
type Src = (d: Record<string, unknown>) => unknown;
const FIT: Record<string, Src> = {
  imageInput: (d) => d.image,
  nanoBanana: (d) => d.outputImage,
  pasteBack: (d) => d.outputImage,
  script: (d) => d.outputImage,
  imageResize: (d) => d.outputImage ?? d.sourceImage,
  imageCompare: (d) => d.imageA ?? d.imageB, // the images lie on top of each other in one box
};

function fitOnce() {
  const st = useWorkflowStore.getState();
  const updates = new Map<string, { width: number; height: number }>();
  for (const node of st.nodes) {
    if (!isImageNode(node.type)) continue;
    const width = IMAGE_NODE_WIDTH;
    const setW = (node.width ?? (node.style?.width as number | undefined)) as number | undefined;
    const setH = (node.height ?? (node.style?.height as number | undefined)) as number | undefined;
    const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`);
    const get = FIT[node.type as string];
    const src = get ? get(node.data as Record<string, unknown>) : null;
    const img = el && typeof src === "string" && src ? el.querySelector<HTMLImageElement>("img") : null;
    if (el && img && img.complete && img.naturalWidth && img.parentElement) {
      const box = img.parentElement;
      const nodeW = el.offsetWidth, nodeH = el.offsetHeight, boxW = box.offsetWidth, boxH = box.offsetHeight;
      if (nodeW && nodeH && boxW && boxH) {
        const chrome = nodeH - boxH;
        const boxWAt = boxW + (width - nodeW);
        const height = Math.round(chrome + (boxWAt * img.naturalHeight) / img.naturalWidth);
        if (Math.abs(height - nodeH) > 2 || Math.abs(width - nodeW) > 1) updates.set(node.id, { width, height });
        continue;
      }
    }
    // Image not drawn (off screen, still loading, or no image): only the width; the proportions stay.
    const w = setW ?? el?.offsetWidth, h = setH ?? el?.offsetHeight;
    if (w && Math.abs(w - width) > 1) {
      updates.set(node.id, { width, height: Math.round(h ? (h * width) / w : width / 1.5) });
    }
  }
  if (!updates.size) return;
  useWorkflowStore.setState((s) => ({
    nodes: s.nodes.map((n) => {
      const u = updates.get(n.id);
      return u ? { ...n, width: u.width, height: u.height, style: { ...n.style, width: u.width, height: u.height } } : n;
    }),
  }));
}

export function ImageFit() {
  useEffect(() => {
    const t = setInterval(() => {
      try { fitOnce(); } catch (e) { console.warn("ImageFit:", e); }
    }, 700);
    return () => clearInterval(t);
  }, []);
  return null;
}
