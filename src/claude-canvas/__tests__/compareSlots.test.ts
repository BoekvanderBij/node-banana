import { describe, it, expect } from "vitest";
import { resolveCompareSlot, compareSlotEdges, firstFreeCompareSlot } from "../compareSlots";

const c = (source: string, targetHandle = "image") => ({ source, target: "cmp", sourceHandle: "image", targetHandle });
const e = (id: string, source: string, targetHandle: string, createdAt = 0) => ({
  id, source, target: "cmp", sourceHandle: "image", targetHandle, data: { createdAt },
});

describe("compare A B C D", () => {
  it("a wire goes into the letter it is dropped on", () => {
    expect(resolveCompareSlot(c("n1", "image-2"), []).connection?.targetHandle).toBe("image-2");
    expect(resolveCompareSlot(c("n1", "image-3"), []).connection?.targetHandle).toBe("image-3");
  });
  it("dropping on a full letter replaces it", () => {
    const r = resolveCompareSlot(c("n2", "image-1"), [e("b", "n1", "image-1"), e("a", "n0", "image")]);
    expect(r.connection?.targetHandle).toBe("image-1");
    expect(r.remove).toEqual(["b"]);
  });
  it("the same output may fill two letters", () => {
    expect(resolveCompareSlot(c("n1", "image-1"), [e("a", "n1", "image")])).toEqual({ connection: c("n1", "image-1"), remove: [] });
  });
  it("loop wires are ignored", () => {
    expect(resolveCompareSlot(c("n2", "image"), [{ ...e("L", "n1", "image"), data: { isLoop: true } }]).remove).toEqual([]);
  });
  it("the same output on the same letter does nothing", () => {
    expect(resolveCompareSlot(c("n1", "image"), [e("a", "n1", "image")]).connection).toBeNull();
  });
  it("shows letters in order, empty ones skipped", () => {
    const s = compareSlotEdges("cmp", [e("c", "n3", "image-2"), e("a", "n1", "image")]);
    expect(s.map((x) => x?.id ?? null)).toEqual(["a", null, "c", null]);
  });
  it("older projects with two wires on one letter show the newest", () => {
    const s = compareSlotEdges("cmp", [e("a1", "n1", "image", 1), e("a2", "n2", "image", 5)]);
    expect(s[0]?.id).toBe("a2");
  });
  it("tools without a letter get the first empty one", () => {
    expect(firstFreeCompareSlot("cmp", [e("a", "n1", "image"), e("c", "n3", "image-2")])).toBe("image-1");
  });
});
