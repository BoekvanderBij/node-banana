// fork-only (3D camera node): outputs by handle, the render key, saving and loading the renders.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SceneCameraNodeData } from "@/types";
import { createDefaultNodeData, defaultNodeDimensions } from "@/store/utils/nodeDefaults";
import { getSourceOutput } from "@/store/utils/connectedInputs";
import { externalizeWorkflowMedia, hydrateWorkflowMedia } from "@/utils/mediaStorage";
import { buildMediaLink, isMediaLink } from "@/utils/mediaLink";
import type { WorkflowFile } from "@/store/workflowStore";
import type { WorkflowNode } from "@/types";
import {
  defaultPasses, passWarnings, renderKey, rendersCurrent, rendersStale, sceneCameraOutput,
} from "../sceneCameraNode";
import fixture from "./fixtures/blender-cameras.json";
import type { BlenderCamera } from "../cameraMath";

const cam = (fixture as unknown as { camera: BlenderCamera }[])[0].camera;
const HERE = "/projects/here";

function node(patch: Partial<SceneCameraNodeData> = {}): SceneCameraNodeData {
  const d = createDefaultNodeData("sceneCamera") as SceneCameraNodeData;
  return {
    ...d, blendPath: "../../blender/room.blend", camera: cam,
    passes: defaultPasses({ room: "../../scripts/flat_noproduct.py", productPass: "../../scripts/product_pass_mip_v4.py" }),
    ...patch,
  };
}

describe("3D camera node", () => {
  it("has defaults and a size", () => {
    const d = createDefaultNodeData("sceneCamera") as SceneCameraNodeData;
    expect(d.camera).toBeNull();
    expect(d.productCollections).toEqual(["BLIZZARD", "HOSE_AND_WINDOW_KIT"]);
    expect(defaultNodeDimensions.sceneCamera.width).toBeGreaterThan(0);
  });

  it("default passes: room, product at 8K with border=auto and light rig 1, unit with nohose", () => {
    const p = node().passes;
    expect(p.map((x) => x.id)).toEqual(["room", "product", "unit"]);
    expect(p[0].args).toEqual(["{out}"]);
    expect(p[1].args).toEqual(expect.arrayContaining(["out={out}", "res=7680", "border=auto", "cam=NB_cam", "key=220"]));
    expect(p[2].args).toContain("nohose=1");
    expect(passWarnings(node())).toEqual([]);
  });

  it("each output handle carries its own image; the camera handle carries the camera", () => {
    const d = node({ previewImage: "p", roomImage: "r", productImage: "pp", unitImage: "u" });
    expect(sceneCameraOutput(d, "image-preview").value).toBe("p");
    expect(sceneCameraOutput(d, "image-room").value).toBe("r");
    expect(sceneCameraOutput(d, "image-product").value).toBe("pp");
    expect(sceneCameraOutput(d, "image-unit").value).toBe("u");
    expect(JSON.parse(sceneCameraOutput(d, "text-camera").value!)).toEqual(cam);
    const wfNode = { id: "n", type: "sceneCamera", data: d, position: { x: 0, y: 0 } } as unknown as WorkflowNode;
    expect(getSourceOutput(wfNode, "image-unit")).toEqual({ type: "image", value: "u" });
  });

  it("renders go stale when the view or a pass changes, and a run skips Blender only when they are current", () => {
    const base = node({ roomImage: "r", productImage: "p", unitImage: "u" });
    const d = { ...base, renderKey: renderKey(base) };
    expect(rendersStale(d)).toBe(false);
    expect(rendersCurrent(d)).toBe(true);
    const moved = { ...d, camera: { ...cam, shiftY: cam.shiftY + 0.02 } };
    expect(rendersStale(moved)).toBe(true);
    expect(rendersCurrent(moved)).toBe(false);
    const passEdit = { ...d, passes: d.passes.map((p) => (p.id === "product" ? { ...p, args: [...p.args, "samples=64"] } : p)) };
    expect(rendersStale(passEdit)).toBe(true);
    expect(rendersCurrent({ ...d, unitImage: null })).toBe(false);
  });

  it("warns about a product pass without border=auto and a large shift", () => {
    const d = node({ camera: { ...cam, shiftY: -0.7 } });
    d.passes[1] = { ...d.passes[1], args: d.passes[1].args.filter((a) => a !== "border=auto") };
    const w = passWarnings(d);
    expect(w.some((x) => /border=auto/.test(x))).toBe(true);
    expect(w.some((x) => /0\.35/.test(x))).toBe(true);
  });
});

describe("3D camera node: saving and loading", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (url === "/api/workflow-images") return new Response(JSON.stringify({ success: true, imageId: body.imageId ?? "img-preview" }));
      throw new Error(`unexpected fetch: ${url}`);
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("saves the renders as refs (no link in the file) and opens them as links again", async () => {
    const d = node({
      roomImage: buildMediaLink(HERE, "cam-room-x"),
      productImage: buildMediaLink(HERE, "cam-product-x"),
      unitImage: buildMediaLink(HERE, "cam-unit-x"),
      previewImage: "data:image/png;base64,iVBORw0KGgo=",
      renderKey: "k",
    });
    const file = { nodes: [{ id: "n", type: "sceneCamera", data: d, position: { x: 0, y: 0 } }], edges: [] } as unknown as WorkflowFile;
    const saved = await externalizeWorkflowMedia(file, HERE);
    const sd = saved.nodes[0].data as unknown as Record<string, unknown>;
    expect(JSON.stringify(sd).includes("/api/media")).toBe(false);
    expect(sd.roomImageRef).toBe("cam-room-x");
    expect(sd.productImageRef).toBe("cam-product-x");
    expect(sd.unitImageRef).toBe("cam-unit-x");
    expect(typeof sd.previewImageRef).toBe("string");
    expect(sd.camera).toEqual(cam);
    expect(sd.renderKey).toBe("k");

    const opened = await hydrateWorkflowMedia(saved, HERE);
    const od = opened.nodes[0].data as unknown as SceneCameraNodeData;
    expect(od.roomImage).toBe(buildMediaLink(HERE, "cam-room-x"));
    expect(od.unitImage).toBe(buildMediaLink(HERE, "cam-unit-x"));
    expect(isMediaLink(od.previewImage)).toBe(true);
  });
});

describe("sceneCamera render results", () => {
  it("fills the rendered passes and clears the outputs of passes that were switched off", async () => {
    const { sceneCameraJobPatch } = await import("@/store/execution/sceneCameraExecutor");
    const patch = sceneCameraJobPatch({ id: "render-1", state: "done", progress: 1, message: "Done", key: "k1", logRef: "cam-log-1", results: [{ id: "room", ref: "cam-room-1" }] }, "/p");
    expect(patch.roomImage).toBe(buildMediaLink("/p", "cam-room-1"));
    expect(patch.productImage).toBeNull();
    expect(patch.unitImage).toBeNull();
    expect(patch.renderKey).toBe("k1");
    expect(patch.jobId).toBeNull();
  });
});
