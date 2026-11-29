// Team colours must stay readable against the neon stadium (aqua / rose / amber / navy) and apart from each other:
// CIEDE2000 (the standard perceptual colour difference) between each kit and each neon colour, and kit vs kit.
import test from "node:test";
import assert from "node:assert/strict";
import { KIT } from "../screen/street.js";
import { KITS } from "../screen/actors3d.js";

/** The stadium's neon accents (court3d.js: pink / cyan rim lights, amber goals and lines). */
const COLORS = { aqua: "#46E3E8", rose: "#FF3D8B", amber: "#FFB43B" };

/** @param {string} hex @returns {[number, number, number]} CIE L*a*b* (D65) */
function lab(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (/** @type {number} */ t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}

/** CIEDE2000 (Sharma et al. 2005). @param {string} h1 @param {string} h2 */
export function deltaE(h1, h2) {
  const [L1, a1, b1] = lab(h1), [L2, a2, b2] = lab(h2), rad = Math.PI / 180;
  const Cb = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2, G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2, C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const hue = (/** @type {number} */ b, /** @type {number} */ a) => { const x = Math.atan2(b, a) / rad; return x < 0 ? x + 360 : x; };
  const h1p = C1p ? hue(b1, a1p) : 0, h2p = C2p ? hue(b2, a2p) : 0;
  const dL = L2 - L1, dC = C2p - C1p;
  let dh = 0;
  if (C1p * C2p) { dh = h2p - h1p; if (dh > 180) dh -= 360; if (dh < -180) dh += 360; }
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh * rad) / 2), Lb = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
  let hb = h1p + h2p;
  if (C1p * C2p) hb = Math.abs(h1p - h2p) > 180 ? (h1p + h2p + (h1p + h2p < 360 ? 360 : -360)) / 2 : (h1p + h2p) / 2;
  const T = 1 - 0.17 * Math.cos((hb - 30) * rad) + 0.24 * Math.cos(2 * hb * rad) + 0.32 * Math.cos((3 * hb + 6) * rad) - 0.2 * Math.cos((4 * hb - 63) * rad);
  const dt = 30 * Math.exp(-(((hb - 275) / 25) ** 2)), Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lb - 50) ** 2) / Math.sqrt(20 + (Lb - 50) ** 2), Sc = 1 + 0.045 * Cbp, Sh = 1 + 0.015 * Cbp * T, Rt = -Math.sin(2 * dt * rad) * Rc;
  return Math.sqrt((dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh));
}

const hex = (/** @type {number} */ n) => "#" + n.toString(16).padStart(6, "0");

test("deltaE: identical colours are 0, black vs white is large", () => {
  assert.equal(deltaE("#336699", "#336699"), 0);
  assert.ok(deltaE("#000000", "#ffffff") > 90);
});

test("kits stand apart from the neon stadium (>= 25) and from each other (>= 40)", () => {
  for (const t of ["red", "blue"]) for (const n of ["aqua", "rose", "amber"]) {
    const d = deltaE(KIT[t].fill, /** @type {any} */ (COLORS)[n]);
    assert.ok(d >= 25, `${t} vs ${n}: ${d.toFixed(1)}`);
  }
  assert.ok(deltaE(KIT.red.fill, KIT.blue.fill) >= 40);
});

test("3D shirts: red is red-dominant, blue is blue-dominant, keepers darker, gloves apart from both", () => {
  const ch = (/** @type {number} */ n) => [n >> 16, (n >> 8) & 255, n & 255];
  const [rr, rg, rb] = ch(KITS.red.shirt), [br, bg, bb] = ch(KITS.blue.shirt);
  assert.ok(rr > 2 * rg && rr > 2 * rb, "red shirt albedo");
  assert.ok(bb > 2 * br && bb > 2 * bg, "blue shirt albedo");
  const lum = (/** @type {number} */ n) => { const [r, g, b] = ch(n); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (const t of /** @type {const} */ (["red", "blue"])) assert.ok(lum(KITS[t].shell) < lum(KITS[t].shirt), `${t} keeper shell is darker`);
  for (const t of /** @type {const} */ (["red", "blue"])) assert.ok(deltaE(hex(KITS[t].shirt), "#b8ff3c") > 40 && deltaE(KIT[t].keeper, "#b8ff3c") > 40, `neon gloves vs ${t}`);
});
