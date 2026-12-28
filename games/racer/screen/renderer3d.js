// @ts-check
// Sofa Speedway's three.js big screen (docs/29 §7): ONE WebGLRenderer, ONE scene, one camera per driver viewport drawn with
// setViewport/setScissor — 1 driver full, 2 side by side, 3–4 a 2×2 grid (with 3 drivers the fourth quarter is a top-down
// minimap camera). Exactly one renderer.render call per viewport per frame (Review Focus 3). The pick screen is a slow orbit
// of the selected track. screen/index.js feeds each frame's interpolated state and draws the 2D HUD over it; if WebGL or an
// asset fails, createRenderer3d rejects (or `ok` turns false on a lost context) and index.js shows "3D not available".

import { THREE } from "./three.js";
import { bakeTrack, locate, surfaceZ, bankAt, slopeAt } from "../track.js";
import { trackById, TRACKS_V2 } from "../tracks/index.js";
import { createCam, stepCam, trackBounds, orbitShot, minimapView, toThree } from "./cam3d.js";
import { viewportPlan, pickViewKarts } from "./layout3d.js";
import { loadKartAssets, createKarts } from "./karts3d.js";
import { loadTrack3d, applyEnvironment, fogOf } from "./track3d.js";
import { lookFor, wantsMountains } from "./look.js";
import { createSky } from "./sky3d.js";
import { createFx } from "./fx3d.js";
import { createItems3d } from "./items3d.js";
import { createStage, podiumPlan, podiumShot, KART_SCALE } from "./podium3d.js";
import { oneShotFor } from "./crew-clips.js";
import { createRally3d } from "./rally3d.js";
import { releaseShared } from "./release.js";
// comic.js (the default look, docs/30 §8) is imported only when Comic is on: with ?look=plain none of it loads and nothing below changes

const NEAR = 0.25, MAX_RATIO = 2, MAX_RATIO_SPLIT = 1.5, GAP = 4, SHAKE = 0.05, PINK = 0xff3d8b, MAX_PENDING = 64;

/** @param {HTMLElement} root @param {{ base: string, onLost?: () => void, reduced?: () => boolean, comic?: boolean, crew?: "v1" | "v2" }} opts crew: the skins (v2 unless ?crew=v1); base: folder URL of assets/ (trailing slash); reduced: prefers-reduced-motion (no camera shake); comic: the Comic look (default; false for ?look=plain) */
export async function createRenderer3d(root, opts) {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute; inset:0; display:block; width:100%; height:100%;";
  /** @type {typeof import("./comic.js") | null} */ let comicMod = null;
  if (opts.comic) { try { comicMod = await import("./comic.js"); } catch (err) { console.warn("racer: comic.js failed to load, drawing plain.", err instanceof Error ? err.message : err); } }
  // the Comic look has its own 4x MSAA target: a multisampled canvas as well would pay for the anti-aliasing twice
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !comicMod, alpha: false, powerPreference: "high-performance" });
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.autoClear = true;
  /** @type {Awaited<ReturnType<typeof loadKartAssets>>} */ let assets;
  try { assets = await loadKartAssets(opts.base, opts.crew); } catch (err) { renderer.dispose(); throw err; }
  if (root.firstChild && root.insertBefore) root.insertBefore(canvas, root.firstChild); else root.appendChild(canvas);

  const scene = new THREE.Scene();
  /** @type {any[]} */ const cams = [];
  const persp = (/** @type {number} */ i) => (cams[i] ??= new THREE.PerspectiveCamera(60, 16 / 9, NEAR, 600));
  /** @type {any} */ let ortho = null;
  /** @type {Map<string, ReturnType<typeof createCam>>} */ const camMem = new Map();
  const comic = comicMod ? comicMod.createComic({ renderer }) : null;
  const sky = createSky({ scene, comic });
  const karts = createKarts(assets, { scene, night: true });
  const fx = createFx({ scene, karts });
  const bursts = comicMod ? comicMod.createBursts({ reduced: opts.reduced }) : null; // the one drawn hit burst (its own scene, drawn after the post pass)
  const fogFor = (/** @type {"night" | "day"} */ look) => (comicMod ? comicMod.fogOf(look) : fogOf(look));
  const rally = createRally3d({ scene, sky, renderer }); // Co-Driver Rally: dusk, headlights, turrets (rally3d.js); idle in Race
  const items = createItems3d({ scene, fx, roadZ: (x, y) => (cur ? surfaceZ(cur.track, locate(cur.track, x, y)) : 0) }); // `cur` is declared below; only read once frames run
  comic?.setProbes([...items.probeMaterials(), ...rally.probeMaterials()]); // things made on demand mid-race (a drone, an oil slick, a tracer): compiled and first-drawn in the countdown
  /** @type {ReturnType<typeof createStage> | null} */ let stage = null;
  let stageNight = false, closed = false;
  /** @type {any[]} */ const pending = [];
  let podiumT = 0, inPodium = false;
  const beaconGeo = new THREE.CircleGeometry(1, 20);
  /** @type {Map<string, any>} */ const beacons = new Map();
  /** @typedef {{ id: string, track: import('../track.js').Track, bounds: ReturnType<typeof trackBounds>, obj: Awaited<ReturnType<typeof loadTrack3d>> | null, lights: any, source: string, look: "night" | "day" }} Built */
  /** The tracks on the GPU, by id. Flicking through the pick screen keeps every one it visits (instant to flick back); once the pick screen is left,
   * only the current track stays (trimTracks), and the rest are rebuilt from the browser's cached GLB if the pick screen comes round again. @type {Map<string, Built>} */
  const built = new Map();
  let trim = false; // true outside the pick screen: a track that finishes loading after we left it is dropped, not kept
  /** @type {Built | null} */ let cur = null;
  let wantId = "", W = 1, H = 1, ratio = Math.min(MAX_RATIO, globalThis.devicePixelRatio || 1), curRatio = 0, lost = false, orbitT = 0;
  const stats = { fps: 0, viewports: 0, renders: 0, ratio, frames: 0, ms: 0, lowered: 0, track: "", tracks: 0, springMs: 0 };
  /** @type {any} */ (globalThis).__racer3d = stats; // diagnostics only: fps and the viewport count of the last frame
  if (comic) /** @type {any} */ (stats).comic = comic.stats; // Comic: patched / primed counts
  canvas.addEventListener("webglcontextlost", (/** @type {any} */ e) => { if (closed) return; e.preventDefault(); lost = true; if (opts.onLost) opts.onLost(); }); // closed: dispose() dropped the context itself

  /** Free a track's GPU memory (geometries, materials, textures, instance buffers) and forget it. */
  function drop(/** @type {Built} */ e) {
    if (e.obj) { scene.remove(e.obj.group); e.obj.dispose(); e.obj = null; }
    if (built.get(e.id) === e) built.delete(e.id);
  }
  /** Outside the pick screen only the current track stays built (one track is ~55-90 MB of textures). One still loading is dropped when it lands (see ensureTrack). */
  function trimTracks() { for (const e of [...built.values()]) if (e !== cur && e.obj) drop(e); }

  /** Compile every shader the scene holds (track, karts, fx, podium, hidden pooled objects: three.js walks hidden ones too) in parallel, off the frame. Asked once per
   * track look when the pick screen ends: the countdown gives it three seconds, so the first race frames and the podium do not stall on a compile. */
  const warmed = new Set();
  let primePending = false; // Comic: once the compile is done, draw every program variant once (comic.primeStart), spread over the countdown
  function warm(/** @type {string} */ key, /** @type {boolean} */ minimapNow = false) {
    if (warmed.has(key) || !renderer.compileAsync) return;
    warmed.add(key);
    try { (comic ? comic.warm(scene, persp(0), bursts ? [bursts.scene] : [], stage ? [stage.group] : [], minimapNow).then(() => { primePending = true; }) : renderer.compileAsync(scene, persp(0))).catch(() => { /* a failed warm-up only means the compile happens on first use */ }); } catch { /* same */ }
  }

  /** Start (or switch) the track: the baked data at once, its scene when the GLB / fallback is built. @param {string} id */
  function ensureTrack(id) {
    if (id === wantId) return;
    wantId = id;
    if (cur?.obj) scene.remove(cur.obj.group);
    if (cur?.lights) scene.remove(cur.lights);
    let e = built.get(id);
    if (!e) {
      const def = trackById(id) || TRACKS_V2[0], track = bakeTrack(def);
      const fresh = /** @type {Built} */ ({ id, track, bounds: trackBounds(track), obj: null, lights: null, source: "", look: lookFor(def) });
      e = fresh; built.set(id, fresh);
      loadTrack3d({ track, base: opts.base, look: fresh.look, aniso: Math.min(8, renderer.capabilities?.getMaxAnisotropy?.() || 1) }).then((obj) => {
        if (closed) { obj.dispose(); return; }
        fresh.obj = obj; fresh.source = obj.source;
        if (cur === fresh) { stats.track = `${id}:${obj.source}`; scene.add(obj.group); }
        else if (trim) drop(fresh);                     // we left the pick screen while it was loading
      }).catch((err) => { if (!closed) { lost = true; if (opts.onLost) opts.onLost(); console.warn("racer: track failed to build.", err instanceof Error ? err.message : err); } });
    }
    e.lights = applyEnvironment(scene, renderer, e.look);
    comic?.setLook(scene, e.look); // fog and clear colour in the Comic sky's horizon
    sky.setLook(e.look, wantsMountains(trackById(id), e.look));
    cur = e;
    if (e.obj) { stats.track = `${id}:${e.obj.source}`; scene.add(e.obj.group); }
    const night = e.look === "night";
    karts.setNight(night);
    if (!stage || stageNight !== night) { if (stage) stage.dispose(); stage = createStage(scene, night); stageNight = night; }
  }

  /** One flat beacon per kart for the minimap pass only (layer 1). @param {any[]} list @param {number} radius */
  function syncBeacons(list, radius) {
    const ids = new Set(list.map((k) => k.id));
    for (const [id, b] of beacons) if (!ids.has(id)) { scene.remove(b); beacons.delete(id); }
    for (const k of list) {
      let b = beacons.get(k.id);
      if (!b) {
        b = new THREE.Mesh(beaconGeo, new THREE.MeshBasicMaterial({ color: k.human === false || k.bot ? "#8A8F9E" : String(k.color || "#fff"), depthTest: false }));
        b.rotation.x = -Math.PI / 2; b.layers.set(1); b.renderOrder = 10; b.frustumCulled = false;
        scene.add(b); beacons.set(k.id, b);
      }
      const p = toThree(k.x || 0, k.y || 0, (k.z || 0) + 6);
      b.position.set(p.x, p.y, p.z); b.scale.setScalar(k.human ? radius * 1.35 : radius);
    }
  }

  /** @param {{ x: number, y: number, w: number, h: number }} r */
  function viewport(r) {
    const y = H - (r.y + r.h);
    renderer.setViewport(r.x, y, r.w, r.h); renderer.setScissor(r.x, y, r.w, r.h);
  }

  /** @param {any} cam @param {import('./cam3d.js').Shot} shot @param {{ x: number, y: number, w: number, h: number }} r @param {number} [shake] metres of camera shake (boost) */
  function drawShot(cam, shot, r, shake = 0) {
    if (!comic) viewport(r);
    cam.aspect = r.w / Math.max(1, r.h);
    if (Math.abs(cam.fov - shot.fov) > 0.01) cam.fov = shot.fov;
    cam.updateProjectionMatrix();
    const j = () => (shake ? (Math.random() - 0.5) * 2 * shake : 0);
    cam.position.set(shot.pos.x + j(), shot.pos.y + j(), shot.pos.z + j());
    cam.lookAt(shot.tgt.x, shot.tgt.y, shot.tgt.z);
    sky.follow(cam.position);
    if (comic) comic.draw(scene, cam, r, H); else renderer.render(scene, cam);
    stats.renders++;
  }

  /** @param {{ x: number, y: number, w: number, h: number }} r @param {NonNullable<typeof cur>} c */
  function drawMinimap(r, c) {
    const v = minimapView(c.bounds, r.w / Math.max(1, r.h));
    if (!ortho) { ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2000); ortho.layers.enable(1); ortho.up.set(0, 0, -1); }
    ortho.left = -v.halfW; ortho.right = v.halfW; ortho.top = v.halfH; ortho.bottom = -v.halfH; ortho.far = v.height + 400;
    ortho.updateProjectionMatrix();
    ortho.position.set(v.x, v.height, v.z); ortho.lookAt(v.x, 0, v.z);
    viewport(r);
    renderer.setScissorTest(true); // the Comic path leaves it off (its post pass covers the canvas)
    const fog = scene.fog, hidden = (c.obj?.dressing || []).filter((/** @type {any} */ o) => o.visible);
    if (fog) { fog.near = 1e6; fog.far = 2e6; }
    for (const o of hidden) o.visible = false;
    sky.show(false);
    renderer.render(scene, ortho);
    sky.show(true);
    stats.renders++;
    for (const o of hidden) o.visible = true;
  }

  /** Defensive: a state without height (z) still drives on the road: take z, bank and pitch from the track under the kart.
   * @param {any[]} list @param {import('../track.js').Track} track */
  function withRoad(list, track) {
    return list.map((k) => {
      if (Number.isFinite(k.z)) return k;
      const at = locate(track, k.x, k.y);
      return { ...k, z: surfaceZ(track, at), bank: Number.isFinite(k.bank) ? k.bank : (bankAt(track, at.s) * Math.PI) / 180, pitch: Number.isFinite(k.pitch) ? k.pitch : Math.atan(slopeAt(track, at.s)) };
    });
  }

  /** What screen/perf.js (?perf=1) needs: the renderer and scene, how to group drawables for the breakdown, and the tracks kept in memory but out of the scene. */
  const perf = {
    renderer, scene,
    spec: {
      names: ["track/world", "karts", "drivers", "outlines", "fx", "other"], fallback: "other",
      roots: () => {
        /** @type {Map<any, string>} */ const m = new Map();
        if (cur?.obj) m.set(cur.obj.group, "track/world");
        m.set(karts.root, "karts");
        for (const a of karts.actors.values()) m.set(a.driver, "drivers");
        return m;
      },
      // an inverted-hull outline (userData.outline, or a back-face mesh under the world / karts / drivers) is its own group; fx is what fx3d draws with
      classify: (/** @type {any} */ mesh, /** @type {string} */ group) =>
        mesh.userData?.outline || (group !== "other" && !Array.isArray(mesh.material) && mesh.material?.side === THREE.BackSide) ? "outlines" : fx.geos.includes(mesh.geometry) ? "fx" : null,
    },
    extraRoots: () => [...built.values()].map((e) => e.obj?.group).filter((g) => g && g.parent !== scene),
    extra: () => comic?.perfExtra() ?? null,   // the Comic target's memory and its post draw, which renderer.info and the scene walk cannot see
  };

  const api = {
    canvas, stats, perf,
    get ok() { return !lost; },
    /** @param {number} w @param {number} h @param {number} dpr CSS size and device ratio */
    resize(w, h, dpr) {
      W = Math.max(1, w); H = Math.max(1, h);
      curRatio = -1; // re-applied on the next frame, which knows how many viewports there are
      ratio = Math.min(dpr || 1, ratio, MAX_RATIO);
      renderer.setSize(W, H, false);
    },
    /** What this frame draws: the rects (CSS px) with their karts, and the minimap quarter. Also what the HUD needs.
     * @param {{ st: any, karts: any[], dt: number, clock: number }} f
     * @returns {{ views: { rect: import('./layout3d.js').Rect, kart: any }[], minimap: import('./layout3d.js').Rect | null, orbit: boolean, podium: boolean, ready: boolean }} */
    frame(f) {
      const none = { views: [], minimap: null, orbit: false, podium: false, ready: false };
      if (lost) { pending.length = 0; return none; }
      const { st, dt } = f;
      trim = st.phase !== "pick";
      ensureTrack(String(st.trackId || ""));
      if (trim && built.size > 1) trimTracks();
      const c = cur;
      if (!c || !c.obj) { pending.length = 0; return none; } // events during the load would replay as one stale burst
      c.obj.tick(f.clock);
      const list = withRoad(f.karts, c.track);
      stats.renders = 0;
      const pick = st.phase === "pick", podium = st.phase === "podium", viewKarts = pick || podium ? [] : pickViewKarts(list);
      const rallyOn = st.mode === "rally" && !pick && !podium && viewKarts.length > 0; // dusk + fog + no minimap quarter (the co-driver reads the road)
      const plan = viewportPlan(viewKarts.length || 1, W, H, GAP), orbit = !podium && (pick || viewKarts.length === 0);
      const n = plan.rects.length + (plan.minimap ? 1 : 0);
      const want = Math.min(ratio, n >= 3 ? MAX_RATIO_SPLIT : MAX_RATIO);
      if (want !== curRatio) { curRatio = want; renderer.setPixelRatio(want); renderer.setSize(W, H, false); }

      // podium: the top three on their steps (the track is hidden), everyone else out of sight
      /** @type {Map<string, { x: number, y: number, z: number, yaw: number, scale?: number }> | null} */ let over = null;
      if (podium) {
        if (!inPodium) podiumT = 0;
        podiumT += dt;
        over = new Map(podiumPlan(Array.isArray(st.results) ? st.results : []).map((s) => [s.id, { x: s.x, y: s.h, z: 0, yaw: s.place === 1 ? 0 : s.place === 2 ? 0.3 : -0.3, scale: KART_SCALE }]));
      }
      inPodium = podium;
      c.obj.group.visible = !podium; items.group.visible = !podium;
      stage?.show(podium);
      karts.sync(list, dt, f.clock, { phase: st.phase, over });
      stats.springMs += (karts.springMs() - stats.springMs) * 0.05;   // EMA of the per-frame spring time (the budget check reads it)
      // one-shot clips and effects from the events since the last frame
      const byId = new Map(list.map((k) => [k.id, k]));
      for (const ev of pending.splice(0)) {
        const one = oneShotFor(ev);
        if (one) karts.cue(one.id, one.clip);
        fx.event(ev, byId); items.event(ev, byId); rally.event(ev, byId); bursts?.event(ev, byId);
      }
      if (podium) fx.confetti(dt);
      fx.sync(list, dt, f.clock, st.phase === "race" || st.phase === "results");
      items.sync(st.items, dt, f.clock);
      c.obj.boxes.sync(st.items, f.clock, (p) => fx.burst(10, p.x, p.y, p.z, PINK));
      orbitT += dt;
      rally.sync(list, rallyOn); rally.tick(dt); bursts?.tick(dt);
      if (rallyOn) plan.minimap = null;
      if (plan.minimap) syncBeacons(list, Math.max(5, c.bounds.ext * 0.022)); else if (beacons.size) syncBeacons([], 1);

      if (comic && bursts) { comic.patchScene(scene, [karts.root, items.group, rally.group]); comic.patchScene(bursts.scene); } // what is new since last frame (before warm-up, so it compiles the Comic shaders)
      if (!pick) warm(`${c.id}:${c.look}`, !!plan.minimap);
      if (comic) {
        if (primePending) { primePending = false; comic.primeStart(scene, bursts ? [bursts.scene] : []); }
        if (comic.priming) comic.primeStep(persp(0)); // before begin(): that clears the target, and the post pass overdraws the canvas pixel
        comic.begin();
      }
      else { renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H); renderer.setClearColor(0x05070f, 1); renderer.clear(); renderer.setScissorTest(true); }
      const fog = scene.fog;
      /** @type {{ rect: import('./layout3d.js').Rect, kart: any }[]} */ const views = [];
      if (podium) {
        if (fog) { fog.near = 400; fog.far = 1200; }
        drawShot(persp(0), podiumShot(podiumT), plan.rects[0]);
        comic?.finish(W, H);
      } else if (orbit) {
        const shot = orbitShot(c.bounds, orbitT);
        if (fog) { fog.near = c.bounds.ext * 1.4; fog.far = c.bounds.ext * 8; }
        drawShot(persp(0), shot, plan.rects[0]);
        comic?.finish(W, H);
      } else {
        if (fog) { const f = fogFor(c.look); fog.near = f.near; fog.far = f.far; }
        if (rallyOn) rally.dusk();
        const live = new Set(viewKarts.map((k) => k.id));
        for (const id of camMem.keys()) if (!live.has(id)) camMem.delete(id);
        viewKarts.forEach((k, i) => {
          const r = plan.rects[i];
          let mem = camMem.get(k.id);
          if (!mem) { mem = createCam(); camMem.set(k.id, mem); }
          drawShot(persp(i), stepCam(mem, k, dt, r.w / Math.max(1, r.h)), r, !opts.reduced?.() && k.boost > 0 ? SHAKE : 0);
          views.push({ rect: r, kart: k });
        });
        comic?.finish(W, H); // one post pass for every viewport; the minimap (orthographic: the ink's depth maths assumes perspective) goes straight to the canvas after it
        if (comic && bursts?.active) viewKarts.forEach((_k, i) => comic.overlay(bursts.scene, persp(i), plan.rects[i], H)); // the hit burst, over the finished picture
        if (rallyOn) rally.dayAgain();
        if (plan.minimap) drawMinimap(plan.minimap, c);
      }
      stats.viewports = n; stats.tracks = built.size;
      renderer.setScissorTest(false);
      // keep ~60 fps: if 90 frames average slower than 24 ms, step the pixel ratio down (never below 1)
      if (dt > 0) { stats.ms += dt * 1000; stats.frames++; stats.fps += (1 / dt - stats.fps) * 0.05; }
      if (stats.frames >= 90) {
        if (stats.ms / stats.frames > 24 && ratio > 1) { ratio = Math.max(1, ratio - 0.5); stats.lowered++; }
        stats.ratio = ratio; stats.ms = 0; stats.frames = 0;
      }
      return { views, minimap: plan.minimap, orbit, podium, ready: true };
    },
    /** A race event (from index.js onEvent): drives crew one-shots and effects on the next frame. @param {any} ev */
    event(ev) { if (ev && typeof ev === "object" && pending.length < MAX_PENDING) pending.push(ev); },
    dispose() {
      closed = true;
      releaseShared(renderer, [scene]);
      sky.dispose(); fx.dispose(); rally.dispose(); items.dispose(); bursts?.dispose(); comic?.dispose(); if (stage) stage.dispose();
      for (const e of built.values()) if (e.obj) { scene.remove(e.obj.group); e.obj.dispose(); }
      built.clear();
      karts.dispose(); beaconGeo.dispose();
      for (const b of beacons.values()) b.material?.dispose?.();
      renderer.dispose();
      if (renderer.forceContextLoss) renderer.forceContextLoss();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    },
  };
  return api;
}

