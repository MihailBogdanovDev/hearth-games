// @ts-check
// Sofa Speedway effects, the pure half (docs/29 §1, §7): what each kart's state asks for (drift sparks by tier, boost flame,
// slipstream wisps), a fixed-size particle pool (one THREE.Points draws all of it), the emitter accumulator, and the 2D screen
// effects' geometry (speed lines, paint splat). No three.js, no DOM; fx3d.js and overlays.js draw it.

/** Spark colours by drift tier (0 = a faint tyre-smoke white): 1 blue, 2 orange, 3 purple (docs/29 §3). */
export const TIER_HEX = [0xdfe6ff, 0x46a8ff, 0xffa030, 0xb060ff];
/** Sparks per second per rear wheel by tier. */
const SPARK_RATE = [6, 28, 44, 64];
const DRIFT_MIN_V = 8, WISP_MIN = 0.25;
export const BOOST_HEX = 0xffb347;
const clamp = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => Math.max(a, Math.min(b, v));
const num = (/** @type {unknown} */ v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** @param {{ drift?: number, driftTier?: number, air?: boolean, v?: number }} k @returns {{ tier: number, color: number, rate: number } | null} */
export function sparkSpec(k) {
  if (!k.drift || k.air || Math.abs(num(k.v)) < DRIFT_MIN_V) return null;
  const tier = clamp(Math.floor(num(k.driftTier)), 0, 3);
  return { tier, color: TIER_HEX[tier], rate: SPARK_RATE[tier] };
}

/** The exhaust flame while boosting: length in metres (longer for a long boost). @param {{ boost?: number }} k @returns {{ len: number } | null} */
export function flameSpec(k) {
  const b = num(k.boost);
  return b > 0 ? { len: 0.9 + 0.7 * Math.min(1, b / 1.4) } : null;
}

/** Slipstream wisps per second (docs/29 §3: the charge builds from 0 to 1). @param {{ slip?: number, air?: boolean }} k */
export function wispRate(k) {
  const s = num(k.slip);
  return k.air || s < WISP_MIN ? 0 : Math.round(14 + 34 * s);
}

/** Carries the fractional part of rate × dt per source so low rates still emit. */
export function createEmitters() {
  /** @type {Map<string, number>} */ const acc = new Map();
  return {
    /** @param {string} key @param {number} rate per second @param {number} dt @returns {number} how many to emit now */
    take(key, rate, dt) {
      if (!(rate > 0)) { acc.delete(key); return 0; }
      const t = (acc.get(key) || 0) + rate * dt, n = Math.floor(t);
      acc.set(key, t - n);
      return n;
    },
    /** @param {string} key */
    forget(key) { acc.delete(key); },
  };
}

/** A fixed pool of particles in typed arrays, ready to hand to a BufferGeometry. Positions integrate velocity, gravity pulls
 * y down, colour fades to black over the lifetime (additive blending makes that a fade-out). Emits beyond the size are dropped.
 * @param {number} max */
export function createParticles(max) {
  const pos = new Float32Array(max * 3), col = new Float32Array(max * 3), vel = new Float32Array(max * 3);
  const life = new Float32Array(max), ttl = new Float32Array(max), grav = new Float32Array(max), base = new Float32Array(max * 3);
  let n = 0;
  return {
    pos, col, max,
    get count() { return n; },
    /** @param {number} x @param {number} y @param {number} z @param {number} vx @param {number} vy @param {number} vz
     * @param {number} life_s @param {number} hex @param {number} [g] gravity m/s² */
    emit(x, y, z, vx, vy, vz, life_s, hex, g = 9) {
      if (n >= max) return;
      const i = n++, j = i * 3;
      pos[j] = x; pos[j + 1] = y; pos[j + 2] = z; vel[j] = vx; vel[j + 1] = vy; vel[j + 2] = vz;
      life[i] = ttl[i] = life_s; grav[i] = g;
      base[j] = ((hex >> 16) & 255) / 255; base[j + 1] = ((hex >> 8) & 255) / 255; base[j + 2] = (hex & 255) / 255;
      col[j] = base[j]; col[j + 1] = base[j + 1]; col[j + 2] = base[j + 2];
    },
    /** @param {number} dt */
    step(dt) {
      for (let i = 0; i < n;) {
        life[i] -= dt;
        if (life[i] <= 0) { // swap-remove
          const last = --n;
          if (i !== last) {
            for (let c = 0; c < 3; c++) { pos[i * 3 + c] = pos[last * 3 + c]; vel[i * 3 + c] = vel[last * 3 + c]; base[i * 3 + c] = base[last * 3 + c]; col[i * 3 + c] = col[last * 3 + c]; }
            life[i] = life[last]; ttl[i] = ttl[last]; grav[i] = grav[last];
          }
          continue;
        }
        const j = i * 3, f = life[i] / ttl[i];
        vel[j + 1] -= grav[i] * dt;
        pos[j] += vel[j] * dt; pos[j + 1] += vel[j + 1] * dt; pos[j + 2] += vel[j + 2] * dt;
        col[j] = base[j] * f; col[j + 1] = base[j + 1] * f; col[j + 2] = base[j + 2] * f;
        i++;
      }
    },
    clear() { n = 0; },
  };
}

/** A tiny deterministic generator so the 2D effects do not flicker between frames. @param {number} seed */
function lcg(seed) { let s = (seed >>> 0) || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
/** @param {string} id */
const hash = (id) => [...String(id)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 17);

/** Speed lines for a boosting viewport: radial dashes in the outer ring. `k` is boost strength 0..1, `clock` seconds (lines
 * slide outward). Deterministic. @param {number} k @param {number} clock @returns {{ a: number, r0: number, r1: number, alpha: number }[]} */
export function speedLines(k, clock) {
  const s = clamp(num(k), 0, 1);
  if (s <= 0) return [];
  const r = lcg(1234), count = Math.round(8 + 22 * s);
  return Array.from({ length: count }, () => {
    const a = r() * Math.PI * 2, base = 0.55 + r() * 0.3, slide = ((clock * (1.4 + r()) + r()) % 1) * 0.12, len = 0.1 + r() * 0.18;
    return { a, r0: base + slide, r1: base + slide + len, alpha: clamp((0.25 + r() * 0.4) * s, 0.02, 1) };
  });
}

/** The paint-bomb splat over one viewport: blobs in 0..1 viewport coordinates (radius as a fraction of the shorter side), full
 * strength until the last half second. @param {number} left seconds of splat left @param {string} id */
export function splatBlobs(left, id) {
  if (!(left > 0)) return [];
  const fade = clamp(left / 0.5, 0, 1), r = lcg(hash(id) ^ 0x5eed);
  const blobs = Array.from({ length: 9 }, (_, i) => ({ x: 0.15 + r() * 0.7, y: 0.12 + r() * 0.7, r: (i < 2 ? 0.16 : 0.05) + r() * 0.1, alpha: fade }));
  return blobs;
}
