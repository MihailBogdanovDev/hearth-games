// @ts-check
// Neon 3D (docs/26): the live three.js big screen for Couch Cup. screen/index.js loads this on the first state and lets it draw the world (court, crew, ball, camera) on a WebGL canvas under its own transparent 2D HUD canvas.
// Nothing here owns the match: index.js hands over each frame's state (live, replay clip or celebration) and the server events.
// If WebGL or an asset fails, createNeon3d rejects (or `ok` turns false on a lost context) and index.js shows "3D not available on this device".

import { THREE } from "./three.js";
import { CLIPS_NEEDED, cuesFromStates, cuesInClip } from "./anim3d.js";
import { FOV, sceneScale, toScene, fromScene, ndc, groundAt, broadcastShot, pickShot, celebrateShot, behindGoalShot, createRig, stepRig, shotKind } from "./cam3d.js";
import { createCourt } from "./court3d.js";
import { createActors, makeInPlace, CHARS } from "./actors3d.js";
import { createDribble, stepDribble } from "./dribble3d.js";
import { IMPACT_R, METEOR_WARN } from "../events.js";
import { createPacer } from "./pace.js";
import { loadSkin } from "./crew-pick.js";
import { releaseShared } from "./release.js";
// comic.js (the default look, docs/30 §8) is imported only when Comic is on: with ?look=plain none of it loads and nothing below changes

const RIPPLE_LEN = 1.2;
/** Pixel ratio ceiling (docs/26: ≤ 2); the loop lowers it if frames run long. */
const MAX_RATIO = 2;

/** Load the crew: six skins + the trimmed animation file, clips made in-place and checked against what anim3d may ask for.
 * @param {string} base folder URL of assets/crew3d/ @param {"v1" | "v2"} [crew] the skins (crew-pick.js) */
export async function loadCrew(base, crew = "v1") {
  const loader = new THREE.GLTFLoader();
  const get = (/** @type {string} */ f) => loader.loadAsync(new URL(f, base).href);
  // celebrate.glb (the six personal celebrations, docs/32 §8) is optional: a failed load warns once and the actors fall back to MX_Victory
  const celebrate = get("celebrate.glb").catch((/** @type {any} */ err) => { console.warn("couch cup: celebrate.glb failed to load, using the shared celebration.", err instanceof Error ? err.message : err); return null; });
  /** @type {Set<string>} the characters whose v2 skin really loaded (a failed one falls back to v1 and stays out) */ const v2 = new Set();
  const skin = (/** @type {string} */ c) => loadSkin((p) => get(`../${p}`).then((/** @type {any} */ g) => (p.startsWith("crew3d_v2/") && v2.add(c), g)), c, crew); // skin paths are under assets/, one folder up
  const [anims, cel, ...list] = await Promise.all([get("anims.glb"), celebrate, ...CHARS.map(skin)]);
  const skins = /** @type {Record<string, any>} */ (Object.fromEntries(CHARS.map((c, i) => [c, list[i]])));
  let hips = null; // every skin shares the rig, so any one gives the hips' rest pose
  list[0].scene.traverse((/** @type {any} */ o) => { if (o.name === "DEF-hips") hips = o; });
  if (!hips) throw new Error("crew3d: skin has no DEF-hips bone");
  // in place like the rest: the hips lose their horizontal travel and keep the vertical (Dart's hop survives, the clips move nothing sideways)
  const clips = makeInPlace([...anims.animations, ...(cel ? cel.animations : [])], /** @type {any} */ (hips).position);
  const missing = CLIPS_NEEDED.filter((n) => !clips.some((/** @type {any} */ c) => c.name === n));
  if (missing.length) throw new Error(`crew3d: anims.glb is missing ${missing.join(", ")}`);
  return { skins, clips: Object.fromEntries(clips.map((/** @type {any} */ c) => [c.name, c])), v2 };
}

/** @param {any} gltf */
function disposeGltf(gltf) {
  gltf.scene.traverse((/** @type {any} */ o) => {
    if (o.geometry) o.geometry.dispose();
    for (const m of o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []) m.dispose();
  });
}

/**
 * @param {HTMLElement} root the screen's mount element; the WebGL canvas goes underneath its other children
 * @param {import("./cam3d.js").Dims} dims the court as the state describes it
 * @param {{ base: string, safeName: (n: unknown, max: number) => string, onLost?: () => void, comic?: boolean, reduced?: () => boolean, crew?: "v1" | "v2" }} opts crew: the skins (v2 unless ?crew=v1); comic: the Comic look (index.js passes true unless ?look=plain); reduced: prefers-reduced-motion (no hit burst)
 */
export async function createNeon3d(root, dims, opts) {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute; inset:0; display:block; width:100%; height:100%;";
  /** @type {typeof import("./comic.js") | null} */ let comicMod = null;
  if (opts.comic) { try { comicMod = await import("./comic.js"); } catch (err) { console.warn("couch cup: comic.js failed to load, drawing plain.", err instanceof Error ? err.message : err); } }
  // the Comic look has its own 4x MSAA target: a multisampled canvas as well would pay for the anti-aliasing twice
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !comicMod, alpha: false, powerPreference: "high-performance" });
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
  /** @type {Awaited<ReturnType<typeof loadCrew>>} */ let assets;
  try { assets = await loadCrew(opts.base, opts.crew); } catch (err) { renderer.dispose(); throw err; }
  if (root.firstChild && root.insertBefore) root.insertBefore(canvas, root.firstChild); else root.appendChild(canvas);

  const camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.1, 240);
  const comic = comicMod ? comicMod.createComic({ renderer }) : null;
  // one fence per 3D frame: while the GPU still has MAX_IN_FLIGHT of them queued, index.js waits a moment before the next frame (pace.js, task 17)
  const pacer = createPacer(typeof renderer.getContext === "function" ? renderer.getContext() : null);
  const bursts = comicMod ? comicMod.createBursts({ reduced: opts.reduced }) : null; // the one drawn hit burst (its own scene, drawn after the post pass)
  const courtOpts = comic ? { comic: true } : undefined; // Comic: bolder meteor ring (court3d.js)
  let court = createCourt(dims, courtOpts), actors = createActors({ scene: court.scene, assets, blob: court.blob }), dribble = createDribble();
  let dimsKey = `${dims.w}x${dims.h}`, curDims = dims;
  const rig = createRig();
  let W = 1, H = 1, aspect = 16 / 9, ratio = Math.min(MAX_RATIO, globalThis.devicePixelRatio || 1), lost = false, closed = false, hidden = false, lookKey = "";
  let lastKind = "", lastPass = -1, lastTc = -1, dark = 0, warmedKey = "", primePending = false;
  /** @type {{ springMs: number, fps: number, ratio: number, frames: number, ms: number, lowered: number, cast: Record<string, any>, ball: null | Record<string, any>, project: (x: number, y: number, z?: number) => { x: number, y: number, d: number, s: number } }} */
  const stats = { springMs: 0, fps: 0, ratio, frames: 0, ms: 0, lowered: 0, cast: {}, ball: null, project: (x, y, z) => api.project(x, y, z) };
  /** @type {any} */ (stats).pace = pacer.stats; // frames that waited for the GPU / fence sets dropped (diagnostics)
  if (comic) { /** @type {any} */ (stats).comic = comic.stats; /** @type {any} */ (stats).comicApi = comic; } // Comic: patched / primed counts (diagnostics)
  /** @type {any} */ (globalThis).__couch3d = stats; // diagnostics only: the fps and pixel ratio the loop is running at, and (docs/27 §7.2) what each body plays
  canvas.addEventListener("webglcontextlost", (e) => { if (closed) return; e.preventDefault(); lost = true; if (opts.onLost) opts.onLost(); }); // closed: dispose() dropped the context itself

  /** (Re)build the scene when the court's size changes (it never does mid-match). @param {import("./cam3d.js").Dims} d */
  function ensureCourt(d) {
    const key = `${d.w}x${d.h}`;
    if (key === dimsKey) return;
    actors.dispose(); court.dispose();
    court = createCourt(d, courtOpts); actors = createActors({ scene: court.scene, assets, blob: court.blob }); dribble = createDribble(); dimsKey = key; curDims = d; warmedKey = ""; primePending = false;
  }

  /** Plain look, once per court (the first frame with a cast: the rims belong to the actors): three bakes a program per material variant on its first draw, and the things a match shows late (rims, spotlight pools, beams, meteors,
   * blasts) are hidden, so they would compile mid-play (a 40-50 ms frame). So draw everything once, hidden or off screen included. A real draw: ANGLE links on the first draw, compile() is not enough. The real frame is drawn right over it. */
  function primePlain() {
    /** @type {any[]} */ const shown = [];
    /** @type {[any, boolean][]} */ const culled = [];
    court.scene.traverse((/** @type {any} */ o) => { if (o.visible === false) { o.visible = true; shown.push(o); } if (o.isMesh || o.isSprite) { culled.push([o, o.frustumCulled]); o.frustumCulled = false; } });
    renderer.render(court.scene, camera);
    for (const o of shown) o.visible = false;
    for (const [o, c] of culled) o.frustumCulled = c;
  }
  /** What the Comic look keeps flat and clean (no halftone, no night lift): the cast, the ball and the effects: everything but the court itself. */
  const cleanRoots = () => [...court.ballNodes, ...court.fxNodes, ...[...actors.actors.values()].flatMap((a) => [a.holder, a.shadow, a.ring, a.rim])];
  /** The scene point of a sim point, for the hit burst. @param {number} x @param {number} y @param {number} z */
  const sceneOf = (x, y, z) => toScene(curDims, x, y, z);

  /** What screen/perf.js (?perf=1) needs: the renderer and the (current) scene, and how to group drawables for the breakdown. */
  const perf = {
    renderer,
    get scene() { return court.scene; },
    ...(comic ? { extra: () => comic.perfExtra() } : {}), // the Comic target's memory and its post draw, which renderer.info and the scene walk cannot see
    spec: {
      names: ["court", "characters", "ball", "fx"], fallback: "court",
      roots: () => {
        /** @type {Map<any, string>} */ const m = new Map();
        for (const a of actors.actors.values()) for (const o of [a.holder, a.shadow, a.ring, a.rim]) m.set(o, "characters");
        for (const o of court.ballNodes) m.set(o, "ball");
        for (const o of court.fxNodes) m.set(o, "fx");
        return m;
      },
    },
  };

  const api = {
    canvas,
    get ok() { return !lost; },
    stats, perf,
    /** @param {number} w @param {number} h @param {number} dpr CSS size and device ratio */
    resize(w, h, dpr) {
      const r = Math.min(dpr || 1, ratio, MAX_RATIO);
      if (w === W && h === H && r === renderer.getPixelRatio()) return;
      W = w; H = h; aspect = w / h;
      renderer.setPixelRatio(r); renderer.setSize(w, h, false);
      camera.aspect = aspect; camera.updateProjectionMatrix();
    },
    /** Is the GPU still busy with MAX_IN_FLIGHT of our frames? Then index.js waits WAIT_MS before drawing (pace.js). @param {number} now ms */
    gpuBehind(now) { return !lost && !hidden && pacer.behind(now); },
    /** Show or hide the WebGL canvas (hidden until the renderer is usable). @param {boolean} on */
    show(on) { if (hidden === !on) return; hidden = !on; canvas.style.display = on ? "block" : "none"; },
    /** A desaturating CSS filter for replays and Gamebreakers (the 2D HUD canvas can't blend over WebGL). @param {number} sat 1 = none */
    look(sat) {
      const key = sat >= 0.999 ? "" : `saturate(${sat.toFixed(2)})`;
      if (key !== lookKey) { lookKey = key; canvas.style.filter = key; }
    },
    /** Server events → one-shot clips. @param {any} e @param {any} st */
    onEvent(e, st) {
      actors.cueEvent(e, st);
      if (e && e.t === "meteor" && Number.isFinite(e.x) && Number.isFinite(e.y)) { const p = toScene(curDims, e.x, e.y); court.impact(p.x, p.z); } // Street Events: the blast flash, shock ring and scorch
      bursts?.event(e, sceneOf);
    },
    /** Raw consecutive live states → inferred cues (lunges, receives, keeper catches and throws). @param {any} prev @param {any} cur */
    onState(prev, cur) { actors.cue(cuesFromStates(prev, cur)); },
    /** Where a sim point lands on screen (CSS px), its depth and px-per-sim-unit; d ≤ 0 = behind the camera.
     * @param {number} x @param {number} y @param {number} [z] */
    project(x, y, z = 0) {
      const p = toScene(curDims, x, y, z), n = ndc(rig, aspect, p), k = sceneScale(curDims).k;
      return { x: (n.x * 0.5 + 0.5) * W, y: (0.5 - n.y * 0.5) * H, d: n.d, s: (H / (2 * n.d * Math.tan((rig.fov * Math.PI) / 360))) * k };
    },
    /** The sim x range the bottom of the frame shows, for the minimap's view box. @returns {[number, number]} */
    visibleX() {
      const a = groundAt(rig, aspect, -1, -0.6), b = groundAt(rig, aspect, 1, -0.6);
      return [a ? fromScene(curDims, a.x, 0).x : 0, b ? fromScene(curDims, b.x, 0).x : curDims.w];
    },
    /**
     * Draw one frame.
     * @param {{ st: any, dims: import("./cam3d.js").Dims, dt: number, clock: number, rp: { pass: number, tc: number } | null, clip: { frames: { t: number, s: any }[], team: string } | null,
     *   focus: { x: number, y: number } | null, shake: { x: number, y: number }, ripple: { side: "left" | "right", t: number } | null, camSnap: boolean }} f
     */
    frame(f) {
      if (lost || hidden) return;
      ensureCourt(f.dims);
      const { st, dims: d } = f, k = sceneScale(d).k;
      // replay: sim time is the clip's, so slow-mo slows the cast too; events aren't buffered, so cues are inferred from the clip's frames
      let animDt = f.dt;
      if (f.rp && f.clip) {
        animDt = lastTc >= 0 && f.rp.tc >= lastTc ? Math.min(0.1, f.rp.tc - lastTc) : 0;
        if (lastTc >= 0) actors.cue(cuesInClip(f.clip.frames, lastTc, f.rp.tc));
        lastTc = f.rp.tc;
      } else lastTc = -1;
      const kind = shotKind(st.phase, f.rp);
      const snap = f.camSnap || kind !== lastKind || (f.rp ? f.rp.pass !== lastPass : false);
      lastKind = kind; lastPass = f.rp ? f.rp.pass : -1;
      actors.sync(st, { dims: d, dt: f.dt, animDt, clock: f.clock, snap, cam: rig.pos, safeName: opts.safeName });
      stats.cast = actors.diag();
      stats.springMs += (actors.springMs() - stats.springMs) * 0.05;   // EMA of the per-frame spring time (the budget check reads it)

      // Street Events (events.js): lights out, ceiling spotlights, meteor warnings, big goals — all from the state, so every screen matches
      {
        const ev = st.ev, play = st.phase === "play" || st.phase === "golden", blackout = !!ev && ev.kind === "blackout" && play && !f.rp;
        let want = 0;
        if (blackout && ev.stage === "live") want = 1;
        else if (blackout && ev.stage === "warn" && ev.left < 0.9) want = Math.sin(ev.left * 38) > 0 ? 0.55 : 0; // the lights flicker as the countdown ends
        dark = Math.abs(want - dark) < 0.003 ? want : dark + (want - dark) * Math.min(1, f.dt * (want > dark ? 7 : 3));
        actors.setDark(dark);
        const spots = blackout && ev.stage === "live" ? (ev.sp || []).map((/** @type {any} */ o) => {
          const p = toScene(d, o.x, o.y);
          return { x: p.x, z: p.z, a: Math.min(1, Math.max(0, o.d - o.t) / 0.07) * Math.min(1, o.t / 0.3) };
        }) : [];
        const sky = ev && ev.kind === "meteor" && ev.stage === "live" && play && !f.rp ? (ev.m || []).map((/** @type {any} */ o) => {
          const p = toScene(d, o.x, o.y);
          return { x: p.x, z: p.z, u: 1 - o.t / METEOR_WARN };
        }) : [];
        const big = ev && ev.kind === "biggoal" ? { w: ev.gw || 1, h: ev.gh || 1 } : { w: 1, h: 1 };
        court.setEvent({ dark, spots, meteors: sky, goal: big, dt: f.dt, rad: IMPACT_R * k });
      }

      const bp = toScene(d, st.ball.x, st.ball.y, st.ball.z || 0);
      // the drawn ball: knocked on at the carrier's feet while he has it, the sim ball otherwise (dribble3d.js, docs/27 §3)
      if (snap) dribble = createDribble();
      const simBall = { x: bp.x, y: bp.y + court.R, z: bp.z }, car = actors.carrier(st);
      const dr = car ? car.actor.drive : null;
      const ball = stepDribble(dribble, { owner: car && !(dr && dr.sliding) ? car.id : null, x: dr ? dr.x : NaN, z: dr ? dr.z : NaN, yaw: dr ? dr.yaw : 0, speed: dr ? dr.speed : 0, toes: dr ? dr.toes : null, clip: dr ? dr.clip : "", u: dr ? dr.u : 0, period: dr ? dr.period : 1, trick: dr ? dr.trick : false, sim: simBall, R: court.R }, animDt);
      const drawn = dribble.owner !== null || dribble.off;
      court.setBall({ x: ball.x, y: ball.y, z: ball.z }, drawn ? { x: ball.vx, z: ball.vz } : { x: (st.ball.vx || 0) * k, z: (st.ball.vy || 0) * k }, animDt);
      stats.ball = car && dribble.owner !== null ? { owner: car.id, toe: +car.actor.toeGap(ball).toFixed(3), bone: +car.actor.toeGapBone(ball).toFixed(3), clear: +car.actor.clearance(ball, court.R).toFixed(3), sim: +Math.hypot(ball.x - simBall.x, ball.z - simBall.z).toFixed(3), r: dr ? +Math.hypot(ball.x - dr.x, ball.z - dr.z).toFixed(3) : 0, touches: dribble.touches, band: dribble.band } : null;

      /** @type {import("./cam3d.js").Shot} */ let shot;
      const bs = { x: bp.x, z: bp.z, vx: (st.ball.vx || 0) * k };
      if (kind === "pick") shot = pickShot(d, f.clock, aspect);
      else if (kind === "celebrate" && f.focus) shot = celebrateShot(toScene(d, f.focus.x, f.focus.y));
      else if (kind === "behind") shot = behindGoalShot(d, bs, f.clip && f.clip.team === "blue" ? "blue" : "red");
      else shot = broadcastShot(d, bs, aspect);
      stepRig(rig, shot, f.dt, snap, kind === "behind" ? 6 : kind === "celebrate" ? 4 : 3);
      camera.position.set(rig.pos.x + f.shake.x * 0.01, rig.pos.y + f.shake.y * 0.01, rig.pos.z);
      camera.lookAt(rig.tgt.x, rig.tgt.y, rig.tgt.z);
      if (Math.abs(camera.fov - rig.fov) > 0.01) { camera.fov = rig.fov; camera.updateProjectionMatrix(); }

      if (f.ripple) { const amp = 0.25 * (f.ripple.t / RIPPLE_LEN); court.ripple(f.ripple.side, amp, f.clock); } else { court.ripple("left", 0, 0); court.ripple("right", 0, 0); }
      if (comic && bursts) {
        const live = st.phase === "play" || st.phase === "golden";
        if (live && !f.rp) bursts.state(st.ball, st.pitch || d, sceneOf);
        bursts.tick(f.dt);
        comic.patchScene(court.scene, cleanRoots()); comic.patchScene(bursts.scene); // what is new since last frame (before the warm-up, so it compiles the Comic shaders)
        if (warmedKey !== dimsKey) { // once per court: compile everything the scene holds, then (frames later) draw each program variant once, before the first kick-off
          warmedKey = dimsKey;
          comic.warm(court.scene, camera, [bursts.scene]).then(() => { primePending = true; }).catch(() => { /* a failed warm-up only means the compile happens on first use */ });
        }
        if (primePending) { primePending = false; comic.primeStart(court.scene, [bursts.scene]); }
        if (comic.priming) comic.primeStep(camera); // before begin(): that clears the target, and the post pass overdraws the canvas pixel
        comic.begin();
        comic.draw(court.scene, camera);
        comic.finish(W, H);
        if (bursts.active) comic.overlay(bursts.scene, camera, W, H); // the hit burst, over the finished picture
      } else { if (warmedKey !== dimsKey && actors.actors.size > 0) { warmedKey = dimsKey; primePlain(); } renderer.render(court.scene, camera); }
      pacer.submitted();

      // keep ~60 fps: if 90 frames average slower than 24 ms, step the pixel ratio down (never below 1)
      if (f.dt > 0) { stats.ms += f.dt * 1000; stats.frames++; stats.fps += (1 / f.dt - stats.fps) * 0.05; }
      if (stats.frames >= 90) {
        if (stats.ms / stats.frames > 24 && ratio > 1) { ratio = Math.max(1, ratio - 0.5); stats.lowered++; }
        stats.ratio = ratio; stats.ms = 0; stats.frames = 0;
      }
    },
    dispose() {
      closed = true;
      if (/** @type {any} */ (globalThis).__couch3d === stats) /** @type {any} */ (globalThis).__couch3d = undefined; // it reaches the whole match
      releaseShared(renderer, [court.scene]);
      actors.dispose(); court.dispose(); bursts?.dispose(); comic?.dispose(); pacer.dispose();
      for (const g of Object.values(assets.skins)) disposeGltf(g);
      renderer.dispose();
      if (renderer.forceContextLoss) renderer.forceContextLoss();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    },
  };
  return api;
}
