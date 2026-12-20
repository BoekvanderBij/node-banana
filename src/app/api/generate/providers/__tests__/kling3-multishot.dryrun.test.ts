// fork-only: proves the Kling 3.0 multi-shot request body without a paid call (fetch is mocked).
import { describe, it, expect, vi } from "vitest";
import { submitKieTask } from "../kie";

describe("Kling 3.0 multi-shot request", () => {
  it("sends Kie's documented shape", async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url: String(url), body });
      if (String(url).includes("upload")) {
        return new Response(JSON.stringify({ code: 200, success: true, data: { downloadUrl: "https://example.test/start.png", fileUrl: "https://example.test/start.png" } }), { status: 200 });
      }
      return new Response(JSON.stringify({ code: 200, data: { taskId: "dry-run" } }), { status: 200 });
    }));
    const params = {
      aspect_ratio: "16:9", duration: "6", mode: "pro", sound: false, multi_shots: true,
      multi_prompt: [{ prompt: "shot one", duration: 3 }, { prompt: "shot two", duration: 3 }],
    };
    await submitKieTask("t", "key", {
      model: { id: "kling-3.0/video/image-to-video", provider: "kie" },
      prompt: "",
      parameters: params,
      dynamicInputs: { image_urls: ["data:image/png;base64,iVBORw0KGgo="] },
    } as never);
    const create = calls.find((c) => c.url.includes("createTask"));
    console.log(JSON.stringify(create?.body, null, 2));
    expect(create?.body).toMatchObject({
      model: "kling-3.0/video",
      input: { ...params, image_urls: ["https://example.test/start.png"] },
    });
    expect((create?.body as { input: Record<string, unknown> }).input.prompt).toBeUndefined();
  });
});

// fork-only: the three image-to-video models added 30 Nov 2026
describe("first-frame video models", () => {
  for (const [id, params] of [
    ["kling-4.0/keyframe-to-video", { resolution: "720p", duration: 6 }],
    ["minimax-h3/image-to-video", { resolution: "768P", duration: 6 }],
    ["wan/3-0-video", { resolution: "720P", aspect_ratio: "1:1", duration: 6, audio: false }],
  ] as const) {
    it(`sends ${id} with first_frame_url as one string`, async () => {
      const calls: { url: string; body: unknown }[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
        if (String(url).includes("upload")) return new Response(JSON.stringify({ code: 200, success: true, data: { downloadUrl: "https://example.test/f.png", fileUrl: "https://example.test/f.png" } }), { status: 200 });
        return new Response(JSON.stringify({ code: 200, data: { taskId: "dry" } }), { status: 200 });
      }));
      await submitKieTask("t", "key", { model: { id, provider: "kie" }, prompt: "@first_frame test", parameters: params, dynamicInputs: { first_frame_url: "data:image/png;base64,iVBORw0KGgo=" } } as never);
      const create = calls.find((c) => c.url.includes("createTask"));
      console.log(JSON.stringify(create?.body));
      expect(create?.body).toMatchObject({ model: id, input: { ...params, prompt: "@first_frame test", first_frame_url: "https://example.test/f.png" } });
      expect((create?.body as { input: Record<string, unknown> }).input.image_urls).toBeUndefined();
    });
  }
});

// fork-only (13 Dec 2026): HappyHorse 1.1 takes the first frame as an image_urls array of one
describe("happyhorse-1-1/image-to-video", () => {
  it("sends image_urls as an array with resolution and an integer duration", async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
      if (String(url).includes("upload")) return new Response(JSON.stringify({ code: 200, success: true, data: { downloadUrl: "https://example.test/f.png", fileUrl: "https://example.test/f.png" } }), { status: 200 });
      return new Response(JSON.stringify({ code: 200, data: { taskId: "dry" } }), { status: 200 });
    }));
    await submitKieTask("t", "key", { model: { id: "happyhorse-1-1/image-to-video", provider: "kie" }, prompt: "test", parameters: { resolution: "1080p", duration: 4 }, dynamicInputs: { image_urls: ["data:image/png;base64,iVBORw0KGgo="] } } as never);
    const create = calls.find((c) => c.url.includes("createTask"));
    console.log(JSON.stringify(create?.body));
    expect(create?.body).toMatchObject({ model: "happyhorse-1-1/image-to-video", input: { prompt: "test", resolution: "1080p", duration: 4, image_urls: ["https://example.test/f.png"] } });
  });
});
