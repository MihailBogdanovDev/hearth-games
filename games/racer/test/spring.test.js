// @ts-check
// screen/spring.js (docs/32 section 7) with the real vendored three.js, no WebGL: the verlet chain solver at hostile frame times (a 2 s hitch, dt 0, slow-mo, a teleport),
// segment lengths, frame-rate independence, the ground collider, cost, and chain discovery by SPR_ prefix. Identical in racer and football; each imports its own copy of spring.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { THREE } from "../screen/three.js";
import { STEP, MAX_STEPS, PRESETS, FILTER, makeChain, stepChain, resetChain, groundPlane, worldGround, sphere, createSprings } from "../screen/spring.js";

const OPT = { stiffness: 0.2, drag: 0.2, gravity: 0, radius: 0.04, inertia: 0.5 };

/** A rig: root Group -> parent Bone -> `n` bones `SPR_t_*` 0.2 m apart along -z.
 * @param {number} [n] @param {number} [y] */
function rig(n = 3, y = 1) {
  const root = new THREE.Group();
  const parent = new THREE.Bone(); parent.name = "DEF-hips"; parent.position.set(0, y, 0); root.add(parent);
  const bones = [];
  let p = parent;
  for (let i = 0; i < n; i++) { const b = new THREE.Bone(); b.name = `SPR_t_${i + 1}`; b.position.set(0, 0, i ? -0.2 : 0); p.add(b); bones.push(b); p = b; }
  root.updateMatrixWorld(true);
  return { root, parent, bones };
}
/** Deterministic pseudo-random in [0, 1). @param {number} seed */
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
/** @param {any} ch */ const tips = (ch) => ch.joints.map((/** @type {any} */ j) => j.cur.clone());
/** The animated rest tail of the last joint in the world (the root is at identity or is applied by the caller). @param {any} ch */
function restTip(ch) {
  const j = ch.joints[ch.joints.length - 1], b = j.bone;
  b.quaternion.copy(j.restQ); b.updateMatrix(); b.updateWorldMatrix(true, false);
  return j.axis.clone().multiplyScalar(j.len).applyMatrix4(b.matrixWorld);
}
/** The animated rest tail of every joint in the world, from the chain parent's current matrix and the rest rotations (independent of the pose the solver left the bones in). @param {any} ch */
function restTails(ch) {
  const M = ch.joints[0].bone.parent.matrixWorld.clone(), m1 = new THREE.Matrix4();
  return ch.joints.map((/** @type {any} */ j) => { M.multiply(m1.compose(j.bone.position, j.restQ, j.bone.scale)); return j.axis.clone().multiplyScalar(j.len).applyMatrix4(M); });
}
/** @param {any} ch */
function lengthsOk(ch, tol = 1e-4) {
  for (let i = 1; i < ch.joints.length; i++) {
    const d = ch.joints[i].cur.distanceTo(ch.joints[i - 1].cur);
    if (Math.abs(d - ch.joints[i].len) > tol) return false;   // the head of joint i is the tip of joint i - 1
  }
  return true;
}
/** @param {any} ch */
const finite = (ch) => ch.joints.every((/** @type {any} */ j) => [j.cur, j.prev, j.bone.position, j.bone.quaternion].every((/** @type {any} */ v) => v.toArray().every(Number.isFinite)));

test("600 random frames (dt in [0.001, 0.25]) stay finite and keep every segment length within 1e-4", () => {
  const { root, bones } = rig(); const ch = makeChain(bones, OPT), r = rng(7);
  for (let f = 0; f < 600; f++) {
    root.position.set(Math.sin(f * 0.1) * 0.5, 0, Math.cos(f * 0.07) * 0.5); root.rotation.y = f * 0.05;
    stepChain(ch, 0.001 + r() * 0.249, root, []);
    assert.ok(finite(ch), `finite at frame ${f}`);
    assert.ok(lengthsOk(ch), `lengths at frame ${f}`);
    bones[2].updateWorldMatrix(true, false);
    const d = new THREE.Vector3().setFromMatrixPosition(bones[2].matrixWorld).distanceTo(new THREE.Vector3().setFromMatrixPosition(bones[1].matrixWorld));
    assert.ok(Math.abs(d - 0.2) < 1e-4, `bone segment at frame ${f}`);
  }
});

test("a still root settles: after 3 s at 1/60, every tip within 1e-3 m of its rest tail", () => {
  const { root, bones } = rig(); const ch = makeChain(bones, OPT);
  stepChain(ch, 1 / 60, root, []);
  for (const j of ch.joints) j.cur.add(new THREE.Vector3(0.05, 0.08, -0.03));    // knock it
  for (let f = 0; f < 180; f++) stepChain(ch, 1 / 60, root, []);
  const rest = restTails(ch);
  ch.joints.forEach((/** @type {any} */ j, /** @type {number} */ i) => assert.ok(rest[i].distanceTo(j.cur) < 1e-3, `tip ${i}`));
});

/** Tip x (mm) of the last joint at t = k/6 s, for a root that accelerates smoothly (3 m/s^2, below the clamp) or takes a 0.3 m step at t = 1/6 s, at `fps`. The chain is soft and inertial so the response is large.
 * @param {number} fps @param {"smooth" | "step"} kind */
function series(fps, kind) {
  const dt = 1 / fps, { root, bones } = rig(), ch = makeChain(bones, { stiffness: 0.05, drag: 0.1, gravity: 0, radius: 0.04, inertia: 5 }), out = [];
  const pos = (/** @type {number} */ t) => kind === "smooth" ? (t < 0.1 ? 0 : 0.5 * 3 * (Math.min(t, 0.5) - 0.1) ** 2) : (t >= 1 / 6 - 1e-9 ? 0.3 : 0);
  stepChain(ch, dt, root, []);
  for (let k = 1; k <= fps * 0.6; k++) {
    const t = k * dt; root.position.x = pos(t); stepChain(ch, dt, root, []);
    if (Math.abs(t * 6 - Math.round(t * 6)) < 1e-6) out.push(ch.joints[2].cur.x * 1000);
  }
  return out;
}
/** Largest disagreement between the three frame rates over the samples from index `from`, as a fraction of the peak swing. @param {"smooth" | "step"} kind @param {number} from */
function spread(kind, from) {
  const s = [30, 60, 144].map((f) => series(f, kind)), peak = Math.max(...s.flat().map(Math.abs));
  let worst = 0;
  for (let i = from; i < s[0].length; i++) worst = Math.max(worst, Math.max(...s.map((a) => a[i])) - Math.min(...s.map((a) => a[i])));
  return { frac: worst / peak, peak };
}

// Tolerances: the sub-step maths and the filter are frame-rate exact, what is left is the discrete sampling of the root (position known only at frame times) and the clamp.
// Measured with the filter: smooth 2%, step 9% of the peak swing; so 5% and 12%. Without the filter the step case disagrees by more than 50%.
test("feel does not depend on frame rate: tips DURING motion at 30, 60 and 144 fps, under smooth root acceleration and a 0.3 m step/impact", () => {
  const smooth = spread("smooth", 1), step = spread("step", 2);   // step: from 1/6 s after the impact on (the instant of the impact itself is quantised by the frame)
  assert.ok(smooth.peak > 50 && step.peak > 50, `the response is large (mm): ${smooth.peak.toFixed(0)}, ${step.peak.toFixed(0)}`);
  assert.ok(smooth.frac < 0.05, `smooth: ${smooth.frac}`);
  assert.ok(step.frac < 0.12, `step: ${step.frac}`);
});

test("a root already moving at a constant 10 m/s (first frame, and right after reset) leaves a hanging chain still", () => {
  const { root, bones } = rig(), ch = makeChain(bones, { stiffness: 0.05, drag: 0.1, gravity: 0, radius: 0.04, inertia: 5 });
  const tipOff = () => { const rest = restTails(ch)[2].clone().applyMatrix4(root.matrixWorld.clone().invert()); return ch.joints[2].cur.distanceTo(rest); };
  let worst = 0, x = 0;
  const run = (/** @type {number} */ frames) => { for (let f = 0; f < frames; f++) { x += 10 / 60; root.position.x = x; stepChain(ch, 1 / 60, root, []); worst = Math.max(worst, tipOff()); } };
  run(90); assert.ok(worst < 0.005, `from the first frame: ${worst}`);
  worst = 0; resetChain(ch); run(90); assert.ok(worst < 0.005, `after a reset: ${worst}`);
  worst = 0; x += 50; root.position.x = x; run(90);                      // a teleport at speed
  assert.ok(worst < 0.005, `after a teleport: ${worst}`);
});

test("frames with 0 < dt < 1e-4 do not corrupt the velocity: a steady 10 m/s stays steady", () => {
  const { root, bones } = rig(), ch = makeChain(bones, { stiffness: 0.05, drag: 0.1, gravity: 0, radius: 0.04, inertia: 5 });
  let x = 0, worst = 0;
  for (let f = 0; f < 120; f++) {
    const dt = f % 2 ? 5e-5 : 1 / 60 - 5e-5;
    x += 10 * dt; root.position.x = x; stepChain(ch, dt, root, []);
    const rest = restTails(ch)[2].clone().applyMatrix4(root.matrixWorld.clone().invert());
    worst = Math.max(worst, ch.joints[2].cur.distanceTo(rest));
  }
  assert.ok(worst < 0.005, `${worst}`);
});

test("without the velocity filter the step response depends on frame rate (the filter is what the test above needs)", () => {
  const tau = FILTER.tau;
  try { FILTER.tau = 0; assert.ok(spread("step", 2).frac > 0.3); } finally { FILTER.tau = tau; }
});

test("a 2 s hitch runs at most MAX_STEPS sub-steps and stays finite", () => {
  const { root, bones } = rig(); const ch = makeChain(bones, OPT);
  stepChain(ch, 1 / 60, root, []);
  root.position.x = 1; stepChain(ch, 2, root, []);
  assert.equal(ch.steps, MAX_STEPS); assert.ok(finite(ch) && lengthsOk(ch));
  stepChain(ch, 1 / 60, root, []);
  assert.ok(ch.steps <= 2, "the dropped remainder does not come back");
  stepChain(ch, 1e9, root, []); assert.equal(ch.steps, MAX_STEPS); assert.ok(finite(ch));
});

test("slow-mo (dt 1/600): sub-steps are rare, motion stays finite and continuous", () => {
  const { root, bones } = rig(); const ch = makeChain(bones, OPT); let n = 0;
  for (let f = 0; f < 600; f++) { root.position.x = f * 1e-4; stepChain(ch, 1 / 600, root, []); n += ch.steps; assert.ok(finite(ch) && lengthsOk(ch)); }
  assert.ok(Math.abs(n - 600 / 600 / STEP) <= 1, `about one second of steps, got ${n}`);
});

test("dt = 0 changes nothing", () => {
  const { root, bones } = rig(); const ch = makeChain(bones, OPT), r = rng(3);
  for (let f = 0; f < 30; f++) { root.position.set(r(), 0, r()); stepChain(ch, 1 / 60, root, []); }
  const before = tips(ch), q = bones.map((b) => b.quaternion.clone()), prev = ch.joints.map((/** @type {any} */ j) => j.prev.clone());
  for (let f = 0; f < 20; f++) { stepChain(ch, 0, root, []); assert.equal(ch.steps, 0); }
  stepChain(ch, NaN, root, []); stepChain(ch, -1, root, []);
  ch.joints.forEach((/** @type {any} */ j, /** @type {number} */ i) => { assert.ok(j.cur.equals(before[i])); assert.ok(j.prev.equals(prev[i])); assert.ok(bones[i].quaternion.angleTo(q[i]) < 1e-5); });
});

test("teleport: moving the root 10 m in one frame resets the chain to rest", () => {
  const { root, bones } = rig(); const ch = makeChain(bones, OPT), r = rng(5);
  for (let f = 0; f < 30; f++) { root.position.set(r() * 0.3, 0, r() * 0.3); stepChain(ch, 1 / 60, root, []); }
  root.position.set(10, 0, 0); stepChain(ch, 1 / 60, root, []);
  root.updateMatrixWorld(true);
  const rest = restTip(ch).applyMatrix4(root.matrixWorld.clone().invert());
  assert.ok(ch.joints[2].cur.distanceTo(rest) < 1e-3, "the tip is at its rest tail");
  // resetChain: the next frame starts from rest too
  for (const j of ch.joints) j.cur.add(new THREE.Vector3(0.1, 0.1, 0.1));
  resetChain(ch); stepChain(ch, 1 / 60, root, []);
  assert.ok(ch.joints[2].cur.distanceTo(rest) < 1e-3);
});

test("ground: a heavy tail never goes below y = radius in root space", () => {
  const { root, bones } = rig(3, 0.3);   // the chain starts 0.3 m up and the tail wants to hang lower
  const ch = makeChain(bones, { stiffness: 0.02, drag: 0.05, gravity: 400, radius: 0.05, inertia: 1 });
  let low = Infinity;
  for (let f = 0; f < 300; f++) {
    root.position.x = Math.sin(f * 0.2) * 0.4; stepChain(ch, 1 / 60, root, [groundPlane(0)]);
    for (const j of ch.joints) low = Math.min(low, j.cur.y);
    assert.ok(finite(ch) && lengthsOk(ch), `frame ${f}`);
  }
  assert.ok(low >= 0.05 - 1e-6, `lowest ${low}`);
  assert.ok(low < 0.05 + 0.02, "and the tail did reach the ground");
});

test("cost: 12 chains of 10 bones, 600 frames at 1/60, mean stepChain time per frame < 2 ms", () => {
  const set = [];
  for (let c = 0; c < 12; c++) { const k = rig(10); set.push({ ...k, ch: makeChain(k.bones, { ...OPT, gravity: 2 }) }); }
  const cols = [groundPlane(0)];
  for (let f = 0; f < 60; f++) for (const s of set) { s.root.position.x = Math.sin(f * 0.1); stepChain(s.ch, 1 / 60, s.root, cols); }   // warm up
  const t0 = performance.now();
  for (let f = 0; f < 600; f++) for (const s of set) { s.root.position.x = Math.sin(f * 0.1) * 0.5; s.root.rotation.y = f * 0.02; stepChain(s.ch, 1 / 60, s.root, cols); }
  const ms = (performance.now() - t0) / 600;
  assert.ok(ms < 2, `${ms} ms`);
});

/** A skin-like tree: root -> hips -> DEF-neck -> DEF-head, plus SPR_neck_1..5 (a sibling of DEF-head, 0.1 m apart up) and SPR_tail_1..n under the hips.
 * `sprTip` (root space, what emit.finalize stores in the last bone's extras) is 0.12 m above the last neck bone's head.
 * @param {{ neck?: boolean, tail?: number }} [o] */
function skin({ neck = true, tail = 4 } = {}) {
  const root = new THREE.Group(), hips = new THREE.Bone(); hips.name = "DEF-hips"; hips.position.y = 1; root.add(hips);
  const dn = new THREE.Bone(); dn.name = "DEF-neck"; dn.position.set(0, 0.5, 0); hips.add(dn);
  const head = new THREE.Bone(); head.name = "DEF-head"; head.position.set(0, 0.1, 0); head.quaternion.setFromEuler(new THREE.Euler(-0.079, 0.3, 0.1)); dn.add(head);
  /** @type {any[]} */ const nb = [];
  if (neck) { let p = dn; for (let i = 1; i <= 5; i++) { const b = new THREE.Bone(); b.name = `SPR_neck_${i}`; b.position.set(0, i > 1 ? 0.1 : 0, 0); p.add(b); nb.push(b); p = b; } }
  /** @type {any[]} */ const tb = [];
  { let p = hips; for (let i = 1; i <= tail; i++) { const b = new THREE.Bone(); b.name = `SPR_tail_${i}`; b.position.set(0, 0, i > 1 ? -0.1 : 0); p.add(b); tb.push(b); p = b; } }
  root.updateMatrixWorld(true);
  if (neck) nb[4].userData.sprTip = [0, 1 + 0.5 + 0.4 + 0.12, 0];
  return { root, hips, dn, head, nb, tb };
}

test("createSprings finds chains by SPR_ prefix and returns null for a skin without them", () => {
  const plain = skin({ neck: false, tail: 0 });
  assert.equal(createSprings(plain.root, "silk"), null);
  assert.equal(createSprings(plain.root, "riot"), null);
  const k = skin();
  const sp = createSprings(k.root, "silk");
  assert.ok(sp && sp.chains.length === 2);
  assert.deepEqual(sp.chains.map((/** @type {any} */ c) => c.joints.length), [5, 4]);
  assert.equal(createSprings(k.root, "silk", { tails: false, ground: 0 })?.chains.length, 1);
  assert.equal(createSprings(skin({ neck: false }).root, "silk", { tails: false, ground: 0 }), null, "tails off and no neck: nothing to run");
  assert.equal(createSprings(skin().root, "nobody"), null, "no preset for an unknown character");
  for (const id of ["riot", "snaps", "ringo", "christy"]) assert.ok(/** @type {any} */ (PRESETS)[id].tail, id);
  assert.ok(PRESETS.silk.neck.tipLen > 0);
});

test("createSprings: head follow is rotation-aware about the chain tip (non-identity head rest), a delta that is 0 at rest, and never accumulates", () => {
  const k = skin(), sp = createSprings(k.root, "silk"); assert.ok(sp);
  const rest = k.head.position.clone(), q0 = k.head.quaternion.clone(), tipRest = new THREE.Vector3(0, 0.4 + 0.12, 0);   // in DEF-neck space
  const anchor0 = tipRest.clone().sub(rest).applyQuaternion(q0.clone().invert());                                          // the tip in the head's frame
  for (let f = 0; f < 120; f++) sp.update(1 / 60);
  assert.ok(k.head.position.distanceTo(rest) < 1e-5, "rest pose is untouched");
  // a clip that rotates the head every frame and never keys its position: the head ends at rest + delta, whatever came before
  for (let f = 0; f < 300; f++) { k.head.quaternion.setFromEuler(new THREE.Euler(0.2, Math.sin(f * 0.1) * 0.8, 0)); k.root.position.x = Math.sin(f * 0.05) * 0.2; sp.update(1 / 60); assert.ok(k.head.position.toArray().every(Number.isFinite)); }
  k.root.position.x = 0; k.head.quaternion.copy(q0);
  for (let f = 0; f < 600; f++) sp.update(1 / 60);
  assert.ok(k.head.position.distanceTo(rest) < 1e-5, `settled head ${k.head.position.distanceTo(rest)}`);
  // any head rotation: the anchor keeps its place in the head's frame (the head turns about the chain tip), and plain head.quaternion instead of q * q0^-1 would break this
  for (const e of [new THREE.Euler(0, Math.PI / 2, 0), new THREE.Euler(0.4, -0.3, 0.5)]) {
    k.head.quaternion.setFromEuler(e); sp.update(1 / 60);
    const a = tipRest.clone().sub(k.head.position).applyQuaternion(k.head.quaternion.clone().invert());
    assert.ok(a.distanceTo(anchor0) < 1e-5, `anchor in the head frame moved by ${a.distanceTo(anchor0)}`);
  }
});

test("createSprings throws on a skin that is not at its bind pose (before the first mixer update)", async () => {
  const g = await realSilk();
  const root = THREE.cloneSkinned(g.scene);
  root.getObjectByName("DEF-neck").rotation.x += 0.3;      // a clip has posed it
  root.updateMatrixWorld(true);
  assert.throws(() => createSprings(root, "silk"), /bind pose/);
  const fresh = THREE.cloneSkinned(g.scene); fresh.position.set(3, 0, 1); fresh.rotation.y = 1; fresh.updateMatrixWorld(true);
  assert.ok(createSprings(fresh, "silk"), "a moved but unposed clone is fine");
});

test("createSprings: reset(), update(0) and a hostile dt stay finite; ms is reported", () => {
  const k = skin(), sp = createSprings(k.root, "silk"); assert.ok(sp);
  sp.update(2); sp.update(0); sp.reset(); sp.update(1 / 60); sp.update(NaN);
  for (const c of sp.chains) assert.ok(finite(c));
  assert.ok(sp.ms >= 0 && Number.isFinite(sp.ms));
  assert.ok(k.head.position.toArray().every(Number.isFinite));
});

/** The real Silk GLB, parsed with the vendored GLTFLoader. */
async function realSilk() {
  const { readFileSync } = await import("node:fs");
  const buf = readFileSync(new URL("../assets/crew3d/silk_skin.glb", import.meta.url));
  return /** @type {any} */ (await new Promise((res, rej) => new THREE.GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), "", res, rej)));
}

test("the real Silk skin: both chains found, sprTip gives sane last segments, the head stays at rest + delta and its anchor fixed in the head frame", async () => {
  const g = await realSilk();
  const root = THREE.cloneSkinned(g.scene);
  root.updateMatrixWorld(true);
  const head = root.getObjectByName("DEF-head"), neckBone = root.getObjectByName("DEF-neck"), rest = head.position.clone(), q0 = head.quaternion.clone();
  assert.ok(Math.abs(q0.w - 1) > 1e-3, "the real head rest rotation is not the identity");
  const sp = createSprings(root, "silk");
  assert.ok(sp && sp.chains.length === 2);
  const [neck, tail] = sp.chains;
  const lastLen = (/** @type {any} */ c) => c.joints[c.joints.length - 1].len;
  assert.ok(Math.abs(lastLen(neck) - PRESETS.silk.neck.tipLen) < 0.01, `neck tip segment ${lastLen(neck)}`);
  assert.ok(lastLen(tail) > 0.05 && lastLen(tail) < 0.4, `tail tip segment ${lastLen(tail)}`);
  for (let f = 0; f < 120; f++) { root.position.x = Math.sin(f * 0.1) * 0.3; sp.update(1 / 60); }
  for (const c of sp.chains) assert.ok(finite(c) && lengthsOk(c));
  root.position.x = 0;
  for (let f = 0; f < 600; f++) sp.update(1 / 60);
  assert.ok(head.position.distanceTo(rest) < 1e-5, `head ${head.position.distanceTo(rest)}`);
  // anchor (the sprTip) in the head frame, at rest and after a head rotation
  const sprTip = root.getObjectByName("SPR_neck_5").userData.sprTip, inv = neckBone.matrixWorld.clone().invert();
  const tipRest = new THREE.Vector3().fromArray(sprTip).applyMatrix4(root.matrixWorld).applyMatrix4(inv);
  const anchor0 = tipRest.clone().sub(rest).applyQuaternion(q0.clone().invert());
  head.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0.5, 0))); sp.update(1 / 60);
  neckBone.updateWorldMatrix(true, false);
  const a = tipRest.clone().sub(head.position).applyQuaternion(head.quaternion.clone().invert());
  assert.ok(a.distanceTo(anchor0) < 1e-5, `anchor moved by ${a.distanceTo(anchor0)}`);
});

test("sphere: a collider in the chain's way keeps the joints outside it and the segment lengths", () => {
  const { root, bones } = rig(4); const ch = makeChain(bones, { stiffness: 0.3, drag: 0.1, gravity: 0, radius: 0.03, inertia: 1 });
  const c = new THREE.Vector3(0.01, 1, -0.4), R = 0.08;    // on the rest line of the chain (it hangs along -z at y = 1, joint 2 rests at z = -0.4)
  const free = rig(4), chFree = makeChain(free.bones, { stiffness: 0.3, drag: 0.1, gravity: 0, radius: 0.03, inertia: 1 });
  let inside = Infinity;
  for (let f = 0; f < 120; f++) { free.root.position.x = Math.sin(f * 0.1) * 0.1; stepChain(chFree, 1 / 60, free.root, []); inside = Math.min(inside, chFree.joints[1].cur.distanceTo(c)); }
  assert.ok(inside < R, "without the collider the chain runs through the sphere (the test is not vacuous)");
  for (let f = 0; f < 120; f++) {
    root.position.x = Math.sin(f * 0.1) * 0.1; stepChain(ch, 1 / 60, root, [sphere(c, R)]);
    assert.ok(finite(ch) && lengthsOk(ch), `frame ${f}`);
    for (const j of ch.joints) assert.ok(j.cur.distanceTo(c) >= R + 0.03 - 1e-3, `inside at frame ${f}: ${j.cur.distanceTo(c)}`);
  }
});

test("ground: the bone length survives the collider, also with the head on the floor", () => {
  const p = new THREE.Vector3(0.1, -0.05, 0), headV = new THREE.Vector3(0.1, 0.2, 0), len = 0.25;
  groundPlane(0)(p, 0.02, headV, len);
  assert.ok(Math.abs(p.distanceTo(headV) - len) < 1e-6 && p.y >= 0.02 - 1e-9);
  const q = new THREE.Vector3(0, -0.1, 0); groundPlane(0)(q, 0.02, new THREE.Vector3(0, 0.1, 0), len);   // straight below the head
  assert.ok(Math.abs(q.distanceTo(new THREE.Vector3(0, 0.1, 0)) - len) < 1e-6 && q.y >= 0.02 - 1e-9);
  const r = new THREE.Vector3(0.1, -0.2, 0); groundPlane(0)(r, 0.02, new THREE.Vector3(0, 0.0, 0), len);   // head on the floor: length wins
  assert.ok(Math.abs(r.length() - len) < 1e-6);
});

/** The neck chain tip in DEF-neck space, from the solver state (root space -> world -> the neck bone). @param {any} root @param {any} sp */
function neckTip(root, sp) {
  const nb = root.getObjectByName("DEF-neck"); nb.updateWorldMatrix(true, false);
  const last = sp.chains[0].joints[sp.chains[0].joints.length - 1];
  return last.cur.clone().applyMatrix4(root.matrixWorld).applyMatrix4(nb.matrixWorld.clone().invert());
}

test("silk's head is at rest when nothing moves (real skin, 60 frames)", async () => {
  const root = THREE.cloneSkinned((await realSilk()).scene); root.updateMatrixWorld(true);
  const head = root.getObjectByName("DEF-head"), rest = head.position.clone();
  const sp = createSprings(root, "silk"); assert.ok(sp);
  for (let f = 0; f < 60; f++) { sp.update(1 / 60); assert.ok(head.position.distanceTo(rest) < 1e-6, `frame ${f}: ${head.position.distanceTo(rest)}`); }
});

for (const variant of ["a clip that writes DEF-head.position every frame (Couch Cup's UAL clips)", "no clip writing the head position (the racer)"]) {
  test(`silk's head does not drift over 300 swaying frames, ${variant}: the neck tip stays fixed in the head's frame`, async () => {
    const writes = variant.startsWith("a clip");
    const root = THREE.cloneSkinned((await realSilk()).scene); root.updateMatrixWorld(true);
    const head = root.getObjectByName("DEF-head"), rest = head.position.clone(), q0 = head.quaternion.clone();
    const sp = createSprings(root, "silk"); assert.ok(sp);
    const tipRest = new THREE.Vector3().fromArray(root.getObjectByName("SPR_neck_5").userData.sprTip).applyMatrix4(root.matrixWorld).applyMatrix4(root.getObjectByName("DEF-neck").matrixWorld.clone().invert()), anchor0 = tipRest.clone().sub(rest).applyQuaternion(q0.clone().invert());   // the tip in the head's frame at bind
    let sway = 0;
    for (let f = 0; f < 300; f++) {
      root.position.set(Math.sin(f * 0.11) * 0.4, 0, Math.cos(f * 0.07) * 0.3); root.rotation.y = Math.sin(f * 0.05) * 0.6; root.updateMatrixWorld(true);
      head.quaternion.copy(q0).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(f * 0.13) * 0.3, Math.sin(f * 0.09) * 0.5, 0)));   // the clip's head rotation
      if (writes) head.position.copy(rest);
      sp.update(1 / 60);
      const tip = neckTip(root, sp);
      sway = Math.max(sway, tip.distanceTo(tipRest));
      const a = tip.sub(head.position).applyQuaternion(head.quaternion.clone().invert());
      assert.ok(a.distanceTo(anchor0) < 1e-6, `frame ${f}: the tip moved ${a.distanceTo(anchor0)} in the head's frame`);
    }
    assert.ok(sway > 1e-3, `the neck swayed (${sway})`);
    head.quaternion.copy(q0); root.position.set(0, 0, 0); root.rotation.y = 0;
    for (let f = 0; f < 600; f++) { if (writes) head.position.copy(rest); sp.update(1 / 60); }
    assert.ok(head.position.distanceTo(rest) < 1e-6, `settled head ${head.position.distanceTo(rest)}`);
  });
}

test("worldGround: equals groundPlane for an upright root, and keeps a tilted root's tail above the WORLD floor", async () => {
  // upright, root raised 0.3 m: the same push as groundPlane(y - 0.3)
  const up = new THREE.Group(); up.position.y = 0.3; up.updateMatrixWorld(true);
  for (const [p0, h0] of [[[0.1, -0.2, 0.3], [0.1, -0.1, 0]], [[0.2, -0.35, 0], [0, 0.1, 0]], [[0, -0.5, 0], [0, -0.45, 0]]]) {
    const a = new THREE.Vector3(...p0), b = new THREE.Vector3(...p0), h = new THREE.Vector3(...h0);
    worldGround(up, 0)(a, 0.03, h, 0.2); groundPlane(-0.3)(b, 0.03, h, 0.2);
    assert.ok(a.distanceTo(b) < 1e-9, `upright: ${a.toArray()} vs ${b.toArray()}`);
  }
  // a real Silk tail on a root leaning +-0.15 rad and moving: no tail joint below world y = radius - 1 mm, lengths intact
  const root = THREE.cloneSkinned((await realSilk()).scene); root.updateMatrixWorld(true);
  const sp = createSprings(root, "silk", { tails: true, ground: 0 }); assert.ok(sp);
  const tail = sp.chains[1], r = PRESETS.silk.tail.radius;
  let low = Infinity;
  for (let f = 0; f < 400; f++) {
    root.rotation.set(Math.sin(f * 0.07) * 0.15, 0, Math.cos(f * 0.05) * 0.15); root.position.set(Math.sin(f * 0.03) * 0.5, 0, 0);
    root.updateMatrixWorld(true); sp.update(1 / 60);
    for (const j of tail.joints) low = Math.min(low, j.cur.clone().applyMatrix4(root.matrixWorld).y);
    assert.ok(lengthsOk(tail), `lengths at frame ${f}`);
  }
  assert.ok(low >= r - 1e-3, `lowest tail joint ${low} (radius ${r})`);
});

/** The tip's distance from its animated rest tip after each frame, over `T` s of a parent that `move(t)` poses before each frame. @param {(t: number, parent: any, root: any) => void} move @param {number} fps */
function tipOffsets(move, fps, T = 3, o = { stiffness: 0.85, drag: 0.5, gravity: 0, radius: 0.04, inertia: 0.3 }) {
  const { root, parent, bones } = rig(5, 1);
  for (const b of bones.slice(1)) b.position.set(0, 0.1, 0);       // a 0.5 m chain hanging up like the neck
  bones[0].position.set(0, 0, 0); root.updateMatrixWorld(true);
  const ch = makeChain(bones, o), dt = 1 / fps; let worst = 0, sum = 0, n = 0;
  for (let f = 0; f < T * fps; f++) {
    move(f * dt, parent, root); root.updateMatrixWorld(true);
    stepChain(ch, dt, root, []);
    const d = ch.joints[4].cur.distanceTo(restTails(ch)[4]);
    if (f * dt > 0.2) { worst = Math.max(worst, d); sum += d; n++; }
  }
  return { worst, mean: sum / n };
}

test("kinematic carry: a parent turning like a clip at 3x speed (peak 15 rad/s) leaves the tip < 8 cm off its animated rest at 30, 60 and 144 fps, with the same worst offset within 2 cm", () => {
  const turn = (/** @type {number} */ t, /** @type {any} */ p) => { p.rotation.set(0.9 * Math.sin(t * 2 * Math.PI * 2.6), 0, 0.5 * Math.sin(t * 2 * Math.PI * 1.7)); };
  const r = [30, 60, 144].map((fps) => tipOffsets(turn, fps));
  for (const [i, fps] of [30, 60, 144].entries()) assert.ok(r[i].worst < 0.08, `${fps} fps: worst ${r[i].worst.toFixed(4)} m`);
  assert.ok(Math.max(...r.map((x) => x.worst)) - Math.min(...r.map((x) => x.worst)) < 0.02, `spread ${r.map((x) => x.worst.toFixed(4))}`);
});

test("kinematic carry: a parent translating rigidly (no rotation, 6 m/s sweeps) gives a near-zero offset at any frame rate", () => {
  for (const fps of [30, 60, 144]) {
    const r = tipOffsets((t, p) => { p.position.set(Math.sin(t * 6) * 0.5, 1 + Math.sin(t * 9) * 0.2, 0); }, fps);
    assert.ok(r.worst < 2e-3, `${fps} fps: ${r.worst}`);
  }
});

test("kinematic carry: a rigid chain (stiffness 1, drag 1) follows a fast rotation on frames with no sub-step (144 fps)", () => {
  const r = tipOffsets((t, p) => { p.rotation.x = 0.9 * Math.sin(t * 2 * Math.PI * 2.6); }, 144, 3, { stiffness: 1, drag: 1, gravity: 0, radius: 0.04, inertia: 0 });
  assert.ok(r.worst < 0.01, `${r.worst}`);
});
