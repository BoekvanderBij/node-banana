/**
 * One width for every image node (fork-only, claude-canvas). Boek, 20 Dec 2026: "All images are the same
 * width and only height can change." Pure, so ImageFit, BaseNode, ops and the tests share it.
 *
 * - Every node type below is IMAGE_NODE_WIDTH wide, always: ImageFit sets it, the resize handles are
 *   hidden on these nodes, and ops (add_node, resize, layout, normalize) refuse any other width.
 * - The height follows the image the node shows (ImageFit measures it).
 * - Left out: nodes that show many images or no still image (gallery, split grid, GIF, video, 3D viewer,
 *   page preview, ComfyUI), and nodes without an image (prompt, router, note...).
 */
export const IMAGE_NODE_WIDTH = 640; // Boek 16 Dec 2026: 640, so prompts stay readable beside the images

export const IMAGE_NODE_TYPES: ReadonlySet<string> = new Set([
  "imageInput", "nanoBanana", "imageCompare", "cropBox", "pasteBack", "imageResize", "script",
  "maskChanges", "annotation", "removeBackground", "videoFrameGrab", "output", "sceneCamera", "photocraftLink",
]);

export const isImageNode = (type: string | undefined | null) => !!type && IMAGE_NODE_TYPES.has(type);

/** The error ops throw when a batch asks an image node for another width. */
export function checkImageWidth(type: string | undefined | null, width: number | null | undefined, id: string) {
  if (width == null || !isImageNode(type) || Math.round(width) === IMAGE_NODE_WIDTH) return;
  throw new Error(
    `${id} is an image node (${type}): every image node is ${IMAGE_NODE_WIDTH} wide and only its height changes, ` +
      `with the image. Leave w out, or give ${IMAGE_NODE_WIDTH}.`
  );
}
