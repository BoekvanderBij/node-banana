/**
 * Camera maths for the 3D camera node (fork-only).
 *
 * The node stores the camera in Blender's terms (`BlenderCamera`), the same format
 * claude-canvas/blender/nb_common.py writes and reads, so the camera Blender renders is the one the user picked.
 * The viewer derives a three.js camera from it:
 *   - axes: Blender world (x, y, z), Z up  ->  three.js world (x, z, -y), Y up. Both cameras look down their own
 *     -Z with +Y up, so the camera matrix crosses with the same axis change and nothing else.
 *   - lens: half-width of the view at 1 m = sensor / 2 / lens on the fitting side; the other side follows the
 *     resolution's aspect.
 *   - shift: moves the frame by shift x (the fitting side's full width), in x and y. three.js has no lens shift;
 *     setViewOffset carries it, and survives react-three-fiber's resize handling when the camera is `manual`.
 */
import * as THREE from "three";

export type SensorFit = "AUTO" | "HORIZONTAL" | "VERTICAL";

export interface BlenderCamera {
  name?: string;
  /** 16 numbers, row-major, Blender world (Z up), scale removed. */
  matrixWorld: number[];
  lens: number;
  sensorWidth: number;
  sensorHeight: number;
  sensorFit: SensorFit;
  shiftX: number;
  shiftY: number;
  clipStart: number;
  clipEnd: number;
  resolutionX: number;
  resolutionY: number;
}

/** Blender world -> three.js world. */
export const BLENDER_TO_THREE = new THREE.Matrix4().set(
  1, 0, 0, 0,
  0, 0, 1, 0,
  0, -1, 0, 0,
  0, 0, 0, 1,
);
export const THREE_TO_BLENDER = BLENDER_TO_THREE.clone().invert();

export function rowMajorToMatrix(v: number[]): THREE.Matrix4 {
  if (v.length !== 16) throw new Error("A camera matrix has 16 numbers.");
  // Matrix4.set takes its arguments row by row.
  return new THREE.Matrix4().set(...(v as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number]));
}

export function matrixToRowMajor(m: THREE.Matrix4): number[] {
  const e = m.elements; // column-major
  const out: number[] = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out.push(e[c * 4 + r]);
  return out;
}

export function blenderPointToThree(p: [number, number, number]): THREE.Vector3 {
  return new THREE.Vector3(p[0], p[2], -p[1]);
}

export function threePointToBlender(v: THREE.Vector3): [number, number, number] {
  return [v.x, -v.z, v.y];
}

/** The camera's world matrix in three.js space. */
export function threeCameraMatrix(cam: BlenderCamera): THREE.Matrix4 {
  return BLENDER_TO_THREE.clone().multiply(rowMajorToMatrix(cam.matrixWorld));
}

export function fitSide(cam: Pick<BlenderCamera, "sensorFit" | "resolutionX" | "resolutionY">): "HORIZONTAL" | "VERTICAL" {
  if (cam.sensorFit === "AUTO") return cam.resolutionX >= cam.resolutionY ? "HORIZONTAL" : "VERTICAL";
  return cam.sensorFit;
}

export interface Frustum {
  /** Half-width and half-height of the unshifted view at 1 m in front of the camera. */
  tx: number;
  ty: number;
  /** The shift's offset of the frame's centre at 1 m. */
  dx: number;
  dy: number;
}

export function frustumAt1m(cam: BlenderCamera): Frustum {
  const W = cam.resolutionX;
  const H = cam.resolutionY;
  const side = fitSide(cam);
  // Auto fit uses the sensor width for whichever side is longer; Vertical fit uses the sensor height.
  const sensor = cam.sensorFit === "VERTICAL" ? cam.sensorHeight : cam.sensorWidth;
  let tx: number;
  let ty: number;
  let unit: number;
  if (side === "HORIZONTAL") {
    tx = sensor / 2 / cam.lens;
    ty = (tx * H) / W;
    unit = 2 * tx;
  } else {
    ty = sensor / 2 / cam.lens;
    tx = (ty * W) / H;
    unit = 2 * ty;
  }
  return { tx, ty, dx: cam.shiftX * unit, dy: cam.shiftY * unit };
}

/**
 * Sets a three.js camera to show exactly what Blender renders. The camera should have `manual = true` (react-three-
 * fiber then leaves its aspect alone); the aspect and view offset are taken from the render resolution, never from
 * the canvas size.
 */
export function applyToThreeCamera(cam: BlenderCamera, three: THREE.PerspectiveCamera): void {
  const m = threeCameraMatrix(cam);
  m.decompose(three.position, three.quaternion, three.scale);
  three.scale.set(1, 1, 1);
  three.updateMatrixWorld(true);
  const f = frustumAt1m(cam);
  const W = cam.resolutionX;
  const H = cam.resolutionY;
  three.near = cam.clipStart;
  three.far = cam.clipEnd;
  three.zoom = 1;
  three.filmOffset = 0;
  three.aspect = W / H;
  three.fov = THREE.MathUtils.radToDeg(2 * Math.atan(f.ty));
  three.setViewOffset(W, H, (f.dx / (2 * f.tx)) * W, (-f.dy / (2 * f.ty)) * H, W, H);
  three.updateProjectionMatrix();
}

/** Where a Blender world point lands in the render, in pixels from the top-left. */
export function projectBlenderPoint(cam: BlenderCamera, p: [number, number, number]): [number, number] {
  const three = new THREE.PerspectiveCamera();
  applyToThreeCamera(cam, three);
  const ndc = blenderPointToThree(p).project(three);
  return [((ndc.x + 1) / 2) * cam.resolutionX, ((1 - ndc.y) / 2) * cam.resolutionY];
}

/** True when a Blender point is in front of the camera and inside its frame. */
export function pointInFrame(cam: BlenderCamera, p: [number, number, number]): boolean {
  const three = new THREE.PerspectiveCamera();
  applyToThreeCamera(cam, three);
  const ndc = blenderPointToThree(p).project(three);
  return Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1 && ndc.z >= -1 && ndc.z <= 1;
}

/** True when any corner or the centre of any of the boxes is in the frame. */
export function anyBoxInFrame(cam: BlenderCamera, boxes: [number[], number[]][]): boolean {
  return boxes.some(([a, b]) => {
    const pts: [number, number, number][] = [[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]];
    for (const x of [a[0], b[0]]) for (const y of [a[1], b[1]]) for (const z of [a[2], b[2]]) pts.push([x, y, z]);
    return pts.some((p) => pointInFrame(cam, p));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Flying: position and angles in Blender terms.
//   matrix = T(position) . Rz(heading) . Rx(90 deg + tilt) . Rz(roll)
//   heading 0 looks along +Y; tilt up is positive; roll turns around the view axis.

export interface CameraPose {
  position: [number, number, number];
  heading: number; // degrees
  tilt: number; // degrees
  roll: number; // degrees
}

export function poseFromMatrix(rowMajor: number[]): CameraPose {
  const m = rowMajorToMatrix(rowMajor);
  const pos = new THREE.Vector3().setFromMatrixPosition(m);
  const r = new THREE.Matrix4().extractRotation(m);
  const fwd = new THREE.Vector3(0, 0, -1).applyMatrix4(r);
  const tilt = Math.asin(THREE.MathUtils.clamp(fwd.z, -1, 1));
  const heading = Math.atan2(-fwd.x, fwd.y);
  const r0 = new THREE.Matrix4()
    .makeRotationZ(heading)
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2 + tilt));
  const rRoll = r0.clone().transpose().multiply(r);
  const e = rRoll.elements; // column-major: e[0] = m00, e[1] = m10
  const roll = Math.atan2(e[1], e[0]);
  const d = THREE.MathUtils.radToDeg;
  return { position: [pos.x, pos.y, pos.z], heading: d(heading), tilt: d(tilt), roll: d(roll) };
}

export function matrixFromPose(p: CameraPose): number[] {
  const r = THREE.MathUtils.degToRad;
  const m = new THREE.Matrix4()
    .makeTranslation(p.position[0], p.position[1], p.position[2])
    .multiply(new THREE.Matrix4().makeRotationZ(r(p.heading)))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2 + r(p.tilt)))
    .multiply(new THREE.Matrix4().makeRotationZ(r(p.roll)));
  return matrixToRowMajor(m);
}

/** Horizontal field of view in degrees, for turning by mouse distance. */
export function horizontalFovDeg(cam: BlenderCamera): number {
  return THREE.MathUtils.radToDeg(2 * Math.atan(frustumAt1m(cam).tx));
}

/** Width of the frame's fitting side as a fraction of the frame width: one shift unit, for dragging by pixels. */
export function shiftUnitInFrameWidths(cam: BlenderCamera): number {
  return fitSide(cam) === "HORIZONTAL" ? 1 : cam.resolutionY / cam.resolutionX;
}

export { cameraKey } from "./cameraKey";
