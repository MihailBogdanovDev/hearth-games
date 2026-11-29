// @ts-check
// Skid marks (research §2.10): a fading decal ribbon behind each rear wheel while a kart drifts on the ground. Pure ring buffer of
// quads (4 vertices, rgba per vertex) so fx3d.js owns ONE mesh for every kart; capped, oldest segments overwritten.
// Coordinates are three.js (x, y up, z).

export const SKID_MAX = 1600, SKID_LIFE = 5, SKID_W = 0.26, SKID_MIN_STEP = 0.3, SKID_ALPHA = 0.6, SKID_LIFT = 0.035;
const REAR = 1.25, TRACK = 0.72;

/** Should this kart leave marks? Drifting on the ground at speed. @param {any} k */
export const skidding = (k) => !!k && !k.air && !!k.drift && Math.abs(Number(k.v) || 0) > 6 && !k.ghost;

/** @typedef {{ pos: Float32Array, col: Float32Array, born: Float64Array, max: number, count: number, dirty: boolean, indices: Uint32Array, step: (karts: any[], t: number) => void, clear: () => void }} Skids */

/** @param {number} [max] @returns {Skids} */
export function createSkids(max = SKID_MAX) {
  const pos = new Float32Array(max * 12), col = new Float32Array(max * 16), born = new Float64Array(max).fill(-1e9);
  /** @type {Map<string, { x: number, y: number, z: number }[] | null>} */ const last = new Map();
  let head = 0, count = 0;
  const m = /** @type {Skids} */ ({ pos, col, born, max, get count() { return count; }, dirty: true });

  /** One quad from a → b. */
  function push(/** @type {{x:number,y:number,z:number}} */ a, /** @type {{x:number,y:number,z:number}} */ b, /** @type {number} */ t) {
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1, nx = (-dz / l) * SKID_W / 2, nz = (dx / l) * SKID_W / 2;
    const i = head, p = i * 12;
    pos.set([a.x + nx, a.y, a.z + nz, a.x - nx, a.y, a.z - nz, b.x - nx, b.y, b.z - nz, b.x + nx, b.y, b.z + nz], p);
    born[i] = t; head = (head + 1) % max; count = Math.min(max, count + 1);
  }

  /** Index buffer for the whole ring (static: 2 triangles per slot). */
  m.indices = (() => { const idx = new Uint32Array(max * 6); for (let i = 0; i < max; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6); return idx; })();

  /** Add this frame's marks for the interpolated karts and fade everything. @param {any[]} karts @param {number} t clock seconds */
  m.step = (karts, t) => {
    const seen = new Set();
    for (const k of karts) {
      const id = String(k.id); seen.add(id);
      if (!skidding(k)) { last.set(id, null); continue; }
      const h = Number(k.h) || 0, f = { x: Math.cos(h), z: -Math.sin(h) }, r = { x: Math.sin(h), z: Math.cos(h) };
      const bank = Math.sin(Number(k.bank) || 0), prev = /** @type {any} */ (last.get(id)) || null;
      // sim (x, y) -> three (x, -y); the right side is +r in three axes
      const p = [-1, 1].map((side) => ({ x: (Number(k.x) || 0) - f.x * REAR + r.x * TRACK * side, y: (Number(k.z) || 0) - side * TRACK * bank + SKID_LIFT, z: -(Number(k.y) || 0) - f.z * REAR + r.z * TRACK * side }));
      if (prev) for (let s = 0; s < 2; s++) if (Math.hypot(p[s].x - prev[s].x, p[s].z - prev[s].z) >= SKID_MIN_STEP && Math.hypot(p[s].x - prev[s].x, p[s].z - prev[s].z) < 6) push(prev[s], p[s], t);
      if (!prev || Math.hypot(p[0].x - prev[0].x, p[0].z - prev[0].z) >= SKID_MIN_STEP) last.set(id, p);
    }
    for (const id of [...last.keys()]) if (!seen.has(id)) last.delete(id);
    // fade: alpha falls linearly over the life, dead slots go fully transparent
    for (let i = 0; i < max; i++) {
      const a = Math.max(0, 1 - (t - born[i]) / SKID_LIFE) * SKID_ALPHA;
      for (let v = 0; v < 4; v++) { const o = i * 16 + v * 4; col[o] = col[o + 1] = 0.05; col[o + 2] = 0.06; col[o + 3] = a; }
    }
    m.dirty = true;
  };
  m.clear = () => { born.fill(-1e9); head = 0; count = 0; last.clear(); };
  return m;
}
