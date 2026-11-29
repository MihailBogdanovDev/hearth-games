// @ts-check
// Neon 3D (docs/26 §2): the scene's scale and the camera shots. Pure maths, no three.js — the shots are plain
// {pos, tgt, fov} numbers that neon3d.js copies onto the real camera; tests project points through them to check framing.
//
// Scene axes: x along the court (sim x), y up (sim height z), z across the court (sim y), the court centred on the
// origin, the camera on the +z side looking toward the back wall, like the spike's court loop.

/** Court length in metres whatever the sim's units are (the sim is 1100 long → 0.0255 m per unit). */
export const COURT_M = 28;
export const FOV = 37;
/** The spike's goal: crossbar height, in metres; the mouth width comes from the state. */
export const BAR_M = 2.2;

/** @typedef {{ w: number, h: number, goal: number, depth: number }} Dims */
/** Metres per sim unit and the court's size in metres, from the state's pitch.
 * @param {Dims} dims */
export function sceneScale(dims) {
  const k = COURT_M / dims.w;
  return { k, L: dims.w * k, D: dims.h * k, goalW: dims.goal * k, depth: dims.depth * k };
}

/** A sim point (x, y on the ground, z height) in scene metres. @param {Dims} dims @param {number} x @param {number} y @param {number} [z] */
export function toScene(dims, x, y, z = 0) {
  const k = COURT_M / dims.w;
  return { x: (x - dims.w / 2) * k, y: z * k, z: (y - dims.h / 2) * k };
}

/** Scene metres back to a sim point on the ground. @param {Dims} dims @param {number} sx @param {number} sz */
export function fromScene(dims, sx, sz) {
  const k = COURT_M / dims.w;
  return { x: sx / k + dims.w / 2, y: sz / k + dims.h / 2 };
}

/** @typedef {{ pos: { x: number, y: number, z: number }, tgt: { x: number, y: number, z: number }, fov: number }} Shot */

/** Pinhole projection of a scene point through a shot: x/y in −1..1 across the frame, depth along the view axis.
 * @param {Shot} shot @param {number} aspect @param {{ x: number, y: number, z: number }} p */
export function ndc(shot, aspect, p) {
  const sub = (/** @type {any} */ a, /** @type {any} */ b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
  const dot = (/** @type {any} */ a, /** @type {any} */ b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const norm = (/** @type {any} */ a) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
  const cross = (/** @type {any} */ a, /** @type {any} */ b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
  const f = norm(sub(shot.tgt, shot.pos)), r = norm(cross(f, { x: 0, y: 1, z: 0 })), u = cross(r, f);
  const v = sub(p, shot.pos), d = dot(v, f), t = Math.tan((shot.fov * Math.PI) / 360);
  return { x: dot(v, r) / (d * t * aspect), y: dot(v, u) / (d * t), d };
}

const clamp = (/** @type {number} */ x, /** @type {number} */ a, /** @type {number} */ b) => Math.max(a, Math.min(b, x));

// ---------- broadcast ----------

const BROADCAST_H = 5.6, LOOK_Y = 0.9, LOOK_Z = -0.4, NEAR_NDC = -0.95;
/** @type {Map<string, { back: number }>} */ const rigCache = new Map();

/** How far back the broadcast camera sits so the near touchline lands just inside the bottom of the frame, found by
 * searching from the touchline outward — the spike's court is 14 m deep; a taller court needs the camera further out.
 * @param {Dims} dims @param {number} [aspect] */
export function broadcastRig(dims, aspect = 16 / 9) {
  const { D } = sceneScale(dims), key = `${D.toFixed(2)}:${aspect.toFixed(2)}`;
  let hit = rigCache.get(key);
  if (!hit) {
    let back = D / 2 + 1.5;
    for (; back < D / 2 + 40; back += 0.1) {
      const shot = { pos: { x: 0, y: BROADCAST_H, z: back }, tgt: { x: 0, y: LOOK_Y, z: LOOK_Z }, fov: FOV };
      if (ndc(shot, aspect, { x: 0, y: 0, z: D / 2 }).y >= NEAR_NDC) break;
    }
    hit = { back };
    rigCache.set(key, hit);
  }
  return { h: BROADCAST_H, back: hit.back, lookY: LOOK_Y, lookZ: LOOK_Z };
}

/** The broadcast shot: leads the ball a little, stays inside the court so a goal is always in view.
 * @param {Dims} dims @param {{ x: number, z: number, vx: number }} ball scene metres and m/s @param {number} [aspect] @returns {Shot} */
export function broadcastShot(dims, ball, aspect = 16 / 9) {
  const { L } = sceneScale(dims), rig = broadcastRig(dims, aspect);
  const lead = clamp(ball.vx * 0.35, -3, 3), reach = Math.max(0, L / 2 - 6);
  const tx = clamp(ball.x + lead, -reach, reach);
  return { pos: { x: tx * 0.92 - 0.4, y: rig.h, z: rig.back }, tgt: { x: tx, y: rig.lookY, z: rig.lookZ + ball.z * 0.15 }, fov: FOV };
}

/** Pick: the stadium sways slowly while teams are chosen. @param {Dims} dims @param {number} clock seconds @param {number} [aspect] @returns {Shot} */
export function pickShot(dims, clock, aspect = 16 / 9) {
  const { L } = sceneScale(dims);
  return broadcastShot(dims, { x: Math.sin(clock * 0.25) * L * 0.22, z: 0, vx: 0 }, aspect);
}

/** Celebration: low and close on the scorer, from inside the court looking out at the wall and skyline.
 * @param {{ x: number, z: number }} scorer0 scene metres @returns {Shot} */
export function celebrateShot(scorer0) {
  const scorer = { x: clamp(scorer0.x, -11.5, 11.5), z: clamp(scorer0.z, -6, 6) }; // the first frame is in the net: keep the camera on the court
  const dir = scorer.x < 0 ? 1 : -1;
  return { pos: { x: scorer.x + dir * 2.2, y: 1.7, z: scorer.z + 5.2 }, tgt: { x: scorer.x, y: 1.15, z: scorer.z - 0.2 }, fov: 34 };
}

/** Replay angle 2: low behind the goal the ball is going into, looking up the court past the ball.
 * @param {Dims} dims @param {{ x: number, z: number }} ball scene metres @param {"red" | "blue"} team scoring team (red scores right) @returns {Shot} */
export function behindGoalShot(dims, ball, team) {
  const { L } = sceneScale(dims), dir = team === "red" ? 1 : -1, gx = dir * (L / 2);
  return {
    pos: { x: gx + dir * 5.4, y: 1.5, z: clamp(ball.z * 0.35, -2, 2) },
    tgt: { x: (ball.x + gx) / 2, y: 0.9, z: ball.z * 0.5 },
    fov: 44,
  };
}

// ---------- smoothing ----------

/** @returns {Shot} */
export function createRig() { return { pos: { x: 0, y: 6, z: 14 }, tgt: { x: 0, y: 1, z: 0 }, fov: FOV }; }

/** Ease a rig toward a shot (critically damped-ish: 1 − e^(−dt·rate)); `snap` cuts straight to it.
 * @param {Shot} rig @param {Shot} shot @param {number} dt @param {boolean} [snap] @param {number} [rate] */
export function stepRig(rig, shot, dt, snap = false, rate = 3) {
  const k = snap ? 1 : 1 - Math.exp(-Math.max(0, dt) * rate);
  for (const part of /** @type {const} */ (["pos", "tgt"])) for (const a of /** @type {const} */ (["x", "y", "z"])) rig[part][a] += (shot[part][a] - rig[part][a]) * k;
  rig.fov += (shot.fov - rig.fov) * k;
  return rig;
}

/** Which shot a phase gets: "pick", "celebrate", "replay" with its second pass, else the live broadcast.
 * @param {string} phase @param {{ pass: number } | null} rp */
export function shotKind(phase, rp) {
  if (rp) return rp.pass > 0 ? "behind" : "broadcast";
  if (phase === "pick") return "pick";
  if (phase === "celebrate") return "celebrate";
  return "broadcast";
}

/** Where the view ray through a frame point (x, y in −1..1) meets the floor, in scene metres; null when it points at the sky.
 * The inverse of `ndc` for floor points. @param {Shot} shot @param {number} aspect @param {number} nx @param {number} ny */
export function groundAt(shot, aspect, nx, ny) {
  const norm = (/** @type {any} */ a) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
  const f = norm({ x: shot.tgt.x - shot.pos.x, y: shot.tgt.y - shot.pos.y, z: shot.tgt.z - shot.pos.z });
  const r = norm({ x: -f.z, y: 0, z: f.x }), u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  const t = Math.tan((shot.fov * Math.PI) / 360);
  const d = { x: f.x + r.x * nx * t * aspect + u.x * ny * t, y: f.y + r.y * nx * t * aspect + u.y * ny * t, z: f.z + r.z * nx * t * aspect + u.z * ny * t };
  if (d.y >= -1e-6) return null;
  const s = -shot.pos.y / d.y;
  return { x: shot.pos.x + d.x * s, z: shot.pos.z + d.z * s };
}
