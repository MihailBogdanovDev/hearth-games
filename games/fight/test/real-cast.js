// The real cast without a picture: three itself, the skins' skeletons and the shipped clips. For tests that ask where a body part is.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { installDom } from "./three-stub.js";
import { parseGlb } from "../tools/glb.js";
import { readClips } from "../tools/glb-anim.js";

const T = /** @type {any} */ (globalThis).__FIGHT_THREE__ = await import("../vendor/three.bundle.min.js");
installDom();
const { createActors, CHARS } = await import("../screen/actors3d.js");

const here = (p) => fileURLToPath(new URL(p, import.meta.url)), file = (p) => parseGlb(readFileSync(here(p)));
export const meta = JSON.parse(readFileSync(here("../assets/clips.json"), "utf8"));
/** The clips as three's loader gives them (it drops the dot from "DEF-hand.L"). */
export const clips = Object.fromEntries(["anims", "poses"].flatMap((f) => Object.entries(readClips(file(`../assets/${f}.glb`)))).map(([name, c]) => [name, new T.AnimationClip(name, -1, c.tracks.map((t) => {
  const node = t.node.replace(".", "");
  return t.path === "rotation" ? new T.QuaternionKeyframeTrack(`${node}.quaternion`, c.times, t.values) : new T.VectorKeyframeTrack(`${node}.position`, c.times, t.values);
}))]));
/** A skin's skeleton without its meshes. */
const bones = (char) => {
  const J = file(`../assets/crew3d_v2/${char}_skin.glb`).json;
  const N = J.nodes.map((n) => { const o = new T.Bone(); o.name = (n.name ?? "").replace(".", ""); if (n.translation) o.position.fromArray(n.translation); if (n.rotation) o.quaternion.fromArray(n.rotation); if (n.scale) o.scale.fromArray(n.scale); if (n.extras) o.userData = { ...n.extras }; return o; });
  J.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => N[i].add(N[c])));
  const scene = new T.Group(); J.scenes[J.scene ?? 0].nodes.forEach((i) => scene.add(N[i])); return scene;
};
export const skins = Object.fromEntries(CHARS.map((c) => [c, { scene: bones(c) }])), v2 = new Set(CHARS);
export const fighter = (id, char, x, facing, extra = {}) => ({ id, char, side: id, team: id, x, y: 0, facing, state: "idle", move: null, mt: 0, hpPct: 100, red: 0, guard: 100, ult: 0, combo: 0, active: true, ...extra });
export const state = (a, b) => ({ phase: "match", mode: "duel", match: { round: 1, phase: "fight", result: null }, fighters: [a, b], projectiles: [] });
export const mk = () => { const scene = new T.Scene(); return { scene, cast: createActors({ scene, assets: { skins, clips, meta, v2 } }) }; };
export const spot = (cast, id, name) => { const h = cast.actors.get(id).holder; h.updateMatrixWorld(true); return new T.Vector3().setFromMatrixPosition(h.getObjectByName(name).matrixWorld); };
export const DT = 1 / 60;
export { T, CHARS };
