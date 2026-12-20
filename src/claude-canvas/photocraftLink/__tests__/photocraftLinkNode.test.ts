/**
 * PhotoCraft live link node (fork-only): the node's own logic, without a server.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  ownDocPath, dataFromAnswer, answerChanges, blocksRun, syncPhotoCraftLink, PHOTOCRAFT_LINK_DEFAULTS, type SyncAnswer,
} from "../photocraftLinkNode";

const answer: SyncAnswer = {
  success: true,
  status: "ready",
  message: null,
  doc: "photocraft/photocraftLink-1.pcraft",
  wantInputHash: "aaaaaaaaaaaaaaaa",
  appliedInputHash: "aaaaaaaaaaaaaaaa",
  layerId: 6,
  stamp: "1-2",
  output: { id: "pcl-photocraftLink-1-abc", width: 800, height: 600 },
  outputImage: "/api/media?workflowPath=%2Fp&id=pcl-photocraftLink-1-abc",
  window: { known: false, reason: "not asked" },
};

afterEach(() => vi.restoreAllMocks());

describe("PhotoCraft link node", () => {
  it("names the document after the node id, safely", () => {
    expect(ownDocPath("photocraftLink-3")).toBe("photocraft/photocraftLink-3.pcraft");
    expect(ownDocPath("a/b c")).toBe("photocraft/a_b_c.pcraft");
  });

  it("turns an answer into node data, keeping the input link only when one was sent", () => {
    const p = dataFromAnswer(answer, "/api/media?id=in");
    expect(p).toMatchObject({ docPath: answer.doc, layerId: 6, inputHash: answer.wantInputHash, outputImage: answer.outputImage, outputSize: { width: 800, height: 600 }, inputSource: "/api/media?id=in" });
    expect(dataFromAnswer(answer)).not.toHaveProperty("inputSource");
  });

  it("writes nothing on a poll that changed nothing", () => {
    const d = { ...PHOTOCRAFT_LINK_DEFAULTS, ...dataFromAnswer(answer) };
    expect(answerChanges(d, answer)).toBe(false);
    expect(answerChanges(d, { ...answer, stamp: "3-4" })).toBe(true);
    expect(answerChanges(d, { ...answer, status: "waiting" })).toBe(true);
    expect(answerChanges(d, { ...answer, window: { known: true, open: true, dirty: true } })).toBe(true);
  });

  it("stops a run on a shape change, a missing layer or no document", () => {
    expect(blocksRun("shape")).toBe(true);
    expect(blocksRun("missingLayer")).toBe(true);
    expect(blocksRun("empty")).toBe(true);
    expect(blocksRun("waiting")).toBe(false);
    expect(blocksRun("ready")).toBe(false);
  });

  it("sends the input on a run, only the hash on a poll, and the original's document for a copied node", async () => {
    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(answer), { status: 200 });
    }));
    const own = { ...PHOTOCRAFT_LINK_DEFAULTS, ...dataFromAnswer(answer) };
    await syncPhotoCraftLink({ workflowPath: "/p", nodeId: "photocraftLink-1", data: own, input: "/api/media?id=in" });
    await syncPhotoCraftLink({ workflowPath: "/p", nodeId: "photocraftLink-1", data: own });
    await syncPhotoCraftLink({ workflowPath: "/p", nodeId: "photocraftLink-9", data: own });
    expect(calls[0]).toMatchObject({ input: "/api/media?id=in", layerId: 6 });
    expect(calls[0].wantInputHash).toBeUndefined();
    expect(calls[1]).toMatchObject({ wantInputHash: answer.wantInputHash });
    expect(calls[1].input).toBeUndefined();
    expect(calls[2]).toMatchObject({ sourceDoc: answer.doc });
    expect(calls[2].layerId).toBeUndefined();
  });

  it("throws the server's message on a failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: false, error: "Save the project first" }), { status: 400 })));
    await expect(syncPhotoCraftLink({ workflowPath: "/p", nodeId: "n", data: PHOTOCRAFT_LINK_DEFAULTS })).rejects.toThrow("Save the project first");
  });
});
