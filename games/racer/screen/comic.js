// @ts-check
// The Comic look for Sofa Speedway (docs/30 §7, §8). The default look (index.js / renderer3d.js import it lazily); with `?look=plain` nothing
// here exists: no patched material, no render target, no extra pass.
//
//  - Materials stay three.js's own (MeshBasic / MeshStandard / Points / Sprite): onBeforeCompile swaps their output stage for display-space, posterised,
//    two-band colour (bands from three.js's direct diffuse light, so every real light still works), stepped fog, and a second output (view normal,
//    surface id, ink mask). A walk before each frame patches whatever is new (tracers, pooled objects) with a WeakSet to skip what is done.
//  - ONE 4x MSAA target with two colour attachments and a depth texture, sized to the drawing buffer; every viewport draws into it with
//    target.viewport / scissor (pixel-ratio multiplied, Y flipped), then ONE post pass per frame does ink and grade.
//  - The sky is a ShaderMaterial dome (it has no lights to honour); the minimap (orthographic) is drawn straight to the canvas after the post pass.
//  - Speed lines are drawn on the 2D HUD canvas; the hit burst is a pooled sprite in a scene of its own, drawn over each viewport after the post pass.
//  - Exposure (rally's dusk 0.22) is a uniform in the materials, not in the post pass as docs/30 §8 says: the post pass would dim the headlight pools, laser and tracers too,
//    and §7 wants those bright. No wind: the shipped tracks' trees are one mesh with their trunks, so it would sway the trunks (it waits for Phase 2, docs/30 §7).
// The GLSL is in comic-glsl.js. Everything pure (rects, fog steps, speed lines, the patch itself) is exported for tests.

import { THREE } from "./three.js";
import { LOOKS } from "./look.js";
import { fragPars, vertPars, vertBody, FRAG_OUT, POINTS_DISC, BG_VS, BG_FS, FS_VS, INK_FS, SKY_VS, SKY_FS } from "./comic-glsl.js";
import { toThree } from "./cam3d.js";

/** Ink colour #130E1D, never pure black (docs/30 §7). */
export const INK_HEX = 0x130e1d;
/** Hard shadow band tint, lit band tint, cream paper grade, halftone cell (px at 1080p), colour boost on flat / textured colours (docs/30 §7); mirrored in the GLSL. */
export const STYLE = { shadow: [0.60, 0.54, 0.86], lit: [1.02, 0.99, 0.90], paper: [1.0, 0.955, 0.84], dotPx: 7, satFlat: 1.38, satTextured: 1.12, inkPx: 1.15 };
/** Per look: sky bands, fog colour (the sky's horizon), the night lift. Authored in sRGB. */
export const PALETTE = {
  day: { zen: [0.06, 0.26, 0.86], mid: [0.16, 0.58, 0.98], hor: [0.80, 0.94, 1.0], fog: [0.74, 0.92, 1.0], gain: [1, 1, 1], lift: 0, fogNear: 100, fogFar: 520 },
  night: { zen: [0.04, 0.03, 0.20], mid: [0.10, 0.07, 0.38], hor: [0.42, 0.12, 0.50], fog: [0.17, 0.08, 0.36], gain: [0.80, 0.82, 1.0], lift: 0.14, fogNear: 60, fogFar: 200 },
};
/** What lies between split-screen viewports: the canvas clear colour the game has always used (0x05070f), written by the post pass. */
const GAP = [5 / 255, 7 / 255, 15 / 255];
const PRIME_PER_FRAME = 1; // one variant a frame: each new program costs its first-use link check (80 to 250 ms for the heavy ones), so no frame pays for more than one
const THRESHOLD = 0.35; // direct irradiance (intensity x cos) at which a surface counts as lit: the sun at ~8 degrees, a lamp ~9 m away

/** Fog distances of a look in the Comic (day: three hard steps from 100 m; night keeps the neon city readable). @param {"night" | "day"} look */
export const fogOf = (look) => ({ near: PALETTE[look === "night" ? "night" : "day"].fogNear, far: PALETTE[look === "night" ? "night" : "day"].fogFar });

// ---------- pure ----------

/** A CSS-pixel viewport rect (origin top-left, as viewportPlan makes it) as a render-target rect (origin bottom-left, times the pixel ratio):
 * the same Y flip the racer's viewport() does, but for target.viewport / scissor, which three.js never multiplies by the pixel ratio.
 * @param {{ x: number, y: number, w: number, h: number }} r @param {number} H canvas height in CSS px @param {number} ratio pixel ratio @param {{ w: number, h: number }} [size] drawing buffer, to clamp to */
export function targetRect(r, H, ratio, size) {
  const y = H - (r.y + r.h);
  const x0 = Math.round(r.x * ratio), y0 = Math.round(y * ratio), x1 = Math.round((r.x + r.w) * ratio), y1 = Math.round((y + r.h) * ratio);
  const mx = size ? size.w : Infinity, my = size ? size.h : Infinity;
  const a = Math.max(0, Math.min(mx, x0)), b = Math.max(0, Math.min(my, y0)), c = Math.max(a, Math.min(mx, x1)), d = Math.max(b, Math.min(my, y1));
  return { x: a, y: b, w: c - a, h: d - b };
}

/** The fog step the shaders use (cmFogStep): 0, 1/3, 2/3, then 1 from 95 % fog on, which is where rally3d's `visibility()` reads the dusk. @param {number} f 0..1 smoothstep(near, far, depth) */
export const fogStep = (f) => (f < 0.30 ? 0 : f < 0.62 ? 1 / 3 : f < 0.95 ? 2 / 3 : 1);

/** Rendering to a target skips tone mapping, so renderer.toneMappingExposure does nothing there: what a Comic material multiplies by instead. A look's own exposure is
 * what the plain game used for its tone mapper (Neutral / ACES), not a dimmer, so only a different value (rally's dusk 0.22) counts. @param {number} exposure @param {"night" | "day"} look */
export const exposureFor = (exposure, look) => (Math.abs(exposure - LOOKS[look === "night" ? "night" : "day"].exposure) < 1e-6 ? 1 : exposure);

/** Surface id 1/64 .. 60/64 from a string (a material's uuid): the ink is drawn where it changes. @param {string} s */
export function idOf(s) {
  let h = 7;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0;
  return (1 + (Math.abs(h) % 60)) / 64;
}

const DECAL = /^(marking|check_dark|kerb|boost_)/i;
/** The ground comes as a baked MeshBasic atlas and a lit vertex-coloured MeshStandard under it: one surface to the eye, so one id (else the seam between two greens is inked). */
const GROUND = /^(baked(\.\d+)?|ground(_\d+|\.\d+)?)$/i;
const ROAD = /^baked_(road|deck)/i;
/** The world's foliage takes no halftone (research rule 6): a stipple on a canopy reads as noise. */
const FOLIAGE = /^world_vc_foliage$/i;
/** The generated world's clouds (unlit MeshBasic, `world_sky`): part of the sky, so no halftone and only a light outline. */
const SKYISH = /^world_sky$/i;
const ROAD_TINT = [0.96, 1.0, 1.22]; // asphalt reads cool violet-grey, so it stays readable against the green; and it is not posterised: its baked lightmap is low-res, and bands would show its texels

/** A mesh material's Comic flags, from what it is. Transparent things write ink alpha 0 (blending then leaves the ink target alone), glow (emissive or additive) is bright
 * and uninked, paint decals sit flat on the road and get no ink against it. @param {any} m @param {"basic" | "standard" | "points" | "sprite"} kind @param {{ clean?: boolean }} [o] */
export function flagsOf(m, kind, o = {}) {
  const name = String(m.name || "");
  const additive = m.blending === THREE.AdditiveBlending;
  const em = m.emissive && typeof m.emissiveIntensity === "number" ? (0.299 * m.emissive.r + 0.587 * m.emissive.g + 0.114 * m.emissive.b) * m.emissiveIntensity : 0;
  const glowSurface = kind === "standard" && em > 0.25;
  const transparent = !!m.transparent || (typeof m.opacity === "number" && m.opacity < 1) || kind === "points" || kind === "sprite";
  const ink = transparent ? 0 : SKYISH.test(name) ? 0.5 : DECAL.test(name) || glowSurface ? 0.86 : 1;
  return { id: idOf(GROUND.test(name) ? "ground" : m.uuid || name), ink, dots: o.clean || FOLIAGE.test(name) || SKYISH.test(name) ? 0 : 1, glow: (additive && kind !== "points") || glowSurface || kind === "sprite" ? 1 : 0, tint: ROAD.test(name) ? ROAD_TINT : [1, 1, 1], post: ROAD.test(name) ? 0 : 1,
    screen: additive && kind === "basic" ? 1 : 0 };
}

/** The shader source of `kind` with the Comic stages in: returns false (and leaves it as it was) when an include this relies on is missing, so a three.js bump fails loudly in a test.
 * @param {"basic" | "standard" | "points" | "sprite"} kind @param {{ vertexShader: string, fragmentShader: string }} shader */
export function patchShader(kind, shader) {
  let v = shader.vertexShader, f = shader.fragmentShader;
  const need = (/** @type {string} */ s, /** @type {string} */ from, /** @type {string} */ to) => { if (!s.includes(from)) throw new Error(`comic: ${kind} shader has no ${from}`); return s.replace(from, () => to); };
  try {
    if (kind === "points") f = need(f, "#include <map_particle_fragment>", POINTS_DISC);
    if (kind === "basic" || kind === "standard") { // points and sprites carry no ink data: their vertex shaders stay as they are
      v = need(v, "#include <common>", `#include <common>\n${vertPars(kind)}`);
      v = need(v, "#include <project_vertex>", `#include <project_vertex>\n${vertBody(kind)}`);
    }
    f = need(f, "#include <fog_pars_fragment>", `#include <fog_pars_fragment>\n${fragPars(kind)}`);
    f = need(f, "#include <opaque_fragment>", FRAG_OUT[kind]);
    for (const c of ["tonemapping_fragment", "colorspace_fragment", "fog_fragment"]) f = need(f, `#include <${c}>`, "");
    if (kind === "standard") f = need(f, "#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nmaterial.diffuseContribution = vec3(1.0);");
  } catch (e) { console.warn(String(e instanceof Error ? e.message : e)); return false; }
  shader.vertexShader = v; shader.fragmentShader = f;
  return true;
}

/** Dark tapered speed lines for one viewport, stepped at 12 fps like drawn animation, more and longer with speed. Pure: angles are radians about the viewport centre,
 * r0 / r1 are fractions of the half diagonal (the tip points at the centre, the wide end is outside). @param {number} level 0..1 @param {number} clock seconds */
export function speedLines(level, clock) {
  if (!(level > 0.05)) return [];
  const step = Math.floor(clock * 12), n = Math.round(10 + 30 * Math.min(1, level));
  /** @type {{ a: number, r0: number, r1: number, w: number, alpha: number }[]} */ const out = [];
  const h = (/** @type {number} */ i, /** @type {number} */ k) => { let x = Math.imul(step * 31 + i * 17 + k * 101 + 7, 2654435761) >>> 0; x ^= x >>> 15; x = Math.imul(x, 2246822519) >>> 0; x ^= x >>> 13; return (x >>> 0) / 4294967296; };
  for (let i = 0; i < n; i++) {
    const r0 = 0.60 + 0.20 * h(i, 1), len = (0.12 + 0.22 * h(i, 2)) * (0.6 + 0.6 * level);
    out.push({ a: (i / n) * Math.PI * 2 + (h(i, 3) - 0.5) * 0.35, r0, r1: Math.min(1.15, r0 + len), w: 0.0045 + 0.0045 * h(i, 4), alpha: 0.45 + 0.4 * level });
  }
  return out;
}

/** How hard the speed lines go: none below ~10 m/s, full at a boosted top speed (kart.js VTOP 30 x BOOST_CAP 1.35). @param {{ v?: number, boost?: number }} k */
export const speedLevel = (k) => Math.max(0, Math.min(1, ((Math.abs(Number(k.v) || 0) - 10) / 28) + (Number(k.boost) > 0 ? 0.25 : 0)));

/** Drawn on the HUD canvas before the HUD, but the HUD's panels are translucent: `avoid` (the panels, with their corner radius) is cut out of the clip, so no line shows through any of them.
 * @param {CanvasRenderingContext2D} g @param {{ x: number, y: number, w: number, h: number }} v @param {number} level 0..1 @param {number} clock @param {{ x: number, y: number, w: number, h: number, r?: number }[]} [avoid] */
export function drawSpeedLines(g, v, level, clock, avoid = []) {
  const lines = speedLines(level, clock);
  if (!lines.length) return;
  const cx = v.x + v.w / 2, cy = v.y + v.h * 0.52, R = Math.hypot(v.w, v.h) / 2, k = Math.max(0.5, Math.min(v.w, v.h) / 1080);
  g.save();
  g.beginPath(); g.rect(v.x, v.y, v.w, v.h);
  for (const a of avoid) { if (a.r && g.roundRect) g.roundRect(a.x, a.y, a.w, a.h, a.r); else g.rect(a.x, a.y, a.w, a.h); }
  g.clip("evenodd");
  g.fillStyle = "#130E1D";
  for (const l of lines) {
    const ca = Math.cos(l.a), sa = Math.sin(l.a), hw = l.w * R * 0.5 * (0.6 + k * 0.6);
    g.globalAlpha = l.alpha;
    g.beginPath();
    g.moveTo(cx + ca * R * l.r0, cy + sa * R * l.r0);                                    // the tip, toward the centre
    g.lineTo(cx + ca * R * l.r1 - sa * hw, cy + sa * R * l.r1 + ca * hw);
    g.lineTo(cx + ca * R * l.r1 + sa * hw, cy + sa * R * l.r1 - ca * hw);
    g.closePath(); g.fill();
  }
  g.restore();
}

// ---------- priming: the first real draw of every program variant, in the countdown ----------

/** Which drawables can share one priming draw: what three.js and ANGLE build a program variant from (object kind, instancing, skinning, and per material its type, blending,
 * transparency, side, map / light map / vertex colours / emissive map, fog, depth test, polygon offset), and the lights only a hidden ancestor brings. Over-approximate on purpose: a spare group costs one cheap draw.
 * @param {any} o */
export function primeKey(o) {
  const ms = Array.isArray(o.material) ? o.material : [o.material];
  // lights that count only while a hidden ancestor is shown (the podium stage's two): three.js bakes the light count into the program, so the same material is another variant there
  let hiddenLights = 0;
  for (let p = o.parent; p; p = p.parent) if (p.visible === false) p.traverse((/** @type {any} */ x) => { if (x.isLight) hiddenLights++; });
  const attrs = o.geometry && o.geometry.attributes ? Object.keys(o.geometry.attributes).sort().join(",") + (o.geometry.attributes.color ? o.geometry.attributes.color.itemSize : "") : "";
  return [o.type, hiddenLights, !!o.isInstancedMesh, !!o.isSkinnedMesh, !!(o.instanceColor), attrs, ...ms.map((/** @type {any} */ m) => m ? [m.type, m.blending, m.transparent, m.side, !!m.map, !!m.lightMap, !!m.emissiveMap, !!m.alphaMap, !!m.vertexColors, m.fog, m.depthTest, m.depthWrite,
    !!m.polygonOffset, JSON.stringify(m.defines || {}), !!m.flatShading, /^world_/.test(String(m.name || "")) ? m.name : "", m.userData && m.userData.comic ? m.userData.comic.kind : ""].join(":") : "none")].join("|");
}

/** One drawable per primeKey, from a scene (first one found). @param {any} root @returns {any[]} */
export function primeReps(root) {
  /** @type {Map<string, any>} */ const m = new Map();
  root.traverse((/** @type {any} */ o) => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.material) { const k = primeKey(o); if (!m.has(k)) m.set(k, o); } });
  return [...m.values()];
}

// ---------- the hit burst ----------

export const BURST_LIFE = 0.45, MAX_BURSTS = 4;
/** Scale of a burst over its life, stepped at 12 fps: a pop, a hold, a shrink. @param {number} t seconds since the hit */
export function burstScale(t) {
  if (t < 0 || t >= BURST_LIFE) return 0;
  const f = Math.floor(t * 12), table = [0.45, 1.2, 1.0, 1.0, 0.92, 0.5];
  return table[Math.min(table.length - 1, f)];
}

/** The drawn burst: a ragged cream star inside a yellow one, halftone dots, ink outline, "POW!" (canvas; null in tests). */
function burstTexture() {
  try {
    const c = document.createElement("canvas"); c.width = c.height = 256;
    const g = c.getContext("2d");
    if (!g) return null;
    const star = (/** @type {number} */ r0, /** @type {number} */ r1, /** @type {number} */ n, /** @type {number} */ rot) => {
      g.beginPath();
      for (let i = 0; i < n * 2; i++) { const a = rot + (i / (n * 2)) * Math.PI * 2, r = i % 2 ? r0 : r1 * (0.86 + 0.14 * ((i * 7) % 5) / 4); g.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); }
      g.closePath();
    };
    g.lineJoin = "miter"; g.lineWidth = 9; g.strokeStyle = "#130E1D";
    star(70, 122, 11, 0.2); g.fillStyle = "#FFF3C4"; g.fill(); g.stroke();
    star(50, 92, 11, 0.2); g.fillStyle = "#FFC93C"; g.fill();
    g.save(); star(50, 92, 11, 0.2); g.clip(); g.fillStyle = "#F0742A";
    for (let y = 128; y < 230; y += 11) for (let x = 20; x < 240; x += 11) { g.beginPath(); g.arc(x + ((y / 11) % 2) * 5.5, y, 2.4, 0, Math.PI * 2); g.fill(); }
    g.restore();
    g.font = "900 54px ui-sans-serif, system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.lineWidth = 9; g.strokeStyle = "#130E1D"; g.strokeText("POW!", 128, 122); g.fillStyle = "#FFFFFF"; g.fillText("POW!", 128, 122);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  } catch { return null; }
}

/** One drawn hit burst per game (docs/30 §7): a pooled sprite over the hit kart, visible in every viewport. It lives in a scene of its own that is drawn AFTER the post pass, straight to the canvas
 * (comic.overlay): drawn into the ink target, the world's lines behind it (horizon, road edge) would run through it. @param {{ reduced?: () => boolean }} o */
export function createBursts(o) {
  const tex = burstTexture();
  /** @type {{ s: any, t: number }[]} */ const pool = [];
  const scene = new THREE.Scene(), group = new THREE.Group();
  scene.add(group);
  for (let i = 0; i < MAX_BURSTS; i++) {
    const m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, fog: false });
    const s = new THREE.Sprite(m);
    s.visible = false; s.renderOrder = 30; s.frustumCulled = false;
    group.add(s); pool.push({ s, t: BURST_LIFE });
  }
  return {
    scene, group, pool,
    /** Is any burst on screen (the overlay pass only runs then). */
    get active() { return pool.some((p) => p.t < BURST_LIFE); },
    /** A `hit` that was not blocked: a burst over the victim (a rally turret hit, which the bots make constantly, is a small one). @param {any} ev @param {Map<string, any>} byId */
    event(ev, byId) {
      if (!ev || ev.t !== "hit" || ev.blocked || o.reduced?.()) return;
      const k = byId.get(ev.id);
      if (!k) return;
      const b = pool.find((p) => p.t >= BURST_LIFE) || pool.reduce((a, p) => (p.t > a.t ? p : a), pool[0]);
      const p = toThree(Number(k.x) || 0, Number(k.y) || 0, (Number(k.z) || 0) + 2.3), small = ev.kind === "turret";
      b.t = 0; b.s.position.set(p.x, p.y, p.z); b.s.userData.size = small ? 1.8 : 3.2; b.s.material.rotation = (((pool.indexOf(b) * 7 + Math.floor(p.x)) % 5) - 2) * 0.12;
      b.s.visible = true;
    },
    /** @param {number} dt */
    tick(dt) {
      for (const b of pool) {
        if (b.t >= BURST_LIFE) { b.s.visible = false; continue; }
        b.t += dt;
        const f = burstScale(b.t) * (b.s.userData.size || 3);
        b.s.visible = f > 0; b.s.scale.set(f, f, 1);
      }
    },
    dispose() {
      scene.remove(group);
      for (const b of pool) b.s.material.dispose();
      tex?.dispose?.();
    },
  };
}

// ---------- the look ----------

/** @typedef {{ renderer: any, samples?: number, crease?: boolean }} ComicOptions */

/** @param {ComicOptions} o */
export function createComic(o) {
  const renderer = o.renderer;
  const samples = o.samples ?? 4;
  const V = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => new THREE.Vector3(x, y, z);
  /** Uniforms every patched material shares (one object each, so one assignment reaches them all). */
  const shared = { uCmPanelH: { value: 1080 }, uCmExp: { value: 1 }, uCmGain: { value: V(1, 1, 1) }, uCmT: { value: THRESHOLD }, uCmTone: { value: 1 }, uCmNight: { value: 0 } };
  const done = new WeakSet(); // patched materials. Not userData: Material.clone copies that, and a clone is a new material that still needs its patch
  const own = new WeakSet();  // this module's own ShaderMaterials (sky, post): nothing to patch
  const warned = new Set();
  const stats = { patched: 0, unsupported: 0, passes: 0, primed: 0, primeTotal: 0 };
  /** @type {any} */ let target = null;
  /** @type {"night" | "day"} */ let look = "day";
  let lift = 0, tw = 0, th = 0;
  /** @type {{ x: number, y: number, w: number, h: number }[]} */ const panels = [];
  const v2 = new THREE.Vector2();
  const tmp = new THREE.Color(), clear = new THREE.Color();

  // ---- the post pass: one full-screen triangle over the target ----
  const fsGeo = new THREE.BufferGeometry();
  fsGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const post = new THREE.ShaderMaterial({
    vertexShader: FS_VS, fragmentShader: INK_FS, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
    uniforms: {
      tCol: { value: null }, tNrm: { value: null }, tDepth: { value: null }, uNF: { value: new THREE.Vector2(0.25, 600) }, uPx: { value: STYLE.inkPx }, uLift: { value: 0 },
      uGap: { value: V(GAP[0], GAP[1], GAP[2]) }, uBgOn: { value: 0 }, uFog: { value: new THREE.Vector2(1e9, 2e9) }, uRects: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uRectN: { value: 0 },
    },
  });
  own.add(post);
  // the backdrop quad (see BG_FS): added to the scene for the draw of a viewport that has a scene.background, removed after
  const bgMat = new THREE.ShaderMaterial({ vertexShader: BG_VS, fragmentShader: BG_FS, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: { uColor: { value: V(0, 0, 0) } } });
  own.add(bgMat);
  const bgMesh = new THREE.Mesh(fsGeo, bgMat);
  bgMesh.frustumCulled = false; bgMesh.renderOrder = -1000;
  const quad = new THREE.Mesh(fsGeo, post);
  quad.frustumCulled = false;
  const postScene = new THREE.Scene();
  postScene.add(quad);

  function ensure() {
    renderer.getDrawingBufferSize(v2);
    const w = Math.max(1, Math.floor(v2.x)), h = Math.max(1, Math.floor(v2.y));
    if (target && tw === w && th === h) return;
    if (target) { target.depthTexture?.dispose?.(); target.dispose(); }
    tw = w; th = h;
    target = new THREE.WebGLRenderTarget(w, h, { count: 2, samples, depthBuffer: true, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    target.depthTexture = new THREE.DepthTexture(w, h);
    target.depthTexture.type = THREE.UnsignedIntType;
    for (const t of target.textures) { t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; }
    post.uniforms.tCol.value = target.textures[0]; post.uniforms.tNrm.value = target.textures[1]; post.uniforms.tDepth.value = target.depthTexture;
  }

  /** Make one material Comic (idempotent). Returns false for a type the look has no patch for (the ink target would stay undefined there). @param {any} m @param {{ clean?: boolean }} [opt] */
  function patchMaterial(m, opt = {}) {
    if (!m || done.has(m)) return true;
    if (own.has(m)) return true;
    const kind = m.isMeshStandardMaterial ? "standard" : m.isMeshBasicMaterial ? "basic" : m.isPointsMaterial ? "points" : m.isSpriteMaterial ? "sprite" : null;
    if (!kind) {
      done.add(m); stats.unsupported++;
      if (!warned.has(m.type)) { warned.add(m.type); console.warn(`racer: comic has no patch for ${m.type}; its pixels get no ink.`); }
      return false;
    }
    const f = flagsOf(m, kind, opt);
    const uni = { uCmId: { value: f.id }, uCmInk: { value: f.ink }, uCmDots: { value: f.dots }, uCmGlow: { value: f.glow }, uCmTint: { value: V(f.tint[0], f.tint[1], f.tint[2]) }, uCmPost: { value: f.post }, uCmScreen: { value: f.screen } };
    const prev = typeof m.onBeforeCompile === "function" ? m.onBeforeCompile : null;
    m.onBeforeCompile = (/** @type {any} */ shader, /** @type {any} */ r) => {
      prev?.call(m, shader, r);
      Object.assign(shader.uniforms, uni, shared);
      patchShader(kind, shader);
    };
    if (f.screen) { // glow adds light like a screen, not a sum: what it lights keeps its colours instead of washing to white (ONE, ONE_MINUS_SRC_COLOR; the shader premultiplies and writes nothing to the ink target)
      m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcColorFactor;
    }
    if (kind === "points") { m.transparent = false; m.blending = THREE.NormalBlending; m.depthWrite = true; } // particles are flat hard-edged discs, drawn like any surface (they write the ink target: no world lines through them)
    m.customProgramCacheKey = () => `comic:${kind}`;
    m.userData.comic = { kind, ...f };
    m.needsUpdate = true;
    done.add(m); stats.patched++;
    return true;
  }

  /** Walk the scene and patch every material not done yet; objects under `clean` roots (karts, drivers, items) take no halftone. @param {any} scene @param {any[]} [clean] */
  function patchScene(scene, clean = []) {
    const cl = new Set(clean);
    const walk = (/** @type {any} */ n, /** @type {boolean} */ c) => {
      c = c || cl.has(n);
      const m = n.material;
      if (m) { if (Array.isArray(m)) for (const x of m) patchMaterial(x, { clean: c }); else patchMaterial(m, { clean: c }); }
      const ch = n.children;
      if (ch) for (let i = 0; i < ch.length; i++) walk(ch[i], c);
    };
    walk(scene, false);
  }

  /** The sky dome (a ShaderMaterial: it has no lights to honour); recoloured by setLook. */
  function createSky() {
    const geo = new THREE.SphereGeometry(450, 32, 16);
    const mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VS, fragmentShader: SKY_FS, glslVersion: THREE.GLSL3, side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { uZen: { value: V(0, 0, 0) }, uMid: { value: V(0, 0, 0) }, uHor: { value: V(0, 0, 0) }, uLdir0: { value: V(0, 1, 0) }, uClouds: { value: 1 }, uHills: { value: 0 }, uSun: { value: 1 }, uCmPanelH: shared.uCmPanelH },
    });
    own.add(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = -10; mesh.frustumCulled = false;
    return {
      mesh,
      /** @param {"night" | "day"} lk @param {boolean} hills */
      setLook(lk, hills) {
        const p = PALETTE[lk === "night" ? "night" : "day"], u = mat.uniforms, d = LOOKS[lk === "night" ? "night" : "day"].keyDir;
        u.uZen.value.set(...p.zen); u.uMid.value.set(...p.mid); u.uHor.value.set(...p.hor);
        u.uLdir0.value.set(d.x, d.y, d.z).normalize();
        const day = lk !== "night";
        u.uClouds.value = day ? 1 : 0; u.uSun.value = day ? 1 : 0; u.uHills.value = day && hills ? 1 : 0;
      },
      dispose() { geo.dispose(); mat.dispose(); },
    };
  }

  /** Probe meshes: materials whose meshes are made on demand later (items, tracers), as one hidden mesh each, so they can be compiled in the warm-up and first-drawn in the countdown. @type {any[]} */
  let probes = [];
  const probeGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);

  /** Drawables still to be primed: { o, root, toTarget }. Spread over frames: each new variant is a stall (ANGLE makes its HLSL on the first real draw, which compileAsync never does). @type {{ o: any, root: any, toTarget: boolean, adopt?: boolean }[]} */
  let primeQueue = [];

  /** Draw `rep` alone (every other drawable hidden, its parents shown, culling off) into a 1 px corner of the target (viewport draws) or of the canvas (overlays). @param {any} root @param {any} cam @param {any} rep @param {boolean} toTarget */
  function primeDraw(root, cam, rep, toTarget, adopt = false) { // toTarget: a viewport draw (into the target); otherwise an overlay (to the canvas)
    if (adopt) root.add(rep); // the backdrop quad lives outside the scene between rally draws
    /** @type {any[]} */ const all = [];
    root.traverse((/** @type {any} */ o) => { if (o.isMesh || o.isPoints || o.isLine || o.isSprite) all.push(o); });
    const saved = all.map((o) => [o, o.visible, o.frustumCulled]), up = [];
    for (let p = rep; p; p = p.parent) up.push([p, p.visible]);
    for (const o of all) o.visible = false;
    for (const [p] of up) p.visible = true;
    rep.frustumCulled = false;
    const prev = renderer.getRenderTarget();
    try {
      if (toTarget) {
        ensure();
        target.viewport.set(0, 0, 1, 1); target.scissor.set(0, 0, 1, 1); target.scissorTest = true;
        renderer.setRenderTarget(target); renderer.render(root, cam);
        target.scissorTest = false;
      } else {
        renderer.setRenderTarget(null);
        renderer.setViewport(0, 0, 1, 1); renderer.setScissor(0, 0, 1, 1); renderer.setScissorTest(true);
        renderer.render(root, cam);
      }
    } finally {
      renderer.setScissorTest(false); renderer.setRenderTarget(prev);
      for (const [o, v, c] of saved) { o.visible = v; o.frustumCulled = c; }
      for (const [p, v] of up) p.visible = v;
      if (adopt) root.remove(rep);
    }
  }

  const api = {
    enabled: true, stats, shared, post,
    get target() { return target; },
    patchMaterial, patchScene, createSky,
    /** Materials of things that are created mid-race (an oil slick, a drone, a tracer). Without a mesh in the scene, neither compile() nor priming sees them, and their first draw (program creation, link check) lands in the race.
     * Call once, before the first warm(). They belong to clean roots (no halftone). @param {any[]} materials */
    setProbes(materials) {
      probes = [];
      const seen = new Set();
      for (const m of materials) {
        if (!m) continue;
        patchMaterial(m, { clean: true });
        const mesh = new THREE.Mesh(probeGeo, m), k = primeKey(mesh);
        mesh.frustumCulled = false;
        if (!seen.has(k)) { seen.add(k); probes.push(mesh); }
      }
    },
    /** The look's fog colour and clear colour onto the scene (after applyEnvironment), the grade's night lift and the lit-band tint. @param {any} scene @param {"night" | "day"} lk */
    setLook(scene, lk) {
      look = lk === "night" ? "night" : "day";
      const p = PALETTE[look];
      if (scene.fog) { scene.fog.color.setRGB(p.fog[0], p.fog[1], p.fog[2], THREE.SRGBColorSpace); }
      scene.background = new THREE.Color().setRGB(p.hor[0], p.hor[1], p.hor[2], THREE.SRGBColorSpace);
      shared.uCmGain.value.set(...p.gain);
      shared.uCmTone.value = look === "night" ? 2 : 1;   // the tone mapper the plain game used for this look (night ACES, day Neutral): rally's dusk applies it
      shared.uCmNight.value = look === "night" ? 1 : 0;
      lift = p.lift;
    },
    /** Warm the shaders for both ways materials are drawn: into the target (viewports) and to the canvas (the minimap, the hit burst), which are different programs.
     * `shown` are hidden groups that carry lights of their own (the podium stage: 2 directional lights, only counted while it is visible): three.js bakes the light count into a program, so they must be
     * compiled with the group shown (against the scene's lights), or the programs that get built are for 1 light and never used, and the real ones are made at the first draw.
     * The scene is drawn to the canvas only for the minimap (three drivers, not in rally), so its canvas variants are compiled only `if (canvas)`; overlays are always canvas, the stage always target.
     * @param {any} scene @param {any} cam @param {any[]} [overlays] scenes drawn to the canvas @param {any[]} [shown] groups to compile as visible @param {boolean} [canvas] is a minimap drawn */
    warm(scene, cam, overlays = [], shown = [], canvas = true) {
      ensure();
      scene.add(bgMesh); // so the backdrop's program is warm too (rally's dusk)
      for (const p of probes) scene.add(p); // and the programs of things made on demand later
      const prev = renderer.getRenderTarget();
      const jobs = [];
      renderer.setRenderTarget(target); jobs.push(renderer.compileAsync(scene, cam));
      renderer.setRenderTarget(null); jobs.push(renderer.compileAsync(postScene, fsCam), ...overlays.map((s) => renderer.compileAsync(s, cam)));
      if (canvas) jobs.push(renderer.compileAsync(scene, cam));
      for (const g of shown) {
        // compile(group, cam, scene) collects lights from the scene AND from the group; the group is a child of the scene, so while it is shown its own lights would be counted twice (5 directional
        // lights instead of 3 on the podium: a program nobody draws). Detached for the call, they are counted once, on top of the scene's key light.
        const was = g.visible, parent = g.parent, at = parent ? parent.children.indexOf(g) : -1;
        if (parent) parent.remove(g);
        g.visible = true;
        try { renderer.setRenderTarget(target); jobs.push(renderer.compileAsync(g, cam, scene)); } // the podium is a viewport draw: target only
        finally { g.visible = was; if (parent) { parent.add(g); parent.children.splice(parent.children.indexOf(g), 1); parent.children.splice(at, 0, g); } }
      }
      renderer.setRenderTarget(prev);
      scene.remove(bgMesh);
      for (const p of probes) scene.remove(p);
      return Promise.all(jobs);
    },
    /** Queue the first real draw of every program variant the scenes hold: `scene` (into the target: every viewport draw) and `overlays` (to the canvas). Call once the warm-up compile is done. @param {any} scene @param {any[]} [overlays] */
    primeStart(scene, overlays = []) {
      primeQueue = [...primeReps(scene).map((o) => ({ o, root: scene, toTarget: true })), { o: bgMesh, root: scene, toTarget: true, adopt: true }, ...probes.map((o) => ({ o, root: scene, toTarget: true, adopt: true })), ...overlays.flatMap((r) => primeReps(r).map((o) => ({ o, root: r, toTarget: false })))];
      stats.primeTotal = primeQueue.length;
    },
    get priming() { return primeQueue.length > 0; },
    /** Prime up to `perFrame` queued variants. Call BEFORE begin() of a frame (it clears the target; the canvas pixel is overdrawn by the post pass). @param {any} cam @param {number} [perFrame] @returns {number} left */
    primeStep(cam, perFrame = PRIME_PER_FRAME) {
      for (let i = 0; i < perFrame && primeQueue.length; i++) { const j = /** @type {{ o: any, root: any, toTarget: boolean, adopt?: boolean }} */ (primeQueue.shift()); primeDraw(j.root, cam, j.o, j.toTarget, j.adopt); stats.primed = (stats.primed || 0) + 1; }
      return primeQueue.length;
    },
    /** Start a frame: size the target to the drawing buffer and clear both attachments (alpha 0 = no surface). */
    begin() {
      ensure();
      panels.length = 0;
      renderer.setRenderTarget(target);
      target.scissorTest = false; target.viewport.set(0, 0, tw, th);
      renderer.setScissorTest(false);
      renderer.setClearColor(clear.setRGB(0, 0, 0), 0);
      renderer.clear(true, true, true);
    },
    /** Draw one viewport into the target. `r` is the viewport's CSS rect (viewportPlan, origin top-left), `H` the canvas CSS height; target.viewport / scissor take it times the pixel ratio with Y flipped. A scene.background
     * colour would clear both attachments with alpha 1, which the ink reads as a surface: it is taken off for the draw and becomes the clear colour with alpha 0 (rally's dusk sets one; the sky dome draws the day).
     * @param {any} scene @param {any} cam @param {{ x: number, y: number, w: number, h: number }} r @param {number} H */
    draw(scene, cam, r, H) {
      const rect = targetRect(r, H, renderer.getPixelRatio(), { w: tw, h: th });
      target.viewport.set(rect.x, rect.y, rect.w, rect.h); target.scissor.set(rect.x, rect.y, rect.w, rect.h); target.scissorTest = true;
      renderer.setRenderTarget(target);
      shared.uCmPanelH.value = rect.h;
      shared.uCmExp.value = exposureFor(renderer.toneMappingExposure, look);
      post.uniforms.uNF.value.set(cam.near, cam.far);
      const bg = scene.background;
      // three.js clears with the colour times alpha 0 (premultiplied), i.e. black: the backdrop colour goes to the post pass, which paints it where nothing was drawn
      const hasBg = !!(bg && bg.isColor);
      if (hasBg) { bg.getRGB(tmp, THREE.SRGBColorSpace); bgMat.uniforms.uColor.value.set(tmp.r, tmp.g, tmp.b); }
      post.uniforms.uBgOn.value = hasBg ? 1 : 0;
      const fog = scene.fog; // the ink fades with the fog the viewports were drawn with (all share one: rally's dusk, the orbit's, the look's)
      post.uniforms.uFog.value.set(fog && Number.isFinite(fog.near) ? fog.near : 1e9, fog && Number.isFinite(fog.far) ? fog.far : 2e9);
      scene.background = null;
      renderer.setClearColor(clear.setRGB(0, 0, 0), 0);
      panels.push(rect);
      if (hasBg) scene.add(bgMesh);
      try { renderer.render(scene, cam); } finally { scene.background = bg; if (hasBg) scene.remove(bgMesh); }
    },
    /** The one post pass of the frame: ink, grade, to the canvas. @param {number} W canvas CSS width @param {number} H canvas CSS height */
    finish(W, H) {
      const u = post.uniforms;
      panels.forEach((r, i) => { if (i < 4) u.uRects.value[i].set(r.x, r.y, r.w, r.h); });
      u.uRectN.value = Math.min(4, panels.length); u.uLift.value = u.uBgOn.value > 0.5 ? 0 : lift; // rally's dusk is a gameplay rule: not lifted
      u.uPx.value = STYLE.inkPx;
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(clear.setRGB(GAP[0], GAP[1], GAP[2], THREE.SRGBColorSpace), 1); // to the canvas: three.js encodes the clear colour for it
      renderer.render(postScene, fsCam);
      stats.passes++;
    },
    /** Draw a small scene over one viewport of the canvas after the post pass (no ink, no grade, no depth): the hit burst. `r` is the viewport's CSS rect, `H` the canvas CSS height.
     * @param {any} scene @param {any} cam @param {{ x: number, y: number, w: number, h: number }} r @param {number} H */
    overlay(scene, cam, r, H) {
      const y = H - (r.y + r.h), ac = renderer.autoClear;
      renderer.setRenderTarget(null);
      renderer.setViewport(r.x, y, r.w, r.h); renderer.setScissor(r.x, y, r.w, r.h); renderer.setScissorTest(true);
      renderer.autoClear = false;
      try { renderer.render(scene, cam); } finally { renderer.autoClear = ac; renderer.setScissorTest(false); }
    },
    /** What perf.js cannot see in renderer.info: the target's memory (4x MSAA colour, normal / id and depth renderbuffers plus the resolved textures) and the post draw. */
    perfExtra() {
      const px = tw * th, bytes = px * (4 * samples + 4) * 2 + px * (4 * samples + 4);
      return { bytes, note: `comic target ${tw}x${th} ${samples}x MSAA: 2 colour + depth`, groups: { post: { meshes: 1, draws: 1, tris: 1 } } };
    },
    dispose() {
      if (target) { target.depthTexture?.dispose?.(); target.dispose(); target = null; }
      fsGeo.dispose(); post.dispose(); bgMat.dispose(); probeGeo.dispose();
    },
  };
  return api;
}
