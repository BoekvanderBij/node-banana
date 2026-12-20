import { describe, it, expect } from "vitest";
import { buildMediaLink, displaySrc, displayStep, parseMediaLink } from "../mediaLink";

describe("displaySrc (previews for display only)", () => {
  const full = buildMediaLink("/p/proj", "img-1");

  it("turns a media link into its preview at a fixed step", () => {
    expect(parseMediaLink(displaySrc(full))).toEqual({ workflowPath: "/p/proj", id: "img-1", width: 2048 });
    expect(parseMediaLink(displaySrc(full, 300))?.width).toBe(512);
    expect(parseMediaLink(displaySrc(full, 513))?.width).toBe(1024);
    expect(displaySrc(full, 9000)).toBe(full); // zoomed in past the largest step: the full file
    const abs = `http://localhost:3000${full}`;
    expect(parseMediaLink(displaySrc(abs, 1000))).toMatchObject({ id: "img-1", width: 1024 });
  });

  it("rounds on-screen pixels up to a few fixed steps", () => {
    expect([0, 120, 512, 600, 1024, 1500, 2048, 6000].map(displayStep)).toEqual([512, 512, 512, 1024, 1024, 2048, 2048, Infinity]);
  });

  it("keeps a preview that is already small enough", () => {
    const small = buildMediaLink("/p/proj", "img-1", 512);
    expect(displaySrc(small)).toBe(small);
    expect(parseMediaLink(displaySrc(buildMediaLink("/p/proj", "img-1", 4096)))?.width).toBe(2048);
  });

  it("passes everything else through unchanged", () => {
    const data = "data:image/png;base64,QQ==";
    expect(displaySrc(data)).toBe(data);
    expect(displaySrc("https://cdn.example.com/a.png")).toBe("https://cdn.example.com/a.png");
    expect(displaySrc("blob:http://localhost:3000/x")).toBe("blob:http://localhost:3000/x");
    expect(displaySrc(null)).toBeNull();
    expect(displaySrc(undefined)).toBeUndefined();
  });
});
