/**
 * The camera's render key (fork-only, 3D camera node). Kept apart from cameraMath.ts so the store can use it without
 * loading three.js.
 */
import type { BlenderCamera } from "./cameraMath";

/** A stable key of everything that changes a render's framing; renders made from another key are out of date. */
export function cameraKey(cam: BlenderCamera): string {
  const r = (x: number) => Math.round(x * 1e6) / 1e6;
  return JSON.stringify([
    cam.matrixWorld.map(r), r(cam.lens), r(cam.sensorWidth), r(cam.sensorHeight), cam.sensorFit,
    r(cam.shiftX), r(cam.shiftY), r(cam.clipStart), r(cam.clipEnd), cam.resolutionX, cam.resolutionY,
  ]);
}
