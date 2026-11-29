// @ts-check
// Top-down plan preview of a v2 track (review aid, docs/29 §2): road ribbon coloured by height, ramps red,
// boost pads aqua, item rows amber, tunnels dashed, start line white. Ground plane with +y up.
// Usage: node games/racer/tools/preview-track.js <id> [outDir] → <outDir>/<id>-plan.svg
// (default outDir <art workspace>/renders, see build-tracks.js artDir — outside the repo, never committed).
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { bakeTrack, pointAt } from "../track.js";
import { trackById } from "../tracks/index.js";
import { artDir } from "./build-tracks.js";

/** @param {import('../track.js').TrackDef} def */
export function planSvg(def) {
  const t = bakeTrack(def), S = t.samples, n = S.length, W = t.width / 2;
  const zs = S.map((p) => p.z), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const xs = S.map((p) => p.x), ys = S.map((p) => p.y), pad = 40;
  const x0 = Math.min(...xs) - pad, y1 = Math.max(...ys) + pad, w = Math.max(...xs) + pad - x0, h = y1 - (Math.min(...ys) - pad);
  const px = (/** @type {number} */ x) => (x - x0).toFixed(1), py = (/** @type {number} */ y) => (y1 - y).toFixed(1);
  const colour = (/** @type {number} */ z) => { const f = z1 > z0 ? (z - z0) / (z1 - z0) : 0.5; return `hsl(${Math.round(220 - f * 190)} 55% ${Math.round(32 + f * 26)}%)`; };
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = S[i], b = S[(i + 1) % n];
    const q = [[a, 1], [b, 1], [b, -1], [a, -1]].map(([p, k]) => { const sp = /** @type {typeof a} */ (p), m = /** @type {number} */ (k); return `${px(sp.x + sp.nx * W * m)},${py(sp.y + sp.ny * W * m)}`; });
    out.push(`<polygon points="${q.join(" ")}" fill="${colour((a.z + b.z) / 2)}" stroke="${colour((a.z + b.z) / 2)}" stroke-width="0.6"/>`);
  }
  /** Draw a span [s, s+len] across the road at a lateral band. @param {number} s @param {number} len @param {number} lat @param {number} half @param {string} fill */
  const span = (s, len, lat, half, fill) => {
    const pts = [];
    for (let d = 0; d <= len; d += 2) { const p = pointAt(t, s + d, lat + half); pts.push(`${px(p.x)},${py(p.y)}`); }
    for (let d = len; d >= 0; d -= 2) { const p = pointAt(t, s + d, lat - half); pts.push(`${px(p.x)},${py(p.y)}`); }
    out.push(`<polygon points="${pts.join(" ")}" fill="${fill}" opacity="0.95"/>`);
  };
  for (const u of t.tunnels) span(u.s, u.len, 0, W + 1.5, "none\" stroke=\"#fff\" stroke-dasharray=\"4 3\" stroke-width=\"1.2");
  for (const r of t.ramps) span(r.s, r.len, 0, W, "#e5332a");
  for (const b of t.boosts) span(b.s, b.len, b.lateral, 1.8, "#19d3da");
  for (const r of t.itemRows) span(r.s, 3, 0, W - 1, "#ffb81c");
  span(0, 2, 0, W, "#fff");
  const label = `${t.name} — ${t.length.toFixed(0)} m, height ${z0.toFixed(1)}..${z1.toFixed(1)} m (cool = low, warm = high)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w.toFixed(0)} ${(h + 28).toFixed(0)}" width="${(w * 2).toFixed(0)}" height="${((h + 28) * 2).toFixed(0)}">\n<rect width="100%" height="100%" fill="#14161c"/>\n${out.join("\n")}\n<text x="10" y="${(h + 18).toFixed(0)}" fill="#ddd" font-family="sans-serif" font-size="12">${label}</text>\n</svg>\n`;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop() || "?")) {
  const id = process.argv[2], def = id && trackById(id);
  if (!def) { console.error("usage: node preview-track.js <id> [outDir]"); process.exit(1); }
  const dir = process.argv[3] || join(artDir(), "renders");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${id}-plan.svg`);
  writeFileSync(file, planSvg(def));
  console.log(file);
}
