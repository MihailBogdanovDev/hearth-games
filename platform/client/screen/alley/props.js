// @ts-check
// The things that make it a back alley (docs/40 §4 "Life"): the arcade's front, walls, bins, cables, the cat, steam and wet ground.
// Sizes in metres; x to the right, z towards the camera, the arcade's front at z = 0.

import { MIRROR } from "./kit.js";
import { BOARD, GAMES } from "./signs.js";

/** @typedef {import('./kit.js').Kit} Kit */
const PI = Math.PI;
const IRON = 0x3b3550, DARK = 0x1a1626, GOLD = 0xc98a2e, WOOD = 0x32172c;

/** What one sees through the glass: rows of machines in warm light. @param {Kit} K */
const insidePicture = (K) => K.picture(1200, 420, (g, w, h) => {
  const r = g.createLinearGradient(0, 0, 0, h);
  for (const [at, c] of /** @type {[number, string][]} */ ([[0, "#ff9c3a"], [0.35, "#ffb84f"], [0.7, "#e2582f"], [1, "#6d1c3c"]])) r.addColorStop(at, c);
  g.fillStyle = r; g.fillRect(0, 0, w, h);
  g.fillStyle = "#fff3c9"; for (let x = 40; x < w; x += 150) g.fillRect(x, 26, 88, 9); // ceiling lights
  const cols = ["#35d6ff", "#ff4f9e", "#7dff6a", "#ffe45a", "#b07cff"];
  for (const [n, y, k] of [[17, 0.27, 0.55], [11, 0.4, 1]]) for (let i = 0; i < n; i++) { // a row at the back, a row in front
    const cw = w / n, x = i * cw + cw * 0.12, b = cw * 0.76, top = h * y, c = cols[(i * 3 + n) % 5];
    g.fillStyle = k < 1 ? "#8c2f33" : "#2a1030"; g.fillRect(x, top, b, h - top);
    g.fillStyle = c; g.fillRect(x + b * 0.06, top + 5, b * 0.88, h * 0.055 * k + 6);
    g.fillStyle = cols[(i + 2) % 5]; g.fillRect(x + b * 0.14, top + h * 0.12 * k + 6, b * 0.72, h * 0.2 * k);
    g.fillStyle = "#ffffff99"; g.fillRect(x + b * 0.2, top + h * 0.14 * k + 6, b * 0.22, h * 0.05 * k);
    g.fillStyle = k < 1 ? "#6d2230" : "#170a20"; g.fillRect(x - 3, top + h * 0.36 * k + 8, b + 6, h * 0.05);
  }
  g.fillStyle = "#ffffff14"; for (const x of [90, 460, 640, 1010]) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 70, h); g.lineTo(x + 230, 0); g.lineTo(x + 160, 0); g.fill(); } // shine on the glass
});

/** The edge of the arcade's roof: how wide, its top and its front. */
export const ROOF = { w: 11, y: 5.92, z: 0.3 };
/** The arcade: brick front, a double door, two windows, the box of the code board with its bulbs.
 * @param {Kit} K @param {any} board where the code board hangs @returns {(k: number) => void} the door: 0 shut .. 1 open */
export function front(K, board) {
  const wide = 10.8, tall = 5.66, door = 2.3, high = 2.12;
  const top = high + 0.14, side = (wide - door - 0.1) / 2, hall = 1.35; // a hole in the wall for the door, and a small hall behind it
  K.brick(null, wide, tall - top, 0.6, 0x2b1b42, 0, (tall + top) / 2, -0.3);
  for (const s of [-1, 1]) K.brick(null, side, top, 0.6, 0x2b1b42, s * (wide - side) / 2, top / 2, -0.3);
  K.box(null, ROOF.w, 0.26, 0.9, 0x3a2c58, 0, ROOF.y - 0.13, ROOF.z - 0.45); K.box(null, wide, 0.12, 0.7, 0x241a34, 0, tall - 0.12, -0.1);
  for (const s of [-1, 1]) K.box(null, (wide - door - 0.5) / 2, 0.36, 0.16, 0x2b2140, (s * (wide + door + 0.5)) / 4, 0.18, 0.06);
  const inside = K.sheet(5, { map: insidePicture(K), mirror: true });
  inside.set(0, null, { w: door + 0.1, h: top, x: 0, y: top / 2 + 0.03, z: -hall, uv: [0.36, 0, 0.64, 1] });
  inside.wire(0, 0xffffff, { power: "sign", i: 9, off: 0.05 });
  for (const s of [-1, 1]) { K.box(null, 0.22, high + 0.24, 0.18, 0x8c2440, s * (door / 2 + 0.11), high / 2 + 0.1, 0); K.box(null, 0.1, top, hall, 0x6d2230, s * (door / 2 + 0.06), top / 2, -hall / 2 - 0.08); }
  K.box(null, door + 0.44, 0.12, 0.18, 0x8c2440, 0, high + 0.16, 0); K.box(null, door + 0.1, 0.06, hall, 0x5a2030, 0, 0.05, -hall / 2 - 0.08); K.box(null, door + 0.1, 0.1, hall, 0x8c4a30, 0, high + 0.1, -hall / 2 - 0.08);
  const swing = leaves(K, inside, door, high);
  for (const x of [-1.31, 1.31]) K.shine("box", null, [0.06, high + 0.05, 0.06], 0xff4f9e, x, high / 2 + 0.08, 0.13, { power: "sign", i: 0, off: 0.12 }); // neon beside the door
  K.box(null, 2.9, 0.1, 0.5, 0x4a4066, 0, 0.05, 0.35); // the step
  for (const [i, x] of [[1, -2.95], [2, 2.95]]) {
    const w = 2.0, h = 1.22, y = 1.24;
    K.box(null, w + 0.22, h + 0.22, 0.14, WOOD, x, y, 0); K.box(null, w + 0.4, 0.09, 0.3, 0x4a4066, x, y - h / 2 - 0.12, 0.1);
    inside.set(i, null, { w, h, x, y, z: 0.08, uv: i === 1 ? [0, 0.12, 0.37, 0.95] : [0.63, 0.12, 1, 0.95] });
    inside.wire(i, 0xffffff, { power: "sign", i: 9, off: 0.05, k: 0.86 });
    for (const s of [-1, 1]) K.box(null, 0.055, h, 0.05, WOOD, x + (s * w) / 6, y, 0.11);
  }
  // the code board: a deep box on two iron arms, with a chase of bulbs round the letters
  const { w, h } = BOARD, deep = 0.72;
  K.box(board, w, h, deep, 0x4a1226, 0, 0, -deep / 2); K.box(board, w + 0.2, 0.11, deep + 0.16, GOLD, 0, h / 2, -deep / 2 + 0.02); K.box(board, w + 0.2, 0.11, deep + 0.16, GOLD, 0, -h / 2, -deep / 2 + 0.02);
  K.shine("box", board, [w - 0.06, h - 0.1, 0.02], 0x190a14, 0, 0, 0.005, { off: 1 });
  for (const s of [-1, 1]) K.rod([s * 3.2, 2.91 + h / 2, 0.75], [s * 3.0, 4.35, 0.02], 0.025, IRON);
  const x0 = w / 2 - 0.14, y0 = h / 2 - 0.14, nx = 27, ny = 5, at = [];
  for (let i = 0; i < nx; i++) at.push([-x0 + (2 * x0 * i) / nx, y0]);
  for (let i = 0; i < ny; i++) at.push([x0, y0 - (2 * y0 * i) / ny]);
  for (let i = 0; i < nx; i++) at.push([x0 - (2 * x0 * i) / nx, -y0]);
  for (let i = 0; i < ny; i++) at.push([-x0, -y0 + (2 * y0 * i) / ny]);
  const dead = [6, 31, 47]; // nobody has changed these for years
  at.forEach(([x, y], i) => K.shine("ball", board, [0.052, 0.052, 0.04], 0xffd98a, x, y, 0.04, { power: "chase", i, off: 0.14, k: dead.includes(i) ? 0.14 : 1 }));
  // the one lamp that never goes out, over the door
  K.box(null, 0.9, 0.05, 0.3, IRON, 0, 2.1, 0.62); K.shine("box", null, [0.7, 0.04, 0.18], 0xffe2a8, 0, 2.065, 0.62, { off: 1 });
  return swing;
}

/** The two leaves of the door: frames, handles and the glass, rectangles 3 and 4 of the sheet. They swing inwards. @param {Kit} K @param {any} glass @param {number} wide @param {number} high */
function leaves(K, glass, wide, high) {
  const { THREE } = K, w = wide / 2, bars = /** @type {[number, number, number, number, number, number, number][]} */ ([ // size, place from the hinge, colour
    [0.08, high, 0.1, 0.04, high / 2, 0.05, WOOD], [0.05, high, 0.1, w - 0.025, high / 2, 0.05, WOOD], [w, 0.1, 0.1, w / 2, 0.5, 0.05, WOOD], [w, 0.1, 0.1, w / 2, 0.05, 0.05, WOOD], [0.05, 0.5, 0.08, w - 0.16, 1.1, 0.12, 0xffc25a]]);
  const hinges = [-1, 1].map((s) => K.place(null, s * w, 0, 0.1)), o = K.keep(new THREE.InstancedMesh(K.keep(new THREE.BoxGeometry(1, 1, 1)), K.keep(K.solid()), bars.length * 2)), c = new THREE.Color();
  o.name = "door"; o.frustumCulled = false; o.layers.enable(MIRROR); K.scene.add(o);
  for (let i = 0; i < bars.length * 2; i++) o.setColorAt(i, c.set(bars[i % bars.length][6]));
  for (const i of [3, 4]) glass.wire(i, 0xffffff, { power: "sign", i: 9, off: 0.05 });
  let was = -1;
  const swing = (/** @type {number} */ k) => {
    if (k === was) return;
    was = k;
    hinges.forEach((h, n) => {
      const s = n ? -1 : 1; // from the hinge to the middle
      h.rotation.y = s * k * 1.5; h.updateMatrixWorld(true);
      bars.forEach(([bw, bh, bd, x, y, z], i) => o.setMatrixAt(n * bars.length + i, K.matrix(h, s * x, y, z, {}, [bw, bh, bd])));
      glass.set(3 + n, h, { w, h: high, x: (s * w) / 2, y: high / 2 + 0.03, z: 0.01, uv: n ? [0.5, 0, 0.62, 1] : [0.38, 0, 0.5, 1] });
    });
    o.instanceMatrix.needsUpdate = true;
  };
  swing(0);
  return swing;
}

/** The pillar with the QR posters and the lamp over them. @param {Kit} K @param {number} x @param {number} z its front */
export function pillar(K, x, z) {
  K.brick(null, 1.94, 3.5, 0.7, 0x4a2033, x, 1.75, z - 0.35); K.box(null, 2.06, 0.12, 0.84, 0x4a4066, x, 3.54, z - 0.35); K.box(null, 2.0, 0.28, 0.78, 0x2b2140, x, 0.14, z - 0.35);
  K.box(null, 0.62, 0.08, 0.2, IRON, x, 3.36, z + 0.42); K.rod([x, 3.42, z], [x, 3.38, z + 0.42], 0.025, IRON); K.shine("box", null, [0.5, 0.03, 0.12], 0xffe9bd, x, 3.31, z + 0.42, { power: "lamp", i: 1, off: 0.1 });
  for (const s of [-1, 1]) K.rod([x + s * 0.6, 3.5, z - 0.1], [x + s * 0.66, 6.6, z - 0.2], 0.014, DARK); // two cables; the Wi-Fi poster hangs on them
  for (const [s, h, r] of [[-1, 0.8, 0.75], [1, 0.8, -0.7]]) K.shine("box", null, [0.3, 0.1, 0.012], 0xd9cfae, x + s * 0.8, 2.96, z + 0.045, { rz: r * h, power: "sign", i: 9, off: 0.2 }); // tape
}

/** The case the games hang in, on two posts. @param {Kit} K @param {any} at its middle */
export function gamesCase(K, at) {
  const { w, h } = GAMES, y = at.position.y;
  K.box(at, w + 0.16, h + 0.16, 0.2, GOLD, 0, 0, -0.1); K.box(at, w + 0.34, 0.12, 0.36, 0x4a4066, 0, h / 2 + 0.12, -0.08);
  for (const s of [-1, 1]) K.can(at, 0.05, y - h / 2, IRON, s * 0.7, -h / 2 - (y - h / 2) / 2, -0.12);
  K.box(at, 0.7, 0.05, 0.05, IRON, w / 2 + 0.25, h * 0.36, -0.1); K.box(at, 0.7, 0.05, 0.05, IRON, w / 2 + 0.25, -h * 0.3, -0.1); // to the wall
}

/** Bins, bags, boxes, a cone. @param {Kit} K */
export function clutter(K) {
  const g = K.place(null, 4.72, 0, 4.4, -0.1), green = 0x1f6b62;
  K.box(g, 2.0, 0.84, 1.0, green, 0, 0.56, 0); K.box(g, 2.08, 0.07, 1.08, 0x2b8a7c, 0, 1.01, 0, { rx: 0.03 }); K.box(g, 2.06, 0.08, 1.06, 0x174a44, 0, 0.92, 0);
  for (const x of [-0.7, 0, 0.7]) K.box(g, 0.09, 0.72, 0.05, 0x174a44, x, 0.54, 0.52);
  for (const x of [-0.8, 0.8]) K.can(g, 0.1, 0.08, 0x15121c, x, 0.1, 0.36, { rz: PI / 2 });
  K.box(g, 0.46, 0.3, 0.02, 0xffc21a, -0.36, 0.6, 0.51);
  for (const [x, z, s] of [[3.42, 4.72, 0.3], [3.3, 4.3, 0.24]]) { K.ball(null, [s, s * 0.86, s], 0x1c1934, x, s * 0.72, z); K.taper(null, s * 0.5, s * 0.5, 0x1c1934, x, s * 1.66, z); }
  const crate = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ s, /** @type {number} */ ry) => {
    const c = K.place(null, x, y, z, ry);
    K.box(c, s * 0.92, s * 0.94, s * 0.92, 0x3a1c0a, 0, s / 2, 0);
    for (const h of [0.1, 0.5, 0.9]) K.box(c, s, s * 0.18, s, h === 0.5 ? 0x8a4a14 : 0x9a5418, 0, s * h, 0);
  };
  crate(-4.72, 0, 4.1, 0.56, 0.28); crate(-4.78, 0.56, 4.08, 0.36, -0.35); crate(-4.02, 0, 4.36, 0.4, 0.6);
  const cone = K.place(null, -3.36, 0, 4.75, 0.3);
  K.box(cone, 0.36, 0.04, 0.36, 0xd8481f, 0, 0.02, 0);
  K.taper(cone, 0.15, 0.5, 0xff5a14, 0, 0.29, 0); K.can(cone, 0.108, 0.09, 0xfff2dc, 0, 0.27, 0);
}

/** @param {Kit} K @param {number} x @param {number} y @param {number} z @param {number} ry @param {number} light 0 dark, else how bright @param {number} [color] */
function windowAt(K, x, y, z, ry, light, color = 0xffb95a) {
  const g = K.place(null, x, y, z, ry);
  K.box(g, 1.2, 1.6, 0.14, DARK, 0, 0, 0); K.box(g, 1.38, 0.12, 0.34, 0x4a4066, 0, -0.84, 0.1); K.box(g, 1.3, 0.12, 0.2, 0x4a4066, 0, 0.84, 0.04);
  K.shine("box", g, [1.0, 1.4, 0.02], light ? color : 0x2b3570, 0, 0, 0.075, { off: 1, k: light || 0.55 });
  K.box(g, 1.0, 0.06, 0.05, DARK, 0, 0.1, 0.1); K.box(g, 0.06, 1.4, 0.05, DARK, 0, 0, 0.1);
}

/** The houses on both sides and behind, with what hangs on them. @param {Kit} K @returns {any[]} where fans turn */
export function houses(K) {
  K.brick(null, 3, 12, 21, 0x5a2140, -6.9, 6, 4); K.brick(null, 3, 11, 21, 0x232c5c, 6.9, 5.5, 4);
  for (const s of [-1, 1]) K.box(null, 0.12, 0.3, 21, 0x2b2140, s * 5.36, 0.15, 4);
  // behind the arcade: seen above its roof on tall screens
  K.brick(null, 7.5, 8.4, 3, 0x2c2a5e, -3.2, 4.2, -6); K.box(null, 7.8, 0.3, 3.3, 0x3a3468, -3.2, 8.45, -6); K.brick(null, 6, 6.9, 3, 0x3a2458, 4.8, 3.45, -7.4); K.box(null, 6.3, 0.26, 3.3, 0x4a3468, 4.8, 6.95, -7.4);
  for (const [x, y, k] of [[-5.6, 7.3, 0.9], [-3.9, 7.3, 0], [-2.2, 7.3, 0.6], [-0.6, 7.3, 0]]) windowAt(K, x, y, -4.44, 0, k);
  for (const a of [-0.4, 0.4]) for (const b of [-0.35, 0.35]) K.can(null, 0.05, 1, IRON, 3.2 + a, 7.5, -7.4 + b); // a water tank
  K.can(null, 0.72, 1.15, 0x7a4a36, 3.2, 8.5, -7.4); K.can(null, 0.76, 0.08, IRON, 3.2, 8.2, -7.4); K.can(null, 0.76, 0.08, IRON, 3.2, 8.8, -7.4); K.can(null, 0.5, 0.2, 0x4a3040, 3.2, 9.15, -7.4);
  K.can(null, 0.03, 1.8, DARK, -1.2, 9.4, -6); for (const y of [9.6, 9.9, 10.1]) K.box(null, 1.0 - (y - 9.6), 0.04, 0.04, DARK, -1.2, y, -6);

  windowAt(K, -5.38, 5.25, 1.55, PI / 2, 1); windowAt(K, 5.38, 5.6, 1.4, -PI / 2, 0.8, 0x4a63d8); windowAt(K, -5.38, 5.0, 5.4, PI / 2, 0); windowAt(K, 5.38, 5.4, 5.6, -PI / 2, 0.9);
  for (const [x, z] of [[5.24, 0.42], [-5.24, 4.05], [5.22, 6.6]]) { K.can(null, 0.085, 11, 0x5a5078, x, 5.5, z); for (let y = 0.9; y < 11; y += 1.9) K.can(null, 0.125, 0.11, 0x7a6f98, x, y, z); }
  const fans = [];
  for (const [x, y, z, ry] of [[-5.38, 4.05, 2.35, PI / 2], [5.38, 3.5, 4.9, -PI / 2]]) {
    const g = K.place(null, x, y, z, ry);
    K.box(g, 0.95, 0.68, 0.55, 0x8a86a8, 0, 0, 0.28); K.can(g, 0.26, 0.04, DARK, -0.12, 0, 0.56, { rx: PI / 2 }); K.box(g, 0.14, 0.4, 0.03, 0x5a5678, 0.33, 0, 0.56);
    fans.push(K.place(g, -0.12, 0, 0.6));
  }
  // a fire escape on the right, for wide and tall screens
  const e = K.place(null, 5.4, 0, 4.2, -PI / 2);
  for (const y of [5.0, 7.4]) {
    K.box(e, 3.0, 0.07, 0.8, IRON, 0, y, 0.42); K.box(e, 3.0, 0.05, 0.05, IRON, 0, y + 0.85, 0.8);
    for (let i = 0; i <= 9; i++) K.box(e, 0.035, 0.85, 0.035, IRON, -1.5 + i / 3, y + 0.42, 0.8);
  }
  K.box(e, 3.2, 0.06, 0.4, IRON, 0, 6.2, 0.35, { rz: 0.85 });
  K.box(null, 0.08, 2.1, 1.1, 0x4a5a9a, 5.36, 1.05, 7.1); K.box(null, 0.1, 0.05, 0.3, GOLD, 5.3, 1.05, 6.75); // a back door
  return fans;
}

/** A hanging cable. @param {Kit} K @param {number[]} a @param {number[]} b @param {number} sag @param {number} n @param {number} r @param {(p: number[], i: number) => void} [each] */
function cable(K, a, b, sag, n, r, each) {
  let was = a;
  for (let i = 1; i <= n; i++) {
    const t = i / n, p = [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t - (k === 1 ? Math.sin(t * PI) * sag : 0));
    K.rod(was, p, r, DARK);
    if (i < n) each?.(p, i);
    was = p;
  }
}

/** Cables across the alley, and a string of coloured bulbs. @param {Kit} K @returns {any[]} where the bulbs over the arcade hang, for the frame of the picture */
export function cables(K) {
  const cols = [0xffd98a, 0xff7fae, 0x7fe6ff];
  /** @type {any[]} */ const at = [];
  const bulbs = (/** @type {number[]} */ p, /** @type {number} */ i) => {
    K.can(null, 0.03, 0.06, DARK, p[0], p[1] - 0.05, p[2]);
    K.shine("ball", null, [0.075, 0.085, 0.075], cols[i % 3], p[0], p[1] - 0.14, p[2], { power: "sign", i: 8, off: 0.16 });
  };
  cable(K, [-5.4, 5.72, 2.5], [5.24, 6.05, 0.52], 0.42, 15, 0.016, (p, i) => { bulbs(p, i); for (const dy of [0.02, -0.23]) at.push(new K.THREE.Vector3(p[0], p[1] + dy, p[2])); }); cable(K, [5.4, 7.4, 4.4], [-5.4, 7.1, 5.6], 0.7, 14, 0.016, bulbs);
  cable(K, [-5.4, 7.4, 0.8], [5.4, 6.9, 0.4], 0.7, 10, 0.022); cable(K, [2.75, 4.1, 0.1], [5.24, 4.9, 0.42], 0.4, 7, 0.018);
  return at;
}

/** The cat on the bin. @param {Kit} K @param {number} x @param {number} y @param {number} z */
export function cat(K, x, y, z) {
  const { THREE } = K, fur = K.solid({ color: 0x2a2440 }), eye = K.flat({ color: 0xffe45a });
  K.ball(null, [0.17, 0.15, 0.25], 0x2a2440, x + 0.12, y + 0.14, z - 0.04, { ry: 1.2 }); K.ball(null, [0.12, 0.14, 0.12], 0x2a2440, x - 0.04, y + 0.15, z + 0.02);
  const head = new THREE.Object3D(), ball = K.keep(new THREE.SphereGeometry(1, 12, 9));
  head.position.set(x - 0.08, y + 0.3, z + 0.06); K.scene.add(head);
  const add = (/** @type {any} */ g, /** @type {any} */ m, /** @type {number[][]} */ at, /** @type {number[]} */ s) => {
    const o = K.keep(new THREE.InstancedMesh(K.keep(g), K.keep(m), at.length));
    at.forEach((p, i) => o.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion(), new THREE.Vector3(...s))));
    o.frustumCulled = false; head.add(o);
    return o;
  };
  add(ball, fur, [[0, 0, 0]], [0.125, 0.11, 0.11]); add(new THREE.ConeGeometry(1, 1, 4), fur, [[-0.07, 0.115, 0], [0.07, 0.115, 0]], [0.042, 0.1, 0.03]);
  const eyes = add(ball, eye, [[-0.046, 0.015, 0.098], [0.046, 0.015, 0.098]], [0.021, 0.026, 0.02]);
  const tail = K.mesh(new THREE.TorusGeometry(0.15, 0.03, 6, 12, 2.4), fur);
  tail.position.set(x + 0.36, y + 0.06, z + 0.04);
  /** @type {number[] | null} */ let seen = null;
  let yaw = -0.5;
  return {
    /** Look at a place on the ground, or at nothing. @param {number[] | null} at [x, z] */
    look(at) { seen = at; },
    /** @param {number} t @param {number} dt @param {boolean} still */
    tick(t, dt, still) {
      const idle = -0.45 + Math.round(Math.sin(t * 0.31)) * 0.5, to = seen ? Math.atan2(seen[0] - head.position.x, seen[1] - head.position.z) : still ? -0.45 : idle;
      yaw += (Math.max(-1.7, Math.min(1.3, to)) - yaw) * (still ? 1 : Math.min(1, dt * 5));
      head.rotation.y = yaw; eyes.visible = still || t % 4.3 > 0.13; tail.rotation.z = still ? 0 : Math.sin(t * 1.3) * 0.12;
    },
  };
}

/** Steam from a grate, behind everything that is read: drawn puffs, as in a comic. @param {Kit} K @param {number} x @param {number} z */
export function steam(K, x, z) {
  const map = K.picture(128, 128, (g) => { g.fillStyle = "#fff"; for (const [a, b, r] of [[44, 74, 30], [80, 78, 32], [62, 48, 32], [92, 52, 20], [32, 50, 17]]) { g.beginPath(); g.arc(a, b, r, 0, 7); g.fill(); } });
  const n = 6, s = K.sheet(n, { map, see: true, order: 3, look: { glow: true } });
  K.box(null, 0.7, 0.03, 0.4, IRON, x, 0.015, z);
  return (/** @type {number} */ t) => {
    for (let i = 0; i < n; i++) {
      const a = (t * 0.13 + i / n) % 1, w = 0.28 + a * 0.9;
      s.set(i, null, { w, h: w, x: x + Math.sin(a * 4 + i) * 0.22 * a, y: 0.15 + a * 2.5, z, rz: i + a }); s.paint(i, 0.5, 0.44, 0.75, 0.3 * Math.sin(a * PI));
    }
  };
}

/** The fans of the air conditioners. @param {Kit} K @param {any[]} at */
export function fans(K, at) {
  const { THREE } = K, o = K.keep(new THREE.InstancedMesh(K.keep(new THREE.BoxGeometry(0.46, 0.08, 0.03)), K.keep(K.solid({ color: 0xb8b4d0 })), at.length)), m = new THREE.Matrix4();
  o.frustumCulled = false; K.scene.add(o);
  return (/** @type {number} */ t) => { at.forEach((p, i) => o.setMatrixAt(i, m.makeRotationZ(t * 5 + i).premultiply(p.matrixWorld))); o.instanceMatrix.needsUpdate = true; };
}

/** Night above the roofs. @param {Kit} K */
export function sky(K) {
  const { THREE, rnd } = K;
  const m = new THREE.MeshBasicMaterial({ fog: false, side: THREE.BackSide, map: K.picture(16, 512, (g, w, h) => {
    const r = g.createLinearGradient(0, 0, 0, h);
    for (const [at, c] of /** @type {[number, string][]} */ ([[0, "#0b0a26"], [0.3, "#1a1450"], [0.5, "#5a2272"], [1, "#5a2272"]])) r.addColorStop(at, c);
    g.fillStyle = r; g.fillRect(0, 0, w, h);
  }) });
  m.userData.look = { sky: true };
  K.mesh(new THREE.SphereGeometry(60, 24, 16), m);
  const moon = K.mesh(new THREE.CircleGeometry(1.5, 32), K.flat({ color: 0xfff0cc, fog: false }));
  moon.position.set(8.2, 14.2, -30);
  const stars = K.sheet(46, { map: K.glowPicture(), add: true });
  for (let i = 0; i < 46; i++) {
    const w = 0.3 + rnd() * 0.35, k = 0.5 + rnd() * 0.5;
    stars.set(i, null, { w, h: w, x: (rnd() - 0.5) * 44, y: 9.5 + rnd() * 15, z: -31 });
    stars.paint(i, k, k * 0.94, k * 0.84);
  }
}

/**
 * Wet ground: asphalt with puddles that mirror what is above them. The mirror is a small picture of the same scene upside down and squashed (so that a low
 * puddle still catches the sign), drawn before each frame; the puddles show it sharp, the wet asphalt around them as smears.
 * @param {Kit} K
 */
export function wetGround(K) {
  const { THREE, rnd } = K, SQUASH = 0.5;
  const map = K.picture(1024, 1024, (g, w) => {
    g.fillStyle = "#151226"; g.fillRect(0, 0, w, w);
    for (let i = 0; i < 3800; i++) { const v = 20 + rnd() * 34; g.fillStyle = `rgba(${v},${v * 0.9},${v * 1.5},.5)`; g.fillRect(rnd() * w, rnd() * w, 2 + rnd() * 5, 2 + rnd() * 3); }
    g.strokeStyle = "#100c1c"; g.lineWidth = 3;
    for (let i = 0; i < 12; i++) { let x = rnd() * w, y = rnd() * w; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 6; k++) g.lineTo((x += (rnd() - 0.5) * 150), (y += rnd() * 50)); g.stroke(); }
  });
  const target = K.keep(new THREE.WebGLRenderTarget(8, 8, { depthBuffer: true, generateMipmaps: false }));
  const uni = { uMir: { value: target.texture }, uRes: { value: new THREE.Vector2(1, 1) }, uT: { value: 0 } };
  const m = K.solid({ map });
  m.onBeforeCompile = (/** @type {any} */ s) => {
    Object.assign(s.uniforms, uni);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vWet;").replace("#include <project_vertex>", "#include <project_vertex>\nvWet = (modelMatrix * vec4(transformed, 1.0)).xz;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\n${WET_PARS}`).replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${WET_BODY}`)
      .replace("#include <dithering_fragment>", "#include <dithering_fragment>\noNrm.z = fract(oNrm.z + wtPud * 0.31);"); // the rim of a puddle gets its ink line
  };
  const floor = K.mesh(new THREE.PlaneGeometry(26, 22), m, { order: -10 });
  floor.rotation.x = -PI / 2; floor.position.z = 5; floor.name = "ground";
  const eye = new THREE.PerspectiveCamera(), flip = new THREE.Matrix4().makeScale(1, -SQUASH, 1), side = new THREE.Matrix4().makeScale(-1, 1, 1);
  eye.matrixWorldAutoUpdate = false; eye.layers.set(MIRROR);
  return {
    target, material: m,
    /** After the Comic look has patched the materials: this one is a program of its own. */
    sealed() { m.customProgramCacheKey = () => "comic:wet"; },
    /** @param {number} w @param {number} h of the whole picture in real pixels */
    resize(w, h) { uni.uRes.value.set(w, h); target.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1)); },
    /** Draw the mirror. Turned over sideways too, so that front faces stay front faces. @param {any} renderer @param {any} camera @param {number} t */
    draw(renderer, camera, t) {
      uni.uT.value = t;
      camera.updateMatrixWorld();
      eye.projectionMatrix.copy(camera.projectionMatrix); eye.projectionMatrix.elements[8] *= -1; eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
      eye.matrixWorldInverse.copy(camera.matrixWorldInverse).premultiply(side).multiply(flip); eye.matrixWorld.copy(eye.matrixWorldInverse).invert();
      renderer.setRenderTarget(target); renderer.setClearColor(0x120b26, 1);
      renderer.render(K.scene, eye);
      renderer.setRenderTarget(null);
    },
  };
}
const WET_PARS = /* glsl */ `
uniform sampler2D uMir; uniform vec2 uRes; uniform float uT; varying vec2 vWet;
float wtH(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float wtN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(wtH(i), wtH(i + vec2(1.0, 0.0)), f.x), mix(wtH(i + vec2(0.0, 1.0)), wtH(i + vec2(1.0, 1.0)), f.x), f.y); }
float wtPuddle(vec2 p, vec2 c, vec2 r) { vec2 d = (p - c) / r; return 1.0 - dot(d, d); }
`;
const WET_BODY = /* glsl */ `
float wtE = -1.0; // puddles: a few ellipses with a ragged rim
wtE = max(wtE, wtPuddle(vWet, vec2(-1.5, 4.55), vec2(1.75, 0.42))); wtE = max(wtE, wtPuddle(vWet, vec2(1.9, 4.95), vec2(1.35, 0.3)));
wtE = max(wtE, wtPuddle(vWet, vec2(0.3, 1.55), vec2(1.3, 0.42))); wtE = max(wtE, wtPuddle(vWet, vec2(-3.4, 1.7), vec2(0.9, 0.4)));
wtE = max(wtE, wtPuddle(vWet, vec2(3.3, 2.6), vec2(0.8, 0.45))); wtE = max(wtE, wtPuddle(vWet, vec2(-0.4, 6.4), vec2(2.4, 0.5)));
wtE += (wtN(vWet * vec2(2.2, 4.0)) - 0.5) * 0.9;
float wtPud = smoothstep(0.0, fwidth(wtE) + 0.01, wtE);
vec2 wtUv = gl_FragCoord.xy / uRes; wtUv.x = 1.0 - wtUv.x;
vec2 wtR = vec2(wtN(vWet * vec2(3.0, 16.0) + vec2(uT * 0.35, uT * 0.5)) - 0.5, wtN(vWet * vec2(2.0, 11.0) - uT * 0.4) - 0.5);
vec3 wtC = vec3(0.0);
for (int i = 0; i < 6; i++) { // sharp in a puddle, a smear on wet asphalt
  float k = float(i) / 5.0 - 0.35;
  wtC += texture2D(uMir, wtUv + wtR * mix(vec2(0.03, 0.05), vec2(0.006, 0.012), wtPud) + vec2(0.0, k * mix(0.11, 0.004, wtPud))).rgb;
}
wtC = pow(wtC / 6.0, vec3(2.2));
diffuseColor.rgb *= mix(1.0, 0.35, wtPud);
totalEmissiveRadiance += wtC * mix(0.2, 0.85, wtPud);
`;
