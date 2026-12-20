// @vitest-environment node
/**
 * PhotoCraft live link (fork-only): Node Banana's calls to the PhotoCraft add-on's /api/link
 * routes. Runs only with NB_PCL_ADDON_HOME set to the app-data folder of an add-on server
 * started for the test (docs/testing/photocraft-live-link.md, step 2): that server must have no
 * PhotoCraft window behind it, so every window answer is "not connected".
 */
import { describe, it, expect, beforeAll } from "vitest";

const HOME = process.env.NB_PCL_ADDON_HOME;
const d = HOME ? describe : describe.skip;

d("PhotoCraft add-on link routes (no window behind them)", () => {
  let w: typeof import("../window");
  beforeAll(async () => {
    process.env.NBPC_HOME = HOME;
    w = await import("../window");
  });

  it("reports the window state as unknown, with the add-on's reason", async () => {
    const s = await w.windowState("/tmp/nb-pcl-test.pcraft");
    expect(s.known).toBe(false);
    if (!s.known) expect(s.reason).toMatch(/connected|not drawing|PhotoCraft/);
  });

  it("reports a failed reload and open instead of throwing", async () => {
    expect((await w.windowReload("/tmp/nb-pcl-test.pcraft")).reloaded).toBe(false);
    expect((await w.windowOpen("/tmp/nb-pcl-test.pcraft")).opened).toBe(false);
  });

  it("treats a missing add-on as unknown", async () => {
    process.env.NBPC_HOME = "/tmp/nb-pcl-no-addon-here";
    const s = await w.windowState("/tmp/nb-pcl-test.pcraft");
    process.env.NBPC_HOME = HOME;
    expect(s.known).toBe(false);
    if (!s.known) expect(s.reason).toMatch(/not running/);
  });
});
