import { describe, it, expect } from "vitest";
import { routeImageConnection, orderSlots, sortBySlot, migrateImageSlots, slotIndex, IMAGE_APPEND } from "../imageSlots";

const nodes = [
  { id: "gen", type: "nanoBanana" },
  { id: "mask", type: "maskChanges" },
  { id: "r", type: "router" },
  { id: "crop", type: "cropBox" },
  { id: "vid", type: "generateVideo" },
  { id: "cmp", type: "imageCompare" },
];
const c = (source: string, target: string, targetHandle = "image") => ({ source, target, sourceHandle: "image", targetHandle });
const e = (id: string, source: string, target: string, targetHandle: string, data: Record<string, unknown> = {}) => ({
  id, source, target, sourceHandle: "image", targetHandle, data,
});

describe("numbered image inputs", () => {
  it("first image is image 1, next ones go below", () => {
    expect(routeImageConnection(c("a", "gen"), nodes, []).connection?.targetHandle).toBe("image");
    expect(routeImageConnection(c("b", "gen", "image-s2"), nodes, [e("1", "a", "gen", "image")]).connection?.targetHandle).toBe("image-s2");
  });
  it("dropped on a filled input replaces that wire in place, keeping its number", () => {
    const edges = [e("1", "a", "gen", "image"), e("2", "b", "gen", "image-s2"), e("3", "d", "gen", "image-s3")];
    const r = routeImageConnection(c("c", "gen", "image-s2"), nodes, edges);
    expect(r.connection?.targetHandle).toBe("image-s2");
    expect(r.remove).toEqual(["2"]);
    const after = [edges[0], { ...edges[2] }, e("n", "c", "gen", "image-s2")];
    expect(orderSlots("nanoBanana", "gen", after).slots.map((s) => [s.handle, s.number, s.edges[0].source])).toEqual([
      ["image", 1, "a"], ["image-s2", 2, "c"], ["image-s3", 3, "d"],
    ]);
  });
  it("dropped on image 1 while it is taken replaces image 1", () => {
    const r = routeImageConnection(c("c", "gen", "image"), nodes, [e("1", "a", "gen", "image"), e("2", "b", "gen", "image-s2")]);
    expect(r.connection?.targetHandle).toBe("image");
    expect(r.remove).toEqual(["1"]);
  });
  it("dropped on the empty input appends below the last", () => {
    const edges = [e("1", "a", "gen", "image"), e("2", "b", "gen", "image-s2")];
    const { empty } = orderSlots("nanoBanana", "gen", edges);
    expect(empty).toBe("image-s3");
    const r = routeImageConnection(c("c", "gen", empty!), nodes, edges);
    expect(r).toEqual({ connection: c("c", "gen", "image-s3"), remove: [] });
  });
  it("IMAGE_APPEND (node body, tools) appends below the last", () => {
    const r = routeImageConnection(c("c", "gen", IMAGE_APPEND), nodes, [e("1", "a", "gen", "image"), e("3", "b", "gen", "image-s3")]);
    expect(r).toEqual({ connection: c("c", "gen", "image-s4"), remove: [] });
    expect(routeImageConnection(c("a", "gen", IMAGE_APPEND), nodes, []).connection?.targetHandle).toBe("image");
  });
  it("the same image may go into two inputs", () => {
    const edges = [e("1", "a", "gen", "image")];
    expect(routeImageConnection(c("a", "gen", "image-s2"), nodes, edges)).toEqual({ connection: c("a", "gen", "image-s2"), remove: [] });
    expect(routeImageConnection(c("a", "gen", IMAGE_APPEND), nodes, edges).connection?.targetHandle).toBe("image-s2");
    // and onto another filled input, replacing what was there
    const r = routeImageConnection(c("a", "gen", "image-s2"), nodes, [...edges, e("2", "b", "gen", "image-s2")]);
    expect(r).toEqual({ connection: c("a", "gen", "image-s2"), remove: ["2"] });
  });
  it("the prompt wire is not touched", () => {
    const r = routeImageConnection({ source: "p", target: "gen", sourceHandle: "text", targetHandle: "text" }, nodes, [e("1", "a", "gen", "image")]);
    expect(r.connection?.targetHandle).toBe("text");
  });
  it("the same image dropped on the input it already fills does nothing", () => {
    expect(routeImageConnection(c("a", "gen"), nodes, [e("1", "a", "gen", "image")]).connection).toBeNull();
    expect(routeImageConnection(c("a", "gen", "image-s2"), nodes, [e("1", "b", "gen", "image"), e("2", "a", "gen", "image-s2")])).toEqual({
      connection: null, remove: [],
    });
  });
  it("numbers are ranks: removing image 2 moves image 3 up", () => {
    const { slots, empty } = orderSlots("nanoBanana", "gen", [e("1", "a", "gen", "image"), e("3", "c", "gen", "image-s3")]);
    expect(slots.map((s) => [s.handle, s.number])).toEqual([["image", 1], ["image-s3", 2]]);
    expect(empty).toBe("image-s4");
  });
  it("mask to changes holds two: a drop replaces where it lands, an append when full replaces the edit", () => {
    const full = [e("1", "a", "mask", "image"), e("2", "b", "mask", "image-s2")];
    expect(orderSlots("maskChanges", "mask", full).empty).toBeNull();
    expect(routeImageConnection(c("x", "mask", "image"), nodes, full)).toEqual({ connection: c("x", "mask", "image"), remove: ["1"] });
    expect(routeImageConnection(c("x", "mask", "image-s2"), nodes, full)).toEqual({ connection: c("x", "mask", "image-s2"), remove: ["2"] });
    expect(routeImageConnection(c("x", "mask", IMAGE_APPEND), nodes, full)).toEqual({ connection: c("x", "mask", "image-s2"), remove: ["2"] });
    expect(routeImageConnection(c("x", "mask", IMAGE_APPEND), nodes, [full[0]]).connection?.targetHandle).toBe("image-s2");
  });
  it("loop wires are ignored", () => {
    const loop = e("L", "gen", "gen", "image", { isLoop: true });
    expect(routeImageConnection(c("b", "gen"), nodes, [loop])).toEqual({ connection: c("b", "gen"), remove: [] });
    expect(routeImageConnection(c("b", "gen", IMAGE_APPEND), nodes, [loop]).connection?.targetHandle).toBe("image");
  });
  it("images arrive in slot order", () => {
    const sorted = sortBySlot([e("3", "c", "gen", "image-s3"), e("t", "p", "gen", "text"), e("1", "a", "gen", "image")]);
    expect(sorted.map((x) => x.id)).toEqual(["1", "3", "t"]);
  });
});

describe("one image per input", () => {
  it("a router holds one image: a second replaces it", () => {
    const r = routeImageConnection(c("b", "r", "generic-input"), nodes, [e("1", "a", "r", "image")]);
    expect(r.connection?.targetHandle).toBe("image");
    expect(r.remove).toEqual(["1"]);
  });
  it("a single-image node replaces too", () => {
    expect(routeImageConnection(c("b", "crop"), nodes, [e("1", "a", "crop", "image")]).remove).toEqual(["1"]);
  });
  it("schema nodes are left alone", () => {
    const r = routeImageConnection(c("b", "vid"), nodes, [e("1", "a", "vid", "image")]);
    expect(r).toEqual({ connection: c("b", "vid"), remove: [] });
  });
  it("compare takes the letter it is dropped on", () => {
    expect(routeImageConnection(c("b", "cmp", "image-3"), nodes, [e("1", "a", "cmp", "image")]).connection?.targetHandle).toBe("image-3");
  });
});

describe("old projects", () => {
  it("wires sharing one input are spread over 1, 2, 3 in saved order", () => {
    const out = migrateImageSlots(nodes, [e("1", "a", "gen", "image"), e("t", "p", "gen", "text"), e("2", "b", "gen", "image"), e("3", "c", "gen", "image")]);
    expect(out.map((x) => x.targetHandle)).toEqual(["image", "text", "image-s2", "image-s3"]);
    expect(slotIndex(out[3].targetHandle)).toBe(3);
  });
  it("leaves other nodes alone", () => {
    const edges = [e("1", "a", "r", "image"), e("2", "b", "r", "image")];
    expect(migrateImageSlots(nodes, edges)).toBe(edges);
  });
});
