// Kart actors, culling and cleanup (docs/30 §3, §5 Phase 0). With the real kart and the six real crew skins (vendored three.js, no WebGL):
//  - kart parts and drivers are frustum-culled now (they were not, because a skinned mesh's bounds come from one pose), so the skinned meshes carry
//    generous bounds that hold for the seated pose, the lean and head turn, and every upper-body clip: a driver must never pop out at the edge of a viewport;
//  - a removed or rebuilt actor frees its skeletons' bone textures (a track-look change used to leak ~90 textures for six karts);
//  - disposeTree frees instance buffers, skeletons, geometry and every texture a material holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { THREE } from "../screen/three.js";
import { createKarts, releaseActor, setSkinBounds, DRIVERS } from "../screen/karts3d.js";
import { disposeTree } from "../screen/track3d.js";
import { loadAsset } from "./glb-node.js";

const assets = {
  kart: await loadAsset("karts/kart_street.glb"),
  skins: Object.fromEntries(await Promise.all(DRIVERS.map(async (d) => [d, await loadAsset(`crew3d/${d}_skin.glb`)]))),
  anims: (await loadAsset("crew3d/anims.glb")).animations,
};
const COLORS = ["#ff3d8b", "#46e3e8", "#ffb43b", "#7fe08a", "#b060ff", "#ff6a3d"];
/** @param {number} i @param {any} [x] */
const kart = (i, x = {}) => ({ id: `k${i}`, name: `K${i}`, color: COLORS[i], seat: i, human: true, driver: DRIVERS[i], x: i * 3, y: 0, z: 0, h: 0, v: 20, steer: 0, bank: 0, pitch: 0, air: false, vz: 0, drift: 0, boost: 0, spin: 0, finished: false, pos: i + 1, ghost: false, ...x });
const six = (/** @type {any} */ x = {}) => DRIVERS.map((_, i) => kart(i, x));
/** @param {any} a an actor @returns {any[]} its skinned meshes */
const skinned = (a) => { const out = /** @type {any[]} */ ([]); a.actor.traverse((/** @type {any} */ n) => { if (n.isSkinnedMesh) out.push(n); }); return out; };
/** How far outside its bounding sphere does any (sampled) skinned vertex lie? <= 0 means inside. @param {any} n */
function overshoot(n) {
  const v = new THREE.Vector3(), s = n.boundingSphere;
  let worst = -Infinity;
  const count = n.geometry.attributes.position.count;
  for (let i = 0; i < count; i += 7) { n.getVertexPosition(i, v); worst = Math.max(worst, v.distanceTo(s.center) - s.radius); }
  return worst;
}

test("kart parts and drivers are frustum-culled, with generous bounds on every skinned mesh", () => {
  const scene = new THREE.Scene(), karts = createKarts(assets, { scene, night: true });
  karts.sync(six(), 1 / 60, 0, {});
  assert.equal(karts.actors.size, 6);
  let meshes = 0;
  for (const a of karts.actors.values()) {
    a.actor.traverse((/** @type {any} */ n) => {
      if (!n.isMesh) return;
      meshes++; assert.equal(n.frustumCulled, true, `${a.id}/${n.name}`);
      if (n.isSkinnedMesh) assert.ok(n.boundingSphere && n.boundingSphere.radius > 0, `${a.id}/${n.name} has bounds`);
    });
    assert.ok(skinned(a).length >= 1, `${a.id} has skinned meshes`); // counts differ by skin: old multi-material skins have many, a one-material crew skin a few
  }
  assert.ok(meshes >= 6 * 2, `${meshes} meshes`);
});

test("createKarts applies the crew hook to a one-material skin and leaves old multi-material skins alone", () => {
  const scene = new THREE.Scene(), karts = createKarts(assets, { scene, night: false });
  karts.sync(six(), 1 / 60, 0, {});
  /** @param {any} a @returns {any[]} */
  const mats = (a) => { const out = /** @type {any[]} */ ([]); a.driver.traverse((/** @type {any} */ n) => { if (n.isMesh) out.push(...[n.material].flat()); }); return out; };
  const riot = mats(karts.actors.get("k2")).filter((m) => m.name === "crew");
  assert.ok(riot.length >= 1, "Riot's skin has the crew material");
  for (const m of riot) assert.equal(m.defines.CREW_VC, "");
  for (const m of mats(karts.actors.get("k0"))) if (m.name !== "crew") assert.equal(m.defines?.CREW_VC, undefined, `old skin material ${m.name} untouched`);
});

test("skinned bounds hold for the seated pose, steering lean, head turn and every clip", () => {
  const scene = new THREE.Scene(), karts = createKarts(assets, { scene, night: true });
  const worstBy = /** @type {Record<string, number>} */ ({});
  /** @param {string} what */
  const check = (what) => {
    for (const a of karts.actors.values()) {
      a.actor.updateMatrixWorld(true);
      for (const n of skinned(a)) {
        const o = overshoot(n);
        worstBy[what] = Math.max(worstBy[what] ?? -Infinity, o);
        assert.ok(o <= 0, `${what}: ${a.name} ${n.name} pokes ${o.toFixed(3)} m out of its bounds`);
      }
    }
  };
  // seated and driving: full lock both ways, drifting both ways, with a kart behind so the heads turn
  for (const [steer, drift] of [[0, 0], [1, 1], [-1, -1]]) {
    const list = [...six({ steer, drift, v: 25 })];
    list[1] = kart(1, { steer, drift, x: -8, y: 0, h: 0 });   // someone behind the others
    for (let f = 0; f < 40; f++) karts.sync(list, 0.05, f * 0.05, { phase: "race" });
    check(`drive steer ${steer}`);
  }
  // holds: cheer (finished, 1st), defeated (finished, last), victory + cheer (podium)
  for (const [phase, pos, finished] of /** @type {[string, number, boolean][]} */ ([["race", 1, true], ["race", 6, true], ["podium", 1, true], ["podium", 2, true], ["podium", 5, false]])) {
    const list = six().map((k) => ({ ...k, finished, pos }));
    for (let f = 0; f < 60; f++) { karts.sync(list, 0.05, f * 0.05, { phase }); if (f % 15 === 14) check(`${phase} pos ${pos}`); }
  }
  // one-shots
  for (const clip of ["throwItem", "spinOut", "trick"]) {
    for (const id of karts.actors.keys()) karts.cue(id, clip);
    for (let f = 0; f < 50; f++) { karts.sync(six(), 0.05, f * 0.05, { phase: "race" }); if (f % 10 === 9) check(clip); }
  }
  assert.ok(Object.keys(worstBy).length >= 8, "every scenario was checked");
});

test("setSkinBounds contains both the bind pose and the posed skeleton, plus a margin", () => {
  const driver = THREE.cloneSkinned(assets.skins.snaps.scene);
  driver.updateMatrixWorld(true);
  setSkinBounds(driver, 0);
  driver.traverse((/** @type {any} */ n) => {
    if (!n.isSkinnedMesh) return;
    const bind = n.geometry.boundingSphere, b = n.boundingSphere;
    assert.ok(b.center.distanceTo(bind.center) + bind.radius <= b.radius + 1e-6, "holds the bind pose");
    assert.ok(overshoot(n) <= 1e-6, "holds the current pose");
    assert.equal(n.frustumCulled, true);
  });
});

test("removing or rebuilding an actor frees its skeletons' bone textures; the shared kart geometry is kept", () => {
  const scene = new THREE.Scene(), karts = createKarts(assets, { scene, night: false });
  karts.sync(six(), 1 / 60, 0, {});
  let freed = 0, made = 0;
  const arm = () => { for (const a of karts.actors.values()) for (const n of skinned(a)) if (!n.skeleton.boneTexture) { n.skeleton.computeBoneTexture(); n.skeleton.boneTexture.addEventListener("dispose", () => freed++); made++; } };
  const count = (/** @type {any} */ a) => skinned(a).length;
  arm();
  assert.equal(made, [...karts.actors.values()].reduce((t, a) => t + count(a), 0), "one bone texture per skinned mesh");
  // a driver switch rebuilds that one actor
  const list = six(); list[0] = { ...list[0], driver: "riot" };
  const kartGeo = (() => { let g = null; assets.kart.scene.traverse((/** @type {any} */ n) => { if (!g && n.isMesh) g = n.geometry; }); return /** @type {any} */ (g); })();
  let kartGeoDisposed = false; kartGeo.addEventListener("dispose", () => { kartGeoDisposed = true; });
  const before = freed, oldCount = count(karts.actors.get("k0"));
  karts.sync(list, 1 / 60, 0, {});
  assert.equal(freed - before, oldCount, `the rebuilt actor freed ${freed - before} bone textures`);
  arm();
  // the night palette flips: every actor is rebuilt
  const f1 = freed, rebuilt = [...karts.actors.values()].reduce((t, a) => t + count(a), 0);
  karts.setNight(true); karts.sync(six(), 1 / 60, 0, {});
  assert.ok(freed - f1 >= rebuilt, `a look change freed ${freed - f1}, expected at least ${rebuilt}`);
  arm();
  // a kart leaving
  const f2 = freed, leaving = count(karts.actors.get("k4")) + count(karts.actors.get("k5"));
  karts.sync(six().slice(0, 4), 1 / 60, 0, {});
  assert.equal(freed - f2, leaving, `two karts leaving freed ${freed - f2}`);
  assert.equal(karts.actors.size, 4);
  assert.equal(kartGeoDisposed, false, "geometry shared with the loaded kart is not disposed");
  // dispose frees the rest
  arm(); const f3 = freed, rest = [...karts.actors.values()].reduce((t, a) => t + count(a), 0);
  karts.dispose();
  assert.ok(freed - f3 >= rest, "dispose frees every actor's skeletons");
});

test("releaseActor is safe on an actor with nothing uploaded yet", () => {
  const scene = new THREE.Scene(), karts = createKarts(assets, { scene, night: true });
  karts.sync(six().slice(0, 1), 1 / 60, 0, {});
  const a = [...karts.actors.values()][0];
  releaseActor(a); releaseActor(a);
});

test("disposeTree frees geometry, instance buffers, skeleton bone textures and every texture a material holds", () => {
  const root = new THREE.Group(), events = /** @type {string[]} */ ([]);
  const on = (/** @type {any} */ o, /** @type {string} */ name) => o.addEventListener("dispose", () => events.push(name));
  const geo = new THREE.BoxGeometry(1, 1, 1), map = new THREE.Texture(), lm = new THREE.Texture(), mat = new THREE.MeshStandardMaterial({ map, emissiveMap: lm });
  on(geo, "geo"); on(map, "map"); on(lm, "emissiveMap"); on(mat, "mat");
  const im = new THREE.InstancedMesh(geo, mat, 4); on(im, "instanced");
  root.add(im);
  const skinnedGeo = new THREE.BoxGeometry(1, 1, 1);
  skinnedGeo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Array(24 * 4).fill(0), 4));
  skinnedGeo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(new Array(24 * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  const bone = new THREE.Bone(), sm = new THREE.SkinnedMesh(skinnedGeo, new THREE.MeshBasicMaterial());
  sm.add(bone); sm.bind(new THREE.Skeleton([bone]));
  sm.skeleton.computeBoneTexture(); on(sm.skeleton.boneTexture, "bones");
  root.add(sm);
  disposeTree(root);
  for (const e of ["geo", "map", "emissiveMap", "mat", "instanced", "bones"]) assert.ok(events.includes(e), `${e} disposed (${events.join(",")})`);
});

test("springs: Silk runs a neck-only chain in the racer, the others none yet; the skin stays inside its bounds under steering lean and a podium pin", () => {
  const scene = new THREE.Scene(), karts = createKarts(assets, { scene, night: false });
  const silk = `k${DRIVERS.indexOf("silk")}`;
  karts.sync(six(), 1 / 60, 0, {});
  const sp = karts.actors.get(silk).springs;
  assert.ok(sp && sp.chains.length === 1 && sp.chains[0].joints.length === 5, "Silk: the neck chain only (tails false)");
  let worst = -Infinity;
  const check = () => { for (const a of karts.actors.values()) { a.actor.updateMatrixWorld(true); for (const n of skinned(a)) worst = Math.max(worst, overshoot(n)); } };
  for (let f = 0; f < 120; f++) {   // steering lean +-1, alternating every 20 frames, drifting
    const s = Math.floor(f / 20) % 2 ? -1 : 1;
    karts.sync(six({ steer: s, drift: s, v: 25 }), 1 / 60, f / 60, { phase: "race" });
    if (f % 6 === 5) check();
  }
  assert.ok(sp.ms >= 0 && Number.isFinite(sp.ms) && karts.springMs() >= 0);
  const over = new Map(DRIVERS.map((_, i) => [`k${i}`, { x: i * 2, y: 1.2, z: 0, yaw: 0.4, scale: 1.3 }]));   // a podium pin
  for (let f = 0; f < 60; f++) { karts.sync(six({ finished: true, pos: 1 }), 1 / 60, f / 60, { phase: "podium", over }); if (f % 10 === 9) check(); }
  assert.ok(worst <= 0, `a skinned mesh pokes ${worst.toFixed(3)} m out of its bounds`);
  assert.ok(karts.actors.get(silk).bones["DEF-head"].position.toArray().every(Number.isFinite));
});
