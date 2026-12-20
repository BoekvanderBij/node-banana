/**
 * 3D camera node: the logic outside the component (fork-only). Output handles, the render key that tells whether
 * the Blender outputs still belong to the current view, and the default passes for a Blizzard-style project.
 */
import type { SceneCameraNodeData, SceneCameraPass } from "@/types";
import { cameraKey } from "./cameraKey";

/** Output handle -> data field. The handle ids start with image- / text- so connections read them by type. */
export const SCENE_CAMERA_OUTPUTS = [
  { handle: "image-preview", field: "previewImage", label: "View" },
  { handle: "image-room", field: "roomImage", label: "Room" },
  { handle: "image-product", field: "productImage", label: "Product" },
  { handle: "image-unit", field: "unitImage", label: "Unit" },
] as const;

export const PASS_FIELDS: Record<string, "roomImage" | "productImage" | "unitImage"> = {
  room: "roomImage",
  product: "productImage",
  unit: "unitImage",
};

/** The value a connection from `handle` carries. */
export function sceneCameraOutput(
  d: SceneCameraNodeData,
  handle: string | null | undefined,
): { type: "image" | "text"; value: string | null } {
  if (handle === "text-camera") return { type: "text", value: d.camera ? JSON.stringify(d.camera) : null };
  const out = SCENE_CAMERA_OUTPUTS.find((o) => o.handle === handle) ?? SCENE_CAMERA_OUTPUTS[1];
  return { type: "image", value: (d[out.field] as string | null) ?? null };
}

/** Light rig 1 from the philips-room-pipeline skill: the starting point for every view, edited per view. */
export const LIGHT_RIG_1 = [
  "fill=0", "exposure=-0.5", "key=220", "key_az=85", "key_el=8", "rim=60", "card=25", "card_at=0.77",
  "card_az=12", "card_w=0.8", "card_h=0.12", "world=0.5",
];

export const DEFAULT_PRODUCT_RES = "7680";

/** The three lane Y passes, from the scripts the export found next to the .blend (paths relative to the project). */
export function defaultPasses(scripts: { room?: string; productPass?: string }): SceneCameraPass[] {
  const passes: SceneCameraPass[] = [];
  if (scripts.room) passes.push({ id: "room", label: "Room (Y01)", script: scripts.room, args: ["{out}"], enabled: true });
  if (scripts.productPass) {
    const base = ["out={out}", `res=${DEFAULT_PRODUCT_RES}`, "border=auto", "cam=NB_cam", ...LIGHT_RIG_1];
    passes.push({ id: "product", label: "Product (Y03)", script: scripts.productPass, args: base, enabled: true });
    passes.push({ id: "unit", label: "Unit (Y12)", script: scripts.productPass, args: [...base, "nohose=1"], enabled: true });
  }
  return passes;
}

function enabledPasses(d: Pick<SceneCameraNodeData, "passes">): SceneCameraPass[] {
  return (d.passes ?? []).filter((p) => p.enabled);
}

/** Everything that decides the Blender outputs: blend, camera and the enabled passes. */
export function renderKey(d: Pick<SceneCameraNodeData, "camera" | "passes" | "blendPath">): string | null {
  if (!d.camera || !d.blendPath) return null;
  return JSON.stringify([d.blendPath, cameraKey(d.camera), enabledPasses(d).map((p) => [p.id, p.script, p.args])]);
}

/** True when the Blender outputs were made from another view or other settings than the node shows now. */
export function rendersStale(d: SceneCameraNodeData): boolean {
  if (!d.renderKey) return false;
  return d.renderKey !== renderKey(d);
}

/** True when the viewer's picture was taken from another camera than the node holds now. */
export function previewStale(d: Pick<SceneCameraNodeData, "camera" | "previewImage" | "previewKey">): boolean {
  if (!d.previewImage || !d.camera) return false;
  return d.previewKey !== cameraKey(d.camera);
}

/** True when a run can skip Blender: the outputs exist and belong to the current view and settings. */
export function rendersCurrent(d: SceneCameraNodeData): boolean {
  const key = renderKey(d);
  if (!key || d.renderKey !== key) return false;
  return enabledPasses(d).every((p) => !PASS_FIELDS[p.id] || !!d[PASS_FIELDS[p.id]]);
}

/** Product passes must trace their own crop: without border=auto the script crops to the MIP's fixed rectangle. */
export function passWarnings(d: SceneCameraNodeData): string[] {
  const w: string[] = [];
  for (const p of enabledPasses(d)) {
    if (/product_pass/i.test(p.script) && !p.args.includes("border=auto")) w.push(`${p.label}: add border=auto, or the product is cut off.`);
    if (!p.args.some((a) => a.includes("{out}"))) w.push(`${p.label}: the arguments need {out}.`);
  }
  if (d.camera && Math.abs(d.camera.shiftY) > 0.35) w.push(`Lens shift ${d.camera.shiftY.toFixed(2)}: above 0.35 the edges stretch (scene-framing rule 1).`);
  return w;
}

/** posix-or-windows dirname for display. */
export function baseName(p: string | null | undefined): string {
  if (!p) return "";
  return p.split(/[\\/]/).pop() ?? p;
}
