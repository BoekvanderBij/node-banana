// fork-only (3D camera node): the viewer's camera against Blender's own projection.
// Fixture: claude-canvas/blender/make_camera_fixture.py run on the Blizzard F3 and MIP scenes.
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import fixture from "./fixtures/blender-cameras.json";
import {
  BlenderCamera,
  applyToThreeCamera,
  cameraKey,
  matrixFromPose,
  poseFromMatrix,
  projectBlenderPoint,
  pointInFrame,
  anyBoxInFrame,
  rowMajorToMatrix,
  matrixToRowMajor,
  threeCameraMatrix,
  THREE_TO_BLENDER,
} from "../cameraMath";

type Case = { case: string; camera: BlenderCamera; points: { world: [number, number, number]; px: [number, number] }[] };
const cases = fixture as unknown as Case[];

describe("cameraMath against Blender", () => {
  it("has the six cases", () => {
    expect(cases.map((c) => c.case).sort()).toEqual([
      "F3 portrait auto-fit", "F3 scene camera", "F3 tilted rolled vertical-fit",
      "MIP portrait auto-fit", "MIP scene camera", "MIP tilted rolled vertical-fit",
    ]);
  });

  for (const c of cases) {
    it(`${c.case}: every point within 0.01 px of Blender (${c.points.length} points)`, () => {
      expect(c.points.length).toBeGreaterThan(20);
      let worst = 0;
      for (const p of c.points) {
        const [x, y] = projectBlenderPoint(c.camera, p.world);
        worst = Math.max(worst, Math.abs(x - p.px[0]), Math.abs(y - p.px[1]));
      }
      expect(worst).toBeLessThan(0.01);
    });

    it(`${c.case}: Blender -> three.js -> Blender returns the same matrix`, () => {
      const back = matrixToRowMajor(THREE_TO_BLENDER.clone().multiply(threeCameraMatrix(c.camera)));
      back.forEach((v, i) => expect(v).toBeCloseTo(c.camera.matrixWorld[i], 9));
    });

    it(`${c.case}: pose -> matrix -> pose round trip`, () => {
      const pose = poseFromMatrix(c.camera.matrixWorld);
      const m = matrixFromPose(pose);
      // Blender keeps matrices in 32-bit floats, so the stored rotation is orthonormal to about 1e-7.
      m.forEach((v, i) => expect(v).toBeCloseTo(c.camera.matrixWorld[i], 6));
    });
  }

  it("keeps the projection when the canvas resizes (manual camera)", () => {
    const c = cases[0];
    const cam = new THREE.PerspectiveCamera();
    applyToThreeCamera(c.camera, cam);
    const before = cam.projectionMatrix.clone();
    cam.updateProjectionMatrix(); // what a resize triggers
    expect(cam.projectionMatrix.equals(before)).toBe(true);
  });

  it("level pose: heading 0 looks along +Y with walls vertical", () => {
    const m = rowMajorToMatrix(matrixFromPose({ position: [0, 0, 1.5], heading: 0, tilt: 0, roll: 0 }));
    const fwd = new THREE.Vector3(0, 0, -1).transformDirection(m);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(m);
    expect(fwd.y).toBeCloseTo(1, 9);
    expect(up.z).toBeCloseTo(1, 9);
  });

  it("cameraKey changes with the view and ignores the name", () => {
    const a = cases[0].camera;
    expect(cameraKey({ ...a, name: "other" })).toBe(cameraKey(a));
    expect(cameraKey({ ...a, shiftY: a.shiftY + 0.01 })).not.toBe(cameraKey(a));
  });
});

describe("product in view", () => {
  for (const c of cases) {
    it(`${c.case}: points inside Blender's frame are in frame, a point behind the camera is not`, () => {
      const W = c.camera.resolutionX, H = c.camera.resolutionY;
      const inside = c.points.filter((p) => p.px[0] > 1 && p.px[0] < W - 1 && p.px[1] > 1 && p.px[1] < H - 1);
      expect(inside.length).toBeGreaterThan(0);
      for (const p of inside) expect(pointInFrame(c.camera, p.world)).toBe(true);
      const m = c.camera.matrixWorld; // row-major 4x4: column 2 is the camera's +Z, it looks along -Z
      const pos = [m[3], m[7], m[11]], back = [m[2], m[6], m[10]];
      const behind: [number, number, number] = [pos[0] + 2 * back[0], pos[1] + 2 * back[1], pos[2] + 2 * back[2]];
      expect(pointInFrame(c.camera, behind)).toBe(false);
      const v = inside[0].world;
      expect(anyBoxInFrame(c.camera, [[[v[0] - 0.01, v[1] - 0.01, v[2] - 0.01], [v[0] + 0.01, v[1] + 0.01, v[2] + 0.01]]])).toBe(true);
      expect(anyBoxInFrame(c.camera, [[behind.map((x) => x - 0.01), behind.map((x) => x + 0.01)]])).toBe(false);
    });
  }
});
