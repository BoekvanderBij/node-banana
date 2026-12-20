// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { resolveMediaLinks, readMediaLink, MediaLinkError } from "../resolveMediaLinks";
import { buildMediaLink, isMediaLink, parseMediaLink, sameFolder } from "@/utils/mediaLink";

let dir: string;
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const JPG = Buffer.from("ffd8ffe000104a464946", "hex");

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "nb-resolve-"));
  await fs.mkdir(path.join(dir, "inputs"));
  await fs.mkdir(path.join(dir, "generations"));
  await fs.writeFile(path.join(dir, "inputs", "img-a.png"), PNG);
  await fs.writeFile(path.join(dir, "generations", "img-b.jpg"), JPG);
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("media link helpers", () => {
  it("recognises relative and localhost links only", () => {
    expect(isMediaLink("/api/media?workflowPath=%2Fx&id=a")).toBe(true);
    expect(isMediaLink("http://localhost:3000/api/media?workflowPath=%2Fx&id=a")).toBe(true);
    expect(isMediaLink("http://127.0.0.1:3001/api/media?id=a")).toBe(true);
    expect(isMediaLink("https://example.com/api/media?id=a")).toBe(false);
    expect(isMediaLink("data:image/png;base64,AAAA")).toBe(false);
    expect(isMediaLink(42)).toBe(false);
  });

  it("round-trips path, id and width", () => {
    const link = buildMediaLink("C:\\Users\\x y\\proj", "img-1", 512);
    expect(parseMediaLink(link)).toEqual({ workflowPath: "C:\\Users\\x y\\proj", id: "img-1", width: 512 });
    expect(parseMediaLink(`http://localhost:3000${buildMediaLink("/a/b", "i")}`)).toEqual({ workflowPath: "/a/b", id: "i", width: null });
    expect(sameFolder("/a/b/", "/a/b")).toBe(true);
    expect(sameFolder("/a/b", "/a/c")).toBe(false);
  });
});

describe("resolveMediaLinks", () => {
  it("replaces every link in a nested body with the full file as a data URL", async () => {
    const a = buildMediaLink(dir, "img-a");
    const b = `http://localhost:3000${buildMediaLink(dir, "img-b", 256)}`;
    const body = {
      prompt: "keep me",
      images: [a, "data:image/png;base64,QUJD", b],
      nested: { deep: [{ image: a }], n: 3, nil: null },
      url: "https://example.com/x.png",
    };
    const out = await resolveMediaLinks(body);
    const pngUrl = `data:image/png;base64,${PNG.toString("base64")}`;
    const jpgUrl = `data:image/jpeg;base64,${JPG.toString("base64")}`;
    expect(out.images).toEqual([pngUrl, "data:image/png;base64,QUJD", jpgUrl]); // w ignored: full file
    expect(out.nested.deep[0].image).toBe(pngUrl);
    expect(out.nested.n).toBe(3);
    expect(out.nested.nil).toBeNull();
    expect(out.prompt).toBe("keep me");
    expect(out.url).toBe("https://example.com/x.png");
    expect(body.images[0]).toBe(a); // input untouched
  });

  it("returns the same value when there are no links", async () => {
    const body = { images: ["data:image/png;base64,QUJD"], prompt: "x" };
    expect(await resolveMediaLinks(body)).toBe(body);
    expect(await resolveMediaLinks(null)).toBeNull();
  });

  it("throws a MediaLinkError for a missing file or a bad path", async () => {
    await expect(resolveMediaLinks({ i: buildMediaLink(dir, "img-missing") })).rejects.toMatchObject({ status: 404 });
    await expect(readMediaLink(buildMediaLink(dir, "../inputs/img-a"))).rejects.toBeInstanceOf(MediaLinkError);
    await expect(readMediaLink(buildMediaLink("relative", "img-a"))).rejects.toMatchObject({ status: 400 });
  });
});
