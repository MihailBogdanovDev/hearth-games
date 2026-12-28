// @ts-check
// What stands on the fork roads (docs/41 §3, §4): a gate over each with the road's name, the face of whoever lives there
// and a lamp on top, and the debris of a sprung trap. The lamp over the trapped road flickers once the state holds the clue.
// The screen knows nothing about a trap before that.

import { THREE } from "./three.js";
import { toThree } from "./cam3d.js";
import { drawFace, faceImage } from "./hud.js";
import { pointAt, wallOffset } from "../road.js";
import { ROADS } from "../route.js";
import { TRAP_S, DEBRIS_LEN } from "../tuning.js";

/** @typedef {import('../road.js').Road} Road */
/** @typedef {import('../route.js').Route} Route */

const GATE_S = 3;                                 // m into the fork road
const BOARD_W = 12, BOARD_H = 3.6, BOARD_Y = 6.4; // high enough to pass over the camera
const OFF = 0.08, EVERY = 0.5;                    // the clue: the lamp is dark for 80 ms twice a second
const LIT = "#fff1a8", DARK = "#2a2614";
const CRATES = ["#d9822b", "#b5651d", "#e8a33d"];
const CRATE = 0.65;                               // how tall the crates stand for their width: the camera looks over them
/** Where the crates of a debris pile lie: [along, across (of the half road's middle), size]. */
const PILE = [[0.6, -1.8, 1.7], [0.9, 1.1, 1.2], [2.4, -0.2, 1.4], [3.1, 2.3, 1.5], [3.7, -2.4, 1.1], [4.6, 0.8, 1.8], [5.6, -1.3, 1.3], [6.3, 2, 1.1], [7.1, -2.2, 1.5], [7.4, 0.1, 1.2]];

/** Is a lamp lit? Every lamp is, but the trapped road's (`clue` = its side) goes dark now and then.
 * @param {number} clue @param {1 | -1} side @param {number} clock s */
export const lampLit = (clue, side, clock) => clue !== side || clock % EVERY >= OFF;

/** The board: road colour, the face at the left, the name. @param {keyof typeof ROADS} id */
function boardTexture(id) {
  const c = document.createElement("canvas");
  c.width = 640; c.height = 192;
  const g = /** @type {CanvasRenderingContext2D | null} */ (c.getContext("2d"));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (!g) return tex;
  const { name, home, color } = ROADS[id];
  const paint = () => {
    g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
    drawFace(g, home, 16, 16, 160);
    g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle"; g.font = "700 96px Rajdhani, system-ui, sans-serif";
    g.fillText(name, 412, 100, 430);
    tex.needsUpdate = true;
  };
  paint();
  const img = faceImage(home);
  if (img && !img.complete) img.addEventListener("load", paint, { once: true });
  return tex;
}

/** Gates on the course's fork legs, and the debris. @param {Route} route @param {any[]} legs the course's leg groups */
export function createSigns(route, legs) {
  const box = new THREE.BoxGeometry(1, 1, 1), plane = new THREE.PlaneGeometry(1, 1);
  const post = new THREE.MeshBasicMaterial({ color: "#2b2f38", toneMapped: false });
  const lit = new THREE.MeshBasicMaterial({ color: LIT, toneMapped: false, fog: false });
  const dark = new THREE.MeshBasicMaterial({ color: DARK, toneMapped: false, fog: false });
  const crates = CRATES.map((color) => new THREE.MeshLambertMaterial({ color }));
  /** @type {Map<string, any>} */ const boards = new Map();
  /** @type {any[]} */ const textures = [];
  const boardFor = (/** @type {keyof typeof ROADS} */ id) => {
    let m = boards.get(id);
    if (!m) { const map = boardTexture(id); textures.push(map); boards.set(id, m = new THREE.MeshBasicMaterial({ map, toneMapped: false })); }
    return m;
  };
  /** A box standing at the sim point (x, y), its middle `z` up, turned to heading `h`. */
  const block = (/** @type {any} */ parent, /** @type {any} */ mat, /** @type {{ x: number, y: number, h: number }} */ p,
    /** @type {number} */ z, /** @type {number} */ along, /** @type {number} */ up, /** @type {number} */ across) => {
    const m = new THREE.Mesh(box, mat), at = toThree(p.x, p.y, z);
    m.position.set(at.x, at.y, at.z); m.rotation.y = p.h; m.scale.set(along, up, across);
    parent.add(m);
    return m;
  };
  /** Per fork: its two lamps and the debris now standing there. */
  const forks = route.legs.flatMap((leg, i) => {
    if (leg.kind !== "fork") return [];
    const roads = { 1: /** @type {Road} */ (leg.left), "-1": /** @type {Road} */ (leg.right) };
    const lamps = /** @type {const} */ ([1, -1]).map((side) => {
      const road = roads[side], mid = pointAt(road, GATE_S, 0);
      for (const k of [1, -1]) block(legs[i], post, pointAt(road, GATE_S, k * (wallOffset(road, 0) + 0.1)), BOARD_Y / 2 + 1, 0.4, BOARD_Y + 2, 0.4);
      const board = new THREE.Mesh(plane, boardFor(/** @type {keyof typeof ROADS} */ (road.id))), at = toThree(mid.x - 0.3, mid.y, BOARD_Y);
      board.position.set(at.x, at.y, at.z); board.rotation.y = mid.h - Math.PI / 2; board.scale.set(BOARD_W, BOARD_H, 1); // faces the karts coming
      legs[i].add(board);
      const top = BOARD_Y + BOARD_H / 2 + 1;
      block(legs[i], post, mid, top, 0.4, 2, 2.6);
      return { side, mesh: block(legs[i], lit, { ...mid, x: mid.x - 0.3 }, top, 0.2, 1.5, 2) };
    });
    return [{ group: legs[i], roads, lamps, /** @type {any} */ debris: null, key: "" }];
  });

  return {
    /** @param {any[]} traps the state's traps @param {number} clock */
    sync(traps, clock) {
      forks.forEach((f, n) => {
        const t = traps[n] ?? {};
        for (const l of f.lamps) l.mesh.material = lampLit(t.clue ?? 0, l.side, clock) ? lit : dark;
        const key = t.debris && t.side ? `${t.side}:${t.debris}` : "";
        if (key === f.key) return;
        f.key = key;
        if (f.debris) f.group.remove(f.debris);
        f.debris = null;
        if (!key) return;
        const road = f.roads[/** @type {1 | -1} */ (t.side)];
        f.debris = new THREE.Group();
        PILE.forEach(([along, across, size], i) => {
          const p = pointAt(road, TRAP_S + (along / 8) * DEBRIS_LEN, t.debris * 3.5 + across);
          block(f.debris, crates[i % crates.length], { ...p, h: p.h + i }, (size * CRATE) / 2, size, size * CRATE, size);
        });
        f.group.add(f.debris);
      });
    },
    dispose() {
      box.dispose(); plane.dispose(); post.dispose(); lit.dispose(); dark.dispose();
      for (const m of crates) m.dispose();
      for (const m of boards.values()) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
