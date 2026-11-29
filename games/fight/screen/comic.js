// @ts-check
// The Comic look for Couch Cup (docs/30 §7, §8), ported from the racer's module. The default look (neon3d.js imports it lazily); with `?look=plain`
// nothing here exists: no patched material, no render target, no extra pass.
//
//  - Materials stay three.js's own (MeshBasic / MeshStandard / Points / Sprite): onBeforeCompile swaps their output stage for display-space, posterised,
//    two-band colour (bands from three.js's direct diffuse light, so every real light still works: blackout, spotlights, the blast flash, the pink and aqua pools),
//    stepped fog, and a second output (view normal, surface id, ink mask). A walk before each frame patches whatever is new (name plates, pooled objects).
//  - ONE 4x MSAA target with two colour attachments and a depth texture, sized to the drawing buffer; the court draws into it, then ONE post pass does ink and grade.
//  - The 2D HUD canvas is a separate canvas above the WebGL one and stays outside the pass; the hit burst is a sprite in a scene of its own, drawn after the post pass.
// What differs from the racer: one viewport, a night court only (no sky dome: the skyline card is a surface like the others), bands that keep the hue of the light
// (the pools), a shadow band that follows the real hemisphere light (so a blackout stays dark), kit colours from the team (the shirt albedos are tuned for ACES), a
// night lift on world surfaces so ink shows on them. The GLSL is in comic-glsl.js. Everything pure (flags, patch, bursts, priming keys) is exported for tests.

import { THREE } from "./three.js";
import { fragPars, vertPars, vertBody, FRAG_OUT, POINTS_DISC, BG_VS, BG_FS, FS_VS, INK_FS } from "./comic-glsl.js";

/** Ink colour #130E1D, never pure black (docs/30 §7). */
export const INK_HEX = 0x130e1d;
/** Hard shadow band tint, lit band tint, cream paper grade, halftone cell (px at 1080p), colour boost on flat / textured colours (docs/30 §7); mirrored in the GLSL. */
export const STYLE = { shadow: [0.60, 0.54, 0.86], lit: [1.02, 0.99, 0.90], paper: [1.0, 0.955, 0.84], dotPx: 7, satFlat: 1.38, satTextured: 1.12, inkPx: 1.15 };
/** The night court (docs/30 §7 Night): authored in sRGB. `lift` multiplies world surfaces' base colour so ink shows on them (characters, the ball and fx keep theirs);
 * `grade` is the post pass's violet lift of the darks; `backdrop` is what shows where nothing is drawn; `fogMul` lifts the fog colour with the court; `threshold` is the irradiance
 * (light colour luma x intensity x cos, albedo-free) at which a surface counts as lit; `keyHue` the hue of the key lights (0xffe6b8 / 0xffd7a0, luma 1): what the pools are measured against. */
export const PALETTE = {
  lift: [1.9, 2.4, 3.5], skyLift: [1.9, 1.9, 2.2], grade: 0.16, backdrop: [0.07, 0.05, 0.16], fogMul: [3.0, 2.7, 2.3], threshold: 6, pool: 1.0, poolOnWorld: 0.6, poolOnBodies: 0.2,
  keyHue: [1.23, 0.96, 0.58],
};
/** Team kit colours as the screen shows them (street.js KIT; the shirt albedos in actors3d.js KITS are tuned for the plain look's ACES and warm lights, so the Comic takes the real colour). */
export const KIT_COLORS = /** @type {Record<"red" | "blue", { shirt: number[], shell: number[], trim: number[], shellTrim: number[] }>} */ ({
  red: { shirt: [0.898, 0.318, 0.184], shell: [0.604, 0.165, 0.094], trim: [0.43, 0.13, 0.09], shellTrim: [0.84, 0.30, 0.20] },
  blue: { shirt: [0.353, 0.471, 0.933], shell: [0.165, 0.247, 0.659], trim: [0.20, 0.27, 0.62], shellTrim: [0.40, 0.52, 0.92] },
});
const PRIME_PER_FRAME = 1; // one variant a frame: each new program costs its first-use link check (80 to 250 ms for the heavy ones), so no frame pays for more than one

// ---------- pure ----------

/** The fog step the shaders use (cmFogStep): 0, 1/3, 2/3, then 1. @param {number} f 0..1 smoothstep(near, far, depth) */
export const fogStep = (f) => (f < 0.30 ? 0 : f < 0.62 ? 1 / 3 : f < 0.95 ? 2 / 3 : 1);

/** @param {number[]} c */ const rgb = (c) => /** @type {[number, number, number]} */ ([c[0], c[1], c[2]]);

/** A material's kit hint (actors3d.js tintKit sets `userData.kit` = { team, keeper, part }): the colour the Comic paints it, from the real team colours. Part "mask" is a one-material
 * crew skin (docs/32 section 5): this is its shirt (`_kit` 1), kitTrimOf its trim (`_kit` 2). @param {any} m */
export function kitColorOf(m) {
  const k = m && m.userData && m.userData.kit;
  const c = k && k.part === "mask" && /** @type {Record<string, any>} */ (KIT_COLORS)[k.team];
  return c ? rgb(k.keeper ? c.shell : c.shirt) : null;
}

/** The trim colour of a mask kit (`_kit` 2 on a crew skin), or null for any other material. @param {any} m */
export function kitTrimOf(m) {
  const k = m && m.userData && m.userData.kit;
  const c = k && k.part === "mask" && /** @type {Record<string, any>} */ (KIT_COLORS)[k.team];
  return c ? rgb(k.keeper ? c.shellTrim : c.trim) : null;
}

/** A mesh material's Comic flags, from what it is and from the hints the court leaves on it (`userData.look`: glow, sky, emit, soft). Transparent things write ink alpha 0 (blending then
 * leaves the ink target alone), glow (emissive, additive, neon) is bright and uninked, a soft blob shadow becomes a flat one, the name plate and burst keep their art.
 * @param {any} m @param {"basic" | "standard" | "points" | "sprite"} kind @param {{ clean?: boolean }} [o] */
export function flagsOf(m, kind, o = {}) {
  const h = (m.userData && m.userData.look) || {};
  const additive = m.blending === THREE.AdditiveBlending;
  const em = m.emissive && typeof m.emissiveIntensity === "number" ? (0.299 * m.emissive.r + 0.587 * m.emissive.g + 0.114 * m.emissive.b) * m.emissiveIntensity : 0;
  const glowSurface = kind === "standard" && em > 0.25 && h.emit === undefined;
  const transparent = !!m.transparent || (typeof m.opacity === "number" && m.opacity < 1) || kind === "points" || kind === "sprite";
  const glow = h.glow !== undefined ? !!h.glow : (additive && kind !== "points") || glowSurface || kind === "sprite";
  const normal = !!h.normal; // glow that blends normally (the meteor's target fill)
  const sky = !!h.sky, soft = !!h.soft, plate = !!h.plate && kind === "sprite", kit = kitColorOf(m), kitTrim = kitTrimOf(m);
  const ink = sky ? 0.5 : transparent ? 0 : glow && kind !== "standard" ? 0.86 : 1; // (a glowing solid, the goal frame, keeps a clean outline: a half-ink edge dots where it meets the net and the wall)
  const lift = o.clean || kind === "sprite" || kind === "points" ? [1, 1, 1] : sky ? PALETTE.skyLift : PALETTE.lift;
  return { ink, dots: o.clean || sky ? 0 : 1, glow: glow ? 1 : 0, lift, poolK: o.clean ? PALETTE.poolOnBodies : PALETTE.poolOnWorld, post: 1, screen: additive && kind === "basic" && !normal ? 1 : 0, normal: normal && additive ? 1 : 0, emit: typeof h.emit === "number" ? h.emit : 1,
    kit: kit ? 1 : 0, kitCol: kit || [0, 0, 0], kitTrim: kitTrim || kit || [0, 0, 0], soft: soft ? 1 : 0, hard: additive && kind === "sprite" ? 1 : 0, plate: plate ? 1 : 0, sky, clean: !!o.clean };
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

// ---------- priming: the first real draw of every program variant, before play ----------

/** Which drawables can share one priming draw: what three.js and ANGLE build a program variant from (object kind, instancing, skinning, and per material its type, blending,
 * transparency, side, map / light map / vertex colours / emissive map, fog, depth test, polygon offset), and the lights only a hidden ancestor brings. Over-approximate on purpose: a spare group costs one cheap draw.
 * @param {any} o */
export function primeKey(o) {
  const ms = Array.isArray(o.material) ? o.material : [o.material];
  // lights that count only while a hidden ancestor is shown: three.js bakes the light count into the program, so the same material is another variant there
  let hiddenLights = 0;
  for (let p = o.parent; p; p = p.parent) if (p.visible === false) p.traverse((/** @type {any} */ x) => { if (x.isLight) hiddenLights++; });
  const attrs = o.geometry && o.geometry.attributes ? Object.keys(o.geometry.attributes).sort().join(",") + (o.geometry.attributes.color ? o.geometry.attributes.color.itemSize : "") : "";
  return [o.type, hiddenLights, !!o.isInstancedMesh, !!o.isSkinnedMesh, !!(o.instanceColor), attrs, ...ms.map((/** @type {any} */ m) => m ? [m.type, m.blending, m.transparent, m.side, !!m.map, !!m.lightMap, !!m.emissiveMap, !!m.alphaMap, !!m.vertexColors, m.fog, m.depthTest, m.depthWrite,
    !!m.polygonOffset, m.userData && m.userData.comic ? m.userData.comic.kind : ""].join(":") : "none")].join("|");
}

/** One drawable per primeKey, from a scene (first one found, hidden ones included). @param {any} root @returns {any[]} */
export function primeReps(root) {
  /** @type {Map<string, any>} */ const m = new Map();
  root.traverse((/** @type {any} */ o) => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.material) { const k = primeKey(o); if (!m.has(k)) m.set(k, o); } });
  return [...m.values()];
}

// ---------- the hit burst ----------

export const BURST_LIFE = 0.5, MAX_BURSTS = 3;
/** A shot this hard (kick power 500 + 800 x charge: 1100 is 75 % charged) and heading into a goal mouth is goal-worthy. */
export const SHOT_POWER = 1100;
/** Scale of a burst over its life, stepped at 12 fps: a pop, a hold, a shrink. @param {number} t seconds since the hit */
export function burstScale(t) {
  if (t < 0 || t >= BURST_LIFE) return 0;
  const f = Math.floor(t * 12), table = [0.45, 1.2, 1.0, 1.0, 0.92, 0.5];
  return table[Math.min(table.length - 1, f)];
}

/** Is a ball with this velocity, struck at (x, y), heading into a goal mouth of a `pitch` (sim units)? Within about 37 degrees of the pitch's long axis, and the line reaches the goal line inside the posts.
 * @param {{ x: number, y: number, vx: number, vy: number }} ball @param {{ w: number, h: number, goal: number }} pitch */
export function headingIntoGoal(ball, pitch) {
  const sp = Math.hypot(ball.vx, ball.vy);
  if (!(sp > 200) || Math.abs(ball.vx) < 0.8 * sp) return false;
  const gx = ball.vx > 0 ? pitch.w : 0, t = (gx - ball.x) / ball.vx;
  if (!(t > 0)) return false;
  return Math.abs(ball.y + ball.vy * t - pitch.h / 2) <= (pitch.goal / 2) * 1.05;
}

/** Which burst, if any, a server event asks for: a tackle that took or poked the ball is a PUNCH at the victim; a hard kick is a candidate (it becomes a BOOM only when the next state shows it heading into a goal).
 * @param {any} ev @returns {{ kind: "tackle" | "shot", x: number, y: number, pending?: boolean } | null} */
export function burstFor(ev) {
  if (!ev || typeof ev !== "object") return null;
  if (ev.t === "duel" && (ev.result === "won" || ev.result === "poked") && Number.isFinite(ev.x) && Number.isFinite(ev.y)) return { kind: "tackle", x: ev.x, y: ev.y };
  if (ev.t === "kick" && Number(ev.power) >= SHOT_POWER && Number.isFinite(ev.x) && Number.isFinite(ev.y)) return { kind: "shot", x: ev.x, y: ev.y, pending: true };
  return null;
}

/** The drawn burst: a ragged cream star inside a coloured one, halftone dots, ink outline and a word (canvas; null in tests). @param {string} word @param {string} fill @param {string} dots */
function burstTexture(word, fill, dots) {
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
    star(50, 92, 11, 0.2); g.fillStyle = fill; g.fill();
    g.save(); star(50, 92, 11, 0.2); g.clip(); g.fillStyle = dots;
    for (let y = 128; y < 230; y += 11) for (let x = 20; x < 240; x += 11) { g.beginPath(); g.arc(x + ((y / 11) % 2) * 5.5, y, 2.4, 0, Math.PI * 2); g.fill(); }
    g.restore();
    g.font = "900 54px ui-sans-serif, system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.lineWidth = 9; g.strokeStyle = "#130E1D"; g.strokeText(word, 128, 122); g.fillStyle = "#FFFFFF"; g.fillText(word, 128, 122);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  } catch { return null; }
}

/** The one drawn hit burst of the game (docs/30 §7): a pooled sprite at the tackle or the shot, drawn in a scene of its own AFTER the post pass, straight to the canvas (comic.overlay), so no
 * ink runs through it and no grade touches it. It is a WebGL sprite under the 2D HUD canvas, so it can never cross a HUD panel. Constant size on screen (it must read from the broadcast camera).
 * @param {{ reduced?: () => boolean }} o */
export function createBursts(o) {
  const looks = { tackle: { word: "POW!", fill: "#FFC93C", dots: "#F0742A", size: 0.30 }, shot: { word: "BOOM!", fill: "#FF5A3C", dots: "#B3201A", size: 0.38 } };
  const texs = { tackle: burstTexture(looks.tackle.word, looks.tackle.fill, looks.tackle.dots), shot: burstTexture(looks.shot.word, looks.shot.fill, looks.shot.dots) };
  /** @type {{ s: any, t: number, kind: "tackle" | "shot" }[]} */ const pool = [];
  const scene = new THREE.Scene(), group = new THREE.Group();
  scene.add(group);
  for (let i = 0; i < MAX_BURSTS; i++) {
    const kind = /** @type {"tackle" | "shot"} */ (i % 2 ? "shot" : "tackle");
    const m = new THREE.SpriteMaterial({ map: texs[kind], transparent: true, depthTest: false, depthWrite: false, fog: false, sizeAttenuation: false });
    const s = new THREE.Sprite(m);
    s.visible = false; s.renderOrder = 30; s.frustumCulled = false;
    group.add(s); pool.push({ s, t: BURST_LIFE, kind });
  }
  /** @type {{ x: number, y: number, z: number, at: number }[]} */ const pending = [];
  /** @param {{ x: number, y: number, z: number }} p scene metres @param {"tackle" | "shot"} kind */
  function fire(p, kind) {
    const b = pool.find((q) => q.t >= BURST_LIFE) || pool.reduce((a, q) => (q.t > a.t ? q : a), pool[0]);
    b.t = 0; b.kind = kind; b.s.position.set(p.x, p.y, p.z); b.s.userData.size = looks[kind].size;
    b.s.material.map = texs[kind]; b.s.material.rotation = (((pool.indexOf(b) * 7 + Math.floor(p.x * 3)) % 5) - 2) * 0.1;
    b.s.visible = true;
  }
  return {
    scene, group, pool, pending,
    /** Is any burst on screen (the overlay pass only runs then). */
    get active() { return pool.some((p) => p.t < BURST_LIFE); },
    /** A server event: a tackle that landed fires at once; a hard kick waits for the next state. @param {any} ev @param {(x: number, y: number, z: number) => { x: number, y: number, z: number }} toScene sim point to scene metres */
    event(ev, toScene) {
      if (o.reduced?.()) return;
      const b = burstFor(ev);
      if (!b) return;
      if (b.pending) { pending.push({ ...toScene(b.x, b.y, 0), at: 0 }); if (pending.length > 4) pending.shift(); return; }
      fire(toScene(b.x, b.y, 64), "tackle");
    },
    /** The next live state: a pending hard kick whose ball is heading into a goal mouth becomes a BOOM over the ball. @param {{ x: number, y: number, vx: number, vy: number, z?: number }} ball @param {{ w: number, h: number, goal: number }} pitch @param {(x: number, y: number, z: number) => { x: number, y: number, z: number }} toScene */
    state(ball, pitch, toScene) {
      if (!pending.length) return;
      pending.length = 0;
      if (o.reduced?.() || !headingIntoGoal(ball, pitch)) return;
      fire(toScene(ball.x, ball.y, (ball.z || 0) + 40), "shot");
    },
    /** @param {number} dt */
    tick(dt) {
      for (const b of pool) {
        if (b.t >= BURST_LIFE) { b.s.visible = false; continue; }
        b.t += dt;
        const f = burstScale(b.t) * (b.s.userData.size || 0.3);
        b.s.visible = f > 0; b.s.scale.set(f, f, 1);
      }
    },
    dispose() {
      scene.remove(group);
      for (const b of pool) b.s.material.dispose();
      texs.tackle?.dispose?.(); texs.shot?.dispose?.();
    },
  };
}

// ---------- the look ----------

/** @typedef {{ renderer: any, samples?: number }} ComicOptions */

/** @param {ComicOptions} o */
export function createComic(o) {
  const renderer = o.renderer;
  const samples = o.samples ?? 4;
  const V = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => new THREE.Vector3(x, y, z);
  /** Uniforms every patched material shares (one object each, so one assignment reaches them all). uCmAmb is the hemisphere light's normal irradiance, learnt from the scene. */
  const shared = {
    uCmPanelH: { value: 1080 }, uCmT: { value: PALETTE.threshold }, uCmNight: { value: 1 }, uCmAmb: { value: 0.4 }, uCmPool: { value: PALETTE.pool }, uCmDbg: { value: 0 },
    uCmFogMul: { value: V(PALETTE.fogMul[0], PALETTE.fogMul[1], PALETTE.fogMul[2]) },
  };
  const done = new WeakSet(); // patched materials. Not userData: Material.clone copies that, and a clone is a new material that still needs its patch
  const own = new WeakSet();  // this module's own ShaderMaterials (post, backdrop): nothing to patch
  const warned = new Set();
  const stats = { patched: 0, unsupported: 0, passes: 0, primed: 0, primeTotal: 0 };
  /** @type {any} */ let target = null;
  let tw = 0, th = 0, nextId = 0;
  const v2 = new THREE.Vector2();
  const clear = new THREE.Color();

  // ---- the post pass: one full-screen triangle over the target ----
  const fsGeo = new THREE.BufferGeometry();
  fsGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const post = new THREE.ShaderMaterial({
    vertexShader: FS_VS, fragmentShader: INK_FS, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
    uniforms: { tCol: { value: null }, tNrm: { value: null }, tDepth: { value: null }, uNF: { value: new THREE.Vector2(0.1, 240) }, uPx: { value: STYLE.inkPx }, uLift: { value: PALETTE.grade }, uLevel: { value: 1 }, uFog: { value: new THREE.Vector2(1e9, 2e9) } },
  });
  own.add(post);
  // the backdrop quad (see BG_FS): drawn first into the target, so the MSAA resolve never averages the black clear into a silhouette
  const bgMat = new THREE.ShaderMaterial({ vertexShader: BG_VS, fragmentShader: BG_FS, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: { uColor: { value: V(PALETTE.backdrop[0], PALETTE.backdrop[1], PALETTE.backdrop[2]) } } });
  own.add(bgMat);
  const bgMesh = new THREE.Mesh(fsGeo, bgMat);
  bgMesh.frustumCulled = false; bgMesh.renderOrder = -1000;
  const quad = new THREE.Mesh(fsGeo, post);
  quad.frustumCulled = false;
  const postScene = new THREE.Scene();
  postScene.add(quad);

  // ---- the scene's real ambient light (the hemisphere), found once: a blackout dims it, and the shadow band and the night lift follow ----
  /** @type {any} */ let hemi = null; let hemiBase = 0;
  const hemiIrradiance = (/** @type {any} */ h) => { const c = h.color, g = h.groundColor, l = (/** @type {any} */ x) => 0.299 * x.r + 0.587 * x.g + 0.114 * x.b; return 0.5 * (l(c) + l(g)) * h.intensity; };
  /** How much of its normal light the scene has: 1 normally, near 0 in a blackout. Reads the real hemisphere light. @param {any} scene */
  function lightLevel(scene) {
    if (!hemi || hemi.parent !== scene) { hemi = null; hemiBase = 0; for (const c of scene.children) if (c.isHemisphereLight) { hemi = c; break; } }
    if (!hemi) return 1;
    hemiBase = Math.max(hemiBase, hemi.intensity);
    shared.uCmAmb.value = Math.max(0.02, hemiIrradiance(hemi) / Math.max(1e-6, hemi.intensity) * hemiBase);
    return hemiBase > 0 ? Math.max(0, Math.min(1, hemi.intensity / hemiBase)) : 1;
  }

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
      if (!warned.has(m.type)) { warned.add(m.type); console.warn(`couch cup: comic has no patch for ${m.type}; its pixels get no ink.`); }
      return false;
    }
    const f = flagsOf(m, kind, opt);
    const id = (1 + (nextId++ % 60)) / 64; // consecutive materials get consecutive ids: neighbours in the scene walk never share one
    const uni = { uCmId: { value: id }, uCmInk: { value: f.ink }, uCmDots: { value: f.dots }, uCmGlow: { value: f.glow }, uCmTint: { value: V(1, 1, 1) }, uCmLift: { value: V(f.lift[0], f.lift[1], f.lift[2]) }, uCmPost: { value: f.post }, uCmPoolK: { value: f.poolK },
      uCmScreen: { value: f.screen }, uCmEmit: { value: f.emit }, uCmKit: { value: f.kit }, uCmKitCol: { value: V(f.kitCol[0], f.kitCol[1], f.kitCol[2]) }, uCmKitTrim: { value: V(f.kitTrim[0], f.kitTrim[1], f.kitTrim[2]) }, uCmSoft: { value: f.soft }, uCmHard: { value: f.hard }, uCmPlate: { value: f.plate } };
    const prev = typeof m.onBeforeCompile === "function" ? m.onBeforeCompile : null;
    m.onBeforeCompile = (/** @type {any} */ shader, /** @type {any} */ r) => {
      prev?.call(m, shader, r);
      Object.assign(shader.uniforms, uni, shared);
      patchShader(kind, shader);
    };
    if (f.screen) { // glow adds light like a screen, not a sum: what it lights keeps its colours instead of washing to white (ONE, ONE_MINUS_SRC_COLOR; the shader premultiplies and writes nothing to the ink target)
      m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcColorFactor;
    }
    if (kind === "sprite" || kind === "points") m.depthWrite = false; // a sprite is no surface: its quad must not leave a depth step for the ink to outline
    if (f.normal) m.blending = THREE.NormalBlending;
    if (f.plate) m.blending = THREE.NoBlending; // opaque where it is drawn (the shader discards the rest): it overwrites the ink target instead of blending into it
    if (kind === "points") { m.transparent = false; m.blending = THREE.NormalBlending; m.depthWrite = true; }
    m.customProgramCacheKey = () => `comic:${kind}`;
    m.userData.comic = { kind, ...f };
    m.needsUpdate = true;
    done.add(m); stats.patched++;
    return true;
  }

  /** Walk the scene and patch every material not done yet; objects under `clean` roots (characters, the ball, fx) take no halftone and no night lift. @param {any} scene @param {any[]} [clean] */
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

  /** Drawables still to be primed: { o, root, toTarget }. Spread over frames: each new variant is a stall (ANGLE makes its HLSL on the first real draw, which compileAsync never does). @type {{ o: any, root: any, toTarget: boolean, adopt?: boolean }[]} */
  let primeQueue = [];

  /** Draw `rep` alone (every other drawable hidden, its parents shown, culling off) into a 1 px corner of the target (viewport draws) or of the canvas (overlays). Lights are left as they are:
   * the light count is part of a program's key, and the court keeps all of its lights counted (a hidden spotlight would be another program). @param {any} root @param {any} cam @param {any} rep @param {boolean} toTarget */
  function primeDraw(root, cam, rep, toTarget, adopt = false) {
    if (adopt) root.add(rep); // the backdrop quad lives outside the scene between draws
    /** @type {any[]} */ const all = [];
    root.traverse((/** @type {any} */ o) => { if (o.isMesh || o.isPoints || o.isLine || o.isSprite) all.push(o); });
    const saved = all.map((o) => [o, o.visible, o.frustumCulled]), up = [];
    for (let p = rep; p; p = p.parent) up.push([p, p.visible]);
    for (const o of all) o.visible = false;
    for (const [p] of up) p.visible = true;
    rep.frustumCulled = false;
    const prev = renderer.getRenderTarget(), ac = renderer.autoClear;
    try {
      renderer.autoClear = false;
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
      renderer.autoClear = ac; renderer.setScissorTest(false); renderer.setRenderTarget(prev);
      for (const [o, v, c] of saved) { o.visible = v; o.frustumCulled = c; }
      for (const [p, v] of up) p.visible = v;
      if (adopt) root.remove(rep);
    }
  }

  const api = {
    enabled: true, stats, shared, post,
    get target() { return target; },
    patchMaterial, patchScene,
    /** Warm the shaders for both ways materials are drawn: into the target (the court) and to the canvas (the post pass, the hit burst), which are different programs.
     * @param {any} scene @param {any} cam @param {any[]} [overlays] scenes drawn to the canvas */
    warm(scene, cam, overlays = []) {
      ensure();
      scene.add(bgMesh); // so the backdrop's program is warm too
      const prev = renderer.getRenderTarget();
      const jobs = [];
      renderer.setRenderTarget(target); jobs.push(renderer.compileAsync(scene, cam));
      renderer.setRenderTarget(null); jobs.push(renderer.compileAsync(postScene, fsCam), ...overlays.map((s) => renderer.compileAsync(s, cam)));
      renderer.setRenderTarget(prev);
      scene.remove(bgMesh);
      return Promise.all(jobs);
    },
    /** Queue the first real draw of every program variant the scenes hold: `scene` (into the target) and `overlays` (to the canvas). Call once the warm-up compile is done. @param {any} scene @param {any[]} [overlays] */
    primeStart(scene, overlays = []) {
      primeQueue = [...primeReps(scene).map((o) => ({ o, root: scene, toTarget: true })), { o: bgMesh, root: scene, toTarget: true, adopt: true }, ...overlays.flatMap((r) => primeReps(r).map((o) => ({ o, root: r, toTarget: false })))];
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
      renderer.setRenderTarget(target);
      target.scissorTest = false; target.viewport.set(0, 0, tw, th);
      renderer.setScissorTest(false);
      renderer.setClearColor(clear.setRGB(0, 0, 0), 0);
      renderer.clear(true, true, true);
    },
    /** Draw the court into the target (the whole buffer). The backdrop quad goes in first; the fog the court was drawn with is what the ink fades with.
     * @param {any} scene @param {any} cam */
    draw(scene, cam) {
      renderer.setRenderTarget(target);
      shared.uCmPanelH.value = th;
      post.uniforms.uNF.value.set(cam.near, cam.far);
      const fog = scene.fog;
      post.uniforms.uFog.value.set(fog && Number.isFinite(fog.near) ? fog.near : 1e9, fog && Number.isFinite(fog.far) ? fog.far : 2e9);
      post.uniforms.uLevel.value = lightLevel(scene);
      const bg = scene.background, ac = renderer.autoClear;
      scene.background = null; // a background colour would clear both attachments with alpha 1, which the ink reads as a surface
      scene.add(bgMesh);
      renderer.autoClear = false; // begin() cleared; one clear a frame
      try { renderer.render(scene, cam); } finally { scene.background = bg; scene.remove(bgMesh); renderer.autoClear = ac; }
    },
    /** The one post pass of the frame: ink, grade, to the canvas. @param {number} W canvas CSS width @param {number} H canvas CSS height */
    finish(W, H) {
      post.uniforms.uPx.value = STYLE.inkPx; post.uniforms.uLift.value = PALETTE.grade;
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H);
      const ac = renderer.autoClear;
      renderer.autoClear = false; // the triangle covers the canvas
      try { renderer.render(postScene, fsCam); } finally { renderer.autoClear = ac; }
      stats.passes++;
    },
    /** Draw a small scene over the canvas after the post pass (no ink, no grade, no depth): the hit burst. @param {any} scene @param {any} cam @param {number} W @param {number} H */
    overlay(scene, cam, W, H) {
      const ac = renderer.autoClear;
      renderer.setRenderTarget(null);
      renderer.setViewport(0, 0, W, H); renderer.setScissorTest(false);
      renderer.autoClear = false;
      try { renderer.render(scene, cam); } finally { renderer.autoClear = ac; }
    },
    /** What perf.js cannot see in renderer.info: the target's memory (4x MSAA colour, normal / id and depth renderbuffers plus the resolved textures) and the post draw. */
    perfExtra() {
      const px = tw * th, bytes = px * (4 * samples + 4) * 2 + px * (4 * samples + 4);
      return { bytes, note: `comic target ${tw}x${th} ${samples}x MSAA: 2 colour + depth`, groups: { post: { meshes: 1, draws: 1, tris: 1 } } };
    },
    dispose() {
      if (target) { target.depthTexture?.dispose?.(); target.dispose(); target = null; }
      fsGeo.dispose(); post.dispose(); bgMat.dispose();
    },
  };
  return api;
}
