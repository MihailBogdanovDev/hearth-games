// @ts-check
// Spring chains for the crew skins' SPR_ bones (docs/32 section 7, plan Rulings 9-12): a verlet chain solver of our own after three-vrm's spring bone idea (MIT), made
// frame-rate independent with fixed sub-steps. It simulates in the character root's space (a kart at 25 m/s would otherwise stream the tail flat) plus a fictitious inertia from
// the root's acceleration, rewrites the bone rotations from the latest state every frame (restQ * delta, never accumulating, so a clip that keys the parent bone still shows
// through), and is visual only: it runs in the renderer once per frame per character after the mixer, never in the sim or a replay. stepChain/resetChain/makeChain are pure
// three.js maths (no WebGL), so Node tests drive them directly. createSprings finds the chains by SPR_ prefix and, for Silk, makes DEF-head follow the neck chain's tip.
// Byte-identical in games/racer/screen and games/football/screen (test/crew-copies.test.js): do not edit one copy.
import { THREE } from "./three.js";

export const STEP = 1 / 120;       // fixed sub-step, seconds
export const MAX_STEPS = 4;        // sub-steps per frame at most; a longer frame drops the remainder
export const TELEPORT = 2;         // a root jump larger than this (m, one frame) resets every chain
export const MAX_ACC = 30;         // clamp of the root's world acceleration (m/s^2)
/** The root's velocity is low-passed with an exponential filter (alpha = 1 - exp(-dt / tau), exact for any dt) and the acceleration is its change per frame, clamped to MAX_ACC:
 * a one-frame jump (a wall hit, a tackle) becomes the same smooth push at 30, 60 and 144 fps. tau = 0 turns the filter off (the tests show it is needed). */
export const FILTER = { tau: 0.05 };

/** Start values, tuned on shots in Tasks 12-13. stiffness and drag are per-STEP fractions; gravity is m/s^2 toward root -y; inertia scales the fictitious force (0 = the chain ignores root motion).
 * `tipLen` (silk neck): the last segment's rest length when the file stores no `extras.sprTip` (the measured SPR_neck_5 to tip distance, 0.0949 m). */
export const PRESETS = /** @type {Record<string, any>} */ ({
  silk: {
    neck: { stiffness: 0.85, drag: 0.5, gravity: 0, radius: 0.05, inertia: 0.3, tipLen: 0.095 },
    tail: { stiffness: 0.20, drag: 0.20, gravity: 4, radius: 0.06, inertia: 0.6 },
  },
  snaps: { tail: { stiffness: 0.45, drag: 0.30, gravity: 2, radius: 0.08, inertia: 0.5 } },
  riot: { tail: { stiffness: 0.50, drag: 0.25, gravity: 1, radius: 0.05, inertia: 0.5 } },
  ringo: { tail: { stiffness: 0.15, drag: 0.10, gravity: 0, radius: 0.03, inertia: 0.6 } },
  christy: { tail: { stiffness: 0.25, drag: 0.15, gravity: 1, radius: 0.03, inertia: 0.5 } },
});

/** @typedef {{ stiffness: number, drag: number, gravity: number, radius: number, inertia: number, tipLen?: number }} SpringOpts */
/** @typedef {(p: any, r: number, head: any, len: number) => void} Collider  pushes p out, re-projects it to `len` from head */

const V = () => new THREE.Vector3();
const head = V(), rest = V(), next = V(), vel = V(), tw = V(), accV = V(), aW = V(), rp = V();
const NONE = /** @type {any[]} */ ([]);
const qA = new THREE.Quaternion(), Ci = new THREE.Matrix4(), Mc = new THREE.Matrix4(), Mj = new THREE.Matrix4();

/** Chain over bones root -> tip (each bone a child of the previous; the first one's parent is the chain's parent). The last bone's tip is `tip` (a Vector3 in its local space) or,
 * without it, one more segment as long as the last (or `o.tipLen`) in the previous direction.
 * @param {any[]} bones @param {SpringOpts} o @param {any} [tip] */
export function makeChain(bones, o, tip) {
  const joints = bones.map((bone, i) => {
    let local;
    if (bones[i + 1]) local = bones[i + 1].position.clone();
    else if (tip && tip.lengthSq() > 1e-10) local = tip.clone();
    else {   // no tip: one more segment in the previous direction, seen from this bone's own frame (the previous segment is bone.position in the parent's frame); a lone bone points along +Y (Blender bones do)
      local = i ? bones[i].position.clone().applyQuaternion(bones[i].quaternion.clone().invert()) : V().set(0, 1, 0);
      if (o.tipLen) local.setLength(o.tipLen);
    }
    return { bone, restQ: bone.quaternion.clone(), axis: local.clone().normalize(), len: local.length(), cur: V(), prev: V() };
  });
  // last[0] = the root's world position last frame; vf = its filtered world velocity; ai/aT = the filtered velocity change and the time since the last sub-step ran (see stepChain)
  // rt / rtPrev: every joint's animated rest tip (the whole chain at restQ under this frame's parent, root space) now and last frame, for the kinematic carry
  return { o, joints, rt: joints.map(V), rtPrev: joints.map(V), acc: 0, steps: 0, last: [V()], hasLast: false, primed: false, vT: 0, vf: V(), ai: V(), aT: 0, fresh: true };
}

/** Next stepChain starts from the animated rest pose (also what a root jump or the first frame does). @param {any} ch */
export function resetChain(ch) { ch.fresh = true; }

/** ch.rt = where each joint's tip would be if the chain followed its parent rigidly (every bone at restQ, bind lengths and directions) under the current clip, in root space (Ci = root.matrixWorld^-1). @param {any} ch */
function animatedRest(ch) {
  Mc.copy(ch.joints[0].bone.parent.matrixWorld);
  for (let i = 0; i < ch.joints.length; i++) {
    const j = ch.joints[i];
    Mc.multiply(Mj.compose(j.bone.position, j.restQ, j.bone.scale));
    ch.rt[i].copy(j.axis).multiplyScalar(j.len).applyMatrix4(Mc).applyMatrix4(Ci);
  }
}

/** @param {any} b @param {any} restQ */
function poseRest(b, restQ) {
  b.quaternion.copy(restQ); b.updateMatrix(); b.matrixWorld.multiplyMatrices(b.parent.matrixWorld, b.matrix);
}

/** Rotate bone b (posed at restQ, matrixWorld current) to point its axis at j.cur: restQ * fromUnitVectors(axis, direction in the bones rest frame). C = root.matrixWorld. @param {any} b @param {any} j @param {any} C */
function aim(b, j, C) {
  const e = b.matrixWorld.elements;
  tw.copy(j.cur).applyMatrix4(C);
  const dx = tw.x - e[12], dy = tw.y - e[13], dz = tw.z - e[14];
  // inverse of R*S applied to a direction: component i = (column_i . d) / |column_i|^2
  const lx = (e[0] * dx + e[1] * dy + e[2] * dz) / (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]);
  const ly = (e[4] * dx + e[5] * dy + e[6] * dz) / (e[4] * e[4] + e[5] * e[5] + e[6] * e[6]);
  const lz = (e[8] * dx + e[9] * dy + e[10] * dz) / (e[8] * e[8] + e[9] * e[9] + e[10] * e[10]);
  const l = Math.hypot(lx, ly, lz);
  if (!(l > 1e-9)) return;
  vel.set(lx / l, ly / l, lz / l);
  b.quaternion.copy(j.restQ).multiply(qA.setFromUnitVectors(j.axis, vel));
  b.updateMatrix(); b.matrixWorld.multiplyMatrices(b.parent.matrixWorld, b.matrix);
}

/** One frame: accumulate dt, run up to MAX_STEPS fixed sub-steps, then aim every bone at its latest position (also when no step ran, so the bones follow this frame's animation).
 * dt <= 0 or not finite changes nothing. `root` = the Object3D whose space the chain simulates in. @param {any} ch @param {number} dt @param {any} root @param {Collider[]} colliders */
export function stepChain(ch, dt, root, colliders) {
  const o = ch.o, js = ch.joints;
  if (!(dt > 0) || !Number.isFinite(dt)) dt = 0;
  js[0].bone.parent.updateWorldMatrix(true, false);     // the chain's parent bone, this frame's animation (and the root above it)
  const C = root.matrixWorld;
  Ci.copy(C).invert();
  rp.setFromMatrixPosition(C);
  if (ch.hasLast && rp.distanceTo(ch.last[0]) > TELEPORT) ch.fresh = true;
  if (ch.fresh) {                                       // first frame, resetChain, a teleport: cur = prev = the animated rest tail
    ch.fresh = false; ch.hasLast = false; ch.acc = 0; ch.vf.set(0, 0, 0); ch.ai.set(0, 0, 0); ch.aT = 0; ch.vT = 0; ch.primed = false;
    for (let i = 0; i < js.length; i++) {
      const j = js[i];
      poseRest(j.bone, j.restQ); j.cur.copy(j.axis).multiplyScalar(j.len).applyMatrix4(j.bone.matrixWorld).applyMatrix4(Ci);
      head.setFromMatrixPosition(j.bone.matrixWorld).applyMatrix4(Ci);
      for (const c of colliders) c(j.cur, o.radius, head, j.len);                          // a rest tail below the floor starts on it (no frame of a tail under the pitch when no sub-step runs)
      j.prev.copy(j.cur);
    }
    animatedRest(ch);
    for (let i = 0; i < js.length; i++) ch.rtPrev[i].copy(ch.rt[i]);
  } else {                                              // kinematic carry (Ruling 10): particle and previous position move by the change of the joint's animated rest since last frame, no velocity injected
    animatedRest(ch);
    for (let i = 0; i < js.length; i++) { vel.subVectors(ch.rt[i], ch.rtPrev[i]); js[i].cur.add(vel); js[i].prev.add(vel); ch.rtPrev[i].copy(ch.rt[i]); }
  }
  ch.vT += dt;                                          // time since last[0] was taken: a frame shorter than 1e-4 s waits for the next one, so the velocity stays displacement / time
  if (ch.vT >= 1e-4) {                                  // filtered root velocity -> its change (clamped to MAX_ACC * time), summed until a sub-step runs
    const t = ch.vT;
    if (ch.hasLast) {
      aW.copy(rp).sub(ch.last[0]).multiplyScalar(1 / t);                                    // raw world velocity
      if (!ch.primed) { ch.vf.copy(aW); ch.primed = true; }                                 // the first sample (after a reset, the first frame) is no velocity step: the chain moves with the root
      else {
        aW.sub(ch.vf).multiplyScalar(FILTER.tau > 0 ? 1 - Math.exp(-t / FILTER.tau) : 1);   // delta of the filtered velocity
        ch.vf.add(aW);
        if (aW.length() > MAX_ACC * t) aW.setLength(MAX_ACC * t);
        ch.ai.add(aW);
      }
    }
    ch.last[0].copy(rp); ch.hasLast = true; ch.aT += t; ch.vT = 0;
  }
  ch.acc += dt;
  let n = Math.min(MAX_STEPS, Math.floor(ch.acc / STEP));
  ch.acc -= n * STEP;
  if (ch.acc > STEP) ch.acc = 0;                        // a hitch: drop the rest
  ch.steps = n;
  accV.set(0, 0, 0);
  if (n > 0 && ch.aT > 0) {                             // the mean root acceleration since the last sub-step, world -> root space (direction), as a fictitious force
    aW.copy(ch.ai).multiplyScalar(-o.inertia / ch.aT);
    const e = Ci.elements;
    accV.set(e[0] * aW.x + e[4] * aW.y + e[8] * aW.z, e[1] * aW.x + e[5] * aW.y + e[9] * aW.z, e[2] * aW.x + e[6] * aW.y + e[10] * aW.z);
    ch.ai.set(0, 0, 0); ch.aT = 0;
  }
  accV.y -= o.gravity; accV.multiplyScalar(STEP * STEP);   // displacement per sub-step: gravity + the fictitious -inertia * a_root
  for (; n > 0; n--) {
    for (const j of js) {
      const b = j.bone;
      poseRest(b, j.restQ);
      head.setFromMatrixPosition(b.matrixWorld).applyMatrix4(Ci);
      rest.copy(j.axis).multiplyScalar(j.len).applyMatrix4(b.matrixWorld).applyMatrix4(Ci);   // animated rest tail
      next.copy(j.cur).addScaledVector(vel.subVectors(j.cur, j.prev), 1 - o.drag)             // inertia
        .lerp(rest, o.stiffness)                                                              // pull to the animated rest
        .add(accV);                                                                           // gravity + fictitious force
      next.sub(head).setLength(j.len).add(head);                                              // keep the bone length
      for (const c of colliders) c(next, o.radius, head, j.len);
      j.prev.copy(j.cur); j.cur.copy(next);
      aim(b, j, C);
    }
  }
  for (const j of js) { poseRest(j.bone, j.restQ); aim(j.bone, j, C); }
}

/** Keeps joints above the plane y (root space), radius r clear of it, and keeps the bone length: the point slides along the floor at distance len from its head
 * (only a head on or under the floor, within len of it, makes the length give way: the point is then lifted onto the floor and re-projected). @param {number} y @returns {Collider} */
export const groundPlane = (y) => (p, r, head, len) => {
  const floor = y + r;
  if (p.y >= floor) return;
  const dy = floor - head.y;
  if (Math.abs(dy) >= len) { p.y = floor; p.sub(head).setLength(len).add(head); return; }
  let hx = p.x - head.x, hz = p.z - head.z, h = Math.hypot(hx, hz);
  if (h < 1e-9) { hx = 1; hz = 0; h = 1; }              // straight below the head: any direction will do
  const k = Math.sqrt(len * len - dy * dy) / h;
  p.set(head.x + hx * k, floor, head.z + hz * k);
};

/** groundPlane for a root that may be tilted or scaled (Couch Cup leans a body into its acceleration and turns, up to 0.15 rad, which sank a tail 10 cm into a floor fixed in root space):
 * the floor is the WORLD plane y, read from `root.matrixWorld` at every call (the frame the chain started in, as `stepChain` uses it). Distances, r and len stay in root units.
 * With an upright, unscaled root this is exactly groundPlane(y - root.y). @param {any} root @param {number} y @returns {Collider} */
export const worldGround = (root, y) => (p, r, head, len) => {
  const e = root.matrixWorld.elements, s = Math.hypot(e[1], e[5], e[9]);
  if (!(s > 1e-9)) return;
  const nx = e[1] / s, ny = e[5] / s, nz = e[9] / s, c = (e[13] - y) / s;          // root-space unit normal of "up" and the plane offset: distance(p) = n . p + c
  if (nx * p.x + ny * p.y + nz * p.z + c >= r) return;
  const dy = r - (nx * head.x + ny * head.y + nz * head.z + c);                     // how far the floor (plus r) stands above the head, along the normal
  if (Math.abs(dy) >= len) {                                                        // head at or under the floor: lift p onto it, then re-project
    const k = r - (nx * p.x + ny * p.y + nz * p.z + c);
    p.x += nx * k; p.y += ny * k; p.z += nz * k; p.sub(head).setLength(len).add(head); return;
  }
  let tx = p.x - head.x, ty = p.y - head.y, tz = p.z - head.z;
  const d = tx * nx + ty * ny + tz * nz; tx -= nx * d; ty -= ny * d; tz -= nz * d;  // the part of (p - head) along the floor
  let h = Math.hypot(tx, ty, tz);
  if (h < 1e-9) { tx = ny; ty = -nx; tz = 0; h = Math.hypot(tx, ty); if (h < 1e-9) { tx = 1; ty = 0; h = 1; } }   // straight below the head: any direction along the floor will do
  const k = Math.sqrt(len * len - dy * dy) / h;
  p.set(head.x + tx * k + nx * dy, head.y + ty * k + ny * dy, head.z + tz * k + nz * dy);
};

/** Keeps joints outside a sphere (centre c, radius R, root space) and at the bone length (push out, re-project, twice: the projection can re-enter a little). @param {any} c @param {number} R @returns {Collider} */
export const sphere = (c, R) => (p, r, head, len) => {
  const min = R + r;
  for (let i = 0; i < 2; i++) {
    if (p.distanceTo(c) >= min) break;
    p.sub(c).setLength(min).add(c); p.sub(head).setLength(len).add(head);
  }
};

/** Chain bones by SPR_ prefix: { "SPR_neck": [bones in index order], ... }. @param {any} root */
function findChains(root) {
  /** @type {Map<string, { i: number, b: any }[]>} */ const m = new Map();
  root.traverse((/** @type {any} */ b) => {
    const x = /^(SPR_.+?)_(\d+)$/.exec(b.name || "");
    if (b.isBone && x) { if (!m.has(x[1])) m.set(x[1], []); /** @type {any} */ (m.get(x[1])).push({ i: +x[2], b }); }
  });
  return new Map([...m].map(([k, v]) => [k, v.sort((a, b) => a.i - b.i).map((e) => e.b)]));
}

/** Throws when a bone is not at its bind pose: bone.matrixWorld * boneInverse must equal mesh.matrixWorld * bindMatrix^-1 (the identity when the rig sits where it was bound).
 * Skipped for a bone no SkinnedMesh binds (bare test rigs). @param {any} root @param {any[]} bones */
function assertBindPose(root, bones) {
  /** @type {any[]} */ const meshes = [];
  root.traverse((/** @type {any} */ m) => { if (m.isSkinnedMesh && m.skeleton) meshes.push(m); });
  const D = new THREE.Matrix4(), E = new THREE.Matrix4();
  for (const b of bones) {
    for (const m of meshes) {
      const i = m.skeleton.bones.indexOf(b);
      if (i < 0 || !m.skeleton.boneInverses[i]) continue;
      D.multiplyMatrices(b.matrixWorld, m.skeleton.boneInverses[i]);
      E.copy(m.bindMatrix).invert().premultiply(m.matrixWorld);
      let worst = 0;
      for (let k = 0; k < 16; k++) worst = Math.max(worst, Math.abs(D.elements[k] - E.elements[k]));
      if (worst > 1e-3) throw new Error(`createSprings: bone ${b.name} is not at its bind pose (off by ${worst.toFixed(4)}): create springs on the fresh skin clone, before the first mixer update`);
      break;
    }
  }
}

/** Chains from a cloned skin by SPR_ prefix + PRESETS[char]; null when there is nothing to run (no SPR_ bones, no preset, tails off and no neck).
 * `root` must be the glTF scene clone (the frame of `sprTip`, with +Y up for gravity and the ground) and the skin must be at its bind pose, i.e. created before the first mixer update:
 * the rest tips and the head's rest are read then, and a bone off its bind pose throws (assertBindPose). The rest tip of a chain comes from `userData.sprTip` of its last bone (root space, written by
 * emit.finalize from the GLB node extras), else the preset's `tipLen` or one more segment. SPR_neck makes DEF-head follow the chain tip (Ruling 9, rotation-aware about the tip).
 * @param {any} root @param {string} char @param {{ tails?: boolean, ground?: number }} [o] */
export function createSprings(root, char, o = { tails: true, ground: 0 }) {
  const P = /** @type {any} */ (PRESETS)[char];
  if (!P) return null;
  const found = findChains(root);
  root.updateMatrixWorld(true);
  assertBindPose(root, [...found.values()].flat().concat(root.getObjectByName("DEF-head") || []));
  /** @type {any[]} */ const chains = [];
  /** @type {any} */ let neck = null;
  for (const [prefix, bones] of found) {
    const which = prefix === "SPR_neck" ? "neck" : prefix === "SPR_tail" ? "tail" : null;
    if (!which || !P[which] || (which === "tail" && o.tails === false)) continue;
    const last = bones[bones.length - 1];
    let tip;
    const st = last.userData && last.userData.sprTip;
    if (Array.isArray(st) && st.length === 3 && st.every(Number.isFinite)) {
      tip = V().fromArray(st).applyMatrix4(root.matrixWorld).applyMatrix4(Ci.copy(last.matrixWorld).invert());
      if (!(tip.length() > 1e-3)) tip = undefined;
    }
    const ch = makeChain(bones, P[which], tip);
    chains.push(ch);
    if (which === "neck") neck = ch;
  }
  if (!chains.length) return null;
  const ground = typeof o.ground === "number" ? [worldGround(root, o.ground)] : [];
  /** @type {any} */ let follow = null;
  const dh = root.getObjectByName("DEF-head");
  if (neck && dh && dh.parent === neck.joints[0].bone.parent) {
    // DEF-head = tip - R (tipRest - headRest), in DEF-neck space; R = head rotation now relative to its rest rotation (the identity delta at rest)
    const M = new THREE.Matrix4(), m1 = new THREE.Matrix4();
    for (const j of neck.joints) M.multiply(m1.compose(j.bone.position, j.restQ, j.bone.scale));
    const last = neck.joints[neck.joints.length - 1];
    follow = { head: dh, headRest: dh.position.clone(), qInv: dh.quaternion.clone().invert(), tipRest: last.axis.clone().multiplyScalar(last.len).applyMatrix4(M), parent: dh.parent, last };
  }
  const t = V(), d = V(), inv = new THREE.Matrix4(), q = new THREE.Quaternion();
  const sp = {
    chains,
    ms: 0,
    /** @param {number} dt */
    update(dt) {
      const t0 = performance.now();
      for (const ch of chains) stepChain(ch, dt, root, ch === neck ? NONE : ground);
      if (follow) {
        inv.copy(follow.parent.matrixWorld).invert();
        t.copy(follow.last.cur).applyMatrix4(root.matrixWorld).applyMatrix4(inv);    // the chain tip in DEF-neck space
        q.copy(follow.head.quaternion).multiply(follow.qInv);
        d.copy(follow.tipRest).sub(follow.headRest).applyQuaternion(q);
        follow.head.position.copy(t).sub(d);
      }
      sp.ms = performance.now() - t0;
    },
    reset() { for (const ch of chains) resetChain(ch); },
  };
  return sp;
}
