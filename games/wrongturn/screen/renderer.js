// @ts-check
// Wrong Turn's three.js big screen (docs/41 §7): one renderer, one scene, one camera per person drawn with
// setViewport / setScissor (layout3d.js). Plain: flat grey roads, one sky colour, fog. The course is built from the state's
// `forks` and built again when they change. A camera sees only the legs next to the one its kart is on. Before a race, one
// camera looks back at the grid.

import { THREE } from "./three.js";
import { createCam, stepCam, toThree } from "./cam3d.js";
import { viewportPlan, pickViewKarts } from "./layout3d.js";
import { loadKartAssets, createKarts } from "./karts3d.js";
import { releaseShared } from "./release.js";
import { buildCourse } from "./road-mesh.js";
import { createSigns } from "./signs.js";
import { buildRoute } from "../route.js";

const NEAR = 0.5, FAR = 600, MAX_RATIO = 2, MAX_RATIO_SPLIT = 1.5, GAP = 4;
const SKY = "#a9c4dd", GROUND = "#3d4a41", FOG_NEAR = 120, FOG_FAR = 300;
const GRID_S = 10, GRID_FOV = 40, GRID_HALF = 7.6, GRID_BACK = 11.5;   // the grid picture: m from the grid, m it must show each side

// A kart between a view's camera and that view's own kart is left out of the view (m on the ground): more than BEHIND
// behind your own and within ACROSS of the line to it, or within EYE of the camera. HOLD more (HOLD_ACROSS sideways)
// before it comes back. Narrow enough that a kart touching your rear quarter stays in sight.
const BEHIND = 1.5, ACROSS = 1.6, EYE = 4.8, HOLD = 0.8, HOLD_ACROSS = 0.3;

/** Does `other` stand in the way of the camera at `eye` looking at `own`? `was`: it was left out in the last frame.
 * @param {{ x: number, z: number }} eye @param {{ x: number, z: number }} own @param {{ x: number, z: number }} other
 * @param {boolean} was */
export function hides(eye, own, other, was) {
  const more = was ? HOLD : 0;
  if (Math.hypot(other.x - eye.x, other.z - eye.z) < EYE + more) return true;
  const fx = own.x - eye.x, fz = own.z - eye.z, len = Math.hypot(fx, fz) || 1, dx = other.x - own.x, dz = other.z - own.z;
  return (dx * fx + dz * fz) / len < -BEHIND + more && Math.abs(dx * fz - dz * fx) / len < ACROSS + (was ? HOLD_ACROSS : 0);
}

/** @param {HTMLElement} root @param {{ base: string, onLost?: () => void }} opts base: folder URL of assets/ (trailing slash) */
export async function createRenderer(root, opts) {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute; inset:0; display:block; width:100%; height:100%;";
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  /** @type {Awaited<ReturnType<typeof loadKartAssets>>} */ let assets;
  try { assets = await loadKartAssets(opts.base); } catch (err) { renderer.dispose(); throw err; }
  if (root.firstChild && root.insertBefore) root.insertBefore(canvas, root.firstChild); else root.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, FOG_NEAR, FOG_FAR);
  const hemi = new THREE.HemisphereLight("#ffffff", "#667066", 2.2), sun = new THREE.DirectionalLight("#fff4e0", 1.6);
  sun.position.set(-30, 60, 20);
  const groundGeo = new THREE.PlaneGeometry(2 * FAR, 2 * FAR), groundMat = new THREE.MeshBasicMaterial({ color: GROUND, toneMapped: false });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  scene.add(hemi, sun, ground);
  const karts = createKarts(assets, { scene, night: false });
  const cams = Array.from({ length: 4 }, () => new THREE.PerspectiveCamera(60, 16 / 9, NEAR, FAR));
  /** @type {Map<string, ReturnType<typeof createCam>>} */ const camMem = new Map();
  /** Per view (by its kart): the karts now left out of it. @type {Map<string, Set<string>>} */ const inTheWay = new Map();
  /** @type {{ key: string, course: ReturnType<typeof buildCourse>, signs: ReturnType<typeof createSigns> } | null} */ let built = null;
  let W = 1, H = 1, ratio = Math.min(MAX_RATIO, globalThis.devicePixelRatio || 1), curRatio = 0, lost = false, closed = false;
  const stats = { fps: 0, viewports: 0, calls: 0, geometries: 0, ratio, frames: 0, ms: 0 };
  /** @type {any} */ (globalThis).__wrongturn3d = stats; // diagnostics only
  canvas.addEventListener("webglcontextlost", (/** @type {any} */ e) => { if (closed) return; e.preventDefault(); lost = true; opts.onLost?.(); });

  function dropCourse() {
    if (!built) return;
    scene.remove(...built.course.legs);
    built.signs.dispose(); built.course.dispose();
    built = null;
  }
  /** @param {any[]} forks */
  function courseFor(forks) {
    const key = JSON.stringify(forks);
    if (built?.key === key) return built;
    dropCourse();
    const route = buildRoute(forks), course = buildCourse(route);
    built = { key, course, signs: createSigns(route, course.legs) };
    scene.add(...course.legs);
    camMem.clear(); inTheWay.clear();
    return built;
  }

  /** Draw what one camera sees: the legs next to `leg`. @param {any} cam @param {{ x: number, y: number, w: number, h: number }} r @param {number} leg */
  function draw(cam, r, leg) {
    const y = H - (r.y + r.h);
    renderer.setViewport(r.x, y, r.w, r.h); renderer.setScissor(r.x, y, r.w, r.h);
    cam.aspect = r.w / Math.max(1, r.h);
    cam.updateProjectionMatrix();
    built?.course.legs.forEach((g, i) => { g.visible = Math.abs(i - leg) <= 1; });
    ground.position.set(cam.position.x, -0.08, cam.position.z);
    renderer.render(scene, cam);
    stats.calls = renderer.info.render.calls; // of the last view
  }

  /** Take the karts in the way of this view out of the scene. Returns what puts them back.
   * @param {any} eye the camera's position @param {any} own the view's kart @param {any[]} list every kart */
  function clearView(eye, own, list) {
    const was = inTheWay.get(own.id), now = new Set(), here = toThree(own.x, own.y);
    /** @type {any[]} */ const gone = [];
    for (const k of list) {
      if (k.id === own.id || !hides(eye, here, toThree(k.x, k.y), !!was?.has(k.id))) continue;
      now.add(k.id);
      const a = karts.actors.get(k.id); // the driver rides on the body; the shadow is its own mesh
      for (const part of a ? [a.actor, a.blob] : []) if (part.visible) { part.visible = false; gone.push(part); }
    }
    inTheWay.set(own.id, now);
    return () => { for (const part of gone) part.visible = true; };
  }

  return {
    stats,
    /** @param {number} w @param {number} h @param {number} dpr CSS size and device ratio */
    resize(w, h, dpr) {
      W = Math.max(1, w); H = Math.max(1, h);
      curRatio = -1; // re-applied on the next frame, which knows how many views there are
      ratio = Math.min(dpr || 1, MAX_RATIO);
      renderer.setSize(W, H, false);
    },
    /** One frame. Returns the views (CSS px) with their karts, the free quarter for the standings, and where the karts
     * of the grid picture stand (0..1 across).
     * @param {{ st: any, karts: any[], dt: number, clock: number }} f
     * @returns {{ views: { rect: import('./layout3d.js').Rect, kart: any }[], standings: import('./layout3d.js').Rect | null, marks: { id: string, x: number }[] }} */
    frame({ st, karts: list, dt, clock }) {
      if (lost) return { views: [], standings: null, marks: [] };
      const { signs } = courseFor(st.forks);
      signs.sync(st.traps, clock);
      karts.sync(list, dt, clock, { phase: st.phase });
      const seated = list.map((k, seat) => ({ ...k, seat }));
      const viewKarts = st.phase === "ready" ? [] : pickViewKarts(seated);
      const plan = viewportPlan(viewKarts.length || 1, W, H, GAP);
      const want = Math.min(ratio, plan.rects.length >= 3 ? MAX_RATIO_SPLIT : MAX_RATIO);
      if (want !== curRatio) { curRatio = want; renderer.setPixelRatio(want); renderer.setSize(W, H, false); }
      renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H); renderer.setClearColor(0x05070f, 1); renderer.clear(); renderer.setScissorTest(true);

      /** @type {{ rect: import('./layout3d.js').Rect, kart: any }[]} */ const views = [];
      /** @type {{ id: string, x: number }[]} */ const marks = [];
      if (!viewKarts.length) {
        const cam = cams[0], aspect = W / H, t = Math.tan((GRID_FOV * Math.PI) / 360);
        const back = Math.max(GRID_BACK, GRID_HALF / (t * aspect)), at = toThree(GRID_S + back, 0, 3.4), to = toThree(GRID_S, 0, 0.7);
        cam.fov = GRID_FOV; cam.position.set(at.x, at.y, at.z); cam.lookAt(to.x, to.y, to.z);
        draw(cam, plan.rects[0], 0);
        // the camera looks back down the road, so +y is to the right
        for (const k of list) marks.push({ id: k.id, x: 0.5 + k.y / (2 * back * t * aspect) });
      }
      for (const id of camMem.keys()) if (!viewKarts.some((k) => k.id === id)) camMem.delete(id);
      viewKarts.forEach((k, i) => {
        const r = plan.rects[i], cam = cams[i];
        let mem = camMem.get(k.id);
        if (!mem) camMem.set(k.id, mem = createCam());
        const shot = stepCam(mem, k, dt, r.w / Math.max(1, r.h));
        cam.fov = shot.fov; cam.position.set(shot.pos.x, shot.pos.y, shot.pos.z); cam.lookAt(shot.tgt.x, shot.tgt.y, shot.tgt.z);
        const putBack = clearView(cam.position, k, list);
        draw(cam, r, k.leg);
        putBack();
        views.push({ rect: r, kart: k });
      });
      renderer.setScissorTest(false);
      stats.viewports = plan.rects.length; stats.geometries = renderer.info.memory.geometries;
      // keep ~60 fps: if 90 frames average slower than 24 ms, step the pixel ratio down (never below 1)
      if (dt > 0) { stats.ms += dt * 1000; stats.frames++; stats.fps += (1 / dt - stats.fps) * 0.05; }
      if (stats.frames >= 90) {
        if (stats.ms / stats.frames > 24 && ratio > 1) ratio = Math.max(1, ratio - 0.5);
        stats.ratio = ratio; stats.ms = 0; stats.frames = 0;
      }
      return { views, standings: plan.minimap, marks };
    },
    dispose() {
      closed = true;
      releaseShared(renderer, [scene]);
      dropCourse();
      karts.dispose(); groundGeo.dispose(); groundMat.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
      canvas.parentNode?.removeChild(canvas);
    },
  };
}
