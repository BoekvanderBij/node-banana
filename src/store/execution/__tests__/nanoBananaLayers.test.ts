// fork-only: a multi-image result (NB3 layers) lands in the carousel as one entry per image, and each is saved.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { executeNanoBanana } from "../nanoBananaExecutor";
import type { NodeExecutionContext } from "../types";
import type { WorkflowNode } from "@/types";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);
vi.mock("@/utils/costCalculator", () => ({ calculateGenerationCost: vi.fn().mockReturnValue(0.05) }));

const node = {
  id: "gen-1", type: "nanoBanana", position: { x: 0, y: 0 },
  data: {
    outputImage: null, inputImages: [], inputPrompt: null, status: null, error: null, aspectRatio: "1:1",
    resolution: "1024x1024", model: "nano-banana", useGoogleSearch: false, useImageSearch: false,
    selectedModel: { provider: "gemini", modelId: "nano-banana", displayName: "Nano Banana" },
    parameters: {}, imageHistory: [{ id: "old", timestamp: 1, prompt: "old" }], selectedHistoryIndex: 0,
  },
} as unknown as WorkflowNode;

function ctx(): NodeExecutionContext {
  return {
    node,
    getConnectedInputs: vi.fn().mockReturnValue({ images: [], videos: [], audio: [], text: "split the sofa", dynamicInputs: {}, easeCurve: null }),
    updateNodeData: vi.fn(), getFreshNode: vi.fn().mockReturnValue(node), getEdges: vi.fn().mockReturnValue([]),
    getNodes: vi.fn().mockReturnValue([node]), providerSettings: { providers: {} } as any, addIncurredCost: vi.fn(),
    addToGlobalHistory: vi.fn(), generationsPath: "/tmp/gens", saveDirectoryPath: null, trackSaveGeneration: vi.fn(),
    appendOutputGalleryImage: vi.fn(), get: vi.fn().mockReturnValue({ edges: [], nodes: [node] }),
  } as unknown as NodeExecutionContext;
}

beforeEach(() => vi.clearAllMocks());

describe("executeNanoBanana with several images (NB3 layers)", () => {
  it("puts every layer in the history, first selected, and saves each", async () => {
    const images = ["data:image/jpeg;base64,bg", "data:image/png;base64,sofa", "data:image/png;base64,plant"];
    mockFetch.mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve(url === "/api/generate" ? { success: true, image: images[0], images } : { success: true }),
      })
    );
    const c = ctx();
    await executeNanoBanana(c);

    const done = (c.updateNodeData as ReturnType<typeof vi.fn>).mock.calls.find((x) => x[1].status === "complete")![1];
    expect(done.outputImage).toBe(images[0]);
    expect(done.selectedHistoryIndex).toBe(0);
    expect(done.imageHistory.map((h: { prompt: string }) => h.prompt)).toEqual([
      "Layer 1/3 (background) · split the sofa", "Layer 2/3 · split the sofa", "Layer 3/3 · split the sofa", "old",
    ]);
    const saves = mockFetch.mock.calls.filter((x) => x[0] === "/api/save-generation").map((x) => JSON.parse(x[1].body).image);
    expect(saves).toEqual(images);
    expect(c.addToGlobalHistory).toHaveBeenCalledTimes(3);
  });

  it("keeps a single image as one entry", async () => {
    mockFetch.mockImplementation(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, image: "data:image/png;base64,one" }) }));
    const c = ctx();
    await executeNanoBanana(c);
    const done = (c.updateNodeData as ReturnType<typeof vi.fn>).mock.calls.find((x) => x[1].status === "complete")![1];
    expect(done.imageHistory.map((h: { prompt: string }) => h.prompt)).toEqual(["split the sofa", "old"]);
  });
});
