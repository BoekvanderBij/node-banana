// fork-only: fetchKieMediaResult keeps every file of a multi-image Kie result, in order.
import { describe, it, expect, vi } from "vitest";
import { fetchKieMediaResult } from "../kie";

describe("fetchKieMediaResult with several result URLs", () => {
  it("returns one output per URL with its own type", async () => {
    const files: Record<string, string> = {
      "https://cdn.example.com/bg.jpg": "image/jpeg",
      "https://cdn.example.com/sofa.png": "image/png",
      "https://cdn.example.com/plant.png": "image/png",
    };
    vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": files[url] } }))));
    const r = await fetchKieMediaResult("t", {
      pollData: { resultJson: JSON.stringify({ resultUrls: Object.keys(files) }) },
      isVeo: false, modelName: "NB3 Layers", capabilities: ["image-to-image"],
    });
    expect(r.success).toBe(true);
    expect(r.outputs!.map((o) => [o.url, o.data.slice(0, 15)])).toEqual([
      ["https://cdn.example.com/bg.jpg", "data:image/jpeg"],
      ["https://cdn.example.com/sofa.png", "data:image/png;"],
      ["https://cdn.example.com/plant.png", "data:image/png;"],
    ]);
  });
});
