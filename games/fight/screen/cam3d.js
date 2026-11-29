// @ts-check
// Bonk Brawl camera (docs/34 §7): PURE maths, no three.js. A shot is plain {pos, target, fov} numbers that neon3d.js copies onto the real camera;
// tests project points through them (ndc) to check framing.
//
// Scene axes: x along the fight (sim x), y up (sim jump height, metres), z across the stage (the camera is on +z, side-on). The side shot sits at a fixed
// distance and only zooms: the FOV fits the gap plus a margin. A jump lifts the look-at point a little. The ult is a scripted 2.5 s shot (`ultCam`),
// the KO a freeze and slow-mo (`KO`, replay.js) with a zoom-punch (`zoom` on `sideCam`).

/** Stage half length in metres (fighter.js STAGE_HALF): the walls are at x = +-STAGE_HALF. */
export const STAGE_HALF = 4.5;
/** KO sequence (docs/34 §7): freeze 6 ticks, then 0.25x slow-mo for 1.5 s (real time), out of the screen's 4 s ring buffer (replay.js). */
export const KO = { freezeTicks: 6, slowmo: 0.25, seconds: 1.5 };
/** The side shot's fixed lens distance (metres), the margin added to the gap (metres), and the FOV clamp (degrees, vertical). */
export const DIST = 7.5, MARGIN = 2, FOV_MIN = 28, FOV_MAX = 50;
/** How far the look-at point follows a jump (fraction of the highest fighter's height), and its resting height. */
export const JUMP_FOLLOW = 0.3, LOOK_Y = 1.0;
/** The camera never leaves this ellipse (x, z half axes, metres): inside tier 0 of the crowd (arena3d: 10.4 x 9.9 on solid risers), so it never ends up behind or inside a riser. */
export const CAM_BOUNDS = { x: 9.4, z: 9.0 };
/** The ult shot lasts this long (seconds): close-up, orbit, impact push. */
export const ULT_CAM = { close: 0.6, orbit: 2.0, end: 2.5 };
/** Seconds into the ult shot at which the blow lands on screen (the finisher's impact frame, the POW, the shake and the boom): just before the push-in (ULT_CAM.orbit). The one shared constant. */
export const ULT_IMPACT_S = 1.95;
const HEAD = 2.1, TILT = 0.35;
/** How far past a wall (m) the side shot's frame may reach. */
export const FRAME_EDGE = 1.0;

/** @typedef {{ pos: { x: number, y: number, z: number }, target: { x: number, y: number, z: number }, fov: number }} Shot */
/** @typedef {{ x: number, y?: number }} Body a fighter on the line: sim x, jump height */

/** Pinhole projection of a scene point through a shot: x/y in -1..1 across the frame, depth along the view axis.
 * @param {Shot} shot @param {number} aspect @param {{ x: number, y: number, z: number }} p */
export function ndc(shot, aspect, p) {
  const sub = (/** @type {any} */ a, /** @type {any} */ b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
  const dot = (/** @type {any} */ a, /** @type {any} */ b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const norm = (/** @type {any} */ a) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
  const cross = (/** @type {any} */ a, /** @type {any} */ b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
  const f = norm(sub(shot.target, shot.pos)), r = norm(cross(f, { x: 0, y: 1, z: 0 })), u = cross(r, f);
  const v = sub(p, shot.pos), d = dot(v, f), t = Math.tan((shot.fov * Math.PI) / 360);
  return { x: dot(v, r) / (d * t * aspect), y: dot(v, u) / (d * t), d };
}

/** @param {number} x */
const ease = (x) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };
/** @param {number} a @param {number} b @param {number} k */
const lerp = (a, b, k) => a + (b - a) * k;
const deg = (/** @type {number} */ r) => (r * 180) / Math.PI;

/** Pull a camera position toward the origin until it is inside CAM_BOUNDS. @param {{ x: number, y: number, z: number }} p */
export function inBounds(p) {
  const k = Math.hypot(p.x / CAM_BOUNDS.x, p.z / CAM_BOUNDS.z);
  return k > 1 ? { x: p.x / k, y: p.y, z: p.z / k } : p;
}

/** The side-on shot for two fighters on the line.
 * `ev.aspect` the screen's aspect (default 16:9); `ev.zoom` 0..1 a zoom-punch toward `ev.at` (the KO, a heavy): the lens narrows by up to 30 %.
 * Target = the midpoint (kept FRAME_EDGE inside the walls), lifted by 0.3 x the higher jump. The FOV fits the gap + 2 m at DIST (and the tallest jump), clamped 28..50 degrees.
 * @param {Body} fA @param {Body} fB @param {{ aspect?: number, zoom?: number, at?: Body }} [ev] @returns {Shot} */
export function sideCam(fA, fB, ev = {}) {
  const aspect = ev.aspect && ev.aspect > 0 ? ev.aspect : 16 / 9, fin = (/** @type {any} */ v, /** @type {number} */ d) => (Number.isFinite(v) ? v : d);
  fA = { x: fin(fA.x, -1.5), y: fin(fA.y, 0) }; fB = { x: fin(fB.x, 1.5), y: fin(fB.y, 0) };
  const ya = Math.max(0, fA.y ?? 0), yb = Math.max(0, fB.y ?? 0), jump = Math.max(ya, yb);
  const gap = Math.abs(fA.x - fB.x), ty = LOOK_Y + JUMP_FOLLOW * jump;
  let tx = (fA.x + fB.x) / 2;
  const z = ev.zoom ? ease(ev.zoom) : 0;
  // horizontal fit: gap + margin across the frame at DIST; vertical fit: feet and the highest head top inside it
  const halfW = (gap + MARGIN) / 2, halfH = Math.max(ty, jump + HEAD - ty) / 0.94;
  let fov = 2 * deg(Math.atan(Math.max(halfW / aspect, halfH) / DIST));
  fov = Math.max(FOV_MIN, Math.min(FOV_MAX, fov));
  let tyy = ty;
  if (z > 0 && ev.at) { tx = lerp(tx, ev.at.x, 0.7 * z); tyy = lerp(ty, 1.1 + 0.3 * Math.max(0, ev.at.y ?? 0), 0.7 * z); fov = Math.max(18, fov * (1 - 0.3 * z)); }
  // a fighter pinned at a wall: the frame stops FRAME_EDGE beyond the wall (no looking out over the end of the stage); both fighters stay inside it (the right edge is never inside 4.5 + 1)
  const halfFrame = DIST * Math.tan((fov * Math.PI) / 360) * aspect, reach = STAGE_HALF + FRAME_EDGE - halfFrame;
  if (reach > 0) tx = Math.max(-reach, Math.min(reach, tx)); else tx = 0;
  const target = { x: tx, y: tyy, z: 0 };
  return { pos: inBounds({ x: tx, y: tyy + TILT, z: Math.sqrt(DIST * DIST - TILT * TILT) }), target, fov };
}

/** The ult cinematic camera (docs/34 §7): a scripted 2.5 s shot. Close-up on the attacker 0..0.6 s, an orbit round the pair 0.6..2.0 s, an impact push on the defender 2.0..2.5 s.
 * Pure and continuous in `t` (clamped to 0..2.5); index.js drives it off the server's freeze. A fighter's `y` (jump height) lifts the shot. @param {number} t seconds into the shot @param {Body} att @param {Body} def @returns {Shot} */
export function ultCam(t, att, def) {
  const u = Math.max(0, Math.min(ULT_CAM.end, Number.isFinite(t) ? t : 0));
  const dir = def.x >= att.x ? 1 : -1, mid = (att.x + def.x) / 2;
  /** The orbit: azimuth from +z toward +x, radius, height; looking at the pair's midpoint (blended toward the defender at the end). @param {number} phi @param {number} r @param {number} y */
  const orbit = (phi, r, y) => ({ x: mid + Math.sin(phi) * r, y, z: Math.cos(phi) * r });
  const A0 = { pos: { x: att.x - dir * 0.4, y: 1.5, z: 2.6 }, target: { x: att.x + dir * 0.2, y: 1.35, z: 0 }, fov: 36 };
  const PHI1 = -dir * 0.5, PHI2 = dir * 1.1, R1 = 3.6, R2 = 3.2;
  const A1 = { pos: orbit(PHI1, R1, 1.5), target: { x: mid, y: 1.25, z: 0 }, fov: 38 };
  const A2 = { pos: orbit(PHI2, R2, 1.2), target: { x: lerp(mid, def.x, 0.3), y: 1.2, z: 0 }, fov: 34 };
  const front = { x: def.x - dir * 0.5, y: 1.3, z: 2.0 };
  const A3 = { pos: { x: lerp(A2.pos.x, front.x, 0.7), y: lerp(A2.pos.y, front.y, 0.7), z: lerp(A2.pos.z, front.z, 0.7) }, target: { x: def.x, y: 1.2, z: 0 }, fov: 26 };
  /** @param {Shot} a @param {Shot} b @param {number} k @returns {Shot} */
  const mix = (a, b, k) => ({ pos: { x: lerp(a.pos.x, b.pos.x, k), y: lerp(a.pos.y, b.pos.y, k), z: lerp(a.pos.z, b.pos.z, k) }, target: { x: lerp(a.target.x, b.target.x, k), y: lerp(a.target.y, b.target.y, k), z: lerp(a.target.z, b.target.z, k) }, fov: lerp(a.fov, b.fov, k) });
  /** @type {Shot} */ let s;
  if (u < ULT_CAM.close) s = mix(A0, A1, ease(u / ULT_CAM.close));
  else if (u < ULT_CAM.orbit) {
    const k = ease((u - ULT_CAM.close) / (ULT_CAM.orbit - ULT_CAM.close));
    s = { pos: orbit(lerp(PHI1, PHI2, k), lerp(R1, R2, k), lerp(1.5, 1.2, k)), target: mix(A1, A2, k).target, fov: lerp(A1.fov, A2.fov, k) };
  } else s = mix(A2, A3, ease((u - ULT_CAM.orbit) / (ULT_CAM.end - ULT_CAM.orbit)));
  // the fighters' heights (a juggled victim): the whole shot rides up by 0.8 of the pair's mean height, and the last push aims at the defender's own
  const lift = 0.8 * Math.max(0, ((att.y ?? 0) + (def.y ?? 0)) / 2), push = ease((u - ULT_CAM.orbit) / (ULT_CAM.end - ULT_CAM.orbit)) * Math.max(0, (def.y ?? 0) - lift);
  return { ...s, pos: inBounds({ x: s.pos.x, y: s.pos.y + lift, z: s.pos.z }), target: { x: s.target.x, y: s.target.y + lift + push, z: s.target.z } };
}
