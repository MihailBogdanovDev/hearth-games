// @ts-check
// Finishers that move both bodies (docs/42 §8), the pure part: where each of the two is drawn and how it is turned, `t` seconds into the 2.5 s scene the server holds the fight for
// (cine.js). The poses and heights are in the two clips (tools/blender/moves_fight.py), whose time is the scene's; the blow lands at ULT_IMPACT_S. An animal without a scene keeps
// the plain one: his finisher clip against a victim who holds the hit pose (anim3d.js).
import { STAGE_HALF, ULT_IMPACT_S, sideCam } from "./cam3d.js";
import { keysAt } from "./layer.js";

/** How long the scene is, s (server.js ULT_FREEZE). */
export const SCENE_S = 2.5;
/** Where things are along the fight, m, forward = from him to the other one: `a` / `d` where the game has the two, `w` where they go down (off the wall: he lies with his head to it), `far` how far they roll (backward when a wall is near), `blow` where the tail meets him.
 * @typedef {{ a: number, d: number, w: number, far: number, blow: number }} Marks */
/** `t` s; `x` a place out of the marks; `y` m lifted; `roll` degrees, + to his right, about a line ROLL_H up; `tail` as in layer.js; `ease` how the stretch that ends here is run
 * @typedef {{ t: number, x: (m: Marks) => number, y?: number, roll?: number, tail?: import("./layer.js").LayerKey["tail"], ease?: import("./layer.js").LayerKey["ease"] }} SceneKey */
/** @typedef {{ x: number, y: number, roll: number, yaw: number, clip: string, hit: boolean, tail: import("./layer.js").Tail | null }} Placed `hit` the one it is done to; `yaw` +1 / -1 the way he faces */
/** @typedef {{ clip: string, keys: SceneKey[] }} Part */

const k = 1 / 30; // the keys are written in ticks, as the clips are
/** Hips to hips when the tail meets him; how far the two bodies are apart on the mat; the longest way they roll; how far the blow carries him; his head when he lies with it to the wall. */
const TAIL = 1.45, APART = 0.9, FAR = 1.5, BATTED = 0.7, HEAD_ROOM = 0.8;
/** @type {Partial<Record<string, { att: Part, def: Part }>>} */
export const SCENES = {
  snaps: {
    att: { clip: "SNP_Spin_A", keys: [
      { t: 0, x: (m) => m.a },
      { t: 5 * k, x: (m) => m.w - APART, tail: { yaw: 0, pitch: -66, curl: 0 }, ease: "out" },
      { t: 9 * k, x: (m) => m.w - APART, y: 0.18, tail: { yaw: 0, pitch: -60, curl: 0 } },
      { t: 18.5 * k, x: (m) => m.w - APART + m.far, y: 0.22, roll: 360, tail: { yaw: 8, pitch: -78, curl: 15 } },
      { t: 28 * k, x: (m) => m.w - APART, y: 0.2, roll: 720, tail: { yaw: 0, pitch: -66, curl: 0 } },
      { t: 31 * k, x: (m) => m.w - APART, roll: 720, tail: { yaw: 0, pitch: -40, curl: 0 } },
      { t: 37 * k, x: (m) => m.w - APART, roll: 720, tail: { yaw: 0, pitch: -14, curl: 0 } },
      { t: 40 * k, x: (m) => m.w - APART, roll: 720, tail: { yaw: 0, pitch: -14, curl: 0 } },
      { t: 45 * k, x: (m) => m.blow - TAIL, roll: 720, tail: { yaw: 0, pitch: 4, curl: 0 }, ease: "lin" },
      { t: 53.4 * k, x: (m) => m.blow - TAIL, roll: 720, tail: { yaw: -30, pitch: 0, curl: -40 } },
      { t: 56.4 * k, x: (m) => m.blow - TAIL, roll: 720, tail: { yaw: -32, pitch: -14, curl: -45 }, ease: "lin" },
      { t: ULT_IMPACT_S, x: (m) => m.blow - TAIL, roll: 720, tail: { yaw: 19, pitch: -7, curl: 0 }, ease: "in" },
      { t: 61 * k, x: (m) => m.blow - TAIL, roll: 720, tail: { yaw: 25, pitch: -20, curl: 40 }, ease: "out" },
      { t: 66 * k, x: (m) => m.blow - TAIL, roll: 720, tail: { yaw: 0, pitch: -14, curl: 0 } },
      { t: 70 * k, x: (m) => m.a, roll: 720, tail: { yaw: -10, pitch: -12, curl: -20 } },
      { t: SCENE_S, x: (m) => m.a, roll: 720 },
    ] },
    def: { clip: "SNP_Spin_B", keys: [
      { t: 0, x: (m) => m.d },
      { t: 6 * k, x: (m) => m.d },
      { t: 9 * k, x: (m) => m.w, y: 0.15 },
      { t: 18.5 * k, x: (m) => m.w + m.far, y: 0.2, roll: -360 },
      { t: 28 * k, x: (m) => m.w, y: 0.18, roll: -720 },
      { t: 31 * k, x: (m) => m.w, roll: -720 },
      { t: ULT_IMPACT_S, x: (m) => m.blow, roll: -720, ease: "lin" },
      { t: 68 * k, x: (m) => m.d - 0.12 * (m.d - m.blow), roll: -720, ease: "lin" },
      { t: 72 * k, x: (m) => m.d, roll: -720, ease: "out" },
      { t: SCENE_S, x: (m) => m.d, roll: -720 },
    ] },
  },
};

/** @param {number} a @param {number} d both seen along the way he faces @returns {Marks} */
function marksOf(a, d) {
  const w = Math.min(d, STAGE_HALF - HEAD_ROOM), ahead = STAGE_HALF - HEAD_ROOM - w, behind = w - APART + STAGE_HALF;
  return { a, d, w, far: ahead >= 1.2 || ahead > behind ? Math.min(FAR, Math.max(0, ahead)) : -Math.min(FAR, Math.max(0, behind)), blow: Math.max(d - BATTED, TAIL - STAGE_HALF - 0.2) };
}

/** One body of a finisher's scene. @param {string} char the attacker's animal @param {"att" | "def"} who @param {number} t s into the scene
 * @param {{ att: number, def: number, dir: 1 | -1 }} spots where the game has the two, and the way he faces @returns {Placed | null} null for an animal without a scene */
export function sceneAt(char, who, t, spots) {
  const part = Object.hasOwn(SCENES, char) ? SCENES[char]?.[who] : null; if (!part) return null;
  const { dir } = spots, m = marksOf(spots.att * dir, spots.def * dir), at = Math.max(0, Math.min(SCENE_S, t));
  const now = keysAt(part.keys.map((q) => ({ p: q.t, body: { near: q.x(m), y: q.y ?? 0, roll: q.roll ?? 0 }, tail: q.tail, ease: q.ease })), at);
  return { x: now.body.near * dir, y: now.body.y, roll: now.body.roll, yaw: who === "att" ? dir : -dir, clip: part.clip, hit: who === "def", tail: now.tail };
}

/** The scene's own camera: the side view on the two where they are drawn (the plain finisher's orbit is made for bodies that stand still), wider while he is in the air. null without a scene.
 * @param {string} char @param {number} t @param {{ x: number }} att @param {{ x: number }} def @param {number} aspect */
export function sceneCam(char, t, att, def, aspect) {
  const spots = { att: att.x, def: def.x, dir: /** @type {1 | -1} */ (def.x >= att.x ? 1 : -1) }, a = sceneAt(char, "att", t, spots), d = sceneAt(char, "def", t, spots); if (!a || !d) return null;
  const up = Math.sin(Math.PI * Math.max(0, Math.min(1, (t - 1) / 1.3))) ** 2; // the throw
  return sideCam({ x: a.x, y: 0 }, { x: d.x, y: 1.2 * up }, { aspect });
}
