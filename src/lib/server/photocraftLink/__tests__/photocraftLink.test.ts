// @vitest-environment node
/**
 * PhotoCraft live link (fork-only): the bridge against a real headless PhotoCraft
 * (photocraft-cli), on throwaway projects in the system temp folder. No window, no network.
 * Skipped when photocraft-cli is not installed.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { promises as fs, existsSync } from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import { syncLink, type SyncDeps } from "../sync";
import { linkPaths, readDocInfo, readPreview, INPUT_LAYER_NAME } from "../link";
import { withSession, PHOTOCRAFT_CLI } from "../headless";
import { readZipEntry } from "../zipEntry";

const HAVE_CLI = existsSync(PHOTOCRAFT_CLI);
const d = HAVE_CLI ? describe : describe.skip;

/** A flat colour image with a white square, as PNG bytes. */
async function image(w: number, h: number, rgb: [number, number, number]): Promise<Buffer> {
  const square = await sharp({ create: { width: Math.round(w / 4), height: Math.round(h / 4), channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } })
    .composite([{ input: square, left: Math.round(w / 4), top: Math.round(h / 4) }])
    .png()
    .toBuffer();
}

async function pixel(file: string, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
}

/** Stand-in for the user's work in PhotoCraft: a yellow square on a new layer, and a mask on the
 * input layer that hides the right-hand eighth. Saved to the file, as Cmd+S in the window would. */
async function userEdits(project: string, nodeId: string): Promise<{ editLayer: number }> {
  const paths = await linkPaths(project, nodeId);
  return withSession(paths.root, async (s) => {
    await s.call("doc.open", { path: paths.doc });
    const info = await s.call<{ width: number; height: number; layers: Array<{ id: number; name: string }> }>("doc.inspect");
    const input = info.layers.find((l) => l.name === INPUT_LAYER_NAME)!.id;
    await s.exec("select.rect", { x: 0, y: 0, width: Math.round(info.width * 7 / 8), height: info.height, antiAlias: false });
    await s.exec("layer.layerMask.revealSelection", { layer: input });
    const layer = await s.exec<{ layer?: number }>("layer.new.layer", { name: "Edit 1" });
    const after = await s.call<{ activeLayer: number }>("doc.inspect");
    await s.exec("select.rect", { x: Math.round(info.width * 5 / 8), y: Math.round(info.height * 5 / 8), width: Math.round(info.width / 8), height: Math.round(info.height / 8), antiAlias: false });
    await s.exec("edit.fill", { contents: "color", color: "#ffd400" });
    await s.exec("select.deselect").catch(() => {});
    await s.call("doc.save", {});
    return { editLayer: layer.layer ?? after.activeLayer };
  });
}

const closedWindow: SyncDeps = {
  windowState: async () => ({ known: true, open: false, dirty: false }),
  windowReload: async () => ({ reloaded: false, reason: "not open" }),
};

d("PhotoCraft live link (headless)", () => {
  let tmp: string;
  let project: string;
  const node = "photocraftLink-test1";

  beforeAll(async () => {
    tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nb-pcl-")));
    project = path.join(tmp, "project");
    await fs.mkdir(project, { recursive: true });
  });
  afterAll(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("creates the document from the first input and renders it unchanged", async () => {
    const r = await syncLink({ projectDir: project, nodeId: node, input: await image(800, 600, [200, 40, 40]) }, closedWindow);
    expect(r.status).toBe("ready");
    expect(r.appliedInputHash).toBe(r.wantInputHash);
    expect(r.output).toMatchObject({ width: 800, height: 600 });
    const out = path.join(project, "generations", `${r.output!.id}.png`);
    expect(await pixel(out, 50, 500)).toEqual([200, 40, 40]);
    expect(await pixel(out, 300, 200)).toEqual([255, 255, 255]);
    const info = await readDocInfo(path.join(project, r.doc));
    expect(info.inputLayer?.id).toBe(r.layerId);
    expect(await readPreview(path.join(project, r.doc))).not.toBeNull();
  }, 60_000);

  it("replaces the input and keeps the user's layers, mask and layer ids", async () => {
    const { editLayer } = await userEdits(project, node);
    const before = await syncLink({ projectDir: project, nodeId: node }, closedWindow);
    const outBefore = path.join(project, "generations", `${before.output!.id}.png`);
    expect(await pixel(outBefore, 550, 400)).toEqual([255, 212, 0]); // the edit shows after the user's save
    const r = await syncLink({ projectDir: project, nodeId: node, input: await image(800, 600, [40, 40, 200]) }, closedWindow);
    expect(r.status).toBe("ready");
    expect(r.layerId).toBe(before.layerId);
    expect(r.appliedInputHash).toBe(r.wantInputHash);
    const out = path.join(project, "generations", `${r.output!.id}.png`);
    expect(await pixel(out, 50, 500)).toEqual([40, 40, 200]); // new input
    expect(await pixel(out, 550, 400)).toEqual([255, 212, 0]); // edit kept
    expect((await pixel(out, 780, 300)).slice(0, 3)).not.toEqual([40, 40, 200]); // mask kept
    const paths = await linkPaths(project, node);
    const layers = await withSession(paths.root, async (s) => {
      await s.call("doc.open", { path: paths.doc });
      return (await s.call<{ layers: Array<{ id: number; name: string; hasMask: boolean }> }>("doc.inspect")).layers;
    });
    expect(layers.map((l) => l.id)).toContain(editLayer);
    expect(layers.find((l) => l.id === r.layerId)?.hasMask).toBe(true);
    expect(layers[layers.length - 1].id).toBe(r.layerId); // still the bottom layer
  }, 90_000);

  it("grows the document for a bigger input of the same shape; edits and mask follow", async () => {
    const r = await syncLink({ projectDir: project, nodeId: node, input: await image(1600, 1200, [40, 160, 40]) }, closedWindow);
    expect(r.status).toBe("ready");
    expect(r.resized).toEqual({ from: [800, 600], to: [1600, 1200] });
    expect(r.output).toMatchObject({ width: 1600, height: 1200 });
    const out = path.join(project, "generations", `${r.output!.id}.png`);
    expect(await pixel(out, 100, 1000)).toEqual([40, 160, 40]);
    expect(await pixel(out, 1150, 850)).toEqual([255, 212, 0]); // edit at twice the place
    expect(await pixel(out, 1380, 600)).toEqual([40, 160, 40]); // left of the mask edge (1400)
    expect(await pixel(out, 1420, 600)).not.toEqual([40, 160, 40]); // right of it: hidden
  }, 90_000);

  it("takes a second input at the new size without another resize", async () => {
    const r = await syncLink({ projectDir: project, nodeId: node, input: await image(1600, 1200, [90, 90, 90]) }, closedWindow);
    expect(r.status).toBe("ready");
    const out = path.join(project, "generations", `${r.output!.id}.png`);
    expect(await pixel(out, 100, 1000)).toEqual([90, 90, 90]);
    expect(await pixel(out, 1300, 1100)).toEqual([90, 90, 90]);
  }, 90_000);

  it("refuses an input of another shape and leaves the document alone", async () => {
    const paths = await linkPaths(project, node);
    const before = await readDocInfo(paths.doc);
    const r = await syncLink({ projectDir: project, nodeId: node, input: await image(1000, 500, [160, 160, 40]) }, closedWindow);
    expect(r.status).toBe("shape");
    expect(r.message).toMatch(/different shape/);
    expect((await readDocInfo(paths.doc)).stamp).toBe(before.stamp);
  }, 60_000);

  it("waits while the window has unsaved edits, then applies and reloads once they are saved", async () => {
    const wanted = await image(1600, 1200, [10, 120, 160]);
    const paths = await linkPaths(project, node);
    const before = await readDocInfo(paths.doc);
    let reloads = 0;
    const dirty: SyncDeps = { windowState: async () => ({ known: true, open: true, dirty: true }), windowReload: async () => { reloads++; return { reloaded: true }; } };
    const w = await syncLink({ projectDir: project, nodeId: node, input: wanted }, dirty);
    expect(w.status).toBe("waiting");
    expect((await readDocInfo(paths.doc)).stamp).toBe(before.stamp);
    expect(reloads).toBe(0);
    const clean: SyncDeps = { ...dirty, windowState: async () => ({ known: true, open: true, dirty: false }) };
    const r = await syncLink({ projectDir: project, nodeId: node, wantInputHash: w.wantInputHash }, clean);
    expect(r.status).toBe("ready");
    expect(r.appliedInputHash).toBe(w.wantInputHash);
    expect(reloads).toBe(1);
  }, 90_000);

  it("re-applies the wanted input when a save from the window brought back an older one", async () => {
    const paths = await linkPaths(project, node);
    const now = await readDocInfo(paths.doc);
    const older = await syncLink({ projectDir: project, nodeId: "photocraftLink-other", input: await image(1600, 1200, [1, 2, 3]) }, closedWindow);
    // Simulate: the user's window still had the document with another input and saved it over the file.
    await fs.copyFile(path.join(project, older.doc), paths.doc);
    const r = await syncLink({ projectDir: project, nodeId: node, wantInputHash: now.inputLayer!.hash }, closedWindow);
    expect(r.status).toBe("ready");
    expect(r.appliedInputHash).toBe(now.inputLayer!.hash);
  }, 90_000);

  it("gives a copied node its own copy of the document", async () => {
    const src = (await linkPaths(project, node)).doc;
    const r = await syncLink({ projectDir: project, nodeId: "photocraftLink-copy", sourceDoc: path.relative(project, src) }, closedWindow);
    expect(r.status).toBe("ready");
    expect(r.doc).not.toBe(path.relative(project, src));
    expect(r.message).toMatch(/Copied/);
    expect((await readDocInfo(path.join(project, r.doc))).inputLayer?.hash).toBe((await readDocInfo(src)).inputLayer?.hash);
  }, 60_000);

  it("reports a deleted input layer instead of guessing", async () => {
    const id = "photocraftLink-nolayer";
    const first = await syncLink({ projectDir: project, nodeId: id, input: await image(400, 300, [5, 5, 5]) }, closedWindow);
    const paths = await linkPaths(project, id);
    await withSession(paths.root, async (s) => {
      await s.call("doc.open", { path: paths.doc });
      await s.exec("layer.new.layer", { name: "Something" });
      await s.exec("layer.select", { layer: first.layerId, mode: "replace" });
      await s.exec("layer.lockLayers", { all: false, position: false, pixels: false });
      await s.exec("layer.delete", { layer: first.layerId });
      await s.call("doc.save", {});
    });
    const r = await syncLink({ projectDir: project, nodeId: id, input: await image(400, 300, [9, 9, 9]) }, closedWindow);
    expect(r.status).toBe("missingLayer");
  }, 60_000);

  it("reads single entries from a .pcraft without unzipping it", async () => {
    const doc = (await linkPaths(project, node)).doc;
    const m = JSON.parse((await readZipEntry(doc, "manifest.json"))!.toString());
    expect(m.document.size).toEqual({ width: 1600, height: 1200 });
    expect(await readZipEntry(doc, "no/such/entry")).toBeNull();
  });
});
