// @ts-check
// Split-screen layout (docs/29 §7): 1 driver = the whole screen, 2 = side by side, 3–4 = a 2×2 grid, and with three
// drivers the fourth quarter is the minimap + standings. Rects are CSS px with the origin top-left. Pure.

export const MAX_VIEWS = 4;

/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */

/** @param {number} drivers how many human drivers (0 is treated as 1: a spectator view of the leader)
 * @param {number} W @param {number} H @param {number} [gap]
 * @returns {{ rects: Rect[], minimap: Rect | null }} one rect per driver, plus the minimap quarter for exactly 3 drivers */
export function viewportPlan(drivers, W, H, gap = 4) {
  const n = Math.max(1, Math.min(MAX_VIEWS, Math.floor(drivers) || 0));
  const hw = Math.max(0, (W - gap) / 2), hh = Math.max(0, (H - gap) / 2);
  if (n === 1) return { rects: [{ x: 0, y: 0, w: W, h: H }], minimap: null };
  if (n === 2) return { rects: [{ x: 0, y: 0, w: hw, h: H }, { x: hw + gap, y: 0, w: hw, h: H }], minimap: null };
  const quarter = (/** @type {number} */ i) => ({ x: (i % 2) * (hw + gap), y: Math.floor(i / 2) * (hh + gap), w: hw, h: hh });
  return { rects: Array.from({ length: n }, (_, i) => quarter(i)).slice(0, n), minimap: n === 3 ? quarter(3) : null };
}

/** The drivers that get a viewport: humans by seat, at most four; with no human the race leader (or first kart).
 * @template {{ seat: number, human?: boolean, pos?: number }} K @param {K[]} karts @returns {K[]} */
export function pickViewKarts(karts) {
  const humans = karts.filter((k) => k.human).sort((a, b) => a.seat - b.seat).slice(0, MAX_VIEWS);
  if (humans.length) return humans;
  const lead = [...karts].sort((a, b) => (a.pos || 99) - (b.pos || 99) || a.seat - b.seat)[0];
  return lead ? [lead] : [];
}
