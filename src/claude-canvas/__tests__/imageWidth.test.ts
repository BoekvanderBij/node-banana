import { describe, it, expect } from "vitest";
import { IMAGE_NODE_WIDTH, isImageNode, checkImageWidth } from "../imageWidth";

describe("one width for image nodes", () => {
  it("is 640", () => expect(IMAGE_NODE_WIDTH).toBe(640));
  it("covers the nodes that show an image, not prompts or routers", () => {
    for (const t of ["imageInput", "nanoBanana", "imageCompare", "cropBox", "pasteBack", "script"]) expect(isImageNode(t)).toBe(true);
    for (const t of ["prompt", "router", "note", "outputGallery", "generateVideo", undefined]) expect(isImageNode(t)).toBe(false);
  });
  it("refuses another width on an image node and allows it elsewhere", () => {
    expect(() => checkImageWidth("imageInput", 960, "n1")).toThrow(/640/);
    expect(() => checkImageWidth("imageInput", 640, "n1")).not.toThrow();
    expect(() => checkImageWidth("imageInput", null, "n1")).not.toThrow();
    expect(() => checkImageWidth("prompt", 960, "n2")).not.toThrow();
  });
});
