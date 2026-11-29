// @ts-check
// Sofa Speedway cameras (docs/29 §7). Pure maths, no three.js: a camera is {pos, tgt, fov} in three.js axes that
// renderer3d.js copies onto the real PerspectiveCamera. COORDINATES: sim (x, y, z) → three (x, z, −y); a kart with sim
// heading h faces three (cos h, 0, −sin h); its right-hand side is three (sin h, 0, cos h).

export const CHASE_BACK = 6.5, CHASE_UP = 2.6, LOOK_AHEAD = 8, LOOK_UP = 1.0;
export const BASE_FOV = 60, NARROW_FOV = 68, BOOST_FOV = 8, BOOST_PULL = 1.6;
export const BUMPER_FWD = 0.95, BUMPER_UP = 0.8, BUMPER_FOV = 72;
/** Radians the chase cam swings round the kart while drifting (it looks into the turn, showing the kart's flank). */
export const DRIFT_SWING = 0.32;
export const DIP_MAX = 0.6, DIP_PER_MS = 0.05;
const SNAP_DIST = 25, HEADING_RATE = 7, BUMPER_RATE = 14, SWING_RATE = 4, BOOST_RATE = 6, HEIGHT_RATE = 8, DIP_DECAY = 5;

/** @typedef {{ x: number, y: number, z: number }} V3 */
/** @typedef {{ pos: V3, tgt: V3, fov: number }} Shot */

/** Sim point → three.js point. @param {number} x @param {number} y @param {number} [z] @returns {V3} */
export const toThree = (x, y, z = 0) => ({ x, y: z, z: -y });

/** Narrow viewports (two side by side) need a wider lens. @param {number} aspect */
export const fovFor = (aspect) => (aspect < 1.2 ? NARROW_FOV : BASE_FOV);

/** Shortest-way angle step. @param {number} a @param {number} b @param {number} t */
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
/** Frame-rate independent smoothing factor. @param {number} rate @param {number} dt */
const k = (rate, dt) => 1 - Math.exp(-rate * dt);
const clamp = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => Math.max(a, Math.min(b, v));

/** Per-viewport camera memory. */
export function createCam() {
  return { ready: false, h: 0, swing: 0, boostK: 0, dip: 0, wasAir: false, vz: 0, zs: 0, x: 0, y: 0 };
}

/** One step of a driver camera. `kart` is the interpolated sim kart ({x, y, z, h, drift, boost, air, vz, pitch, cam}).
 * @param {ReturnType<typeof createCam>} cam @param {any} kart @param {number} dt @param {number} [aspect] @returns {Shot} */
export function stepCam(cam, kart, dt, aspect = 16 / 9) {
  const x = num(kart.x), y = num(kart.y), z = num(kart.z), h = num(kart.h), pitch = num(kart.pitch);
  const bumper = kart.cam === "bumper";
  if (!cam.ready || Math.hypot(x - cam.x, y - cam.y) > SNAP_DIST) {
    cam.ready = true; cam.h = h; cam.zs = z; cam.swing = 0; cam.dip = 0; cam.wasAir = false; cam.vz = 0;
  }
  cam.x = x; cam.y = y;
  cam.h = lerpAngle(cam.h, h, k(bumper ? BUMPER_RATE : HEADING_RATE, dt));
  const sw = kart.drift && Math.abs(num(kart.v)) > 5 ? clamp(kart.drift, -1, 1) * DRIFT_SWING : 0;
  cam.swing += (sw - cam.swing) * k(SWING_RATE, dt);
  cam.boostK += ((num(kart.boost) > 0 ? 1 : 0) - cam.boostK) * k(BOOST_RATE, dt);
  cam.zs += (z - cam.zs) * k(HEIGHT_RATE, dt);
  // landing: the camera ducks by the impact speed, then recovers
  if (kart.air) cam.vz = num(kart.vz);
  else if (cam.wasAir) cam.dip = Math.max(cam.dip, Math.min(DIP_MAX, Math.abs(cam.vz) * DIP_PER_MS));
  cam.wasAir = !!kart.air;
  cam.dip *= Math.exp(-DIP_DECAY * dt);

  const kp = toThree(x, y, z), slope = Math.sin(clamp(pitch, -0.6, 0.6));
  if (bumper) {
    const f = { x: Math.cos(cam.h), z: -Math.sin(cam.h) };
    return {
      pos: { x: kp.x + f.x * BUMPER_FWD, y: z + BUMPER_UP - cam.dip, z: kp.z + f.z * BUMPER_FWD },
      tgt: { x: kp.x + f.x * 18, y: z + 0.6 + slope * 18, z: kp.z + f.z * 18 },
      fov: BUMPER_FOV + BOOST_FOV * 0.75 * cam.boostK,
    };
  }
  const ch = cam.h + cam.swing, f = { x: Math.cos(ch), z: -Math.sin(ch) }, back = CHASE_BACK + BOOST_PULL * cam.boostK;
  const fl = { x: Math.cos(cam.h), z: -Math.sin(cam.h) };
  return {
    pos: { x: kp.x - f.x * back, y: cam.zs + CHASE_UP - cam.dip, z: kp.z - f.z * back },
    tgt: { x: kp.x + fl.x * LOOK_AHEAD, y: z + LOOK_UP + slope * LOOK_AHEAD, z: kp.z + fl.z * LOOK_AHEAD },
    fov: fovFor(aspect) + BOOST_FOV * cam.boostK,
  };
}

/** @param {unknown} v */
function num(v) { return typeof v === "number" && Number.isFinite(v) ? v : 0; }

/** The track's footprint, for the orbit and minimap cameras.
 * @param {{ samples: { x: number, y: number, z: number }[] }} track */
export function trackBounds(track) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of track.samples) {
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
  }
  if (!Number.isFinite(x0)) { x0 = y0 = z0 = -50; x1 = y1 = z1 = 50; }
  const w = x1 - x0, d = y1 - y0;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, minZ: z0, maxZ: z1, w, d, ext: Math.max(w, d) / 2 };
}

/** Slow orbit round the whole track for the pick screen. @param {ReturnType<typeof trackBounds>} b @param {number} t seconds @returns {Shot} */
export function orbitShot(b, t) {
  const a = t * 0.1, r = b.ext * 1.05 + 40, c = toThree(b.cx, b.cy, (b.minZ + b.maxZ) / 2);
  return { pos: { x: c.x + Math.cos(a) * r, y: b.ext * 0.9 + 45, z: c.z + Math.sin(a) * r }, tgt: { x: c.x, y: c.y, z: c.z }, fov: 46 };
}

/** The top-down minimap view for a viewport of this aspect: north (sim +y) up the screen.
 * @param {ReturnType<typeof trackBounds>} b @param {number} aspect */
export function minimapView(b, aspect) {
  const halfH = Math.max(b.d / 2, b.w / 2 / aspect) * 1.1 + 12, c = toThree(b.cx, b.cy, 0);
  return { x: c.x, z: c.z, halfW: halfH * aspect, halfH, height: b.maxZ + 300 };
}
