// @ts-check
// Silk's cane (docs/37), the drawn part: the prop, its swoosh, and the right arm that holds it. After the mixer the arm is aimed at cane.js's spot (two-bone IK) and the cane is laid
// in the palm, so the hand can never leave it.
import { THREE } from "./three.js";
import { movesOf } from "../moves.js";
import { CANE_KEYS, CINE, DROP_S, EASE, GUARD, LEN, LOOSE, RIPOSTE, RIPOSTE_TICKS, SALUTE, SALUTE_S, blend, dropAt, fitReach, holdAt, holdOf, phaseOf, tipLimit, turn, unit } from "./cane.js";

/** @typedef {import("./cane.js").Hold} Hold */

/** @type {any} */ let parts = null;
/** The shared geometry and materials: brown wood, gold handle, collar and tip. The same colours in both corners. */
function shared() {
  if (parts) return parts;
  const wood = new THREE.MeshStandardMaterial({ color: 0x8c4a2c, roughness: 0.5 }), gold = new THREE.MeshStandardMaterial({ color: 0xe0a020, roughness: 0.4 });
  return (parts = { wood, gold, shaft: new THREE.CylinderGeometry(0.04, 0.032, LEN - 0.05, 8), tip: new THREE.CylinderGeometry(0.046, 0.043, 0.11, 8), collar: new THREE.CylinderGeometry(0.05, 0.05, 0.06, 8), hook: new THREE.TorusGeometry(0.095, 0.042, 6, 14, Math.PI * 1.1) });
}
/** The end of a match: free the shared parts and forget them, so that nothing here holds its renderer (release.js). The next cane makes new ones: disposing is not enough
 * for a material, because the Comic look wraps its onBeforeCompile again every match and each wrap keeps that match's renderer. */
export function releaseCanes() {
  if (parts) for (const p of Object.values(parts)) p.dispose();
  parts = null;
}
/** +y runs grip -> tip, the hook opens to +x. */
function makeCane() {
  const s = shared(), g = new THREE.Group();
  const add = (/** @type {any} */ geo, /** @type {any} */ mat, y = 0, x = 0) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, 0); o.frustumCulled = false; g.add(o); return o; };
  add(s.shaft, s.wood, LEN / 2); add(s.tip, s.gold, LEN - 0.035); add(s.collar, s.gold, 0.1);
  add(s.hook, s.gold, 0.02, 0.095).rotation.z = Math.PI * 0.95;
  return g;
}

/** From the left wrist to the middle of the glove, m. */
const OFF_PALM = 0.1;
const TRAIL = 24, TRAIL_HZ = 240; // the tail is 0.1 s long at any frame rate
/** The swoosh: a ribbon through the last places of the shaft's outer half, in the holder's frame. */
function makeTrail() {
  const geo = new THREE.BufferGeometry(), pos = new Float32Array(TRAIL * 6), col = new Float32Array(TRAIL * 8), idx = [];
  for (let i = 0; i < TRAIL; i++) { for (const j of [0, 1]) { col.fill(1, (i * 2 + j) * 4, (i * 2 + j) * 4 + 3); col[(i * 2 + j) * 4 + 3] = (1 - i / (TRAIL - 1)) ** 1.4 * (j ? 0.95 : 0.2); } if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2); }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("color", new THREE.BufferAttribute(col, 4)); geo.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({ color: 0xfff1cc, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  mat.userData.look = { glow: true };
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.visible = false;
  return { mesh, geo, mat, pos };
}

/** The cane of one body. null when the skin has no such arm. @param {any} root the skin @param {any} holder its parent (turned to the facing; the cane hangs on it) */
export function createCane(root, holder) {
  /** @type {Record<string, any>} */ const b = {};
  root.traverse((/** @type {any} */ o) => { const m = /^DEF-(upper_arm|forearm|hand|f_index01|f_pinky01)([LR])$/.exec(String(o.name || "").replace(/[._]?(\d+)?[._]([LR])$/, "$1$2")); if (m) b[m[1] + m[2]] = o; });
  if (!b.upper_armR || !b.forearmR || !b.handR || !b.f_index01R || !b.f_pinky01R) return null;
  const prop = makeCane(), trail = makeTrail(); holder.add(prop, trail.mesh);
  /** where the swoosh was last frame: the crook end and the way of the shaft @type {{ at: import("./cane.js").V, dir: import("./cane.js").V, lead?: boolean } | null} */ let was = null;
  const v = () => new THREE.Vector3(), q = () => new THREE.Quaternion();
  const S = v(), E = v(), H = v(), T = v(), D = v(), P = v(), A = v(), B = v(), X = v(), Z = v(), HQ = q(), Q = q(), R = q(), M = new THREE.Matrix4(), tip = v();
  const keep = [q(), q(), q()], bones = [b.upper_armR, b.forearmR, b.handR], left = b.upper_armL && b.forearmL && b.handL ? [b.upper_armL, b.forearmL, b.handL] : null;
  // the grip in the hand's own frame: pinky root -> index root is the line a held stick lies along
  const palm = b.f_index01R.position.clone().add(b.f_pinky01R.position).multiplyScalar(0.42), axis = b.f_index01R.position.clone().sub(b.f_pinky01R.position).normalize();
  const at = (/** @type {any} */ o, /** @type {any} */ out) => { o.updateWorldMatrix(true, false); return out.setFromMatrixPosition(o.matrixWorld); };
  /** Turn a bone in world space so that `from` points along `to`. @param {any} o @param {any} from @param {any} to */
  const swing = (o, from, to) => {
    Q.setFromUnitVectors(from.normalize(), to.normalize()); o.getWorldQuaternion(R); Q.multiply(R);
    o.parent.getWorldQuaternion(R); o.quaternion.copy(R.invert().multiply(Q));
  };
  /** Two-bone IK: put the wrist of `arm` at `to` (world), the elbow toward `pole` (world way). @param {any[]} arm @param {any} to @param {any} pole */
  const reach = (arm, to, pole) => {
    at(arm[0], S); at(arm[1], E); at(arm[2], H);
    const a = S.distanceTo(E), c = E.distanceTo(H); D.copy(to).sub(S);
    const d = Math.max(Math.abs(a - c) + 0.01, Math.min(D.length(), (a + c) * 0.97)); D.normalize();
    pole.addScaledVector(D, -pole.dot(D)).normalize();
    const x = (a * a - c * c + d * d) / (2 * d), y = Math.sqrt(Math.max(0, a * a - x * x));
    T.copy(S).addScaledVector(D, d);
    A.copy(E).sub(S); B.copy(D).multiplyScalar(x).addScaledVector(pole, y); swing(arm[0], A, B);
    at(arm[1], E); at(arm[2], H); A.copy(H).sub(E); B.copy(T).sub(E); swing(arm[1], A, B);
  };
  /** Part of the way from the clip's own arm (`keep`) to the aimed one. @param {any[]} arm @param {number} w */
  const ease = (arm, w) => { if (w < 1) arm.forEach((k, i) => k.quaternion.copy(R.copy(keep[i]).slerp(Q.copy(k.quaternion), w))); };
  const W = v(), C = v(), P2 = v();
  /** Lay the cane: crook end at `C`, way `P`, hook toward `B` (all in the holder's frame). */
  const lay = () => {
    P.normalize(); B.addScaledVector(P, -B.dot(P)); if (B.lengthSq() < 1e-4) B.set(P.y, -P.x, 0); X.copy(B).normalize(); Z.crossVectors(X, P);
    prop.position.copy(C); prop.quaternion.setFromRotationMatrix(M.makeBasis(X, P, Z)); tip.copy(C).addScaledVector(P, LEN);
  };
  /** the knockout: where the cane was when it left the hand @type {{ mid: any, dir: import("./cane.js").V, at: any } | null} */ let drop = null;
  /** @type {Hold} */ let cur = GUARD, from = GUARD; let tag = "", since = 0, step = 0;
  return {
    prop, tip,
    /** The hold drawn last. */
    get hold() { return cur; },
    /** How far forward the body is drawn (m) in this move. */
    get step() { return step; },
    /** The cane has left his hand (a knockout). */
    get dropped() { return !!drop; },
    /** @param {{ state: string, move: string | null, char: string, mt: number, seq: string, dt: number, snap: boolean, gap: number, lean?: boolean, pair?: boolean, cineT?: number, riposte?: number }} o `mt` in ticks, continuous;
     * `seq` changes when a new move starts; `gap` metres to the opponent's middle; `lean` the intro or his win; `pair` a throw plays; `cineT` seconds into the ult's shot; `riposte` ticks since his counter caught a hit */
    update(o) {
      const strike = !o.pair && (o.state === "attack" || o.state === "ult") && !!o.move, after = o.state === "ult" && (tag === "cine" || tag === "after" || tag === "saluted");
      /** @type {import("./cane.js").Key[] | undefined} */ let keys; let p = 0, t = "", swish = false; let rest = holdOf(o.state, o.lean);
      if (strike && o.cineT !== undefined && o.state === "ult") { keys = CINE; p = o.cineT; t = "cine"; swish = p > 0.1 && p < 2.1; }
      else if (strike && after) rest = tag === "saluted" || (tag === "after" && since > SALUTE_S) ? { ...holdOf("idle"), tag: "saluted" } : { hold: SALUTE, fade: 0.12, tag: "after" }; // the shot is over: he touches his hat
      else if (strike && o.riposte !== undefined && o.riposte < RIPOSTE_TICKS) { keys = RIPOSTE; p = o.riposte / RIPOSTE_TICKS; t = `r:${o.seq}`; swish = p > 0.2 && p < 0.75; }
      else if (strike && CANE_KEYS[/** @type {string} */ (o.move)]) {
        keys = CANE_KEYS[/** @type {string} */ (o.move)]; p = phaseOf(/** @type {any} */ (movesOf(o.char))[/** @type {string} */ (o.move)], o.mt); t = `m:${o.seq}`;
        swish = p > 0.55 && p < 2.15 && !(/** @type {any} */ (movesOf(o.char))[/** @type {string} */ (o.move)].stance) && o.move !== "GRAB";
      } else if (strike || o.pair) rest = { hold: LOOSE, fade: 0.08, tag: "loose" }; // a flip or a throw: the clip's own arms
      if (!keys) t = rest.tag;
      if (t !== tag) { from = cur; tag = t; since = 0; } else since += o.dt;
      if (keys) cur = holdAt(keys, p, from);
      else cur = o.snap ? rest.hold : blend(from, rest.hold, EASE.io(Math.min(1, since / rest.fade)));

      // --- the arm ---
      holder.updateWorldMatrix(true, false); holder.getWorldQuaternion(HQ);
      const dir = unit(cur.dir);
      bones.forEach((x, i) => keep[i].copy(x.quaternion));
      at(bones[0], A); holder.worldToLocal(A);
      step = Math.min(cur.step, Math.max(0, o.gap - 1.2)); // no step into a body that is already close
      // too close for the full length: the arm stays bent first, then the hand moves along the shaft
      const fit = keys ? fitReach(cur, A.z, tipLimit(o.char, /** @type {string} */ (o.move), o.gap, cur.past) - step) : { z: cur.hand[2], slide: cur.slide };
      let slide = fit.slide;
      W.set(A.x + cur.hand[0], A.y + cur.hand[1], A.z + fit.z);
      if (cur.floor > 0 && dir[1] < -0.3) W.y += (0.07 - dir[1] * (LEN - slide) - W.y) * cur.floor; // as high as the standing cane
      holder.localToWorld(W); reach(bones, W, P.set(...cur.pole).applyQuaternion(HQ));
      // roll the hand about the forearm until the grip line is as near the shaft as it gets
      at(bones[1], E); at(bones[2], H); D.copy(H).sub(E).normalize(); P.set(...dir).applyQuaternion(HQ);
      bones[2].getWorldQuaternion(R); A.copy(axis).applyQuaternion(R); A.addScaledVector(D, -A.dot(D)); B.copy(P).addScaledVector(D, -P.dot(D));
      if (B.length() > 0.2) { if (A.dot(B) < 0) B.negate(); swing(bones[2], A, B); }
      ease(bones, cur.w);

      // --- the cane in the hand ---
      at(bones[2], H); bones[2].getWorldQuaternion(R);
      D.copy(palm).applyMatrix4(bones[2].matrixWorld); holder.worldToLocal(D); // the palm, in the holder's frame from here on
      P.set(...dir); B.set(...cur.crook);
      if (cur.w < 1) { A.copy(axis).applyQuaternion(R).applyQuaternion(Q.copy(HQ).invert()); P.multiplyScalar(cur.w).addScaledVector(A, 1 - cur.w).normalize(); }
      if (cur.floor > 0 && P.y < -0.3) slide += (Math.max(0, Math.min(0.3, LEN - (D.y - 0.015) / -P.y)) - slide) * cur.floor; // the tip exactly on the mat
      C.copy(D).addScaledVector(P, -slide); lay();

      // --- the left hand on the shaft ---
      if (left && cur.off > 0.01) {
        left.forEach((x, i) => keep[i].copy(x.quaternion));
        C.copy(prop.position).addScaledVector(P, cur.offAt); holder.localToWorld(C);
        at(left[0], S); W.copy(S).sub(C).normalize().multiplyScalar(OFF_PALM).add(C);
        reach(left, W, P2.set(0.7, -1, 0).applyQuaternion(HQ));
        at(left[2], H); A.set(0, 1, 0).applyQuaternion(left[2].getWorldQuaternion(R)); B.copy(C).sub(H); swing(left[2], A, B);
        ease(left, cur.off);
      }

      // --- a knockout: it falls out of the hand and stays on the mat ---
      if (o.state !== "ko") drop = null;
      else if (!drop && since >= DROP_S) drop = { mid: prop.position.clone().addScaledVector(P, LEN / 2), dir: [P.x, P.y, P.z], at: holder.position.clone() };
      if (drop) {
        const lift = holder.position.y, f = dropAt(drop.mid.y + drop.at.y, since - DROP_S), side = Math.sign(drop.dir[2]) || 1;
        D.copy(drop.at).sub(holder.position).applyQuaternion(Q.copy(HQ).invert()); // the body's own slide does not carry it
        if (A.set(0, 0, 1).applyQuaternion(HQ).x < 0) D.x = -D.x; // drawn mirrored
        P.set(...turn(drop.dir, [-0.35, 0, side], f.flat)); B.set(1, 0.05, 0);
        C.set(drop.mid.x + D.x - f.out, f.y - lift, drop.mid.z + D.z).addScaledVector(P.normalize(), -LEN / 2); lay();
      }

      // --- the swoosh: from the last stretch of the wind-up to the end of the hit ---
      const lead = dir[2] < -0.3 && cur.slide > 0.5; // a crook move: the handle's end draws it
      if (swish) {
        /** @type {NonNullable<typeof was>} */ const now = { at: [prop.position.x, prop.position.y, prop.position.z], dir: [P.x, P.y, P.z] };
        if (lead) { now.at = [tip.x, tip.y, tip.z]; now.dir = [-P.x, -P.y, -P.z]; }
        if (was && was.lead !== lead) was = null; now.lead = lead;
        const from = was ?? now, t6 = trail.pos;
        const n = was ? Math.max(1, Math.min(TRAIL - 1, Math.round(o.dt * TRAIL_HZ))) : TRAIL;
        t6.copyWithin(n * 6, 0, (TRAIL - n) * 6);
        for (let i = 0; i < n; i++) { // steps along the arc since the last frame, newest first
          const k = 1 - i / n, d = turn(from.dir, now.dir, k);
          for (let a = 0; a < 3; a++) { const at = from.at[a] + (now.at[a] - from.at[a]) * k; t6[i * 6 + a] = at + d[a] * LEN * 0.45; t6[i * 6 + 3 + a] = at + d[a] * LEN; }
        }
        was = now;
      } else was = null;
      trail.mesh.visible = swish; trail.geo.attributes.position.needsUpdate = true;
    },
    dispose() { holder.remove(prop, trail.mesh); trail.geo.dispose(); trail.mat.dispose(); },
  };
}
