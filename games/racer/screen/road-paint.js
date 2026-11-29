// @ts-check
// The road's painted albedo (research §2.1/§2.2/§2.7): the GLB's road carries LIGHTING ONLY in its lightmap (UV1) and a paint
// texture is multiplied on at runtime (UV0 = u across 0..1 over the asphalt incl. the barrier foot, v = s / paint_v): asphalt grain,
// the 0.25 m white edge line inset 0.3 m from the tarmac edge and the centre dashes by day (emissive strips at night), plank seams on
// a pier deck. A tiling canvas texture: crisp at any distance with anisotropic filtering, unlike lines baked into a lightmap.

export const PAINT_W = 256, PAINT_H = 512;
export const EDGE_W = 0.25, EDGE_INSET = 0.3, DASH_W = 0.24, DASH_ON = 3, DASH_PERIOD = 8, PLANK = 0.5;
export const ASPHALT = { day: 0x6b6f7e, night: 0x1b2138 }, WOOD = 0xb88a58;

/** Where the paint goes, as fractions of the texture (u across, v along one tile).
 * @param {number} width tarmac width (m) @param {number} half asphalt half width incl. the barrier foot @param {number} [paintV] metres per tile */
export function paintLines(width, half, paintV = DASH_PERIOD) {
  const u = (/** @type {number} */ lat) => (lat + half) / (2 * half), c = width / 2 - EDGE_INSET - EDGE_W / 2;
  return {
    edges: /** @type {[number, number][]} */ ([[u(-c - EDGE_W / 2), u(-c + EDGE_W / 2)], [u(c - EDGE_W / 2), u(c + EDGE_W / 2)]]),
    dash: /** @type {[number, number]} */ ([u(-DASH_W / 2), u(DASH_W / 2)]), dashV: /** @type {[number, number]} */ ([0, DASH_ON / paintV]),
    planks: Math.round(paintV / PLANK),
  };
}

/** The asphalt colour: a track's own (`track_meta.asphalt`, a #rrggbb string; the generated fair's warm sand) by day, else today's cool grey; the night asphalt is the night one whatever the track says.
 * @param {any} meta the track_meta extras (or null) @param {boolean} night @returns {number} */
export function asphaltOf(meta, night) {
  if (night) return ASPHALT.night;
  const a = meta && typeof meta.asphalt === "string" && /^#[0-9a-f]{6}$/i.test(meta.asphalt) ? parseInt(meta.asphalt.slice(1), 16) : NaN;
  return Number.isNaN(a) ? ASPHALT.day : a;
}

/** @param {number} h */
const css = (h) => `#${h.toString(16).padStart(6, "0")}`;

/** The paint canvas (null without a canvas: tests). @param {"asphalt" | "deck"} kind
 * @param {{ width: number, half: number, paintV?: number, night: boolean, base?: number }} o base: the asphalt colour (default: today's, by look) */
export function paintCanvas(kind, o) {
  try {
    const c = document.createElement("canvas"); c.width = PAINT_W; c.height = PAINT_H;
    const g = c.getContext("2d");
    if (!g) return null;
    const base = kind === "deck" ? WOOD : o.base ?? ASPHALT[o.night ? "night" : "day"];
    g.fillStyle = css(base); g.fillRect(0, 0, PAINT_W, PAINT_H);
    // grain: a few thousand faint speckles, +-3 % lightness, seeded so every load looks the same (and tiles: wrap the edges)
    let seed = 12345;
    const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 5000; i++) {
      const x = r() * PAINT_W, y = r() * PAINT_H, w = 1 + r() * 2, v = r() < 0.5 ? 0 : 255;
      g.fillStyle = `rgba(${v},${v},${v},${0.02 + r() * 0.03})`;
      g.fillRect(x, y, w, w);
    }
    const L = paintLines(o.width, o.half, o.paintV);
    if (kind === "deck") {
      g.fillStyle = "rgba(60,36,18,0.7)";
      for (let i = 0; i < L.planks; i++) g.fillRect(0, (i / L.planks) * PAINT_H, PAINT_W, 2);
    } else if (!o.night) {                      // night lines are emissive geometry
      g.fillStyle = "#f4f4f2";
      for (const [a, b] of L.edges) g.fillRect(a * PAINT_W, 0, (b - a) * PAINT_W, PAINT_H);
      g.fillRect(L.dash[0] * PAINT_W, L.dashV[0] * PAINT_H, (L.dash[1] - L.dash[0]) * PAINT_W, (L.dashV[1] - L.dashV[0]) * PAINT_H);
    }
    return c;
  } catch { return null; }
}
