"use client";

/**
 * The 3D camera node's viewer (fork-only). Shows the exported scene through the node's camera exactly as Blender
 * frames it (cameraMath.ts) and flies it:
 *   drag (left or right button)  turn left/right; up/down moves the frame by lens shift, so walls stay vertical
 *   W A S D                      move, level with the floor;  Q / E  down / up;  Shift faster, Alt slower
 *   scroll                       focal length
 *   Esc                          stop flying (gives the keys back to the canvas)
 * Draws only while something changes (frameloop "demand"). The camera is kept in a ref while flying and handed to the
 * node when the mouse is released or the keys are let go.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  BlenderCamera,
  applyToThreeCamera,
  cameraKey,
  horizontalFovDeg,
  matrixFromPose,
  poseFromMatrix,
  shiftUnitInFrameWidths,
} from "./cameraMath";

// ---------------------------------------------------------------------------------------------------------------
// One parsed copy per scene file, shared by the node and its expanded view; freed when nobody uses it.

interface CacheEntry { promise: Promise<THREE.Group>; users: number; timer?: ReturnType<typeof setTimeout> }
const sceneCache = new Map<string, CacheEntry>();

function prepare(root: THREE.Group, productNames: Set<string>) {
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x000000 });
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const src = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[];
    // Flat material colours like Blender's flat render: unlit, no tone mapping.
    const flat = src.map((m) => new THREE.MeshBasicMaterial({ color: m?.color?.clone() ?? new THREE.Color(0.8, 0.8, 0.8), side: m?.side ?? THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    src.forEach((m) => m?.dispose?.());
    mesh.material = Array.isArray(mesh.material) ? flat : flat[0];
    // Outlines on the room only (the reduced product would be all lines).
    // three's loader cleans node names ("Unit.001" becomes "Unit001"), so compare cleaned names
    let p: THREE.Object3D | null = mesh;
    let isProduct = false;
    while (p) { if (productNames.has(p.name)) { isProduct = true; break; } p = p.parent; }
    if (!isProduct) mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 30), edgeMat));
  });
}

function acquireScene(url: string, productNames: Set<string>): Promise<THREE.Group> {
  let e = sceneCache.get(url);
  if (!e) {
    const cleaned = new Set([...productNames].map((n) => THREE.PropertyBinding.sanitizeNodeName(n)));
    const promise = new GLTFLoader().loadAsync(url).then((g) => {
      prepare(g.scene, cleaned);
      return g.scene;
    });
    // a failed load is not kept, so the next try loads again
    promise.catch(() => { if (sceneCache.get(url)?.promise === promise) sceneCache.delete(url); });
    e = { promise, users: 0 };
    sceneCache.set(url, e);
  }
  if (e.timer) { clearTimeout(e.timer); e.timer = undefined; }
  e.users++;
  return e.promise;
}

function releaseScene(url: string) {
  const e = sceneCache.get(url);
  if (!e) return;
  e.users--;
  if (e.users > 0) return;
  // a short grace period: Expand unmounts one viewer and mounts the other
  e.timer = setTimeout(() => {
    sceneCache.delete(url);
    void e.promise.then((root) => root.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      mats.forEach((x) => x.dispose());
    })).catch(() => {});
  }, 5000);
}

// ---------------------------------------------------------------------------------------------------------------

function Scene({ url, productNames, onLoaded, onError }: { url: string; productNames: Set<string>; onLoaded: () => void; onError: (m: string) => void }) {
  const [root, setRoot] = useState<THREE.Group | null>(null);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    let alive = true;
    acquireScene(url, productNames)
      .then((r) => { if (alive) { setRoot(r); onLoaded(); invalidate(); } })
      .catch((e) => {
        if (!alive) return;
        const msg = String(e?.message ?? e);
        // a project saved under another name or moved keeps the scene's id but not its export
        onError(/404|not found/i.test(msg) ? "The scene's export is not in this project folder. Re-export." : `Could not load the scene: ${msg}`);
      });
    return () => { alive = false; releaseScene(url); };
    // productNames is stable per scene
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  return root ? <primitive object={root} /> : null;
}

export interface ViewerHandle {
  /** The view at the render's own size, as a PNG data URL, with the camera it was taken from. */
  capture: () => { url: string; camera: BlenderCamera } | null;
}

interface FlyProps {
  loadedRef: React.MutableRefObject<boolean>;
  camRef: React.MutableRefObject<BlenderCamera>;
  flyingRef: React.MutableRefObject<boolean>;
  onCommit: (cam: BlenderCamera) => void;
  handleRef?: React.MutableRefObject<ViewerHandle | null>;
  fpsRef?: React.MutableRefObject<number>;
}

function Fly({ camRef, flyingRef, onCommit, handleRef, fpsRef, loadedRef }: FlyProps) {
  const { gl, camera, scene, invalidate } = useThree();
  const keys = useRef(new Set<string>());
  const drag = useRef<{ x: number; y: number } | null>(null);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const frames = useRef({ n: 0, t: performance.now() });

  // the camera follows the ref every frame
  useFrame((_, dt) => {
    const k = keys.current;
    if (k.size) {
      const c = camRef.current;
      const pose = poseFromMatrix(c.matrixWorld);
      const speed = (k.has("shift") ? 3 : k.has("alt") ? 0.25 : 1) * Math.min(dt, 0.05);
      const h = THREE.MathUtils.degToRad(pose.heading);
      const fwd = [-Math.sin(h), Math.cos(h)];
      const right = [Math.cos(h), Math.sin(h)];
      const f = (k.has("w") ? 1 : 0) - (k.has("s") ? 1 : 0);
      const r = (k.has("d") ? 1 : 0) - (k.has("a") ? 1 : 0);
      const u = (k.has("e") ? 1 : 0) - (k.has("q") ? 1 : 0);
      pose.position = [
        pose.position[0] + (fwd[0] * f + right[0] * r) * speed,
        pose.position[1] + (fwd[1] * f + right[1] * r) * speed,
        pose.position[2] + u * speed,
      ];
      camRef.current = { ...c, matrixWorld: matrixFromPose(pose) };
      invalidate();
    }
    applyToThreeCamera(camRef.current, camera as THREE.PerspectiveCamera);
    if (fpsRef) {
      const fr = frames.current;
      fr.n++;
      const now = performance.now();
      if (now - fr.t > 1000) { fpsRef.current = (fr.n * 1000) / (now - fr.t); fr.n = 0; fr.t = now; }
    }
  }, -1);

  useEffect(() => {
    const el = gl.domElement;
    const widthPx = () => el.clientWidth || 1;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 && e.button !== 2) return;
      flyingRef.current = true;
      drag.current = { x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    const move = (e: PointerEvent) => {
      if (!drag.current) return;
      const dx = e.clientX - drag.current.x;
      const dy = e.clientY - drag.current.y;
      drag.current = { x: e.clientX, y: e.clientY };
      const c = camRef.current;
      const pose = poseFromMatrix(c.matrixWorld);
      pose.heading -= (dx / widthPx()) * horizontalFovDeg(c);
      const shiftY = c.shiftY - dy / widthPx() / shiftUnitInFrameWidths(c);
      camRef.current = { ...c, matrixWorld: matrixFromPose(pose), shiftY };
      invalidate();
    };
    const up = (e: PointerEvent) => {
      if (!drag.current) return;
      drag.current = null;
      try { el.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
      onCommit(camRef.current);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const c = camRef.current;
      const lens = THREE.MathUtils.clamp(c.lens * Math.pow(1.0015, -e.deltaY), 8, 300);
      camRef.current = { ...c, lens };
      invalidate();
      if (wheelTimer.current) clearTimeout(wheelTimer.current);
      wheelTimer.current = setTimeout(() => { wheelTimer.current = null; onCommit(camRef.current); }, 250);
    };
    const menu = (e: Event) => e.preventDefault();
    // on unmount a pending lens change is handed over at once, not after the viewer is gone
    const clearWheel = () => { if (wheelTimer.current) { clearTimeout(wheelTimer.current); wheelTimer.current = null; onCommit(camRef.current); } };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("contextmenu", menu);

    // While flying the viewer takes the keyboard first (capture phase), so canvas shortcuts (Shift+A, Delete, F)
    // never fire. Esc or a click outside gives the keys back.
    // physical keys (e.code): with Option held a Mac reports "∑" as e.key for W, which left W stuck down
    const name = (e: KeyboardEvent) =>
      e.code.startsWith("Shift") ? "shift" : e.code.startsWith("Alt") ? "alt" : e.code.startsWith("Key") ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
    const keydown = (e: KeyboardEvent) => {
      if (!flyingRef.current || e.metaKey || e.ctrlKey) return;
      e.stopPropagation();
      e.preventDefault();
      if (e.key === "Escape") { flyingRef.current = false; keys.current.clear(); onCommit(camRef.current); return; }
      keys.current.add(name(e));
      invalidate();
    };
    const keyup = (e: KeyboardEvent) => {
      if (!keys.current.size) return;
      if (flyingRef.current) { e.stopPropagation(); e.preventDefault(); }
      keys.current.delete(name(e));
      if (!["w", "a", "s", "d", "q", "e"].some((k) => keys.current.has(k))) {
        keys.current.clear();
        onCommit(camRef.current);
      }
    };
    const outside = (e: PointerEvent) => {
      if (flyingRef.current && !el.contains(e.target as Node)) {
        flyingRef.current = false;
        if (keys.current.size) { keys.current.clear(); onCommit(camRef.current); }
      }
    };
    const blur = () => { if (keys.current.size) { keys.current.clear(); onCommit(camRef.current); } };
    window.addEventListener("keydown", keydown, { capture: true });
    window.addEventListener("keyup", keyup, { capture: true });
    window.addEventListener("pointerdown", outside, { capture: true });
    window.addEventListener("blur", blur);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("contextmenu", menu);
      window.removeEventListener("keydown", keydown, { capture: true });
      window.removeEventListener("keyup", keyup, { capture: true });
      window.removeEventListener("pointerdown", outside, { capture: true });
      window.removeEventListener("blur", blur);
      clearWheel();
      flyingRef.current = false;
    };
  }, [gl, camRef, flyingRef, invalidate, onCommit]);

  // Capture at the render's own size: the drawing buffer is resized for one frame, the projection does not depend on
  // the canvas size, so the picture is the frame Blender renders.
  useEffect(() => {
    if (!handleRef) return;
    const handle: ViewerHandle = {
      capture: () => {
        if (!loadedRef.current) return null;
        const c = camRef.current;
        const size = gl.getSize(new THREE.Vector2());
        const ratio = gl.getPixelRatio();
        try {
          gl.setPixelRatio(1);
          gl.setSize(c.resolutionX, c.resolutionY, false);
          applyToThreeCamera(c, camera as THREE.PerspectiveCamera);
          gl.render(scene, camera);
          return { url: gl.domElement.toDataURL("image/png"), camera: c };
        } catch {
          return null;
        } finally {
          gl.setPixelRatio(ratio);
          gl.setSize(size.x, size.y, false);
          invalidate();
        }
      },
    };
    // Smoothness check that works in a hidden tab too: draws n frames back to back while turning, waits for the GPU
    // after each, and returns the milliseconds one frame costs (window.__nbSceneCameraBench(60)).
    (window as unknown as { __nbSceneCameraBench: (n?: number) => number }).__nbSceneCameraBench = (n = 60) => {
      const ctx = gl.getContext();
      const px = new Uint8Array(4);
      const start = camRef.current;
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        const pose = poseFromMatrix(start.matrixWorld);
        pose.heading += (i / n) * 30;
        applyToThreeCamera({ ...start, matrixWorld: matrixFromPose(pose) }, camera as THREE.PerspectiveCamera);
        gl.render(scene, camera);
        ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, px);
      }
      const ms = (performance.now() - t0) / n;
      applyToThreeCamera(start, camera as THREE.PerspectiveCamera);
      invalidate();
      return ms;
    };
    handleRef.current = handle;
    // the expanded viewer may have set its own handle already: clear only this one
    return () => { if (handleRef.current === handle) handleRef.current = null; };
  }, [gl, scene, camera, camRef, handleRef, invalidate, loadedRef]);

  return null;
}

export interface SceneViewerProps {
  url: string;
  productNames: string[];
  camera: BlenderCamera;
  onCommit: (cam: BlenderCamera) => void;
  handleRef?: React.MutableRefObject<ViewerHandle | null>;
  fpsRef?: React.MutableRefObject<number>;
  className?: string;
}

export function SceneViewer({ url, productNames, camera, onCommit, handleRef, fpsRef, className }: SceneViewerProps) {
  const camRef = useRef<BlenderCamera>(camera);
  const flyingRef = useRef(false);
  const loadedRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const names = useMemo(() => new Set(productNames), [productNames]);
  const threeCam = useMemo(() => {
    const c = new THREE.PerspectiveCamera();
    (c as THREE.PerspectiveCamera & { manual?: boolean }).manual = true; // react-three-fiber leaves its aspect alone
    applyToThreeCamera(camera, c);
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const invalidateRef = useRef<(() => void) | null>(null);

  // a camera changed outside the viewer (number fields, scene camera picked, nb.py) replaces the viewer's own, also
  // while flying; the viewer's own commits come back here unchanged and are left alone
  useEffect(() => {
    if (cameraKey(camera) !== cameraKey(camRef.current)) {
      camRef.current = camera;
      invalidateRef.current?.();
    }
  }, [camera]);

  return (
    <div className={`relative ${className ?? ""}`} style={{ aspectRatio: `${camera.resolutionX} / ${camera.resolutionY}` }}>
      <Canvas
        frameloop="demand"
        flat
        resize={{ offsetSize: true }} // the node sits inside a zoomed canvas: measure the layout size, not the zoomed one
        dpr={[1, 2]}
        camera={threeCam}
        gl={{ preserveDrawingBuffer: true, antialias: true, alpha: false }}
        onCreated={({ gl, invalidate }) => {
          gl.setClearColor(new THREE.Color("#2b2b2b"));
          invalidateRef.current = invalidate;
        }}
        style={{ position: "absolute", inset: 0, touchAction: "none" }}
      >
        <Scene url={url} productNames={names} onLoaded={() => { loadedRef.current = true; setLoading(false); }} onError={(m) => { setError(m); setLoading(false); }} />
        <Fly camRef={camRef} flyingRef={flyingRef} onCommit={onCommit} handleRef={handleRef} fpsRef={fpsRef} loadedRef={loadedRef} />
      </Canvas>
      {(loading || error) && (
        <div className="absolute inset-0 flex items-center justify-center text-[11px] text-neutral-300 pointer-events-none">
          {error ?? "Loading the scene…"}
        </div>
      )}
    </div>
  );
}

export default SceneViewer;
