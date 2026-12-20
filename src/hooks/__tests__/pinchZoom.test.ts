import { describe, it, expect } from "vitest";
import { pinchZoomViewport } from "../useWheelPanZoom";

describe("pinchZoomViewport", () => {
  it("matches React Flow's pinch curve on macOS", () => {
    // deltaY -5 px → 2^(5*0.002*10) = 2^0.1
    const v = pinchZoomViewport({ x: 0, y: 0, zoom: 1 }, -5, 0, 0, 0, 0.1, 16, true);
    expect(v.zoom).toBeCloseTo(Math.pow(2, 0.1), 6);
  });

  it("is proportional to the gesture: a small pinch event zooms a little, not a fixed 20% step", () => {
    const v = pinchZoomViewport({ x: 0, y: 0, zoom: 1 }, -1, 0, 0, 0, 0.1, 16, true);
    expect(v.zoom).toBeLessThan(1.02);
    expect(v.zoom).toBeGreaterThan(1);
  });

  it("keeps the point under the cursor fixed", () => {
    const before = { x: 100, y: 50, zoom: 2 };
    const px = 400, py = 300;
    const flowX = (px - before.x) / before.zoom, flowY = (py - before.y) / before.zoom;
    const v = pinchZoomViewport(before, -20, 0, px, py, 0.1, 16, true);
    expect((px - v.x) / v.zoom).toBeCloseTo(flowX, 6);
    expect((py - v.y) / v.zoom).toBeCloseTo(flowY, 6);
  });

  it("clamps to the zoom limits", () => {
    expect(pinchZoomViewport({ x: 0, y: 0, zoom: 15 }, -500, 0, 0, 0, 0.1, 16, true).zoom).toBe(16);
    expect(pinchZoomViewport({ x: 0, y: 0, zoom: 0.2 }, 500, 0, 0, 0, 0.1, 16, true).zoom).toBe(0.1);
  });
});
