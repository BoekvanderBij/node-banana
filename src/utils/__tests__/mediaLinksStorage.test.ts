/**
 * Images as links (fork-only, claude-canvas/PLAN-heavy-projects.md Part 1).
 *
 * Opening a project gives /api/media links instead of fetching base64; saving turns a link
 * back into a ref. A link into the project being saved keeps its id (no new file); a link
 * into another folder is copied there by the server. A saved file never holds a link.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { externalizeWorkflowMedia, hydrateWorkflowMedia, linkSavedMedia, stripMediaLinks } from "../mediaStorage";
import { buildMediaLink, isMediaLink } from "../mediaLink";
import type { WorkflowFile } from "@/store/workflowStore";

const HERE = "/projects/here";
const THERE = "/projects/there";

type Posted = { url: string; body: Record<string, unknown> };
let posted: Posted[] = [];

beforeEach(() => {
  posted = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      posted.push({ url, body });
      if (url === "/api/workflow-images") {
        return new Response(JSON.stringify({ success: true, imageId: body.imageId }));
      }
      throw new Error(`unexpected fetch: ${url}`);
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const wf = (nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>): WorkflowFile =>
  ({ nodes: nodes.map((n) => ({ ...n, position: { x: 0, y: 0 } })), edges: [] }) as unknown as WorkflowFile;

const dataOf = (file: WorkflowFile, i = 0) => file.nodes[i]!.data as unknown as Record<string, unknown>;

function hasLink(value: unknown): boolean {
  if (isMediaLink(value)) return true;
  if (Array.isArray(value)) return value.some(hasLink);
  if (value && typeof value === "object") return Object.values(value).some(hasLink);
  return false;
}

describe("hydration", () => {
  it("returns links for images without fetching them", async () => {
    const file = wf([
      { id: "a", type: "imageInput", data: { image: null, imageRef: "img-a" } },
      { id: "b", type: "nanoBanana", data: { outputImage: null, outputImageRef: "img-b", inputImages: [], inputImageRefs: ["img-a", ""] } },
      { id: "c", type: "imageCompare", data: { imageA: null, imageB: null, imageARef: "img-a", imageBRef: "img-b" } },
      { id: "d", type: "outputGallery", data: { images: [""], imageRefs: ["img-b"], videos: [] } },
    ]);
    const out = await hydrateWorkflowMedia(file, HERE);
    expect(posted).toEqual([]);
    expect(dataOf(out, 0).image).toBe(buildMediaLink(HERE, "img-a"));
    expect(dataOf(out, 1).outputImage).toBe(buildMediaLink(HERE, "img-b"));
    expect((dataOf(out, 1).inputImages as string[])[0]).toBe(buildMediaLink(HERE, "img-a"));
    expect(dataOf(out, 2).imageB).toBe(buildMediaLink(HERE, "img-b"));
    expect(dataOf(out, 3).images).toEqual([buildMediaLink(HERE, "img-b")]);
  });
});

describe("saving links", () => {
  it("same folder: keeps the id, writes the ref, no new file, no link", async () => {
    const file = wf([
      { id: "a", type: "imageInput", data: { image: buildMediaLink(HERE, "img-a"), imageRef: "img-a" } },
      {
        id: "b",
        type: "nanoBanana",
        data: {
          outputImage: buildMediaLink(HERE, "img-out"),
          outputImageRef: "img-out",
          inputImages: [buildMediaLink(HERE, "img-a"), `http://localhost:3000${buildMediaLink(HERE + "/", "img-c")}`],
          inputImageRefs: [],
          imageHistory: [{ id: "img-out", timestamp: 1, prompt: "", aspectRatio: "1:1", model: "x" }],
          selectedHistoryIndex: 0,
        },
      },
      { id: "c", type: "imageCompare", data: { imageA: buildMediaLink(HERE, "img-a"), imageB: null } },
      { id: "d", type: "outputGallery", data: { images: ["", buildMediaLink(HERE, "img-g")], imageRefs: ["img-f"], videos: [] } },
    ]);
    const saved = await externalizeWorkflowMedia(file, HERE);

    expect(posted).toEqual([]); // nothing written: the files are there already
    expect(hasLink(saved)).toBe(false);
    expect(dataOf(saved, 0)).toMatchObject({ image: null, imageRef: "img-a" });
    expect(dataOf(saved, 1)).toMatchObject({ outputImage: null, outputImageRef: "img-out", inputImages: [], inputImageRefs: ["img-a", "img-c"] });
    expect(dataOf(saved, 2)).toMatchObject({ imageA: null, imageARef: "img-a" });
    expect(dataOf(saved, 3)).toMatchObject({ images: ["", ""], imageRefs: ["img-f", "img-g"] });
  });

  it("another folder (save-as): the server copies the file, the ref is new", async () => {
    const file = wf([
      { id: "a", type: "imageInput", data: { image: buildMediaLink(THERE, "img-a", 512) } },
      { id: "b", type: "llmGenerate", data: { inputImages: [buildMediaLink(THERE, "img-a")] } },
    ]);
    const saved = await externalizeWorkflowMedia(file, HERE);

    expect(hasLink(saved)).toBe(false);
    // One copy for both nodes (same link), sent as the full-file link, into this project.
    expect(posted).toHaveLength(1);
    expect(posted[0]!.body).toMatchObject({ workflowPath: HERE, imageData: buildMediaLink(THERE, "img-a"), folder: "inputs" });
    const newId = posted[0]!.body.imageId as string;
    expect(newId).not.toBe("img-a");
    expect(dataOf(saved, 0)).toMatchObject({ image: null, imageRef: newId });
    expect(dataOf(saved, 1)).toMatchObject({ inputImages: [], inputImageRefs: [newId] });
  });

  it("drops links from fields without a ref (derived outputs, inline-only nodes)", async () => {
    const file = wf([
      { id: "a", type: "cropBox", data: { sourceImage: buildMediaLink(HERE, "img-a"), outputImage: null } },
      { id: "b", type: "imageResize", data: { sourceImage: buildMediaLink(HERE, "img-a"), outputImage: null } },
      { id: "c", type: "removeBackground", data: { inputImage: buildMediaLink(HERE, "img-a"), outputImage: null } },
    ]);
    const saved = await externalizeWorkflowMedia(file, HERE);
    expect(hasLink(saved)).toBe(false);
    expect(dataOf(saved, 1).sourceImage).toBeNull();
    expect(posted).toEqual([]);
  });

  it("stripMediaLinks leaves everything else as it is", () => {
    const v = { a: buildMediaLink(HERE, "x"), b: ["k", buildMediaLink(HERE, "y")], c: { d: 1 } };
    expect(stripMediaLinks(v)).toEqual({ a: null, b: ["k", ""], c: { d: 1 } });
    const plain = { a: "data:image/png;base64,QQ==" };
    expect(stripMediaLinks(plain)).toBe(plain);
  });
});

describe("derived results (crop, paste back, mask, script)", () => {
  const CROP = "data:image/png;base64,Q1JPUA==";
  const MASK = "data:image/png;base64,TUFTSw==";
  const MATCH = "data:image/png;base64,TUFUQ0g=";
  const OUT = "data:image/png;base64,T1VU";

  it("saves them to generations/ under a content id, once per content, writing only missing files", async () => {
    const file = wf([
      { id: "c", type: "cropBox", data: { box: { x0: 0, y0: 0, x1: 1, y1: 1 }, mode: "free", sourceImage: buildMediaLink(HERE, "img-src"), outputImage: CROP, status: "complete" } },
      { id: "m", type: "maskChanges", data: { paint: null, autoMask: MASK, matched: MATCH, original: CROP, outputImage: OUT, status: "complete" } },
      { id: "p", type: "pasteBack", data: { outputImage: buildMediaLink(HERE, "img-hpaste"), status: "complete" } },
      { id: "s", type: "script", data: { script: "crop", outputImage: OUT, outputImages: [OUT, MASK], status: "complete" } },
    ]);
    const saved = await externalizeWorkflowMedia(file, HERE);
    const json = JSON.stringify(saved);
    expect(json).not.toContain("data:image");
    expect(hasLink(saved)).toBe(false);
    // CROP, MASK, MATCH, OUT: four distinct contents, four writes; the paste-back link keeps its id.
    expect(posted).toHaveLength(4);
    for (const p of posted) expect(p.body).toMatchObject({ folder: "generations", ifMissing: true, workflowPath: HERE });
    const idOf = (data: string) => posted.find((p) => p.body.imageData === data)!.body.imageId as string;
    expect(idOf(CROP)).toMatch(/^img-h[0-9a-f]{20}$/);
    expect(dataOf(saved, 0)).toMatchObject({ outputImage: null, sourceImage: null, outputImageRef: idOf(CROP), status: "complete" });
    expect(dataOf(saved, 1)).toMatchObject({ autoMaskRef: idOf(MASK), matchedRef: idOf(MATCH), originalRef: idOf(CROP), outputImageRef: idOf(OUT), paint: null });
    expect(dataOf(saved, 2)).toMatchObject({ outputImage: null, outputImageRef: "img-hpaste" });
    expect(dataOf(saved, 3)).toMatchObject({ outputImageRef: idOf(OUT), outputImageRefs: [idOf(OUT), idOf(MASK)], outputImages: [] });

    // The same content saved again gets the same id: no new file name.
    posted = [];
    const again = await externalizeWorkflowMedia(file, HERE);
    expect(dataOf(again, 0).outputImageRef).toBe(dataOf(saved, 0).outputImageRef);
  });

  it("keeps a mask only when everything painting needs is there", async () => {
    const saved = await externalizeWorkflowMedia(
      wf([{ id: "m", type: "maskChanges", data: { autoMask: null, matched: MATCH, original: CROP, outputImage: OUT, status: "complete" } }]),
      HERE
    );
    expect(dataOf(saved)).toMatchObject({ outputImageRef: undefined, autoMaskRef: undefined, status: "idle" });
  });

  it("an empty result drops an older ref", async () => {
    const saved = await externalizeWorkflowMedia(
      wf([{ id: "p", type: "pasteBack", data: { outputImage: null, outputImageRef: "img-old", status: "idle" } }]),
      HERE
    );
    expect(dataOf(saved).outputImageRef).toBeUndefined();
  });

  it("hydrates them as links", async () => {
    const out = await hydrateWorkflowMedia(
      wf([
        { id: "c", type: "cropBox", data: { outputImage: null, outputImageRef: "img-hc" } },
        { id: "m", type: "maskChanges", data: { autoMaskRef: "a", matchedRef: "b", originalRef: "c", outputImageRef: "d", outputImage: null } },
        { id: "s", type: "script", data: { outputImage: null, outputImages: [], outputImageRef: "x", outputImageRefs: ["x", "y"] } },
      ]),
      HERE
    );
    expect(posted).toEqual([]);
    expect(dataOf(out, 0).outputImage).toBe(buildMediaLink(HERE, "img-hc"));
    expect(dataOf(out, 1)).toMatchObject({ autoMask: buildMediaLink(HERE, "a"), matched: buildMediaLink(HERE, "b"), original: buildMediaLink(HERE, "c"), outputImage: buildMediaLink(HERE, "d") });
    expect(dataOf(out, 2)).toMatchObject({ outputImage: buildMediaLink(HERE, "x"), outputImages: [buildMediaLink(HERE, "x"), buildMediaLink(HERE, "y")] });
  });
});

describe("linkSavedMedia (after a save)", () => {
  it("swaps a saved data URL for its link, only while it is the value that was saved", () => {
    const savedData = { outputImage: "data:image/png;base64,QQ==", outputImages: ["data:image/png;base64,QQ==", "data:image/png;base64,Qg=="] };
    const ext = { outputImageRef: "img-ha", outputImageRefs: ["img-ha", "img-hb"] };
    const live = { ...savedData, outputImages: [savedData.outputImages[0], "data:image/png;base64,TkVX"] }; // index 1 changed during save
    const out = linkSavedMedia("script", live, savedData, ext, HERE);
    expect(out.outputImage).toBe(buildMediaLink(HERE, "img-ha"));
    expect(out.outputImages).toEqual([buildMediaLink(HERE, "img-ha"), "data:image/png;base64,TkVX"]);
    const unchanged = { outputImage: "data:image/png;base64,TkVX" };
    expect(linkSavedMedia("pasteBack", unchanged, savedData, ext, HERE)).toBe(unchanged);
    expect(linkSavedMedia("imageInput", { image: "data:x" }, { image: "data:x" }, { imageRef: "img-1" }, HERE)).toEqual({ image: buildMediaLink(HERE, "img-1") });
    // A ref that existed before the save may be stale (not written now): left alone.
    const compare = { imageB: "data:y", imageBRef: "img-old" };
    expect(linkSavedMedia("imageCompare", compare, compare, { imageBRef: "img-old" }, HERE)).toBe(compare);
  });
});
