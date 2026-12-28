// Snaps' own three on screen (docs/42 §8): the layer's keys, the aimed tail, both facings, and a DEATH ROLL that takes the last health. Real three, the real skeletons, clips and
// springs (no meshes, no WebGL), and the real sim where a hit has to land.
import { test } from "node:test";
import assert from "node:assert/strict";
import { T, CHARS, DT, meta, skins, fighter, state, mk, spot } from "./real-cast.js";
const { CHAR_CLIP, CHAR_PAIR, CLIPS_NEEDED } = await import("../screen/anim3d.js");
const { LAYERS, PAIR_LAYERS, keysAt, layerAt } = await import("../screen/layer.js");
const { createTailDriver } = await import("../screen/tail.js");
const { createSprings, PRESETS } = await import("../screen/spring.js");
const { createReplay } = await import("../screen/replay.js");
const { movesOf } = await import("../moves.js");

test("layerAt: Snaps' three have a layer, every other move and animal has none; it is a plain function of the move's clock", () => {
  assert.deepEqual(Object.keys(LAYERS), ["snaps"]);
  for (const char of CHARS) for (const id of Object.keys(movesOf(char))) assert.equal(!!layerAt(char, id, 3), char === "snaps" && ["S_OWN", "S_FWD", "S_UP"].includes(id), `${char} ${id}`);
  for (const [c, m] of [["snaps", "NOPE"], ["nobody", "S_OWN"], ["constructor", "S_OWN"], ["snaps", "toString"]]) assert.equal(layerAt(c, m, 1), null, `${c} ${m}`);
  assert.deepEqual(layerAt("snaps", "S_OWN", 6.3), layerAt("snaps", "S_OWN", 6.3));
});

test("a layer starts and ends with nothing on the body and the tail let go, its keys run forward, and it never jumps", () => {
  const all = [...Object.entries(LAYERS.snaps).map(([n, k]) => [n, k, 3]), ...Object.entries(PAIR_LAYERS).map(([n, k]) => [n, k, 1])];
  for (const [name, keys, end] of all) {
    assert.equal(keys[0].p, 0, name); assert.equal(keys[keys.length - 1].p, end, name);
    keys.forEach((k, i) => i && assert.ok(k.p > keys[i - 1].p, `${name} key ${i}`));
    for (const p of [0, end, end + 1]) {
      const { body, tail } = keysAt(keys, p);
      assert.deepEqual([Math.abs(body.roll % 360), body.y, body.near], [0, 0, 0], `${name} at ${p}`);
      if (p || name !== "SNP_Roll_A") assert.equal(tail?.w ?? 0, 0, `${name} at ${p}: the tail hangs`); // the catch takes the tail over from the dive
    }
    let was = keysAt(keys, 0);
    for (let p = 0; p <= end; p += end / 400) { const k = keysAt(keys, p); assert.ok(Math.abs(k.body.roll - was.body.roll) < 8 && Math.abs(k.body.y - was.body.y) < 0.02 && Math.abs((k.tail?.w ?? 0) - (was.tail?.w ?? 0)) < 0.1, `${name} at ${p}`); was = k; }
  }
});

test("the tail lets go of the dive in the catch where the dive left it: the same aim on the first active tick", () => {
  assert.deepEqual(keysAt(PAIR_LAYERS.SNP_Roll_A, 0).tail, layerAt("snaps", "S_FWD", movesOf("snaps").S_FWD.startup).tail);
});

test("every clip the own moves and catches name is in clips.json, loaded, and as long as its move; the victim's lasts his knockdown", () => {
  const M = movesOf("snaps"), whole = (m) => (m.startup + m.active + m.recovery) / 30;
  for (const [char, own] of Object.entries(CHAR_CLIP)) for (const [id, clip] of Object.entries(own)) { assert.ok(meta[clip], `${char} ${id}: ${clip}`); assert.ok(CLIPS_NEEDED.includes(clip)); }
  for (const [id, clip] of Object.entries(CHAR_CLIP.snaps)) { assert.ok(Math.abs(meta[clip].dur - whole(M[id])) < 0.02, `${clip} ${meta[clip].dur}`); assert.equal(meta[clip].impact, M[id].startup, clip); }
  for (const own of Object.values(CHAR_PAIR)) for (const p of Object.values(own)) for (const c of [p.att, p.mate]) { assert.ok(meta[c], c); assert.ok(CLIPS_NEEDED.includes(c)); assert.ok(PAIR_LAYERS[c], c); }
  assert.ok(Math.abs(meta.SNP_Roll_A.dur - (whole(M.S_FWD) - M.S_FWD.startup / 30)) < 0.02); assert.ok(Math.abs(meta.SNP_Roll_B.dur - 20 / 30) < 0.02);
});

/** A tail on its own: the skeleton in its bind pose, `n` frames, the tip in the character's frame. */
const tail = () => { const root = T.cloneSkinned(skins.snaps.scene), scene = new T.Scene(); scene.add(root); scene.updateMatrixWorld(true); const s = createSprings(root, "snaps", { tails: true, ground: 0 }); return { root, s, d: createTailDriver(s) }; };
const run = (t, n, k) => { for (let i = 0; i < n; i++) { if (k !== undefined) t.d.drive(k); t.s.update(DT); } t.root.updateMatrixWorld(true); return new T.Vector3().setFromMatrixPosition(t.root.getObjectByName("SPR_tail_6").matrixWorld); };

test("tail driver: null without a tail; it aims (behind, to his left, up), the shared settings stay as they are, a second Snaps does not notice, and let go it hangs as before", () => {
  const bare = T.cloneSkinned(skins.dart.scene); assert.equal(createTailDriver(createSprings(bare, "dart", { tails: true })), null); assert.equal(createTailDriver(null), null);
  const was = structuredClone(PRESETS.snaps.tail), a = tail(), b = tail(), c = tail(), hips = new T.Vector3().setFromMatrixPosition(a.root.getObjectByName("DEF-hips").matrixWorld);
  const at = (k) => run(a, 40, { curl: 0, w: 1, ...k }).sub(hips);
  const back = at({ yaw: 0, pitch: 0 }), left = at({ yaw: 60, pitch: 0 }), up = at({ yaw: 0, pitch: 40 });
  assert.ok(back.z < -0.8 && Math.abs(back.x) < 0.05 && Math.abs(back.y) < 0.2, `straight back: ${back.toArray()}`);
  assert.ok(left.x > 0.6 && up.y > back.y + 0.4, "yaw + is his left (+x), pitch + is up");
  assert.ok(at({ yaw: 0, pitch: 0, curl: 60 }).x > 0.2, "curl + takes the tip to his left");
  assert.deepEqual(PRESETS.snaps.tail, was);
  assert.ok(run(b, 60).distanceTo(run(c, 60, null)) < 1e-9, "driven by nothing = not driven");
  assert.ok(run(a, 60, null).distanceTo(run(b, 60)) < 0.02, "let go for a second it hangs where the other one's does");
});

/** Snaps' move against nobody, `n` ticks of it. */
const swing = (move, facing, n, x = 0) => {
  const { cast } = mk(), foe = fighter("b", "dart", x + 1.5 * facing, -facing);
  for (let i = 0; i < 40; i++) cast.sync(state(fighter("a", "snaps", x, facing), foe), { dt: DT });
  for (let mt = 0; mt <= n; mt++) for (let i = 0; i < (mt < n ? 2 : 1); i++) cast.sync(state(fighter("a", "snaps", x, facing, { state: "attack", move, mt }), foe), { dt: DT });
  return cast;
};
test("facing left is facing right turned round: the striking parts are at the same height, reach and side on the first active tick", () => {
  for (const [move, parts] of [["S_OWN", ["SPR_tail_4", "SPR_tail_6"]], ["S_FWD", ["DEF-handL", "DEF-handR", "DEF-head"]], ["S_UP", ["DEF-handL", "DEF-handR"]]]) {
    const n = movesOf("snaps")[move].startup, r = swing(move, 1, n), l = swing(move, -1, n);
    for (const p of parts) { const a = spot(r, "a", p), b = spot(l, "a", p); assert.ok(Math.hypot(a.x + b.x, a.y - b.y, a.z + b.z) < 0.02, `${move} ${p}: ${a.toArray()} / ${b.toArray()}`); }
  }
});

test("the blow is where the move says on its first active tick: the tail in front of him and his back turned, the dive long and flat, the jaws open and then shut", () => {
  const own = swing("S_OWN", 1, 8), tip = spot(own, "a", "SPR_tail_6"), nose = spot(own, "a", "DEF-head");
  assert.ok(tip.x > 0.8 && tip.y > 0.7 && nose.x < 0, `tail ${tip.toArray()}, head ${nose.toArray()}`);
  const dive = swing("S_FWD", 1, 12), head = spot(dive, "a", "DEF-head"), foot = spot(dive, "a", "DEF-footL"); assert.ok(head.x - foot.x > 1 && Math.abs(head.y - foot.y) < 0.35);
  const at = (n) => { const c = swing("S_UP", 1, n); return [spot(c, "a", "DEF-handL"), spot(c, "a", "DEF-handR"), spot(c, "a", "DEF-head")]; };
  const [up, low, brow] = at(3), [top, bottom] = at(5), [l, r] = at(7);
  assert.ok(up.y - low.y > 0.6 && up.y > brow.y && up.x > 0.2 && low.x > 0.2, `the jaws are open to the front: ${up.toArray()} / ${low.toArray()}`);
  assert.ok(top.y - bottom.y > 0.4, "one over and one under him on the blow"); assert.ok(l.distanceTo(r) < 0.35, `then shut: ${l.distanceTo(r)}`);
});

/** The frames of a DEATH ROLL that lands on the tick `t` = 0, as the screen gets them: the event, the hit-stop, then the sim's states. */
const catchAt = (t, ko) => {
  const tick = Math.max(0, Math.floor(t * 30)), run = tick < 6 ? 12 : 12 + tick - 6, on = tick - 6; // six ticks of hit-stop
  const b = t < 0 ? {} : ko ? { state: "ko", hpPct: 0 } : on < 20 ? { state: "knockdown" } : on < 26 ? { state: "getup" } : {};
  return state(fighter("a", "snaps", 0, 1, run < 34 ? { state: "attack", move: "S_FWD", mt: t < 0 ? Math.max(0, 12 + Math.floor(t * 30)) : run } : {}), fighter("b", "dart", 1.1, -1, b));
};
const GRAB = { t: "grab", by: "a", on: "b", move: "S_FWD", dmg: 130, x: 1, y: 0.9 };
/** Live from 0.4 s before the catch: `each` sees every drawn frame. */
const live = (cast, from, to, ko, each = (_t) => {}, first = {}) => { let i = 0; for (let t = from; t < to; t += DT) { if (t <= 0 && t + DT > 0) cast.onEvent(GRAB); cast.sync(catchAt(t, ko), { dt: DT, animDt: t >= 0 && t < 0.2 ? 0 : DT, ...(i++ ? {} : first) }); each(t); } };

test("DEATH ROLL: both roll over once side by side and end where the sim has them, he stands and the other one gets up", () => {
  const { cast } = mk(), A = () => cast.actors.get("a"), B = () => cast.actors.get("b"); let top = 0, both = 0, last = 0;
  live(cast, -0.4, 0.86, false, (t) => {
    const a = A().holder.rotation.z, b = B().holder.rotation.z; assert.ok(Math.abs(Math.sin((b - last) / 2)) < 0.23, `the victim turns ${b - last} in a frame at ${t}`); last = b; top = Math.max(top, Math.abs(a)); if (Math.abs(a + b) < 0.2 && Math.abs(a) > 0.5) both++;
  });
  assert.ok(top > 6 && top < 6.3 && both > 8, `turned ${top}, ${both} frames together`);
  assert.ok(Math.abs(A().holder.position.x) < 0.02, "he is back on his spot"); assert.ok(Math.abs(B().holder.position.x - 1.1) < 0.02);
  assert.ok(spot(cast, "b", "DEF-head").y < 0.4, "the other one lies"); assert.ok(spot(cast, "a", "DEF-head").y > 1, "he stands");
  live(cast, 0.86, 1.3, false); assert.equal(cast.diag().b.clip, "FT_Idle"); assert.equal(cast.diag().a.clip, "FT_Idle");
});

test("a DEATH ROLL that takes the last health: he goes down once and stays down, live and after the replay", () => {
  const head = (cast) => spot(cast, "b", "DEF-head").y;
  const down = (cast, from, to, first) => { let low = false, clip = new Set(); live(cast, from, to, true, () => { const y = head(cast); if (y < 0.4) low = true; else if (low && y > 0.7) assert.fail(`he is up again: ${y.toFixed(2)} m, ${cast.diag().b.clip}`); clip.add(cast.diag().b.clip); }, first); assert.ok(low, "he goes down"); return clip; };
  const plain = mk().cast; live(plain, -0.4, 0, true);
  assert.deepEqual([...down(plain, 0, 3)], ["SNP_Roll_B"], "live: the fall of a knock-out never starts");
  // as index.js runs it: every state is recorded, the tick's events come after it, and the KO among them starts the replay: nothing newer is recorded
  const { cast } = mk(), rp = createReplay(), KO = { t: "ko", on: "b", by: "a" };
  for (let t = -1; t < 1e-6; t += 1 / 30) { rp.push(10 + t, catchAt(Math.abs(t) < 1e-6 ? 0 : t, true)); cast.sync(catchAt(Math.abs(t) < 1e-6 ? 0 : t, true), { dt: 1 / 30 }); }
  for (const e of [GRAB, KO]) { rp.event(e); cast.onEvent(e); } rp.start();
  let shown = 0;
  for (let s = rp.step(DT); s; s = rp.step(DT)) { for (const e of s.events) cast.onEvent(e); cast.sync(s.state, { dt: DT, animDt: s.animDt, snap: s.snap, newest: s.pose }); shown++; assert.notEqual(cast.diag().b.clip, "FT_KO_Back", "in the replay"); }
  assert.ok(shown > 60);
  const after = down(cast, 1.6, 4, { snap: true, back: true }); assert.deepEqual([...after], ["SNP_Roll_B"], "after the cut back he goes on falling, once");
  // the next round stands both up
  cast.sync(state(fighter("a", "snaps", -1, 1), fighter("b", "dart", 1, -1)), { dt: DT, snap: true }); assert.equal(cast.diag().b.clip, "FT_Idle");
});

test("a cut to a state where nobody lies drops a catch", () => {
  const { cast } = mk(); live(cast, -0.2, 0.4, false); assert.equal(cast.diag().b.clip, "SNP_Roll_B");
  cast.sync(catchAt(0.4, false), { dt: DT, snap: true }); assert.notEqual(cast.diag().b.clip, "SNP_Roll_B");
});

/** A catch by `b`'s opponent that takes the last health, as the game has it: idle, then the catch on tick 0; with `tag` the loser's partner lies knocked out in the state already. */
const koCatch = (char, move, t, tag) => {
  const m = movesOf(char)[move], s = state(
    fighter("a", char, 0, 1, t < 0 ? {} : t < 0.7 ? { state: "attack", move, mt: m.startup + Math.floor(t * 30) } : {}),
    fighter("b", "dart", 1.1, -1, t < 0 ? {} : { state: "ko", hpPct: 0 }));
  if (tag) { s.mode = "tag"; s.fighters.splice(1, 0, fighter("b0", "silk", 3, -1, { side: "b", team: "b", state: "ko", active: false, hpPct: 0 })); }
  return s;
};
for (const [char, move, clip] of [["riot", "GRAB", "FT_Throw_Pair_B"], ["riot", "S_FWD", "FT_Throw_Pair_B"], ["snaps", "S_FWD", "SNP_Roll_B"]]) for (const tag of [false, true]) {
  test(`${char} ${move} takes the last health${tag ? ", the partner lies there already" : ""}: down once and he stays down, live and after the replay, which opens before the catch`, () => {
    const at = (t) => koCatch(char, move, t, tag), grab = { t: "grab", by: "a", on: "b", move, dmg: 110, x: 1, y: 0.9 }, head = (c) => spot(c, "b", "DEF-head").y;
    const stays = (c, from) => { for (let t = from; t < from + 3; t += DT) { c.sync(at(t), { dt: DT }); assert.equal(c.diag().b.clip, clip); if (t > from + 0.72) assert.ok(head(c) < 0.45, `${head(c).toFixed(2)} m up at ${t.toFixed(2)}`); } };
    const plain = mk().cast; for (let t = -0.5; t < 0; t += DT) plain.sync(at(t), { dt: DT }); plain.onEvent(grab); stays(plain, 0);

    const { cast } = mk(), rp = createReplay();
    for (let k = -30; k <= 0; k++) { rp.push(10 + k / 30, at(k / 30)); cast.sync(at(k / 30), { dt: 1 / 30 }); }
    for (const e of [grab, { t: "ko", on: "b", by: "a" }]) { rp.event(e); cast.onEvent(e); } rp.start();
    let before = 0, caught = false;
    for (let s = rp.step(DT); s; s = rp.step(DT)) {
      for (const e of s.events) { cast.onEvent(e); if (e.t === "grab") caught = true; }
      cast.sync(s.state, { dt: DT, animDt: s.animDt, snap: s.snap, newest: s.pose }); assert.notEqual(cast.diag().b.clip, "FT_KO_Back");
      if (s.ko.stage === "replay" && !caught) { before++; assert.equal(cast.diag().b.clip, "FT_Idle", "the replay opens before the catch"); assert.equal(cast.diag().a.clip, "FT_Idle"); }
    }
    assert.ok(caught && before > 30, `${before} frames before the catch`);
    cast.sync(at(1.6), { dt: DT, snap: true, back: true }); stays(cast, 1.6);
  });
}

test("an ordinary throw that leaves him health ends in the game's own get-up", () => {
  const { cast } = mk(), at = (t) => state(fighter("a", "riot", 0, 1), fighter("b", "dart", 1.1, -1, t < 0 ? {} : { state: t < 0.67 ? "knockdown" : "getup" }));
  for (let t = -0.3; t < 0; t += DT) cast.sync(at(t), { dt: DT }); cast.onEvent({ t: "grab", by: "a", on: "b", move: "GRAB" });
  for (let t = 0; t < 0.8; t += DT) cast.sync(at(t), { dt: DT }); assert.equal(cast.diag().b.clip, "FT_Get_Up");
});
