// @ts-check
// Bonk Brawl arena (docs/34 §7): the original night cage built entirely in code — a raised mat with our own logo-free floor canvas, a fence on the far side and at
// both ends (posts, rails, chain-link wire, padding; the NEAR side, where the camera is, has none), the end panels at x = +-4.5 are the bounce walls, hanging lights
// with beams, a screen over the stage, and a crowd of instanced low-poly silhouettes in three raked tiers. No asset file, no text, no logo. ≤ ARENA_DRAWS_MAX draws; in practice about 25.
// Comic look hints per court3d.js: `userData.look` ({ glow, sky, soft }) is inert in the plain look. Shadows are decals, never shadow maps.
//
// Scene axes as cam3d.js: x along the fight, y up, z across the stage (the camera is on +z, far outside the crowd's inner ellipse).

import { THREE } from "./three.js";
import { STAGE_HALF } from "./cam3d.js";

export const ARENA_DRAWS_MAX = 120;
/** Cage half extents (the end panels stand AT the wall x the sim clamps to), the corner cut of the octagon, and the fence height. */
export const CAGE = { x: STAGE_HALF, z: 3.4, cut: 1.5, h: 2.3 };
/** The bounce walls' x (docs/34 §4): the two end panels. */
export const WALLS = [-STAGE_HALF, STAGE_HALF];
/** Fence edges whose midpoint is nearer the camera than this (z) are not built: there is no near fence. */
export const NEAR_Z = 2.4;
/** The two corners: fighter a (red, left, x < 0) and fighter b (blue). Same hexes as the kit colours. */
export const CORNER = { red: 0xe5512f, blue: 0x5a78ee };

/** The cage outline, counter-clockwise from above (x, z). @returns {[number, number][]} */
export function cagePoly(g = CAGE) {
  const { x, z, cut } = g;
  return [[x - cut, -z], [x, -z + cut], [x, z - cut], [x - cut, z], [-x + cut, z], [-x, z - cut], [-x, -z + cut], [-x + cut, -z]];
}

/** Where the cage posts stand (x, z): every corner and mid-edge on the far half and both ends, none on the camera's side (+z): the broadcast camera looks through that side,
 * so a post there would stand in the picture. @param {[number, number][]} poly @returns {[number, number][]} */
export function cagePosts(poly = cagePoly()) {
  const n = poly.length, mid = (/** @type {number} */ i) => /** @type {[number, number]} */ ([(poly[i][0] + poly[(i + 1) % n][0]) / 2, (poly[i][1] + poly[(i + 1) % n][1]) / 2]);
  return [...poly.filter(([, z]) => z <= 0), ...poly.map((_, i) => mid(i)).filter(([, z]) => z < 2.4)];
}

let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** @param {number} w @param {number} h @param {(g: CanvasRenderingContext2D, w: number, h: number) => void} f @param {boolean} [srgb] */
function canvasTex(w, h, f, srgb = true) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  f(/** @type {CanvasRenderingContext2D} */ (c.getContext("2d")), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Mat height above the group's origin; the group is lowered by it, so the mat's top is y = 0 in the scene (fighters stand on 0). */
const MAT = 0.335;
/** Floor multiplier colour per look: the plain look has no post pass to grade it, and the canvas read overexposed under the two spots + hemi light, so it is dimmed. */
export const FLOOR_TONE = { comic: 0xffffff, plain: 0x80808a };
/** The plain look's lights are scaled down too (the spots + hemi blew the mat and the fighters out; the Comic grade handles it). */
export const PLAIN_LIGHT = 0.62;
const hex = (/** @type {number} */ n) => `#${n.toString(16).padStart(6, "0")}`;

/** The mat: charcoal canvas, a cream centre circle and octagon, a red end and a blue end. Covers [-fx, fx] × [-fz, fz]. @param {number} fx @param {number} fz */
function floorTex(fx, fz) {
  const W = 1536, H = Math.round((W * fz) / fx), m = W / (2 * fx);
  return canvasTex(W, H, (g, w, h) => {
    g.fillStyle = "#2a2a31"; g.fillRect(0, 0, w, h); seed = 5;
    for (let i = 0; i < 7000; i++) { const v = (40 + rnd() * 26) | 0; g.fillStyle = `rgba(${v},${v},${v + 6},${0.05 + rnd() * 0.08})`; g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 3, 1 + rnd() * 3); }
    const cx = w / 2, cy = h / 2;
    for (const [side, col] of /** @type {[number, number][]} */ ([[-1, CORNER.red], [1, CORNER.blue]])) { // a corner block at each end: a wide stripe and a chevron
      const x0 = cx + side * STAGE_HALF * m;
      g.fillStyle = hex(col); g.globalAlpha = 0.9;
      g.fillRect(Math.min(x0, x0 - side * 1.1 * m), cy - 1.2 * m, 1.1 * m, 2.4 * m);
      g.beginPath(); g.moveTo(x0 - side * 1.1 * m, cy - 1.2 * m); g.lineTo(x0 - side * 2.0 * m, cy); g.lineTo(x0 - side * 1.1 * m, cy + 1.2 * m); g.closePath(); g.fill();
      g.globalAlpha = 1;
    }
    g.strokeStyle = "rgba(236,226,209,.9)"; g.lineWidth = 9;
    g.beginPath(); g.arc(cx, cy, 2.1 * m, 0, 7); g.stroke();
    g.lineWidth = 5; g.beginPath(); g.moveTo(cx, cy - 2.4 * m); g.lineTo(cx, cy + 2.4 * m); g.stroke();
    g.lineWidth = 6; g.beginPath(); // the cage line, in the floor
    cagePoly({ ...CAGE, x: CAGE.x + 0.4, z: CAGE.z + 0.4 }).forEach(([x, z], i) => (i ? g.lineTo(cx + x * m, cy + z * m) : g.moveTo(cx + x * m, cy + z * m)));
    g.closePath(); g.stroke();
    g.fillStyle = "rgba(236,226,209,.9)"; g.beginPath(); g.arc(cx, cy, 14, 0, 7); g.fill();
  });
}

/** Chain-link wire: thin diamonds on a transparent card (one tile = `cell` metres). */
function wireTex() {
  return canvasTex(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.strokeStyle = "rgba(214,222,236,.85)"; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w / 2, 0); g.lineTo(w, h / 2); g.lineTo(w / 2, h); g.closePath(); g.stroke();
  });
}
/** The hanging screen: abstract bars and a glow, no words and no logo. */
function screenTex() {
  return canvasTex(512, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, hex(CORNER.red)); gr.addColorStop(0.5, "#201a28"); gr.addColorStop(1, hex(CORNER.blue));
    g.fillStyle = gr; g.fillRect(0, 0, w, h); seed = 9;
    for (let i = 0; i < 18; i++) { g.fillStyle = `rgba(255,236,200,${0.1 + rnd() * 0.25})`; const bw = 14 + rnd() * 26; g.fillRect(rnd() * w, h * (0.3 + rnd() * 0.2), bw, h * (0.1 + rnd() * 0.4)); }
    g.strokeStyle = "rgba(255,240,215,.9)"; g.lineWidth = 8; g.strokeRect(12, 12, w - 24, h - 24);
  });
}
function domeTex() {
  return canvasTex(8, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, "#04050a"); gr.addColorStop(0.6, "#0a0c18"); gr.addColorStop(1, "#16121c");
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
}
function glowTex() {
  return canvasTex(64, 64, (g) => {
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30); gr.addColorStop(0, "rgba(255,226,170,.55)"); gr.addColorStop(1, "rgba(255,226,170,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  }, false);
}

/** A flat fan of a polygon at height `y`, UVs = (x, z) mapped to 0..1 across [-fx, fx] × [-fz, fz]. @param {[number, number][]} poly @param {number} y @param {number} fx @param {number} fz */
function fan(poly, y, fx, fz) {
  const n = poly.length, pos = new Float32Array((n + 1) * 3), nor = new Float32Array((n + 1) * 3), uv = new Float32Array((n + 1) * 2), idx = [];
  const put = (/** @type {number} */ i, /** @type {number} */ x, /** @type {number} */ z) => { pos.set([x, y, z], i * 3); nor.set([0, 1, 0], i * 3); uv.set([x / (2 * fx) + 0.5, 1 - (z / (2 * fz) + 0.5)], i * 2); };
  put(0, 0, 0); poly.forEach(([x, z], i) => put(i + 1, x, z));
  for (let i = 0; i < n; i++) idx.push(0, ((i + 1) % n) + 1, i + 1); // wound to face up
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}

/** One geometry holding a wire panel per cage edge, UVs in tiles of `cell` metres (so the diamonds stay the same size on every edge). @param {[number, number][]} poly @param {number} h @param {number} cell @param {number[]} [only] edge indices to build (default all) */
function wireGeo(poly, h, cell, only) {
  const n = poly.length, ids = only ?? poly.map((_, i) => i), pos = new Float32Array(ids.length * 12), uv = new Float32Array(ids.length * 8), /** @type {number[]} */ idx = [];
  ids.forEach((e, k) => {
    const [x0, z0] = poly[e], [x1, z1] = poly[(e + 1) % n], len = Math.hypot(x1 - x0, z1 - z0), o = k * 4;
    pos.set([x0, 0, z0, x1, 0, z1, x1, h, z1, x0, h, z0], o * 3);
    uv.set([0, 0, len / cell, 0, len / cell, h / cell, 0, h / cell], o * 2);
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Which cage edges exist: `far` = the far side, the two far diagonals and the two ends (the wall panels); `near` = the camera's side and its two diagonals, which are NOT built.
 * @param {[number, number][]} poly @returns {{ far: number[], near: number[] }} */
export function wireEdges(poly) {
  const n = poly.length, ids = poly.map((_, i) => i), midZ = (/** @type {number} */ i) => (poly[i][1] + poly[(i + 1) % n][1]) / 2;
  return { far: ids.filter((i) => midZ(i) < NEAR_Z), near: ids.filter((i) => midZ(i) >= NEAR_Z) };
}
export const WIRE_OPACITY = { far: 0.3 };
/** The crowd's inner ellipse (tier 0): the camera (cam3d CAM_BOUNDS) stays inside it. */
export const TIER0 = { x: 10.4, z: 9.9 };

/** The arena. `opts.comic`: the Comic look is on (hints only: nothing changes with it off). Returns the group, its draw count and the per-frame update.
 * @param {any} scene @param {{ comic?: boolean }} [opts] */
export function createArena(scene, opts = {}) {
  const group = new THREE.Group();
  group.position.y = -MAT;
  /** @type {any[]} */ const owned = [];
  const own = (/** @type {any} */ o) => { owned.push(o); return o; };
  const add = (/** @type {any} */ geo, /** @type {any} */ mat, /** @type {any} */ parent = group) => { const m = new THREE.Mesh(own(geo), own(mat)); parent.add(m); return m; };
  const dummy = new THREE.Object3D();
  /** @param {any} geo @param {any} mat @param {number} count @param {(i: number, d: any) => void} place @param {any} [parent] */
  const instances = (geo, mat, count, place, parent = group) => {
    const im = new THREE.InstancedMesh(own(geo), own(mat), count);
    for (let i = 0; i < count; i++) { dummy.position.set(0, 0, 0); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); place(i, dummy); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); }
    im.frustumCulled = false; parent.add(im); return im;
  };
  const poly = cagePoly(), n = poly.length;
  const fx = CAGE.x + 0.9, fz = CAGE.z + 0.9; // the mat's extent
  scene.fog = new THREE.Fog(0x07080d, 16, 70);

  // ---- room: a dark dome, the floor outside ----
  const dome = add(new THREE.SphereGeometry(55, 24, 12), new THREE.MeshBasicMaterial({ map: own(domeTex()), side: THREE.BackSide, fog: false, toneMapped: false }));
  dome.material.userData.look = { sky: true };
  dome.position.y = 8;

  // ---- the raised mat: apron block, the canvas floor on top, a lit trim around the edge ----
  const apronPoly = cagePoly({ x: CAGE.x + 0.6, z: CAGE.z + 0.6, cut: CAGE.cut + 0.3, h: CAGE.h });
  const apron = add(fan(apronPoly, 0.32, fx + 1, fz + 1), new THREE.MeshStandardMaterial({ color: 0x16161c, roughness: 0.9, side: THREE.DoubleSide }));
  apron.position.y = 0;
  add(wireGeo(apronPoly, 0.335, 1), new THREE.MeshStandardMaterial({ color: 0x101015, roughness: 0.9, side: THREE.DoubleSide }));
  const floorTexture = own(floorTex(fx, fz));
  const floor = add(fan(cagePoly({ ...CAGE, x: CAGE.x + 0.4, z: CAGE.z + 0.4 }), 0.335, fx, fz), new THREE.MeshStandardMaterial({ map: floorTexture, color: opts.comic ? FLOOR_TONE.comic : FLOOR_TONE.plain, roughness: opts.comic ? 0.62 : 0.8, metalness: 0.05 }));
  floor.position.y = 0;
  const trim = instances(new THREE.BoxGeometry(1, 0.05, 0.1), new THREE.MeshBasicMaterial({ color: 0xffe9bd, toneMapped: false }), n, (i, d) => {
    const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % n], len = Math.hypot(x1 - x0, z1 - z0), k = 0.92;
    d.position.set(((x0 + x1) / 2) * 1.12, 0.35, ((z0 + z1) / 2) * 1.12); d.rotation.y = -Math.atan2(z1 - z0, x1 - x0); d.scale.set(len * k * 1.12, 1, 1);
  });
  trim.material.userData.look = { glow: true };
  const pool = add(new THREE.PlaneGeometry(9.5, 7), new THREE.MeshBasicMaterial({ map: own(glowTex()), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  pool.rotation.x = -Math.PI / 2; pool.position.y = 0.345; pool.material.userData.look = { glow: true };

  // ---- the cage: 16 posts, a top rail, the wire; pads and a mid rail only on the sides the camera does not look through ----
  const postH = CAGE.h, edgeMid = (/** @type {number} */ i) => { const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % n]; return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, len: Math.hypot(x1 - x0, z1 - z0), rot: -Math.atan2(z1 - z0, x1 - x0) }; };
  /** The fence that exists: the far side, the far diagonals and the two ends (the wall panels at x = +-4.5). The camera's side has none. */
  const farEdges = wireEdges(poly).far;
  const postAt = cagePosts(poly); // none on the camera's side (corners included): they would stand in the middle of the picture
  instances(new THREE.CylinderGeometry(0.045, 0.05, postH, 8), new THREE.MeshStandardMaterial({ color: 0x3a3b44, roughness: 0.5, metalness: 0.6 }), postAt.length, (i, d) => d.position.set(postAt[i][0], MAT + postH / 2, postAt[i][1]));
  const top = instances(new THREE.BoxGeometry(1, 0.08, 0.08), new THREE.MeshStandardMaterial({ color: 0x4a4b55, roughness: 0.45, metalness: 0.6 }), farEdges.length, (i, d) => {
    const e = edgeMid(farEdges[i]); d.position.set(e.x, 0.335 + postH, e.z); d.rotation.y = e.rot; d.scale.set(e.len, 1, 1);
  });
  void top;
  // the wire, on the fence that exists
  const wireMap = own(wireTex()); wireMap.wrapS = wireMap.wrapT = THREE.RepeatWrapping;
  const wire = add(wireGeo(poly, postH, 0.22, farEdges), new THREE.MeshBasicMaterial({ map: wireMap, transparent: true, opacity: WIRE_OPACITY.far, side: THREE.DoubleSide, depthWrite: false, fog: true }));
  wire.position.y = MAT;
  const padCols = [CORNER.red, 0x1b1b21, CORNER.blue];
  const pads = instances(new THREE.BoxGeometry(1, 1.0, 0.16), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), farEdges.length, (i, d) => {
    const e = edgeMid(farEdges[i]), end = Math.abs(e.x) > CAGE.x - 0.3 ? Math.sign(e.x) * 0.2 : 0; // the wall pads sit a body's depth outside the bounce line: a fighter pinned at +-4.5 stands in front of it, not in it
    d.position.set(e.x * 0.995 + end, 0.335 + 0.5, e.z * 0.995); d.rotation.y = e.rot; d.scale.set(e.len * 0.96, 1, 1);
  });
  farEdges.forEach((e, i) => pads.setColorAt(i, new THREE.Color(Math.abs(edgeMid(e).x) > CAGE.x - 0.3 ? (edgeMid(e).x < 0 ? padCols[0] : padCols[2]) : padCols[1])));
  const rail = instances(new THREE.BoxGeometry(1, 0.07, 0.07), new THREE.MeshStandardMaterial({ color: 0x4a4b55, roughness: 0.45, metalness: 0.6 }), farEdges.length, (i, d) => {
    const e = edgeMid(farEdges[i]); d.position.set(e.x, 0.335 + 1.45, e.z); d.rotation.y = e.rot; d.scale.set(e.len, 1, 1);
  });
  void rail;

  // ---- lights: housings, beams and the real lights (their number never changes: three bakes it into every lit program) ----
  const lampAt = /** @type {[number, number][]} */ ([[-3.4, -1.6], [3.4, -1.6], [-3.4, 2.2], [3.4, 2.2]]);
  instances(new THREE.CylinderGeometry(0.28, 0.4, 0.5, 10), new THREE.MeshStandardMaterial({ color: 0x24242c, roughness: 0.5, metalness: 0.5 }), 4, (i, d) => d.position.set(lampAt[i][0], 7.0, lampAt[i][1]));
  const beams = instances(new THREE.CylinderGeometry(0.4, 1.9, 6.7, 14, 1, true), new THREE.MeshBasicMaterial({ color: 0xffe2a8, transparent: true, opacity: 0.055, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false }), 4, (i, d) => d.position.set(lampAt[i][0] * 0.78, 3.65, lampAt[i][1] * 0.78));
  beams.material.userData.look = { glow: true };
  const lk = opts.comic ? 1 : PLAIN_LIGHT;
  const hemi = new THREE.HemisphereLight(0x8a96c8, 0x1c1a26, 0.9 * lk); scene.add(hemi); owned.push({ dispose() { scene.remove(hemi); } });
  /** @type {any[]} */ const lights = [hemi];
  for (const [x, z, h] of /** @type {[number, number, number][]} */ ([[-2.6, 3.6, 0xffe2b0], [2.8, 3.0, 0xffd7a0]])) {
    const s = new THREE.SpotLight(h, 520 * lk, 40, 0.8, 0.6, 1.5); s.position.set(x, 8.6, z); s.target.position.set(0, 0, 0); scene.add(s, s.target);
    lights.push(s); owned.push({ dispose() { scene.remove(s); scene.remove(s.target); } });
  }
  for (const [x, col] of /** @type {[number, number][]} */ ([[-5.4, CORNER.red], [5.4, CORNER.blue]])) { // a corner glow each side, as the corners read in the dark
    const p = new THREE.PointLight(col, 26, 11, 1.6); p.position.set(x, 2.6, -2.2); scene.add(p); lights.push(p); owned.push({ dispose() { scene.remove(p); } });
  }

  // ---- the screen over the ring ----
  const jumbo = add(new THREE.BoxGeometry(5.2, 1.5, 0.4), new THREE.MeshBasicMaterial({ map: own(screenTex()), toneMapped: false }));
  jumbo.position.set(0, 6.0, -0.6); jumbo.material.userData.look = { glow: true };

  // ---- crowd: three raked tiers round the cage; each tier is a riser plus two instanced meshes (bodies, heads) that bob together ----
  /** @type {{ g: any, base: number, ph: number }[]} */ const tiers = [];
  const bodyGeo = new THREE.CylinderGeometry(0.2, 0.26, 0.62, 6), headGeo = new THREE.IcosahedronGeometry(0.17, 0);
  const crowdMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true }), headMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true });
  const shirt = [0x1c1e38, 0x2a1c25, 0x142a34, 0x32281a, 0x1c1c22, 0x3e181d, 0x192f27, 0x2c2140];
  seed = 21;
  for (let t = 0; t < 3; t++) {
    const rx = TIER0.x + t * 1.5, rz = TIER0.z + t * 1.5, y0 = 0.9 + t * 1.15, g = new THREE.Group();
    group.add(g); tiers.push({ g, base: 0, ph: t * 1.7 });
    const riser = add(new THREE.CylinderGeometry(1, 1, 1.0 + t * 1.15, 40, 1, true), new THREE.MeshStandardMaterial({ color: 0x14141a, roughness: 1, side: THREE.DoubleSide }), group);
    riser.scale.set(rx + 0.7, 1, rz + 0.7); riser.position.y = (1.0 + t * 1.15) / 2;
    const count = 150 + t * 40, spots = Array.from({ length: count }, (_, i) => ({ a: (i / count) * Math.PI * 2 + rnd() * 0.04, r: 1 + rnd() * 0.04 }));
    const place = (/** @type {number} */ lift) => (/** @type {number} */ i, /** @type {any} */ d) => { const s = spots[i]; d.position.set(Math.cos(s.a) * rx * s.r, y0 + lift + rnd() * 0.05, Math.sin(s.a) * rz * s.r); d.rotation.y = -s.a; d.scale.setScalar(0.9 + rnd() * 0.35); };
    const bodies = instances(bodyGeo, crowdMat, count, place(0.31), g), heads = instances(headGeo, headMat, count, place(0.76), g);
    for (let i = 0; i < count; i++) {
      const c = new THREE.Color(shirt[(rnd() * shirt.length) | 0]); bodies.setColorAt(i, c);
      heads.setColorAt(i, new THREE.Color(0x2a201e).lerp(new THREE.Color(0x52403a), rnd()));
    }
  }

  const draws = (() => { let c = 0; group.traverse((/** @type {any} */ o) => { if (o.isMesh || o.isSprite || o.isPoints) c++; }); return c; })();
  scene.add(group);
  let cheer = 0;
  return {
    group, draws, lights,
    /** What fence there is (tests): the edge indices of cagePoly, the wall x's, and the camera-side edges that were NOT built. */
    fence: { edges: farEdges, walls: WALLS, none: wireEdges(poly).near },
    /** Per frame: the crowd bobs, more when the crowd phones cheer (0..1). @param {number} dt @param {{ cheer?: number, clock?: number }} [s] */
    update(dt, s = {}) {
      const target = Math.max(0, Math.min(1, s.cheer ?? 0)), clock = s.clock ?? 0;
      cheer += (target - cheer) * Math.min(1, dt * 3);
      for (const t of tiers) t.g.position.y = Math.max(0, Math.sin(clock * (3.2 + cheer * 2.5) + t.ph)) * (0.02 + cheer * 0.11);
      beams.material.opacity = 0.05 + cheer * 0.03;
    },
    dispose() {
      scene.remove(group);
      group.traverse((/** @type {any} */ o) => { if (o.isInstancedMesh && o.dispose) o.dispose(); }); // frees the instance matrix / colour buffers
      for (const o of owned) { if (o.map?.dispose) o.map.dispose(); o.dispose?.(); }
      for (const m of new Set(owned.map((o) => o.map).filter(Boolean))) m.dispose?.();
      group.children.length = 0;
    },
  };
}
