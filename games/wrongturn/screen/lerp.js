// @ts-check
// Kart interpolation between the last two server states (30 Hz → the screen's frame rate). Pure.
// Snaps instead of lerping when there's nothing sane to lerp from: no previous state, a phase change
// (grid resets), a kart that just appeared, or a jump over 20 m (a respawn).

const SNAP = 20;
const BLEND = ["z", "v", "steer", "bank", "pitch", "vz"];

/** Shortest-way angle lerp. @param {number} a @param {number} b @param {number} t */
export const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

/** The kart list of a state (`karts`; the `cars` fallback is defensive only, v2 servers never send it). @param {any} s @returns {any[]} */
export const kartsOf = (s) => (Array.isArray(s?.karts) ? s.karts : Array.isArray(s?.cars) ? s.cars : []);

/** @param {any} prev @param {any} next @param {number} a 0 = prev, 1 = next @returns {any[]} */
export function lerpKarts(prev, next, a) {
  const cur = kartsOf(next);
  if (!prev || prev.phase !== next.phase) return cur;
  const t = Math.max(0, Math.min(1, a)), before = new Map(kartsOf(prev).map((c) => [c.id, c]));
  return cur.map((c) => {
    const p = before.get(c.id);
    if (!p || Math.hypot(c.x - p.x, c.y - p.y) > SNAP) return c;
    const o = { ...c, x: p.x + (c.x - p.x) * t, y: p.y + (c.y - p.y) * t, h: lerpAngle(p.h, c.h, t) };
    for (const f of BLEND) if (Number.isFinite(c[f]) && Number.isFinite(p[f])) o[f] = p[f] + (c[f] - p[f]) * t;
    return o;
  });
}
