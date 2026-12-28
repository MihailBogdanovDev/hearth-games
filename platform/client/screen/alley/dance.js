// @ts-check
// The celebrations move only arms, back and head; the legs would snap straight and the feet slide. Here each gets legs of its own (docs/40 §5 "Dance"): the
// feet stay where they are when standing, the hips bob and sway to the beat above them, and the knees follow.

const FPS = 30, BEAT = 0.55; // about 110 beats a minute
const LEGS = ["L", "R"].map((s) => ["thigh", "shin", "foot"].map((b) => `DEF-${b}${s}`));

/** The same clip with a quieter head: thrown back it is all throat from here.
 * @param {any} THREE @param {any} clip @param {number} calm 0..1 how much of the head's part is left out */
export function calmed(THREE, clip, calm) {
  if (!calm) return clip;
  const q = new THREE.Quaternion(), start = new THREE.Quaternion();
  return new THREE.AnimationClip(clip.name, clip.duration, clip.tracks.map((/** @type {any} */ t) => {
    if (!/^DEF-(head|neck)\.quaternion$/.test(t.name)) return t;
    const k = t.clone();
    start.fromArray(t.values, 0); // as when standing
    for (let i = 0; i < k.values.length; i += 4) q.fromArray(k.values, i).slerp(start, calm).toArray(k.values, i);
    return k;
  }));
}

/**
 * @param {any} THREE @param {any} rig the skeleton the clips were made on, at rest @param {any} dance @param {any} idle how one stands
 * @param {number} [calm] as in calmed() @returns {any} a clip that starts and ends as one stands
 */
export function withLegs(THREE, rig, dance, idle, calm = 0) {
  const { duration } = dance, frames = Math.round(duration * FPS), beats = Math.max(2, Math.round(duration / BEAT / 2) * 2);
  const has = new Set(dance.tracks.map((/** @type {any} */ t) => t.name)), bone = (/** @type {string} */ n) => rig.getObjectByName(n);
  const hips = bone("DEF-hips"), legs = LEGS.map((l) => l.map(bone));
  const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
  const a = V(), b = V(), c = V(), to = V(), ab = V(), cb = V(), axis = V(), turn = Q(), up = Q(), mine = Q(), roll = Q(), twist = Q();
  const mixer = new THREE.AnimationMixer(rig), action = mixer.clipAction(idle).play();

  /** Turn a bone in the world's axes. @param {any} o @param {any} q */
  function rotate(o, q) {
    o.parent.getWorldQuaternion(up);
    o.quaternion.premultiply(up.clone().invert().multiply(q).multiply(up)); o.updateWorldMatrix(false, true);
  }
  /** Bend a leg until its foot is at `to` again. @param {any[]} leg */
  function reach([thigh, shin, foot]) {
    a.setFromMatrixPosition(thigh.matrixWorld); b.setFromMatrixPosition(shin.matrixWorld); c.setFromMatrixPosition(foot.matrixWorld);
    const l1 = a.distanceTo(b), l2 = b.distanceTo(c), d = Math.min(a.distanceTo(to), (l1 + l2) * 0.999);
    ab.subVectors(a, b).normalize(); cb.subVectors(c, b).normalize(); axis.crossVectors(ab, cb).normalize();
    const now = Math.acos(Math.max(-1, Math.min(1, ab.dot(cb)))), want = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2))));
    rotate(shin, turn.setFromAxisAngle(axis, want - now));
    c.setFromMatrixPosition(foot.matrixWorld);
    rotate(thigh, turn.setFromUnitVectors(ab.subVectors(c, a).normalize(), cb.subVectors(to, a).normalize()));
  }

  const times = /** @type {number[]} */ ([]), at = /** @type {number[]} */ ([]), rot = new Map([hips, ...legs.flat()].map((o) => [o, /** @type {number[]} */ ([])]));
  for (let i = 0; i <= frames; i++) {
    const u = i / frames, wave = Math.sin(Math.PI * beats * u);
    action.time = Math.min(idle.duration * u, idle.duration - 1e-4); mixer.update(0); rig.updateMatrixWorld(true);
    const feet = legs.map(([, , f]) => [f.getWorldPosition(V()), f.getWorldQuaternion(Q())]);
    hips.position.x += 0.05 * wave; hips.position.z -= 0.035 * (1 - Math.cos(2 * Math.PI * beats * u)); // the rig's own axes: z is up, -y is ahead
    hips.quaternion.premultiply(roll.setFromAxisAngle(axis.set(0, 1, 0), 0.1 * wave)).premultiply(twist.setFromAxisAngle(axis.set(0, 0, 1), 0.16 * wave));
    rig.updateMatrixWorld(true);
    legs.forEach((leg, k) => {
      to.copy(feet[k][0]); reach(leg);
      leg[2].parent.getWorldQuaternion(mine); leg[2].quaternion.copy(mine.invert().multiply(feet[k][1])); leg[2].updateWorldMatrix(false, true);
    });
    times.push(u * duration); at.push(...hips.position.toArray());
    for (const [o, l] of rot) l.push(...o.quaternion.toArray());
  }
  mixer.stopAllAction(); mixer.uncacheRoot(rig);

  const moved = [...rot].map(([o, l]) => new THREE.QuaternionKeyframeTrack(`${o.name}.quaternion`, times, l));
  const tracks = [...calmed(THREE, dance, calm).tracks, new THREE.VectorKeyframeTrack("DEF-hips.position", times, at), ...moved];
  for (const t of tracks) has.add(t.name);
  for (const t of idle.tracks) if (!has.has(t.name)) { // fingers, shoulders: as when standing
    const k = t.clone();
    k.times = k.times.map((/** @type {number} */ x) => (x * duration) / idle.duration); tracks.push(k);
  }
  return new THREE.AnimationClip(dance.name, duration, tracks);
}
