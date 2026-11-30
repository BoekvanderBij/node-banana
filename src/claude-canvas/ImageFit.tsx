"use client";

/**
 * Image nodes take their image's shape (fork-only, claude-canvas, 30 Nov 2026).
 *
 * Upstream kept a node's height and changed its width to the image's aspect, so nodes came out
 * tall with a blank band, and nodes next to each other had different widths (358, 471, ...).
 * Here the width stays and the height follows the image: node height = what is around the image
 * (header, controls; measured, so it works for every layout) + width × image h/w. A node whose
 * image is replaced in this session goes back to the standard width, so new results line up.
 *
 * Only nodes on screen are measured; it runs on a light timer and writes only real changes.
 */
import { useEffect } from "react";
import { useWorkflowStore } from "@/store/workflowStore";

export const IMAGE_NODE_WIDTH = 300;

type Src = (d: Record<string, unknown>) => unknown;
const FIT: Record<string, Src> = {
  imageInput: (d) => d.image,
  nanoBanana: (d) => d.outputImage,
  pasteBack: (d) => d.outputImage,
  script: (d) => d.outputImage,
  imageResize: (d) => d.outputImage ?? d.sourceImage,
};

const seen = new Map<string, string>(); // node id -> signature of the image last seen
const sig = (s: string) => `${s.length}:${s.slice(-48)}`;

function fitOnce() {
  const st = useWorkflowStore.getState();
  const updates = new Map<string, { width: number; height: number }>();
  for (const node of st.nodes) {
    const get = FIT[node.type as string];
    if (!get) continue;
    const src = get(node.data as Record<string, unknown>);
    if (typeof src !== "string" || !src) continue;
    const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`);
    if (!el) continue;
    const img = el.querySelector<HTMLImageElement>("img");
    if (!img || !img.complete || !img.naturalWidth || !img.parentElement) continue;
    const box = img.parentElement;
    const nodeW = el.offsetWidth, nodeH = el.offsetHeight, boxW = box.offsetWidth, boxH = box.offsetHeight;
    if (!nodeW || !nodeH || !boxW || !boxH) continue;

    const s = sig(src);
    const prev = seen.get(node.id);
    seen.set(node.id, s);
    // A new image in this session: back to the standard width (first sight keeps the width).
    // Only plain image nodes; Paste back and Script keep their width (they carry controls).
    const standard = node.type === "imageInput" || node.type === "nanoBanana";
    const width = standard && prev !== undefined && prev !== s ? IMAGE_NODE_WIDTH : nodeW;
    const chrome = nodeH - boxH;
    const boxWAt = boxW + (width - nodeW);
    const height = Math.round(chrome + (boxWAt * img.naturalHeight) / img.naturalWidth);
    if (Math.abs(height - nodeH) > 2 || Math.abs(width - nodeW) > 1) updates.set(node.id, { width, height });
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
