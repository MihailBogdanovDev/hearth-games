// actors3d.js with a stubbed three: the cast follows the state side-on (yaw from facing, lift from y), plays what anim3d picks, projectiles are small props, the Tag bench is hidden,
// the throw pair starts both bodies together, and the ult cinematic holds the hit pose.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeThree, installDom, stub, countDraws } from "./three-stub.js";
import { CLIPS_NEEDED, PAIR } from "../screen/anim3d.js";

class Action {
  constructor(clip) { this.clip = clip; this.time = 0; this.timeScale = 1; this.playing = false; }
  getClip() { return this.clip; } reset() { this.time = 0; this.weight = 1; return this; } setLoop() { return this; } play() { this.playing = true; return this; } isRunning() { return this.playing; }
  fadeIn() { return this; } fadeOut() { this.weight = 0; return this; } setEffectiveWeight(w) { this.weight = w; return this; } getEffectiveWeight() { return this.weight ?? 1; } // a fade is instant here
}
/** A mixer that really advances its actions (time += dt * timeScale), so the tests can read where a clip is. */
class FakeMixer {
  constructor() { this.actions = []; } clipAction(c) { const a = new Action(c); this.actions.push(a); return a; }
  update(dt) { for (const a of this.actions) if (a.playing) a.time = Math.min(a.clip.duration, a.time + dt * a.timeScale); } stopAllAction() {} uncacheRoot() {}
}
const baseThree = makeThree({});
const vec = () => ({ x: 1, y: 1, z: 1, set(x, y, z) { this.x = x; this.y = y; this.z = z; } });
/** A mesh and a skin that keep the numbers set on them (the glove test reads them). */
class SizedMesh extends baseThree.Mesh { constructor(g, m) { super(g, m); this.scale = vec(); this.position = vec(); } }
const rig = () => {
  const scene = new baseThree.Group(); scene.isRig = true;
  for (const name of ["DEF-handL", "DEF-handR", "DEF-thumb01L", "DEF-thumb02L", ...["index", "middle", "ring", "pinky"].flatMap((f) => [`DEF-f_${f}01L`, `DEF-f_${f}01R`, `DEF-f_${f}02L`]), "DEF-thumb01R"]) {
    const b = new baseThree.Group(); b.name = name; b.scale = vec(); scene.add(b);
  }
  return scene;
};
/** A root marked `real` gets three's own mixer (real crossfade weights); every other the fake one. */
const REAL = await import("../vendor/three.bundle.min.js");
const Mixer = function (root) { return root?.real ? new REAL.AnimationMixer(root) : new FakeMixer(); };
/** @type {any} */ (globalThis).__FIGHT_THREE__ = new Proxy(baseThree, { get: (t, k) => (k === "AnimationMixer" ? Mixer : k === "Mesh" ? SizedMesh : k === "cloneSkinned" ? (s) => (s.isRig === true ? s : t.cloneSkinned(s)) : t[k]) });
installDom();
const meta = JSON.parse(readFileSync(fileURLToPath(new URL("../assets/clips.json", import.meta.url)), "utf8"));
const { createActors, createProps, V2_HAND, CHARS, KIT, cornerOf, hasFingers, tintKit, yawOf, hipsDrift } = await import("../screen/actors3d.js");
const { THREE } = await import("../screen/three.js");

const clips = Object.fromEntries([...CLIPS_NEEDED, "FIST"].map((n) => [n, { name: n, duration: meta[n]?.dur ?? 1, tracks: [] }]));
const skins = Object.fromEntries(CHARS.map((c) => [c, { scene: stub() }]));
const fighter = (id, side, x, extra = {}) => ({ id, char: side === "a" ? "snaps" : "dart", side, team: side, x, y: 0, facing: side === "a" ? 1 : -1, state: "idle", move: null, mt: 0, hpPct: 100, red: 0, guard: 100, ult: 0, lastStand: null, combo: 0, active: true, hitOn: false, out: false, ...extra });
const state = (a = {}, b = {}, extra = {}) => ({ phase: "match", mode: "duel", match: { round: 1, phase: "fight", result: null }, fighters: [fighter("a", "a", -1, a), fighter("b", "b", 1, b)], projectiles: [], ...extra });
const mk = () => { const scene = new THREE.Scene(); return { scene, cast: createActors({ scene, assets: { skins, clips, meta } }) }; };
const step = (cast, st, n = 1, o = {}) => { for (let i = 0; i < n; i++) cast.sync(st, { dt: 1 / 60, ...o }); };

test("corners: side a is red, b is blue, by the shorts' kit mask", () => {
  assert.equal(cornerOf(0), "red"); assert.equal(cornerOf(1), "blue");
  assert.equal(KIT.red.shirt, 0xe5512f); assert.equal(KIT.blue.shirt, 0x5a78ee);
  assert.equal(typeof tintKit, "function");
});

test("a fighter with finger tracks keeps its fingers; any other clip gets the fist", () => {
  assert.equal(hasFingers({ tracks: [{ name: "DEF-f_index01L.quaternion" }] }), true);
  assert.equal(hasFingers({ tracks: [{ name: "DEF-hips.position" }] }), false);
  assert.equal(hasFingers(null), false);
});

test("facing -> yaw: +90 degrees toward +x (screen right), -90 toward -x, set side-on and flipping when the sides cross", () => {
  assert.equal(yawOf(1), Math.PI / 2); assert.equal(yawOf(-1), -Math.PI / 2);
  const { cast } = mk();
  step(cast, state());
  assert.equal(cast.actors.get("a").holder.rotation.y, Math.PI / 2, "a faces right");
  assert.equal(cast.actors.get("b").holder.rotation.y, -Math.PI / 2, "b faces left");
  assert.equal(cast.actors.get("a").holder.position.x, -1); assert.equal(cast.actors.get("b").holder.position.z, 0);
  // a cross-up: a is now on the right and faces left; the turn is quick, and lands exactly on -90
  step(cast, state({ x: 1.2, facing: -1 }, { x: -1.2, facing: 1 }), 24);
  assert.ok(Math.abs(cast.actors.get("a").holder.rotation.y - -Math.PI / 2) < 0.01 || Math.abs(cast.actors.get("a").holder.rotation.y - 3 * Math.PI / 2) < 0.01, `a turned to ${cast.actors.get("a").holder.rotation.y}`);
  // a cut (snap) sets it at once
  step(cast, state({ facing: 1 }), 1, { snap: true });
  assert.equal(cast.actors.get("a").holder.rotation.y, Math.PI / 2);
});

test("the jump height lifts the actor root (stripY clips carry no lift): the root follows y, the shadow stays on the ground and shrinks", () => {
  const { cast } = mk();
  step(cast, state());
  step(cast, state({ state: "air", y: 1.2 }, {}), 1);
  const a = cast.actors.get("a");
  assert.equal(a.holder.position.y, 1.2); assert.equal(cast.diag().a.y, 1.2);
  assert.equal(a.shadow.position.y, 0.015); assert.ok(a.shadow.scale.x < 1);
  step(cast, state(), 1);
  assert.equal(a.holder.position.y, 0);
});

test("the cast follows the state: idle, an attack retimed by anim3d, a jump handing over to the fall, a flinch from the hit event", () => {
  const { cast } = mk();
  step(cast, state());
  assert.deepEqual([cast.diag().a.clip, cast.diag().b.clip], ["FT_Idle", "FT_Idle"]);
  step(cast, state({ state: "attack", move: "L1", mt: 0 }));
  assert.equal(cast.diag().a.clip, "FT_Jab");
  step(cast, state({ state: "ult", move: "ULT", mt: 1 }));
  assert.equal(cast.diag().a.clip, "SNP_Jaws");
  step(cast, state({ state: "prejump" })); assert.equal(cast.diag().a.clip, "FT_Jump_Up");
  step(cast, state({ state: "air", y: 0.5 }), 3); assert.equal(cast.diag().a.clip, "FT_Jump_Up");
  step(cast, state({ state: "air", y: 0.5 }), 20); assert.equal(cast.diag().a.clip, "FT_Fall_Idle", "after 0.4 s of air time the jump hands over to the fall");
  cast.onEvent({ t: "hit", by: "a", on: "b", move: "H", dmg: 100, x: 1, y: 0.9 });
  step(cast, state({}, { state: "hitstun" }));
  assert.equal(cast.diag().b.clip, "FT_Hit_Head_Big_F");
  cast.onEvent({ t: "wall", by: "a", on: "b" });
  step(cast, state({}, { state: "hitstun" }), 2);
  assert.equal(cast.diag().b.clip, "WALL_Splat");
  step(cast, state({}, { state: "knockdown" }));
  assert.equal(cast.diag().b.clip, "FT_Knockdown");
  step(cast, state({}, { state: "ko" }));
  assert.equal(cast.diag().b.clip, "FT_KO_Back");
});

test("a juggle: a hit on a body already in the air plays AIR_Hit", () => {
  const { cast } = mk();
  step(cast, state({}, { state: "hitstun", y: 0.6 }));
  cast.onEvent({ t: "hit", by: "a", on: "b", move: "AIR_P", dmg: 40, x: 1, y: 1.5 });
  step(cast, state({}, { state: "hitstun", y: 0.6 }), 2);
  assert.equal(cast.diag().b.clip, "AIR_Hit");
});

test("R28 / Task 10: sync({ cine: true }) holds the KO'd fighter in the hit pose; the fall plays when the flag drops", () => {
  const { cast } = mk();
  step(cast, state({ state: "ult", move: "ULT", mt: 6 }, { state: "ko" }), 3, { cine: true });
  assert.equal(cast.diag().b.clip, "AIR_Hit"); assert.equal(cast.diag().a.clip, "SNP_Jaws");
  step(cast, state({ state: "ult", move: "ULT", mt: 6 }, { state: "ko" }), 90, { cine: true });
  assert.equal(cast.diag().b.clip, "AIR_Hit", "still held after 1.5 s");
  step(cast, state({}, { state: "ko" }), 1, { cine: false });
  assert.equal(cast.diag().b.clip, "FT_KO_Back");
});

test("Tag: a bench fighter (active false) is hidden, with no clip drawn; the active one shows; tagging in runs FT_Run, the outgoing back-hops", () => {
  const { cast } = mk();
  const st = (extra) => ({ ...state(), fighters: [fighter("a1", "a", -1), fighter("a2", "a", -5.5, { active: false }), fighter("b1", "b", 1), fighter("b2", "b", 5.5, { active: false, out: true })], ...extra });
  step(cast, st(), 2);
  const v = (id) => cast.actors.get(id).holder.visible;
  assert.deepEqual(["a1", "a2", "b1", "b2"].map(v), [true, false, true, false]);
  assert.equal(cast.actors.get("a2").shadow.visible, false);
  assert.equal(cast.diag().a2.visible, false);
  const draws = countDraws(cast.actors.get("a1").holder) + countDraws(cast.actors.get("a2").holder);
  assert.ok(draws <= 1, "a hidden holder draws nothing");
  // a tag: a2 comes in, a1 hops out
  cast.onEvent({ t: "tag", team: "a", in: "a2", out: "a1" });
  const tagged = { ...st(), fighters: [fighter("a1", "a", -1), fighter("a2", "a", -4.5), fighter("b1", "b", 1), fighter("b2", "b", 5.5, { active: false, out: true })] };
  step(cast, tagged, 2);
  assert.equal(v("a2"), true); assert.equal(cast.diag().a2.clip, "FT_Run"); assert.equal(cast.diag().a1.clip, "FT_Dodge_Back");
  step(cast, tagged, 60);
  assert.equal(cast.diag().a2.clip, "FT_Idle");
});

test("Tag KO: a member KO'd this tick is active:false but stays drawn and plays the KO clip; hidden again once it is not ko", () => {
  const { cast } = mk();
  const st = (b1) => ({ ...state(), fighters: [fighter("a1", "a", -1), fighter("a2", "a", -5.5, { active: false }), fighter("b1", "b", 1, b1), fighter("b2", "b", 5.5, { active: false })] });
  step(cast, st({}), 2);
  step(cast, st({ state: "ko", active: false, out: true }), 3);
  assert.equal(cast.actors.get("b1").holder.visible, true); assert.equal(cast.diag().b1.clip, "FT_KO_Back");
  step(cast, st({ state: "idle", active: false, out: true }), 2);
  assert.equal(cast.actors.get("b1").holder.visible, false);
});

test("junk positions never reach the transforms; prop slots exist (hidden) from the start so shaders compile in the warm-up", () => {
  const { cast } = mk();
  assert.equal(cast.props.slots.length, 6); assert.ok(cast.props.slots.every((s) => !s.acorn.visible && !s.fish.visible));
  step(cast, state({ x: NaN, y: NaN }));
  step(cast, state({ y: NaN }));
  assert.equal(cast.actors.get("a").holder.position.y, 0);
});

test("projectiles are small original props: an acorn for the dart, a fish for the ringo, tinted by the owner's corner, a few draws in all", () => {
  const { scene, cast } = mk();
  step(cast, state());
  const none = countDraws(scene);
  // dart (b) throws: an acorn; a ringo thrower: a fish
  const st = state({ char: "ringo" }, {}, { projectiles: [{ x: 0.2, y: 0.9, dir: 1, owner: "a" }, { x: -0.3, y: 0.9, dir: -1, owner: "b" }] });
  step(cast, st, 5);
  const [p0, p1] = cast.props.slots;
  assert.equal(p0.fish.visible, true); assert.equal(p0.acorn.visible, false, "ringo = fish");
  assert.equal(p1.acorn.visible, true); assert.equal(p1.fish.visible, false, "dart = acorn");
  assert.equal(p0.fish.position.x, 0.2); assert.equal(p1.acorn.position.x, -0.3);
  assert.equal(p0.corner, "red"); assert.equal(p1.corner, "blue");
  const some = countDraws(scene) - none;
  assert.ok(some >= 4 && some <= 6, `two projectiles = ${some} draws`);
  const rotA = p1.acorn.rotation.z; step(cast, st, 4); assert.notEqual(p1.acorn.rotation.z, rotA, "it spins");
  assert.equal(p0.fish.scale.x, 1); assert.equal(p0.fish.scale.x * -1, -1);
  step(cast, state(), 1);
  assert.equal(countDraws(scene) - none, 0, "gone with the projectile");
  cast.dispose();
});

test("props.update caps the pool and tolerates junk", () => {
  const scene = new THREE.Scene(), props = createProps(scene);
  props.update(Array.from({ length: 20 }, (_, i) => ({ x: i, y: 1, dir: 1, owner: "x" })), () => null, 0.016);
  assert.ok(props.slots.length <= 6);
  props.update([{ x: 1, y: NaN, dir: -1, owner: "nobody" }], () => null, 0.016); props.update(undefined, () => null, 0.016);
  props.dispose();
});

test("a grab that connects starts FT_Throw_Pair_A / _B on both bodies together, from the same stretch of the clips; it ends after PAIR.seconds", () => {
  const { cast } = mk();
  step(cast, state());
  cast.onEvent({ t: "grab", by: "a", on: "b", move: "GRAB", dmg: 110, x: 1, y: 0.9 });
  step(cast, state({ state: "attack", move: "GRAB", mt: 4 }, { state: "knockdown" }));
  assert.deepEqual([cast.diag().a.clip, cast.diag().b.clip], ["FT_Throw_Pair_A", "FT_Throw_Pair_B"]);
  const A = cast.actors.get("a"), B = cast.actors.get("b");
  assert.ok(A.cur.time >= PAIR.from && Math.abs(A.cur.time - B.cur.time) < 1e-9, "both start from the same stretch");
  step(cast, state({ state: "attack", move: "GRAB", mt: 6 }, { state: "knockdown" }), 30);
  assert.equal(cast.diag().a.clip, "FT_Throw_Pair_A", "still pairing inside the stretch");
  step(cast, state({ state: "attack", move: "GRAB", mt: 12 }, { state: "knockdown" }), 30);
  assert.notEqual(cast.diag().a.clip, "FT_Throw_Pair_A", "the pair is over and the sim's state takes over");
  // a tech plays the short push-apart on both: the state does it
  step(cast, state({ state: "tech" }, { state: "tech" }), 2);
  assert.deepEqual([cast.diag().a.clip, cast.diag().b.clip], ["FT_Dodge_Back", "FT_Dodge_Back"]);
});

test("a clip's hips track gives its drift (fwd = -y, lat = x) and the actor cancels it, so a fall stays on the sim's spot", () => {
  const clip = { tracks: [{ name: "DEF-hips.position", times: [0, 1, 2], values: [0, 0.05, 0.8, -0.2, 1.05, 0.5, -0.4, 2.05, 0.2] }] };
  assert.deepEqual(hipsDrift(clip, 0), { fwd: -0.05, lat: 0, has: true });
  const mid = hipsDrift(clip, 0.5); assert.ok(Math.abs(mid.fwd - -0.55) < 1e-9 && Math.abs(mid.lat - -0.1) < 1e-9);
  const end = hipsDrift(clip, 9); assert.ok(Math.abs(end.fwd - -2.05) < 1e-9 && Math.abs(end.lat - -0.4) < 1e-9, "clamped to the last key");
  assert.deepEqual(hipsDrift({ tracks: [] }, 1), { fwd: 0, lat: 0, has: false }); assert.deepEqual(hipsDrift(null, 1), { fwd: 0, lat: 0, has: false });
  // through an actor: Knockdown has root "start"; the holder is moved to cancel the drift
  const idle = { name: "FT_Idle", duration: 3, tracks: [{ name: "DEF-hips.position", times: [0, 3], values: [0, 0.05, 0.85, 0, 0.05, 0.85] }] };
  const fall = { name: "FT_Knockdown", duration: 2.133, tracks: [{ name: "DEF-hips.position", times: [0, 2], values: [0, 0.05, 0.84, -0.18, 1.06, 0.15] }] };
  const scene = new THREE.Scene(), cast = createActors({ scene, assets: { skins, clips: { ...clips, FT_Idle: idle, FT_Knockdown: fall }, meta } });
  cast.sync(state(), { dt: 1 / 60 });
  for (let i = 0; i < 40; i++) cast.sync(state({}, { state: "knockdown", x: 1 }), { dt: 1 / 60 }); // b faces -x (yaw -90)
  const b = cast.actors.get("b"), t = b.cur.time, d = hipsDrift(fall, t), o = hipsDrift(idle, 0);
  const fwd = d.fwd - o.fwd, lat = d.lat - o.lat, s = Math.sin(b.yaw), c = Math.cos(b.yaw);
  assert.ok(t > 0.3 && Math.abs(fwd) > 0.2, `moved along the clip ${t.toFixed(2)} s`);
  assert.ok(Math.abs(b.holder.position.x - (1 - (s * fwd + c * lat))) < 1e-9 && Math.abs(b.holder.position.z - -(c * fwd - s * lat)) < 1e-9, "the holder offsets by the drift");
  cast.dispose();
});

test("a new match seats another corner / animal: a fresh actor with the right kit; an unchanged cast keeps its actors", () => {
  const { scene, cast } = mk();
  const st = (aId, bId, charA = "snaps", charB = "dart") => ({ ...state(), fighters: [fighter(aId, "a", -1.5, { char: charA }), fighter(bId, "b", 1.5, { char: charB })] });
  step(cast, st("p1", "p2"));
  const first = cast.actors.get("p2");
  assert.equal(first.corner, "blue"); assert.equal(first.char, "dart");
  const sig1 = cast.sig();
  step(cast, { ...st("p2", "p3", "dart", "riot") });
  const second = cast.actors.get("p2");
  assert.notEqual(second, first, "p2 got a new actor");
  assert.equal(second.corner, "red"); assert.equal(second.char, "dart");
  assert.equal(cast.actors.get("p3").corner, "blue");
  assert.notEqual(cast.sig(), sig1, "a new cast changes the warm-up signature");
  step(cast, st("p2", "p3", "silk", "riot"));
  assert.equal(cast.actors.get("p2").char, "silk"); assert.notEqual(cast.actors.get("p2"), second);
  const keep = cast.actors.get("p3"); step(cast, st("p2", "p3", "silk", "riot"));
  assert.equal(cast.actors.get("p3"), keep);
  assert.ok(countDraws(scene) >= 0);
});

test("the match winner plays its own CEL_<animal> from celebrate.glb; FT_Win when that clip is not loaded", () => {
  const over = { phase: "over", match: { round: 3, phase: "done", result: { winner: "a", by: "ko" } } };
  const withCel = { ...clips, CEL_snaps: { name: "CEL_snaps", duration: 3, tracks: [] } };
  const cast = createActors({ scene: new THREE.Scene(), assets: { skins, clips: withCel, meta } });
  step(cast, state());
  step(cast, state({}, {}, over));
  assert.equal(cast.diag().a.clip, "CEL_snaps");
  assert.equal(cast.diag().b.clip, "FT_Lose");
  const { cast: plain } = mk();
  step(plain, state()); step(plain, state({}, {}, over));
  assert.equal(plain.diag().a.clip, "FT_Win");
});

test("Tag: a KO'd member is hidden once its partner has entered; before that it lies where it fell", () => {
  const { cast } = mk();
  const st = (a1, a2) => ({ ...state(), fighters: [fighter("a1", "a", -1, a1), fighter("a2", "a", -1.5, a2), fighter("b1", "b", 1), fighter("b2", "b", 5.5, { active: false })] });
  step(cast, st({ state: "ko", active: false, out: true }, { active: false }), 3);
  assert.equal(cast.actors.get("a1").holder.visible, true, "the partner is still on the bench: the body stays");
  step(cast, st({ state: "ko", active: false, out: true }, { active: true }), 2);
  assert.equal(cast.actors.get("a1").holder.visible, false, "the partner is in: the body is gone");
  assert.equal(cast.actors.get("a2").holder.visible, true);
  step(cast, st({ state: "ko", active: false, out: true }, { state: "ko", active: false, out: true }), 2);
  assert.equal(cast.actors.get("a1").holder.visible, true, "both down (the round is lost): both lie there");
});

test("hit-stop: animDt 0 pauses the mixers, and the victim shakes +-0.03 m side to side; others stand still", () => {
  const { cast } = mk();
  const st = state({ state: "attack", move: "H", mt: 6 }, { state: "hitstun", x: 0.5 });
  step(cast, st, 3);
  const b = cast.actors.get("b"), a = cast.actors.get("a"), t0 = b.cur ? b.cur.time : 0, ta = a.cur.time;
  const xs = [];
  for (let i = 0; i < 4; i++) { cast.sync(st, { dt: 1 / 60, animDt: 0, shake: { b: 0.03 } }); xs.push(b.holder.position.x); }
  assert.ok(xs.every((x) => Math.abs(x - 0.5) <= 0.03 + 1e-9) && new Set(xs.map((x) => x.toFixed(4))).size === 2 && xs.every((x, i) => i === 0 || x !== xs[i - 1]), `shakes about the sim's x: ${xs}`);
  assert.equal(a.cur.time, ta, "the attacker's clip is paused"); assert.equal(b.cur ? b.cur.time : 0, t0, "so is the victim's");
  cast.sync(st, { dt: 1 / 60 });
  assert.equal(b.holder.position.x, 0.5, "no shake once the freeze ends"); assert.equal(a.holder.position.x, -1);
});

test("v2 hands: the finger roots shrink under a bigger glove lower on the hand; a v1 skin keeps the old glove and full fingers (docs/36)", () => {
  const scenes = { a: rig(), b: rig() };
  const cast = createActors({ scene: new THREE.Scene(), assets: { skins: { ...skins, snaps: { scene: scenes.a }, dart: { scene: scenes.b } }, clips, meta, v2: new Set(["snaps"]) } });
  step(cast, state());
  const bones = (s) => s.children.filter((b) => /^DEF-(f_|thumb)/.test(b.name));
  for (const b of bones(scenes.a)) assert.equal(b.scale.x, /01[LR]$/.test(b.name) ? V2_HAND.finger : 1, `v2 ${b.name}`);
  for (const b of bones(scenes.b)) assert.equal(b.scale.x, 1, `v1 ${b.name}`);
  const size = (id) => cast.actors.get(id).gloves.map((g) => [g.scale.x, g.scale.y, g.scale.z, g.position.y]);
  assert.deepEqual(size("a"), Array(2).fill([V2_HAND.glove, 0.9 * V2_HAND.glove, 1.15 * V2_HAND.glove, V2_HAND.y]));
  assert.deepEqual(size("b"), Array(2).fill([1, 0.9, 1.15, 0.06]));
});

test("no clip scales a finger bone, so the v2 finger scale set once stays", () => {
  for (const f of ["anims.glb", "poses.glb", "show.glb", "crew3d/celebrate.glb"]) {
    const glb = readFileSync(fileURLToPath(new URL(`../assets/${f}`, import.meta.url))), json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8"));
    const scaled = json.animations.flatMap((a) => a.channels).filter((c) => c.target.path === "scale" && /^DEF-(f_|thumb)/.test(json.nodes[c.target.node].name));
    assert.equal(scaled.length, 0, f);
  }
});

/** The hips tracks of the real clips, out of the .glb files. */
function hipsClips(names) {
  const out = {};
  for (const file of ["anims.glb", "poses.glb"]) {
    const glb = readFileSync(fileURLToPath(new URL(`../assets/${file}`, import.meta.url))), n = glb.readUInt32LE(12), json = JSON.parse(glb.subarray(20, 20 + n).toString("utf8"));
    const bin = glb.subarray(20 + n + 8);
    const read = (i) => { const a = json.accessors[i], v = json.bufferViews[a.bufferView], w = a.type === "VEC3" ? 3 : 1, stride = v.byteStride ?? w * 4; return Array.from({ length: a.count * w }, (_, k) => bin.readFloatLE((v.byteOffset ?? 0) + (a.byteOffset ?? 0) + Math.floor(k / w) * stride + (k % w) * 4)); };
    for (const a of json.animations) {
      const c = names.includes(a.name) && a.channels.find((c) => c.target.path === "translation" && /^DEF-hips$/.test(json.nodes[c.target.node].name));
      if (c) out[a.name] = new REAL.AnimationClip(a.name, -1, [new REAL.VectorKeyframeTrack("DEF-hips.position", read(a.samplers[c.sampler].input), read(a.samplers[c.sampler].output))]);
    }
  }
  return out;
}

test("get-up and fall: while two clips blend, both drifts are cancelled, so the hips stay where they lie (docs/42 §6)", () => {
  const real = hipsClips(["FT_Idle", "FT_Hit_Head_Big_F", "FT_Knockdown", "FT_Get_Up", "FT_Sweep_Fall"]);
  assert.equal(Object.keys(real).length, 5);
  for (const move of ["H", "SWEEP"]) {
    const root = new REAL.Object3D(), hips = new REAL.Object3D(); hips.name = "DEF-hips"; root.add(hips); root.real = true; root.isRig = true;
    hips.position.fromArray(Array.from(real.FT_Idle.tracks[0].values.slice(0, 3)));
    const cast = createActors({ scene: new THREE.Scene(), assets: { skins: { ...skins, dart: { scene: root } }, clips: { ...clips, ...real }, meta } });
    let prev = null; const most = {};
    const run = (s, frames) => {
      for (let i = 0; i < frames; i++) {
        cast.sync(state({}, { state: s, x: 1 }), { dt: 1 / 60 });
        const b = cast.actors.get("b"), sn = Math.sin(b.yaw), cs = Math.cos(b.yaw), fwd = -hips.position.y, lat = hips.position.x;
        const at = [b.holder.position.x + sn * fwd + cs * lat, b.holder.position.z + cs * fwd - sn * lat];
        if (prev) most[s] = Math.max(most[s] ?? 0, Math.hypot(at[0] - prev[0], at[1] - prev[1]));
        prev = at;
      }
    };
    run("idle", 30);
    cast.onEvent({ t: "hit", by: "a", on: "b", move });
    run("hitstun", 16); run("knockdown", 40); run("getup", 12); run("idle", 20);
    for (const s of ["knockdown", "getup", "idle"]) assert.ok(most[s] <= 0.08, `${move} ${s}: hips moved ${most[s].toFixed(3)} m in one frame`);
    cast.dispose();
  }
});

test("a wall bounce comes ticks after the hit: the splat starts from its own beginning (docs/42 §6)", () => {
  const { cast } = mk(), b = () => cast.actors.get("b");
  cast.onEvent({ t: "hit", by: "a", on: "b", move: "H" });
  step(cast, state({}, { state: "hitstun" }), 12);
  cast.onEvent({ t: "wall", by: "a", on: "b" });
  step(cast, state({}, { state: "hitstun" }), 1);
  assert.equal(cast.diag().b.clip, "WALL_Splat");
  assert.ok(b().cur.time < 0.035, `starts at ${b().cur.time}`);
  step(cast, state({}, { state: "hitstun" }), 6);
  assert.ok(b().cur.time > 0.08 && b().cur.time < 0.15, `then runs: ${b().cur.time}`);
});

/** Weights of every flinch action of a body that still counts. */
const flinching = (a) => Object.entries(a.acts).filter(([n, x]) => n.startsWith("FT_Hit") && x.getEffectiveWeight() > 0).map(([n]) => n);

test("poses come from the newest state: a launch in hit-stop goes straight to the launched clip, though the drawn body is still on the floor", () => {
  const { cast } = mk();
  step(cast, state(), 5);
  cast.onEvent({ t: "hit", by: "a", on: "b", move: "UP" });
  const newest = state({}, { state: "hitstun", y: 0.001 });
  step(cast, newest, 4, { newest, animDt: 0 });
  step(cast, state({}, { state: "hitstun", y: 0 }), 1, { newest, animDt: 0 });
  assert.equal(cast.diag().b.clip, "FT_Launched");
  assert.deepEqual(flinching(cast.actors.get("b")), []);
  assert.equal(cast.actors.get("b").holder.position.y, 0, "drawn where the drawn state has it");
});

test("poses come from the newest state: a hit right after landing gives the standing flinch, though the drawn body is still coming down", () => {
  const { cast } = mk(), b = (s, y) => state({}, { state: s, y });
  step(cast, b("air", 0.5), 3);
  step(cast, b("land", 0.3), 1, { newest: b("land", 0) });
  cast.onEvent({ t: "hit", by: "a", on: "b", move: "H" });
  step(cast, b("hitstun", 0.3), 1, { newest: b("hitstun", 0) });
  assert.equal(cast.diag().b.clip, "FT_Hit_Head_Big_F");
  assert.equal(cast.actors.get("b").holder.position.y, 0.3);
});

test("poses come from the newest state: the step clip starts in the first frame after the walk arrives", () => {
  const { cast } = mk();
  step(cast, state(), 10);
  step(cast, state({ state: "walk" }), 1, { newest: state({ state: "walk", x: -1 + 1.4 / 30 }) });
  assert.equal(cast.diag().a.clip, "FT_Step_Fwd");
  assert.equal(cast.actors.get("a").holder.position.x, -1);
});
