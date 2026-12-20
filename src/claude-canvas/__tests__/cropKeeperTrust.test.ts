/**
 * The keeper trusts saved results (fork-only, media links, PLAN-heavy-projects.md Part 1b).
 * A crop / mask / paste-back whose output came from disk (a media link the keeper has not seen)
 * is not recomputed on open; a later change of its inputs or box recomputes as before.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

type N = { id: string; type: string; data: Record<string, unknown> };
const state = {
  nodes: [] as N[],
  edges: [] as Array<{ source: string; target: string; targetHandle: string; sourceHandle: string }>,
  currentNodeIds: [] as string[],
  isRunning: false,
  getConnectedInputs: (id: string) => ({
    images: state.edges
      .filter((e) => e.target === id && e.targetHandle.startsWith("image"))
      .map((e) => state.nodes.find((n) => n.id === e.source)!.data.image as string),
  }),
  updateNodeData: vi.fn((id: string, data: Record<string, unknown>) => {
    state.nodes = state.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...data } } : n));
  }),
  regenerateNode: vi.fn(async () => {}),
};

vi.mock("@/store/workflowStore", () => ({
  useWorkflowStore: {
    getState: () => state,
    setState: (fn: (s: typeof state) => Partial<typeof state>) => Object.assign(state, fn(state)),
    subscribe: vi.fn(() => () => {}),
  },
  isFullRunActive: () => false,
}));
vi.mock("@/store/utils/connectedInputs", () => ({
  getSourceOutput: (n: N, handle: string) => ({
    value: (handle === "text-box" ? n.data.boxText : n.data.outputImage ?? n.data.image) as string,
  }),
}));
const cropToDataUrl = vi.fn(() => "data:image/png;base64,Q1JPUA==");
vi.mock("@/claude-canvas/cropDom", () => ({
  loadImg: vi.fn(async () => ({ naturalWidth: 1000, naturalHeight: 500 })),
  cropToDataUrl: (...a: unknown[]) => cropToDataUrl(...(a as [])),
}));

import { syncCrops, scheduleAutoRun, resetKeeper } from "../CropKeeper";
import { buildMediaLink } from "@/utils/mediaLink";

const DIR = "/p";
const SRC = buildMediaLink(DIR, "img-src");
const BOX = { x0: 100, y0: 100, x1: 400, y1: 300 };

function project() {
  state.nodes = [
    { id: "in", type: "imageInput", data: { image: SRC } },
    { id: "crop", type: "cropBox", data: { box: BOX, mode: "free", sourceImage: null, sourceWidth: 1000, sourceHeight: 500, outputImage: buildMediaLink(DIR, "img-hcrop"), boxText: "{}", status: "complete" } },
    { id: "paste", type: "pasteBack", data: { outputImage: buildMediaLink(DIR, "img-hpaste"), status: "complete" } },
  ];
  state.edges = [
    { source: "in", target: "crop", sourceHandle: "image", targetHandle: "image" },
    { source: "crop", target: "paste", sourceHandle: "image-original", targetHandle: "image-original" },
    { source: "crop", target: "paste", sourceHandle: "image", targetHandle: "image-edit" },
    { source: "crop", target: "paste", sourceHandle: "text-box", targetHandle: "text-box" },
  ];
}

beforeEach(() => {
  resetKeeper();
  cropToDataUrl.mockClear();
  state.updateNodeData.mockClear();
  state.regenerateNode.mockClear();
  project();
});
afterEach(() => vi.useRealTimers());

describe("CropKeeper and saved results", () => {
  it("does not recompute a crop that came from disk, and shows its source", async () => {
    await syncCrops();
    expect(cropToDataUrl).not.toHaveBeenCalled();
    expect(state.updateNodeData).not.toHaveBeenCalled();
    expect(state.nodes[1].data.sourceImage).toBe(SRC);
    await syncCrops(); // a second store change: still nothing
    expect(cropToDataUrl).not.toHaveBeenCalled();
  });

  it("recomputes once the box changes", async () => {
    await syncCrops();
    state.nodes = state.nodes.map((n) => (n.id === "crop" ? { ...n, data: { ...n.data, box: { ...BOX, x1: 500 } } } : n));
    await syncCrops();
    expect(cropToDataUrl).toHaveBeenCalledTimes(1);
    expect(state.nodes[1].data.outputImage).toBe("data:image/png;base64,Q1JPUA==");
  });

  it("recomputes once the input changes", async () => {
    await syncCrops();
    state.nodes = state.nodes.map((n) => (n.id === "in" ? { ...n, data: { image: buildMediaLink(DIR, "img-other") } } : n));
    await syncCrops();
    expect(cropToDataUrl).toHaveBeenCalledTimes(1);
  });

  it("still makes a crop that has no saved result (older projects)", async () => {
    state.nodes = state.nodes.map((n) => (n.id === "crop" ? { ...n, data: { ...n.data, outputImage: null } } : n));
    await syncCrops();
    expect(cropToDataUrl).toHaveBeenCalledTimes(1);
  });

  it("does not re-run a paste-back from disk; does once its input changes", async () => {
    vi.useFakeTimers();
    await syncCrops();
    scheduleAutoRun();
    await vi.advanceTimersByTimeAsync(800);
    expect(state.regenerateNode).not.toHaveBeenCalled();
    // The crop changes (a new box): the paste-back's edit input is new.
    state.nodes = state.nodes.map((n) => (n.id === "crop" ? { ...n, data: { ...n.data, outputImage: "data:image/png;base64,TkVX" } } : n));
    scheduleAutoRun();
    await vi.advanceTimersByTimeAsync(800);
    expect(state.regenerateNode).toHaveBeenCalledWith("paste");
  });

  it("a saved result swapped for its link after a save is trusted as well", async () => {
    vi.useFakeTimers();
    // In the session: results are data URLs and the keeper has seen them.
    state.nodes = state.nodes.map((n) =>
      n.id === "crop" ? { ...n, data: { ...n.data, outputImage: "data:image/png;base64,QQ==" } }
      : n.id === "paste" ? { ...n, data: { ...n.data, outputImage: "data:image/png;base64,UA==" } } : n);
    await syncCrops(); // makes the crop (no signature yet)
    scheduleAutoRun();
    await vi.advanceTimersByTimeAsync(800);
    cropToDataUrl.mockClear();
    state.regenerateNode.mockClear();
    // The save swaps both results for links: inputs change, nothing is recomputed.
    state.nodes = state.nodes.map((n) =>
      n.id === "crop" ? { ...n, data: { ...n.data, outputImage: buildMediaLink(DIR, "img-hc") } }
      : n.id === "paste" ? { ...n, data: { ...n.data, outputImage: buildMediaLink(DIR, "img-hp") } } : n);
    await syncCrops();
    scheduleAutoRun();
    await vi.advanceTimersByTimeAsync(800);
    expect(cropToDataUrl).not.toHaveBeenCalled();
    expect(state.regenerateNode).not.toHaveBeenCalled();
  });
});
