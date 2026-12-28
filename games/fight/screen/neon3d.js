// @ts-check
// Bonk Brawl 3D (docs/34 §7): the live three.js big screen. index.js loads this on the first state and hands over each frame's state (live or replay) and the
// server events; this draws the arena, the fighters, the projectiles and the side-on camera on a WebGL canvas. Nothing here owns the match.
// If WebGL or an asset fails, createNeon3d rejects (or `ok` turns false on a lost context) and index.js shows loadingFailedMessage: there is no 2D fallback.
// comic.js (the default look, docs/30 §8) is imported only when the Comic look is on: with ?look=plain none of it loads and nothing below changes.

import { THREE } from "./three.js";
import { CLIPS_NEEDED } from "./anim3d.js";
import { sideCam, ultCam } from "./cam3d.js";
import { sceneCam } from "./scenes.js";
import { createArena } from "./arena3d.js";
import { createActors, CHARS } from "./actors3d.js";
import { loadSkin } from "./crew-pick.js";
import { releaseShared } from "./release.js";

export const loadingFailedMessage = "3D not available on this device";
/** The Comic look is the default; ?look=plain turns it off. @param {string} search location.search @returns {"comic" | "plain"} */
export const lookOf = (search) => (new URLSearchParams(search).get("look") === "plain" ? "plain" : "comic");

/** Pixel ratio ceiling (docs/26: ≤ 2); the loop lowers it if frames run long. */
const MAX_RATIO = 2;

/** Load the cast and the clips: six skins, anims.glb + poses.glb (+ celebrate.glb, optional), clips.json; the additive clips made additive; show.glb joins later (`loadShow`).
 * @param {string} base folder URL of assets/ (crew3d/ is inside it) @param {"v1" | "v2"} [crew] the skins (crew-pick.js) */
export async function loadCrew(base, crew = "v1") {
  const loader = new THREE.GLTFLoader();
  const get = (/** @type {string} */ f) => loader.loadAsync(new URL(f, base).href);
  const celebrate = get("crew3d/celebrate.glb").catch((/** @type {any} */ err) => { console.warn("bonk brawl: celebrate.glb failed to load.", err instanceof Error ? err.message : err); return null; });
  const metaP = fetch(new URL("clips.json", base).href).then((r) => { if (!r.ok) throw new Error(`clips.json ${r.status}`); return r.json(); });
  /** @type {Set<string>} the characters whose v2 skin really loaded (a failed one falls back to v1 and stays out) */ const v2 = new Set();
  const skin = (/** @type {string} */ c) => loadSkin((path) => get(path).then((/** @type {any} */ g) => (path.startsWith("crew3d_v2/") && v2.add(c), g)), c, crew);
  const [anims, poses, cel, meta, ...list] = await Promise.all([get("anims.glb"), get("poses.glb"), celebrate, metaP, ...CHARS.map(skin)]);
  const skins = /** @type {Record<string, any>} */ (Object.fromEntries(CHARS.map((c, i) => [c, list[i]])));
  /** @type {Record<string, any>} */ const clips = {};
  const addClips = (/** @type {any[]} */ cs) => {
    for (const c of cs) {
      if (meta[c.name] && meta[c.name].additive) { const n = c.clone(); THREE.AnimationUtils.makeClipAdditive(n); clips[c.name] = n; } else clips[c.name] = c;
    }
  };
  addClips([...anims.animations, ...poses.animations, ...(cel ? cel.animations : [])]);
  const missing = CLIPS_NEEDED.filter((n) => !clips[n] && !/^FT_(Win|Lose|Taunt|Flex)$/.test(n)); // those are in show.glb (loadShow)
  if (missing.length) throw new Error(`bonk brawl: clips missing from anims.glb / poses.glb: ${missing.join(", ")}`);
  return { skins, clips, meta, v2, loadShow: () => get("show.glb").then((/** @type {any} */ s) => addClips(s.animations)).catch((/** @type {any} */ err) => console.warn("bonk brawl: show.glb failed to load.", err instanceof Error ? err.message : err)) };
}

/** Free a loaded skin: geometries, materials and the textures they hold. @param {any} gltf */
export function disposeGltf(gltf) {
  gltf.scene.traverse((/** @type {any} */ o) => {
    if (o.geometry) o.geometry.dispose();
    for (const m of o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []) {
      for (const k of ["map", "emissiveMap", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "alphaMap"]) if (m[k] && m[k].dispose) m[k].dispose();
      m.dispose();
    }
  });
}

/**
 * @param {HTMLElement} root the screen's mount element; the WebGL canvas goes underneath its other children
 * @param {{ base: string, onLost?: () => void, comic?: boolean, crew?: "v1" | "v2" }} opts base: URL of games/fight/assets/; comic: the Comic look (index.js passes true unless ?look=plain); crew: the skins (v2 unless ?crew=v1)
 */
export async function createNeon3d(root, opts) {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute; inset:0; display:block; width:100%; height:100%;";
  /** @type {typeof import("./comic.js") | null} */ let comicMod = null;
  if (opts.comic) { try { comicMod = await import("./comic.js"); } catch (err) { console.warn("bonk brawl: comic.js failed to load, drawing plain.", err instanceof Error ? err.message : err); } }
  // the Comic look has its own 4x MSAA target: a multisampled canvas as well would pay for the anti-aliasing twice
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !comicMod, alpha: false, powerPreference: "high-performance" });
  try { return await build(root, opts, canvas, renderer, comicMod); } catch (err) { try { renderer.dispose(); } catch { /* nothing more to free */ } throw err; } // any failure while building frees the renderer
}

/** @param {HTMLElement} root @param {{ base: string, onLost?: () => void, comic?: boolean, crew?: "v1" | "v2" }} opts @param {HTMLCanvasElement} canvas @param {any} renderer @param {typeof import("./comic.js") | null} comicMod */
async function build(root, opts, canvas, renderer, comicMod) {
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1;
  const assets = await loadCrew(opts.base, opts.crew);
  if (renderer.info) renderer.info.autoReset = false; // the Comic look renders several passes a frame: count them all (reset at the top of frame())
  if (root.firstChild && root.insertBefore) root.insertBefore(canvas, root.firstChild); else root.appendChild(canvas);
  assets.loadShow(); // win, lose, taunts: lazily, the match starts without them

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 200);
  const comic = comicMod ? comicMod.createComic({ renderer }) : null;
  const arena = createArena(scene, { comic: !!comic });
  const actors = createActors({ scene, assets });
  let W = 1, H = 1, aspect = 16 / 9, ratio = Math.min(MAX_RATIO, globalThis.devicePixelRatio || 1), lost = false, closed = false, hidden = false, warmedKey = "", primePending = false, shown = false;
  /** @type {import("./cam3d.js").Shot | null} */ let rig = null;
  /** @type {{ springMs: number, fps: number, ratio: number, frames: number, ms: number, lowered: number, draws: number, arenaDraws: number, cast: Record<string, any>, actors: Map<string, any>, comic?: any, comicApi?: any }} */
  const stats = { springMs: 0, fps: 0, ratio, frames: 0, ms: 0, lowered: 0, draws: 0, arenaDraws: arena.draws, cast: {}, actors: actors.actors };
  if (comic) { stats.comic = comic.stats; stats.comicApi = comic; }
  /** @type {any} */ (globalThis).__brawl3d = stats; // diagnostics only (fps, pixel ratio, what each fighter plays); tests and the headless check read it
  canvas.addEventListener("webglcontextlost", (e) => { if (closed) return; e.preventDefault(); lost = true; if (opts.onLost) opts.onLost(); }); // closed: dispose() dropped the context itself

  /** Plain look, once (the first frame with fighters): three bakes a program per material variant on its first draw, so draw everything once, hidden or off screen included. */
  function primePlain() {
    /** @type {[any, boolean][]} */ const culled = [];
    scene.traverse((/** @type {any} */ o) => { if (o.isMesh || o.isSprite) { culled.push([o, o.frustumCulled]); o.frustumCulled = false; } });
    renderer.render(scene, camera);
    for (const [o, c] of culled) o.frustumCulled = c;
  }
  /** What the Comic look keeps flat and clean (no halftone, no night lift): the fighters. */
  const cleanRoots = () => [...actors.actors.values()].flatMap((a) => [a.holder, a.shadow]).concat([actors.props.group]);

  const api = {
    canvas,
    get ok() { return !lost; },
    stats,
    /** @param {number} w @param {number} h @param {number} dpr CSS size and device ratio */
    resize(w, h, dpr) {
      const r = Math.min(dpr || 1, ratio, MAX_RATIO);
      if (w === W && h === H && r === renderer.getPixelRatio()) return;
      W = w; H = h; aspect = w / h;
      renderer.setPixelRatio(r); renderer.setSize(w, h, false);
      camera.aspect = aspect; camera.updateProjectionMatrix();
    },
    /** Show or hide the WebGL canvas. @param {boolean} on */
    show(on) { if (hidden === !on) return; hidden = !on; canvas.style.display = on ? "block" : "none"; },
    /** A server event -> one-shot clips. @param {any} e */
    onEvent(e) { actors.onEvent(e); },
    /** Draw one frame. `st` the broadcast state (live, or an old one during the KO replay); `animDt` the animation clock (slow in a replay); `zoom` 0..1 the zoom-punch toward `at`
     * (the KO); `cine` the ult cinematic runs: the victim holds the hit pose (anim3d); `ult` { t, att, def } puts the scripted ult shot (cam3d ultCam) on the camera and plays the attacker's finisher at t;
     * `shake` fighter id -> metres of hit-stop shake; `newest` the state poses are chosen from when `st` has its bodies elsewhere; `cheer` 0..1 the crowd; `show` fighter id -> show clip.
     * @param {{ st: any, newest?: any, dt: number, animDt?: number, clock: number, snap?: boolean, back?: boolean, zoom?: number, at?: { x: number, y?: number }, cine?: boolean, ult?: { t: number, att: { x: number, y?: number }, def: { x: number, y?: number } } | null, shake?: Record<string, number>, cheer?: number, show?: Record<string, string> }} f */
    frame(f) {
      if (lost || hidden) return;
      if (renderer.info && renderer.info.reset) renderer.info.reset();
      const st = f.st, fs = st.fighters || [];
      actors.sync(st, { newest: f.newest, dt: f.dt, animDt: f.animDt, snap: f.snap, back: f.back, show: f.show, cine: f.cine, cineT: f.ult ? f.ult.t : undefined, shake: f.shake });
      stats.cast = actors.diag();
      stats.springMs += (actors.springMs() - stats.springMs) * 0.05;
      arena.update(f.dt, { cheer: f.cheer, clock: f.clock });

      // the two on stage: one per side (Tag benches the other), the camera frames them
      const live = fs.filter((/** @type {any} */ x) => x.active !== false);
      const pa = live.find((/** @type {any} */ x) => x.side === "a") ?? live[0], pb = live.find((/** @type {any} */ x) => x.side === "b") ?? live[1];
      const a = pa ? { x: pa.x, y: pa.y } : { x: -1.5, y: 0 }, b = pb ? { x: pb.x, y: pb.y } : { x: 1.5, y: 0 };
      const goal = f.ult ? sceneCam(live.find((/** @type {any} */ x) => x.state === "ult")?.char ?? "", f.ult.t, f.ult.att, f.ult.def, aspect) ?? ultCam(f.ult.t, f.ult.att, f.ult.def) : sideCam(a, b, { aspect, zoom: f.zoom ?? 0, at: f.at });
      if (!rig || f.snap || f.ult) rig = goal; // a cut (replay, the ult shot, first frame): no easing
      else { const k = 1 - Math.exp(-f.dt * 5), L = (/** @type {number} */ p, /** @type {number} */ q) => p + (q - p) * k; rig = { pos: { x: L(rig.pos.x, goal.pos.x), y: L(rig.pos.y, goal.pos.y), z: L(rig.pos.z, goal.pos.z) }, target: { x: L(rig.target.x, goal.target.x), y: L(rig.target.y, goal.target.y), z: L(rig.target.z, goal.target.z) }, fov: L(rig.fov, goal.fov) }; }
      camera.position.set(rig.pos.x, rig.pos.y, rig.pos.z);
      camera.lookAt(rig.target.x, rig.target.y, rig.target.z);
      if (Math.abs(camera.fov - rig.fov) > 0.01) { camera.fov = rig.fov; camera.updateProjectionMatrix(); }

      if (comic) {
        comic.patchScene(scene, cleanRoots()); // what is new since last frame (before the warm-up, so it compiles the Comic shaders)
        if (actors.actors.size > 0 && warmedKey !== actors.sig()) {
          warmedKey = actors.sig(); // a new cast (a match with other animals / corners) is warmed before the fight, not compiled mid-fight
          comic.warm(scene, camera, []).then(() => { primePending = true; }).catch(() => { /* a failed warm-up only means the compile happens on first use */ });
        }
        if (primePending) { primePending = false; comic.primeStart(scene, []); }
        if (comic.priming) comic.primeStep(camera); // before begin(): that clears the target
        comic.begin(); comic.draw(scene, camera); comic.finish(W, H);
      } else { if (actors.actors.size > 0 && warmedKey !== actors.sig()) { warmedKey = actors.sig(); primePlain(); } renderer.render(scene, camera); }
      shown = true;
      if (renderer.info && renderer.info.render) stats.draws = renderer.info.render.calls;

      // keep ~60 fps: if 90 frames average slower than 24 ms, step the pixel ratio down (never below 1)
      if (f.dt > 0) { stats.ms += f.dt * 1000; stats.frames++; stats.fps += (1 / f.dt - stats.fps) * 0.05; }
      if (stats.frames >= 90) {
        if (stats.ms / stats.frames > 24 && ratio > 1) { ratio = Math.max(1, ratio - 0.5); stats.lowered++; }
        stats.ratio = ratio; stats.ms = 0; stats.frames = 0;
      }
    },
    get drawn() { return shown; },
    /** A scene point (x along the ring, y up, z across it) as a fraction of the canvas, 0..1 from the top left, through the camera of the last frame; null behind it. @param {{ x: number, y: number, z: number }} p */
    project(p) {
      const v = new THREE.Vector3(p.x, p.y, p.z).project(camera);
      return v.z > 1 ? null : { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
    },
    dispose() {
      closed = true;
      if (/** @type {any} */ (globalThis).__brawl3d === stats) /** @type {any} */ (globalThis).__brawl3d = undefined; // it reaches the whole match
      releaseShared(renderer, [scene]);
      actors.dispose(); arena.dispose(); comic?.dispose();
      for (const g of Object.values(assets.skins)) disposeGltf(g);
      renderer.dispose();
      if (renderer.forceContextLoss) renderer.forceContextLoss();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    },
  };
  return api;
}
