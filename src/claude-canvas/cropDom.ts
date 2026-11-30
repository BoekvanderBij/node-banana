/** Browser half of the Crop node (fork-only, claude-canvas): cut the box out as a PNG. */
import type { Box } from "./cropBox";

export function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load the image to crop."));
    img.src = src;
  });
}

export function cropToDataUrl(img: HTMLImageElement, b: Box): string {
  const w = b.x1 - b.x0, h = b.y1 - b.y0;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(img, b.x0, b.y0, w, h, 0, 0, w, h);
  return c.toDataURL("image/png");   // lossless: the crop must equal the original's pixels
}

export { defaultBox } from "./cropBox";
