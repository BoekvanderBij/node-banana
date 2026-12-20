// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import sharp from "sharp";
import { GET } from "../route";
import { previewCachePath } from "@/lib/server/mediaPreview";
import { findMediaFile } from "@/lib/server/mediaFiles";

let dir: string;

function req(params: Record<string, string>, headers: Record<string, string> = {}) {
  const q = new URLSearchParams(params).toString();
  return new NextRequest(`http://localhost:3000/api/media?${q}`, { headers });
}

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "nb-media-route-"));
  await fs.mkdir(path.join(dir, "inputs"));
  await fs.mkdir(path.join(dir, "generations"));
  await fs.mkdir(path.join(dir, ".images"));
  const png = await sharp({ create: { width: 1200, height: 600, channels: 3, background: "#c00" } }).png().toBuffer();
  await fs.writeFile(path.join(dir, "inputs", "img-a.png"), png);
  const jpg = await sharp({ create: { width: 40, height: 80, channels: 3, background: "#0c0" } }).jpeg().toBuffer();
  await fs.writeFile(path.join(dir, "generations", "img-b.jpg"), jpg);
  await fs.writeFile(path.join(dir, ".images", "img-old.png"), png);
  await fs.writeFile(path.join(dir, "generations", "vid-c.mp4"), Buffer.from("not really a video"));
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("GET /api/media", () => {
  it("streams a stored image with type, length and validators", async () => {
    const res = await GET(req({ workflowPath: dir, id: "img-a" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    const body = Buffer.from(await res.arrayBuffer());
    const onDisk = await fs.readFile(path.join(dir, "inputs", "img-a.png"));
    expect(res.headers.get("content-length")).toBe(String(onDisk.length));
    expect(body.equals(onDisk)).toBe(true);
    expect(res.headers.get("cache-control")).toContain("private");
    expect(res.headers.get("etag")).toBeTruthy();
    expect(res.headers.get("last-modified")).toBeTruthy();
  });

  it("finds generations/, legacy .images/ and other extensions", async () => {
    const b = await GET(req({ workflowPath: dir, id: "img-b" }));
    expect(b.status).toBe(200);
    expect(b.headers.get("content-type")).toBe("image/jpeg");
    const old = await GET(req({ workflowPath: dir, id: "img-old" }));
    expect(old.status).toBe(200);
    const vid = await GET(req({ workflowPath: dir, id: "vid-c" }));
    expect(vid.status).toBe(200);
    expect(vid.headers.get("content-type")).toBe("video/mp4");
  });

  it("answers 304 when the ETag matches", async () => {
    const first = await GET(req({ workflowPath: dir, id: "img-a" }));
    await first.arrayBuffer();
    const again = await GET(req({ workflowPath: dir, id: "img-a" }, { "if-none-match": first.headers.get("etag")! }));
    expect(again.status).toBe(304);
  });

  it("makes a cached JPEG preview with the long side w", async () => {
    const res = await GET(req({ workflowPath: dir, id: "img-a", w: "300" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(300);
    expect(meta.height).toBe(150);
    const found = await findMediaFile(dir, "img-a");
    if (!found.ok) throw new Error("not found");
    await expect(fs.access(`${previewCachePath(found.media, 300)}.jpg`)).resolves.toBeUndefined();
  });

  it("keeps transparency in a preview (WebP)", async () => {
    const rgba = await sharp({ create: { width: 600, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    await fs.writeFile(path.join(dir, "generations", "img-alpha.png"), rgba);
    const res = await GET(req({ workflowPath: dir, id: "img-alpha", w: "512" }));
    expect(res.headers.get("content-type")).toBe("image/webp");
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta.hasAlpha).toBe(true);
    expect(meta.width).toBe(512);
  });

  it("never enlarges a small image for a preview", async () => {
    const res = await GET(req({ workflowPath: dir, id: "img-b", w: "400" }));
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta.width).toBe(40);
    expect(meta.height).toBe(80);
  });

  it("404s cleanly for a missing id", async () => {
    const res = await GET(req({ workflowPath: dir, id: "img-nope" }));
    expect(res.status).toBe(404);
    expect((await res.json()).success).toBe(false);
  });

  it("refuses traversal in the id and in the folder", async () => {
    expect((await GET(req({ workflowPath: dir, id: "../inputs/img-a" }))).status).toBe(400);
    expect((await GET(req({ workflowPath: dir, id: "..%2Fimg-a" }))).status).toBe(400);
    expect((await GET(req({ workflowPath: `${dir}/inputs/..`, id: "img-a" }))).status).toBe(400);
    expect((await GET(req({ workflowPath: "relative/dir", id: "img-a" }))).status).toBe(400);
    expect((await GET(req({ workflowPath: "/etc", id: "passwd" }))).status).toBe(400);
    expect((await GET(req({ id: "img-a" }))).status).toBe(400);
  });
});
