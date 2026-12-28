// @ts-check
// Aims a tail from outside (docs/42 §8): the spring chain (spring.js) keeps running, but its rest shape is turned to where the layer (layer.js) wants the tail and it holds that shape
// stiffly. Everything hangs on the hips bone, so the aim goes with the body. The presets are shared by every fighter of that animal: the chain gets its own copy of them.
import { THREE } from "./three.js";

/** How stiffly an aimed tail holds its shape (per spring step), and how much of its own bend an aimed tail loses. */
const HOLD = 0.9, STRAIGHT = 0.75;
const D = Math.PI / 180;

/** @param {any} springs createSprings' result, made on the bind pose @returns {{ drive(k: { yaw: number, pitch: number, curl: number, w: number } | null): void } | null} null for a character without a tail */
export function createTailDriver(springs) {
  const ch = springs?.chains.find((/** @type {any} */ c) => /^SPR_tail/.test(c.joints[0].bone.name)); if (!ch) return null;
  const own = ch.o, js = ch.joints, rest = js.map((/** @type {any} */ j) => j.restQ.clone()), Q = () => new THREE.Quaternion(), V = (/** @type {number[]} */ ...a) => new THREE.Vector3(...a);
  ch.o = { ...own };
  // the body stands straight and looks along +z: what the first link's rest is in that frame, turned straight back and level
  const hips = js[0].bone.parent.getWorldQuaternion(Q()), inv = hips.clone().invert(), first = hips.clone().multiply(rest[0]);
  const level = Q().setFromUnitVectors(js[0].axis.clone().applyQuaternion(first), V(0, 0, -1)).multiply(first);
  const up = V(0, 1, 0).applyQuaternion(level.clone().invert()); // for the links: the way up, seen from a straight tail
  const a = Q(), b = Q(), Y = V(0, 1, 0), X = V(1, 0, 0), none = Q();
  return {
    drive(k) {
      const w = k ? Math.max(0, Math.min(1, k.w)) : 0;
      js.forEach((/** @type {any} */ j, /** @type {number} */ i) => j.restQ.copy(rest[i]));
      ch.o.stiffness = own.stiffness + (HOLD - own.stiffness) * w; ch.o.gravity = own.gravity * (1 - w); ch.o.inertia = own.inertia * (1 - w);
      if (!k || !w) return;
      a.setFromAxisAngle(Y, -k.yaw * D).multiply(b.setFromAxisAngle(X, k.pitch * D)).multiply(level); // his left is +x: a tail behind him turns the other way round than he would
      js[0].restQ.slerp(b.copy(inv).multiply(a), w);
      for (let i = 1; i < js.length; i++) js[i].restQ.slerp(none, STRAIGHT * w).premultiply(a.setFromAxisAngle(up, (-k.curl * D * w) / (js.length - 1)));
    },
  };
}
