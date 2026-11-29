// @ts-check
// The track in the scene (docs/29 §7, §9). loadTrack3d loads assets/tracks/<id>.glb for the ids in GLB_TRACK_IDS (a static scene; empties named
// itembox_* mark item boxes, light_* mark lamps; nodes named props*/dressing*/buildings*/scenery*/tunnel* are hidden in the minimap)
// and otherwise (no GLB yet, or a missing or broken file) builds the procedural fallback from the baked track (track-mesh.js), so the game plays before the generator lands.
// applyEnvironment sets night/day sky, fog and the live lights (a hemisphere + one key light; the rest is baked).

import { THREE } from "./three.js";
import { buildTrackMeshes, padMeshes, propPlacements, itemAnchors, PALETTES } from "./track-mesh.js";
import { LOOKS } from "./look.js";
import { paintCanvas, asphaltOf } from "./road-paint.js";
import { patchWorld, WORLD_ATTR } from "./world-glsl.js";
import { createAmbient } from "./ambient3d.js";
import { toThree } from "./cam3d.js";
import { mergeColourPrims } from "./glb-merge.js";
import { GLB_TRACK_IDS } from "../tracks/index.js";

const MAX_GLB_LIGHTS = 4, BOX = 1.2;
// item boxes: a server box's z is already road + BOX_LIFT (0.8, items.js), so a little more puts its centre ~1 m up; a fallback anchor sits on the road
const SERVER_BOX_LIFT = 0.2, ANCHOR_BOX_LIFT = 1.15, PAD_SCROLL = 1.2;

/** Height (three.js y, before the bob) of a box centre: a server box's z is road + 0.8 already. @param {number} z @param {boolean} fromServer */
export const boxCentre = (z, fromServer) => z + (fromServer ? SERVER_BOX_LIFT : ANCHOR_BOX_LIFT);
export const FOG = { near: LOOKS.night.fogNear, far: LOOKS.night.fogFar };
/** Fog range of a look. @param {"night" | "day"} look */
export const fogOf = (look) => ({ near: LOOKS[look].fogNear, far: LOOKS[look].fogFar });

/** Sky colour, fog (in the horizon colour), exposure and the live lights of a look (look.js). The key sits where the baked sun / moon is.
 * @param {any} scene @param {any} renderer @param {"night" | "day"} look */
export function applyEnvironment(scene, renderer, look) {
  const L = LOOKS[look === "night" ? "night" : "day"];
  scene.background = new THREE.Color(L.horizon);
  scene.fog = new THREE.Fog(L.fog, L.fogNear, L.fogFar);
  renderer.toneMappingExposure = L.exposure;
  if (THREE[L.tone] !== undefined) renderer.toneMapping = THREE[L.tone];     // day: Neutral keeps the baked colours saturated; night: ACES for the neon
  const lights = new THREE.Group();
  lights.add(new THREE.HemisphereLight(L.hemiSky, L.hemiGround, L.hemi));
  const key = new THREE.DirectionalLight(L.key, L.keyI);
  key.position.set(L.keyDir.x * 80, L.keyDir.y * 80, L.keyDir.z * 80);
  lights.add(key);
  scene.add(lights);
  return lights;
}

/** @param {{ positions: number[], colors: number[], indices: number[] }} m */
function geometry(m) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(m.positions, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(m.colors, 3));
  g.setIndex(m.indices);
  g.computeVertexNormals();
  return g;
}

/** Dispose a material and every texture it holds (map, emissiveMap, normalMap, …); a decoded ImageBitmap is released too. @param {any} m */
export function disposeMaterial(m) {
  if (!m) return;
  for (const v of Object.values(m)) {
    const t = /** @type {any} */ (v);
    if (t && t.isTexture) { t.dispose?.(); if (typeof ImageBitmap !== "undefined" && t.image instanceof ImageBitmap) t.image.close(); }
  }
  m.dispose?.();
}

/** Free everything under `root` on the GPU: geometries, materials with their textures, instance buffers, skeleton bone textures.
 * Only for a subtree that owns what it holds (a track scene): shared geometry or materials must stay out of it. @param {any} root */
export function disposeTree(root) {
  root.traverse?.((/** @type {any} */ o) => {
    o.geometry?.dispose?.();
    if (o.isInstancedMesh) o.dispose?.();         // the instance matrix / colour buffers
    if (o.isSkinnedMesh) o.skeleton?.dispose?.(); // its bone texture
    for (const m of o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []) disposeMaterial(m);
  });
}

/** A chevron arrow texture for the boost pads (canvas; null in tests → plain colours). @param {boolean} night */
function padTexture(night) {
  try {
    const c = document.createElement("canvas"); c.width = 64; c.height = 128;
    const g = c.getContext("2d");
    if (!g) return null;
    const A = night ? "#46e3e8" : "#ffd23f", B = night ? "#ff3d8b" : "#ff5a1f";
    g.fillStyle = night ? "#0a1230" : "#3a2a10"; g.fillRect(0, 0, 64, 128);
    g.lineCap = "butt"; g.lineJoin = "miter"; g.lineWidth = 13;
    // two chevrons per tile (the tile is one PAD_CHEVRON of road), apex up = forward
    for (const [y, col] of /** @type {[number, string][]} */ ([[44, A], [108, B]])) {
      g.strokeStyle = col; g.beginPath(); g.moveTo(5, y + 26); g.lineTo(32, y - 6); g.lineTo(59, y + 26); g.stroke();
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  } catch { return null; }
}

/** Boost pads: unlit chevron strips that scroll forward. @param {import('../track.js').Track} track @param {boolean} night */
function buildPads(track, night) {
  const group = new THREE.Group(), tex = padTexture(night);
  const mat = new THREE.MeshBasicMaterial({ color: tex ? 0xffffff : night ? 0x46e3e8 : 0xffd23f, map: tex, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  for (const p of padMeshes(track)) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(p.positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(p.uvs, 2));
    geo.setIndex(p.indices);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  /** @param {number} clock */
  const tick = (clock) => { if (tex?.offset) tex.offset.y = -clock * PAD_SCROLL; };
  return { group, tick };
}

/** A window texture for the night city blocks (canvas; absent in tests → plain colour). */
function windowTexture() {
  try {
    const c = document.createElement("canvas"); c.width = 64; c.height = 128;
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#0e1533"; g.fillRect(0, 0, 64, 128);
    let seed = 7;
    const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let y = 6; y < 124; y += 12) for (let x = 6; x < 60; x += 14) {
      g.fillStyle = r() < 0.55 ? (r() < 0.8 ? "#ffcf7a" : "#9ce9ec") : "#141c3c"; g.fillRect(x, y, 8, 7);
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  } catch { return null; }
}

/** The procedural fallback scene. @param {import('../track.js').Track} track */
function buildProcedural(track) {
  const parts = buildTrackMeshes(track), C = parts.night ? PALETTES.night : PALETTES.day;
  const group = new THREE.Group(), dressing = new THREE.Group();
  const road = new THREE.Mesh(geometry(parts.road), new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: parts.night ? 0.4 : 0.85, metalness: parts.night ? 0.25 : 0 }));
  const deco = new THREE.Mesh(geometry(parts.deco), new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }));
  const glow = new THREE.Mesh(geometry(parts.glow), new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide }));
  group.add(road, deco, glow);
  if (parts.roof.vertexCount) dressing.add(new THREE.Mesh(geometry(parts.roof), new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9, side: THREE.DoubleSide })));
  // ground well below the deck
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), new THREE.MeshStandardMaterial({ color: C.ground, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = parts.groundY; group.add(ground);
  // scenery: one instanced mesh of blocks (night, lit windows) or trees (day)
  const props = propPlacements(track);
  if (props.length) {
    const tex = parts.night ? windowTexture() : null;
    const geo = parts.night ? new THREE.BoxGeometry(1, 1, 1) : new THREE.ConeGeometry(1, 1, 7);
    const mat = parts.night
      ? new THREE.MeshStandardMaterial({ color: 0xffffff, map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: tex ? 0.9 : 0, roughness: 0.9 })
      : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    const inst = new THREE.InstancedMesh(geo, mat, props.length);
    const m4 = new THREE.Object3D(), tones = parts.night ? [0xb0b8e0, 0xffffff, 0xd8c8ff] : [0x3e9b3a, 0x5db84a, 0x2f8a4a];
    props.forEach((p, i) => {
      const t = toThree(p.x, p.y, p.z + p.h / 2);
      m4.position.set(t.x, t.y, t.z);
      m4.rotation.set(0, p.rot, 0);
      m4.scale.set(p.w, p.h, p.d);
      m4.updateMatrix();
      inst.setMatrixAt(i, m4.matrix);
      inst.setColorAt?.(i, new THREE.Color(tones[p.tone]));
    });
    inst.frustumCulled = false;
    dressing.add(inst);
  }
  group.add(dressing);
  const pads = buildPads(track, parts.night);
  group.add(pads.group);
  return { group, dressing: [dressing], anchors: itemAnchors(track), groundY: parts.groundY, tick: pads.tick };
}

const DECALS = /^(marking_|check_dark|kerb_|boost_)/;

/** Merge the generator's `inst_<kind>_<n>` nodes (many nodes sharing one mesh: barrier pieces) into one InstancedMesh per mesh. Pieces are grouped by the geometry and
 * material objects themselves, never by their uuids: a frozen `Math.random` (a screenshot harness) gives every three.js object the same uuid, which once folded the fair's
 * three barrier kinds into one draw with the wrong shape and a black material.
 * @param {any} root @returns {any[]} the instanced meshes */
export function mergeInstances(root) {
  /** @type {Map<any, Map<any, any[]>>} */ const byGeo = new Map();
  /** @type {any[][]} */ const groups = [];
  root.traverse((/** @type {any} */ o) => {
    if (o.isMesh && /^inst_/i.test(String(o.name || ""))) {
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!byGeo.has(o.geometry)) byGeo.set(o.geometry, new Map());
      const byMat = /** @type {Map<any, any[]>} */ (byGeo.get(o.geometry));
      if (!byMat.has(m)) { const list = /** @type {any[]} */ ([]); byMat.set(m, list); groups.push(list); }
      /** @type {any[]} */ (byMat.get(m)).push(o);
    }
  });
  const out = [];
  for (const list of groups) {
    const first = list[0], im = new THREE.InstancedMesh(first.geometry, first.material, list.length);
    list.forEach((o, i) => { o.updateWorldMatrix?.(true, false); im.setMatrixAt(i, o.matrixWorld); });
    im.name = `props_${String(first.name).replace(/^inst_/, "").replace(/_\d+$/, "")}`;
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere?.();
    for (const o of list) o.parent?.remove(o);
    root.add(im); out.push(im);
  }
  return out;
}

/** One of the generated world's two lit materials (docs/31 §4.2): vertex-coloured MeshStandard whose shader reads the baked channel (world-glsl.js); the foliage one is smooth-shaded and sways.
 * @param {boolean} foliage @param {{ value: number }} wind */
function worldMaterial(foliage, wind) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: !foliage });
  m.name = foliage ? "world_vc_foliage" : "world_vc";
  m.defines = foliage ? { WORLD_VC: "", WORLD_WIND: "" } : { WORLD_VC: "" };
  m.onBeforeCompile = (/** @type {any} */ shader) => { patchWorld(shader, { attr: WORLD_ATTR }); shader.uniforms.uWvTime = wind; };
  m.customProgramCacheKey = () => (foliage ? "world:foliage" : "world:vc");
  return m;
}

/** The generated world's clouds (docs/31 §3): vertex colour only, no live light and no baked shadow term (from the road you see their underside, which a lit material
 * would shade brown or grey), fogged like the sky. MeshBasic: in the Comic look it takes no halftone band (flagsOf).
 * @returns {any} */
function skyMaterial() {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
  m.name = "world_sky";
  return m;
}

let neutralWarned = false;
/** Re-arm the one-time warning of `neutralBake` (tests). */
export function resetNeutralWarning() { neutralWarned = false; }

/** The world material's shader multiplies direct light by the baked sun and ambient by the baked AO (the `world_vc` attribute, WORLD_ATTR): a geometry that has none reads
 * (0, 0, 0, 0) there and draws solid black. Give it the neutral bake: sun 1, AO 1, wind 0, w 1 (what an unbaked world mesh carries). A generated track bakes every
 * world mesh (docs/31 §4.2), so reaching this fill means a track was exported without its bake: warn once, so it is noticed.
 * @param {any} g */
export function neutralBake(g) {
  if (!g || g.attributes?.[WORLD_ATTR] || !g.attributes?.position) return;
  if (!neutralWarned) { neutralWarned = true; console.warn(`track3d: a world_vc mesh has no baked set (${WORLD_ATTR}); filling the neutral one (sun 1, AO 1, wind 0): rebuild the track with its bake`); }
  const n = g.attributes.position.count, a = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { a[i * 4] = 1; a[i * 4 + 1] = 1; a[i * 4 + 3] = 1; }
  g.setAttribute(WORLD_ATTR, new THREE.BufferAttribute(a, 4));
}

/** Make the GLB's materials runtime-ready (track_gen.py contract): baked world / legacy road atlases become unlit MeshBasic;
 * the lighting-only road gets its painted asphalt x lightmap; decals get a polygon offset; textures get anisotropy.
 * The generated world's `world_vc` / `world_vc_foliage` (vertex-coloured, baked sun / AO / wind in the second colour set) become two shared lit materials; `o.wind` is the clock uniform their shader holds.
 * @param {any} root @param {{ aniso?: number, night: boolean, wind?: { value: number } }} o */
export function prepareGlbMaterials(root, o) {
  let meta = /** @type {any} */ (null);
  root.traverse((/** @type {any} */ n) => { if (/^track_meta$/i.test(String(n.name || ""))) meta = n.userData || {}; });
  const aniso = o.aniso || 1, wind = o.wind || { value: 0 }, cache = new Map(), owned = /** @type {any[]} */ ([]);
  const tune = (/** @type {any} */ t) => { if (t && aniso > 1) t.anisotropy = aniso; return t; };
  const paint = (/** @type {"asphalt" | "deck"} */ kind) => {
    if (!cache.has(kind)) {
      const cv = paintCanvas(kind, { width: Number(meta?.width) || 12, half: Number(meta?.half) || 7, paintV: Number(meta?.paint_v) || 8, night: o.night, base: kind === "asphalt" && meta?.asphalt ? asphaltOf(meta, o.night) : undefined });
      let t = null;
      if (cv) { t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.channel = 0; tune(t); owned.push(t); }
      cache.set(kind, t);
    }
    return cache.get(kind);
  };
  const swap = (/** @type {any} */ m) => {
    const name = String(m?.name || "");
    if (name === "baked" || name === "baked_road") {
      const nm = new THREE.MeshBasicMaterial({ map: tune(m.emissiveMap) || null, color: m.emissiveMap ? 0xffffff : 0x888888, vertexColors: !m.emissiveMap && !!m.vertexColors });
      nm.name = name; return nm;
    }
    if (name === "baked_road_lm" || name === "baked_deck_lm") {
      const p = paint(name === "baked_deck_lm" ? "deck" : "asphalt"), lm = tune(m.emissiveMap);
      const nm = new THREE.MeshBasicMaterial({ map: p, color: p ? 0xffffff : name === "baked_road_lm" && meta?.asphalt ? asphaltOf(meta, o.night) : 0x6b6f7e, lightMap: lm || null, lightMapIntensity: Math.PI / (Number(meta?.lm_scale) || 0.5) });
      nm.name = name; return nm;
    }
    if (name === "world_vc" || name === "world_vc_foliage") { // one per name per GLB: the loader clones a material per attribute set (instanced, flat), the world's two stay two
      const k = `world:${name}`;
      if (!cache.has(k)) cache.set(k, worldMaterial(name === "world_vc_foliage", wind));
      return cache.get(k);
    }
    if (name === "world_sky") {
      if (!cache.has("world:sky")) cache.set("world:sky", skyMaterial());
      return cache.get("world:sky");
    }
    if (DECALS.test(name)) { const f = name === "boost_chevron" ? -4 : -2; m.polygonOffset = true; m.polygonOffsetFactor = f; m.polygonOffsetUnits = f; }
    for (const k of ["map", "emissiveMap", "lightMap"]) tune(m[k]);
    return m;
  };
  const done = new Map();                                   // one runtime material per glTF material, not one per mesh that uses it
  const once = (/** @type {any} */ m) => { if (!done.has(m)) done.set(m, swap(m)); return done.get(m); };
  root.traverse((/** @type {any} */ n) => {
    if (!n.isMesh || !n.material) return;
    n.material = Array.isArray(n.material) ? n.material.map(once) : once(n.material);
    if ((Array.isArray(n.material) ? n.material : [n.material]).some((/** @type {any} */ m) => /^world_vc/.test(String(m?.name || "")))) neutralBake(n.geometry);
  });
  return { meta, owned };
}

/** Make a loaded GLB runtime-ready: materials (track_gen.py contract), look-alike primitives merged, barrier pieces instanced, anchors, lamps, ambient motion.
 * @param {any} gltf @param {{ aniso?: number, night: boolean }} opts */
export function fromGlb(gltf, opts) {
  const root = gltf.scene, /** @type {any[]} */ anchors = [], /** @type {any[]} */ hide = [], /** @type {any[]} */ lamps = [];
  const v = new THREE.Vector3();
  root.updateMatrixWorld?.(true);
  const wind = { value: 0 };                                // the foliage's sway clock, shared by both world materials
  const prep = prepareGlbMaterials(root, { ...opts, wind });
  const merged = mergeColourPrims(root);                    // 822 near-identical ground materials become one vertex-coloured mesh
  const inst = mergeInstances(root);
  root.traverse((/** @type {any} */ o) => {
    const n = String(o.name || "");
    if (/^itembox_/i.test(n)) { o.getWorldPosition(v); anchors.push({ x: v.x, y: -v.z, z: v.y }); }
    else if (/^light_/i.test(n) && lamps.length < MAX_GLB_LIGHTS) { o.getWorldPosition(v); lamps.push({ x: v.x, y: v.y, z: v.z, name: n }); }
    else if (/^(props|dressing|buildings|scenery|tunnel|windmill|balloon)/i.test(n)) hide.push(o);
  });
  const amb = createAmbient(root);                          // sails, balloons, water (ambient3d.js)
  return { group: root, dressing: hide, anchors, lamps, owned: [...prep.owned, ...amb.owned], inst, merged, tick: (/** @type {number} */ clock) => { amb.tick(clock); wind.value = clock; } };
}

/** The item-box model (Toy Car Kit item-box.glb), or null when it is missing / unusable. @param {any} loader @param {string} base */
async function loadBoxModel(loader, base) {
  try { const g = await loader.loadAsync(new URL("items/item-box.glb", base).href); return g?.scene || null; } catch { return null; }
}

/**
 * @param {{ track: import('../track.js').Track, base: string, loader?: any, look?: "night" | "day", aniso?: number }} o base: folder URL of assets/ (ends with a slash); look: lighting look (default from the track's time); aniso: max anisotropy for the road textures
 * @returns {Promise<{ source: "glb" | "procedural", group: any, dressing: any[], night: boolean, groundY: number, boxes: ReturnType<typeof createBoxes>, lamps: any, tick: (clock: number) => void, dispose: () => void }>}
 */
export async function loadTrack3d({ track, base, loader, look, aniso }) {
  /** @type {{ group: any, dressing: any[], anchors: { x: number, y: number, z: number }[], groundY?: number, lamps?: any[], tick?: (clock: number) => void, owned?: any[] } | null} */ let built = null;
  let source = /** @type {"glb" | "procedural"} */ ("procedural");
  const ld = loader || new THREE.GLTFLoader(), night = (look || track.time) === "night";
  if (GLB_TRACK_IDS.includes(track.id)) { // a track with no GLB goes straight to the procedural road: no 404 request
    try {
      const gltf = await ld.loadAsync(new URL(`tracks/${track.id}.glb`, base).href);
      built = fromGlb(gltf, { aniso, night }); source = "glb";
    } catch { built = null; } // a broken or missing file: the procedural road below
  }
  if (!built) built = buildProcedural(track);
  const anchors = built.anchors.length ? built.anchors : itemAnchors(track);
  const model = await loadBoxModel(ld, base);
  const boxes = createBoxes(anchors, night, model);
  built.group.add(boxes.group);
  const lamps = new THREE.Group();
  for (const l of built.lamps || []) {
    const pl = new THREE.PointLight(night ? 0xffd28a : 0xfff2d6, night ? 30 : 0, 28, 2);
    pl.position.set(l.x, l.y, l.z); lamps.add(pl);
  }
  built.group.add(lamps);
  return {
    source, group: built.group, dressing: built.dressing, night, groundY: built.groundY ?? -1, boxes, lamps, tick: built.tick || (() => {}),
    dispose() { disposeTree(built.group); for (const t of built.owned || []) t.dispose?.(); boxes.dispose(); },
  };
}

/** A dark face with a glowing "?" (canvas; null in tests → the plain glowing cube). @param {boolean} night */
function questionTexture(night) {
  try {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = night ? "#1a0a2c" : "#2b1f00"; g.fillRect(0, 0, 64, 64);
    g.strokeStyle = "#ffffff"; g.lineWidth = 3; g.strokeRect(3, 3, 58, 58);
    g.fillStyle = "#ffffff"; g.font = "800 46px ui-sans-serif, system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("?", 32, 35);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  } catch { return null; }
}

/** Item-box placeholders: one shared geometry/material, a pooled mesh each, spinning and bobbing. The state's `items.boxes`
 * (T6) drives which are up; with none, the static anchors are always up.
 * With a loaded `model` (Toy Car Kit item-box.glb, 0.45 u cube, base at y = 0) each box is a clone of it, only spinning about y.
 * @param {{ x: number, y: number, z: number }[]} anchors @param {boolean} night @param {any} [model] */
export function createBoxes(anchors, night, model) {
  const group = new THREE.Group();
  const geo = new THREE.BoxGeometry(BOX, BOX, BOX);
  const tex = questionTexture(night);
  const mat = new THREE.MeshStandardMaterial({ color: tex ? 0xffffff : night ? 0x220c33 : 0x332200, emissive: night ? 0xff3d8b : 0xffc23d, emissiveIntensity: tex ? 1.1 : 0.9, map: tex, emissiveMap: tex, transparent: true, opacity: 0.9 });
  /** @type {any[]} */ const pool = [];
  const MODEL_U = 0.45;
  if (model) model.traverse?.((/** @type {any} */ o) => {   // a dim glow so the box reads at night / in shade
    if (o.isMesh && o.material?.emissive) { o.material.emissive.set(night ? 0xff3d8b : 0xffc23d); o.material.emissiveMap = o.material.map; o.material.emissiveIntensity = night ? 0.8 : 0.35; }
  });
  /** @param {number} n */
  const ensure = (n) => {
    while (pool.length < n) {
      let m;
      if (model) { m = new THREE.Group(); const inner = model.clone(true); inner.scale.setScalar(BOX / MODEL_U); inner.position.y = -BOX / 2; m.add(inner); }
      else m = new THREE.Mesh(geo, mat);
      group.add(m); pool.push(m);
    }
  };
  let lastClock = 0;
  return {
    group,
    get count() { return pool.length; },
    /** Spinning, bobbing boxes: a taken one shrinks away (and `onPop` fires once, for sparkles), a respawned one grows back.
     * @param {{ boxes?: { i?: number, x: number, y: number, z: number, up?: boolean }[] } | null | undefined} items @param {number} clock
     * @param {(p: { x: number, y: number, z: number }) => void} [onPop] three.js position of a box that was just taken */
    sync(items, clock, onPop) {
      const dt = Math.min(0.1, Math.max(0, clock - lastClock)); lastClock = clock;
      const fromServer = Array.isArray(items?.boxes);
      const list = fromServer ? /** @type {NonNullable<typeof items>} */ (items).boxes ?? [] : anchors.map((a) => ({ ...a, up: true }));
      ensure(list.length);
      pool.forEach((m, i) => {
        const b = list[i], up = !!b && b.up !== false;
        if (!b) { m.visible = false; return; }
        const t = toThree(b.x, b.y, boxCentre(b.z || 0, fromServer) + Math.sin(clock * 2 + i) * 0.12);
        m.position.set(t.x, t.y, t.z);
        m.rotation.set(model ? 0 : clock * 0.7, clock * 1.1 + i, 0);
        const was = m.userData.up;
        if (was === true && !up && onPop) onPop(t);
        m.userData.up = up;
        const s = typeof m.userData.s === "number" ? m.userData.s : up ? 1 : 0;
        m.userData.s = s + ((up ? 1 : 0) - s) * (1 - Math.exp(-12 * dt));
        m.visible = m.userData.s > 0.03;
        m.scale.setScalar(Math.max(0.01, m.userData.s));
      });
    },
    dispose() { geo.dispose(); mat.dispose(); tex?.dispose?.(); model?.traverse?.((/** @type {any} */ o) => { o.geometry?.dispose?.(); }); },
  };
}
