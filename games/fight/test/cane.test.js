// @ts-check
// Silk's cane (docs/37): the keyed holds (pure), and the arm solve on a real three.js skeleton (no WebGL): the hand is on the shaft, the tip stops at the hit box and at the opponent.
import { test } from "node:test";
import assert from "node:assert/strict";
const THREE = /** @type {any} */ (await import("../vendor/three.bundle.min.js"));
/** @type {any} */ (globalThis).__FIGHT_THREE__ = THREE;
const { BLOCK, CANE_CLIP, CANE_KEYS, CINE, DROP_S, GUARD, LEAN, LEN, LOOSE, RIPOSTE, dropAt, fitReach, hasCane, hitSpot, holdAt, holdOf, phaseOf, swishOf, tipLimit, turn } = await import("../screen/cane.js");
const { createCane } = await import("../screen/cane3d.js");
const { ULT_IMPACT_S } = await import("../screen/cam3d.js");
const { soundsFor } = await import("../screen/sfx.js");
const { CLIPS_NEEDED, clipOfMove, poseFor } = await import("../screen/anim3d.js");
const { MOVES, movesOf } = await import("../moves.js");
const { CHARS, CAST } = await import("../cast.js");
const { PUSH_W } = await import("../fighter.js");

const len = (/** @type {number[]} */ v) => Math.hypot(...v);

test("only Silk carries the cane, and only his bodies change", () => {
  assert.deepEqual(CHARS.filter(hasCane), ["silk"]);
  for (const id of Object.keys(CANE_CLIP)) {
    assert.equal(clipOfMove(id, "silk"), CANE_CLIP[id]); assert.notEqual(clipOfMove(id, "snaps"), undefined);
    assert.ok(CLIPS_NEEDED.includes(CANE_CLIP[id]), id); assert.ok(id in MOVES);
  }
  assert.equal(clipOfMove("L1", "snaps"), "FT_Jab");
});

test("phases follow the sim's ticks: the first active tick is 1, the end of the recovery 3", () => {
  const m = movesOf("silk").L1, r = /** @type {number} */ (m.recovery);
  assert.equal(phaseOf(m, 0), 0); assert.equal(phaseOf(m, m.startup), 1); assert.equal(phaseOf(m, m.startup + m.active), 2);
  assert.equal(phaseOf(m, m.startup + m.active + r), 3); assert.equal(phaseOf(m, 99), 3);
});

const NO_CANE = ["S_UP"]; // the backflip keeps its body
test("every move he has is a cane move, but the backflip", () => {
  assert.deepEqual(Object.keys(MOVES).filter((id) => !CANE_KEYS[id]).sort(), [...NO_CANE].sort());
});

/** Keys in order, no jump of the hand between frames, unit directions. */
const smooth = (/** @type {string} */ id, /** @type {any[]} */ keys, /** @type {number} */ end, /** @type {number} */ step, /** @type {number} */ max) => {
  for (let i = 1; i < keys.length; i++) assert.ok(keys[i].p > keys[i - 1].p, `${id}: keys in order`);
  assert.deepEqual(holdAt(keys, 0, LOOSE).hand, LOOSE.hand);
  let prev = holdAt(keys, 0, GUARD);
  for (let p = step; p <= end; p += step) {
    const h = holdAt(keys, p, GUARD);
    assert.ok(len(h.hand.map((v, i) => v - prev.hand[i])) < max, `${id} at ${p.toFixed(2)}: the hand jumps`);
    assert.ok(Math.abs(len(h.dir) - 1) < 1e-6 || p <= step * 2, id);
    prev = h;
  }
};

test("every keyed move: starts where he was, an end of the cane points at the opponent on the hit, ends in the stance, never jumps", () => {
  for (const [id, keys] of Object.entries(CANE_KEYS)) {
    smooth(id, keys, 3, 0.005, 0.06);
    const h = holdAt(keys, 1, GUARD), z = turn(h.dir, h.dir, 1)[2], lead = z > 0 ? z * (LEN - h.slide) : -z * h.slide;
    assert.ok(lead > 0.45, `${id}: the leading end is ${lead.toFixed(2)} m in front of the hand on the first active tick`);
    const end = holdAt(keys, 3, LOOSE); assert.ok(end.dir.every((v, i) => Math.abs(v - turn(GUARD.dir, GUARD.dir, 1)[i]) < 1e-6), `${id} ends in the stance`);
    assert.equal(end.off, 0); assert.equal(end.step, 0);
  }
  smooth("riposte", RIPOSTE, 1, 0.005, 0.06); smooth("ult", CINE, 2.5, 0.005, 0.12);
  assert.ok(CINE.some((k) => k.p === ULT_IMPACT_S), "the big crack lands on the shot's blow");
});

test("turning between opposite directions goes round, it does not vanish", () => {
  for (let k = 0; k <= 1; k += 0.1) assert.ok(Math.abs(len(turn([0, 0, 1], [0, 0, -1], k)) - 1) < 1e-6);
});

test("a hurt body lets the arm go; every other state holds the stance", () => {
  for (const s of ["hitstun", "knockdown", "getup", "ko", "crushed"]) assert.equal(holdOf(s).hold.w, 0, s);
  for (const s of ["idle", "walk", "dash", "air", "land", "attack"]) assert.equal(holdOf(s).hold, GUARD, s);
  assert.equal(holdOf("blockstun", true).hold, BLOCK); assert.equal(holdOf("idle", true).hold, LEAN); assert.equal(holdOf("ko", true).hold, LOOSE);
});

/** A right arm like the rig's: shoulder at 1.35 m, 0.28 m bones, a hand with two finger roots. */
function rig() {
  const root = new THREE.Group(), b = (/** @type {string} */ n, /** @type {any} */ p, /** @type {number[]} */ at) => { const o = new THREE.Bone(); o.name = n; o.position.set(at[0], at[1], at[2]); p.add(o); return o; };
  const u = b("DEF-upper_armR", root, [-0.18, 1.35, 0]), f = b("DEF-forearmR", u, [0, -0.28, 0]), h = b("DEF-handR", f, [0, -0.28, 0.01]);
  const ul = b("DEF-upper_armL", root, [0.18, 1.35, 0]), fl = b("DEF-forearmL", ul, [0, -0.28, 0]), hl = b("DEF-handL", fl, [0, -0.28, 0.01]);
  b("DEF-f_index01R", h, [0.03, -0.09, 0.03]); b("DEF-f_pinky01R", h, [0.03, -0.08, -0.03]);
  const holder = new THREE.Group(); holder.add(root); holder.rotation.y = Math.PI / 2; holder.position.x = -0.8;
  return { root, holder, u, f, h, hl };
}

test("the arm solve: the palm is on the shaft in every frame of every move, bones keep their length, and the tip stays inside its limit", () => {
  for (const gap of [0.7, 1.2, 1.7, 9]) for (const id of Object.keys(CANE_KEYS)) {
    const r = rig(), c = /** @type {NonNullable<ReturnType<typeof createCane>>} */ (createCane(r.root, r.holder)), m = movesOf("silk")[/** @type {import("../moves.js").MoveId} */ (id)];
    c.update({ state: "idle", move: null, char: "silk", mt: 0, seq: "0", dt: 1, snap: true, gap });
    for (let t = 0; t <= m.startup + m.active + 5; t += 0.5) {
      c.update({ state: "attack", move: id, char: "silk", mt: t, seq: "1", dt: 1 / 60, snap: false, gap });
      r.holder.updateMatrixWorld(true);
      const palm = r.h.localToWorld(new THREE.Vector3(0.06 * 0.42, -0.17 * 0.42, 0)), onShaft = c.prop.worldToLocal(palm.clone());
      assert.ok(Math.hypot(onShaft.x, onShaft.z) < 0.005, `${id} gap ${gap} tick ${t}: palm ${Math.hypot(onShaft.x, onShaft.z).toFixed(4)} m off the shaft`);
      assert.ok(onShaft.y > -0.001 && onShaft.y < LEN, `${id}: the hand is on the cane`);
      const e = new THREE.Vector3().setFromMatrixPosition(r.f.matrixWorld), s = new THREE.Vector3().setFromMatrixPosition(r.u.matrixWorld);
      assert.ok(Math.abs(e.distanceTo(s) - 0.28) < 1e-6);
      if (t === m.startup) assert.ok(c.tip.z <= tipLimit("silk", id, gap) + 0.13 && c.prop.position.z <= tipLimit("silk", id, gap, 0.27) + 0.13, `${id} gap ${gap}: tip at ${c.tip.z.toFixed(2)}, limit ${tipLimit("silk", id, gap).toFixed(2)}`);
    }
    c.dispose(); assert.equal(r.holder.children.length, 1);
  }
});

test("the tip's limit: the end of the hit box in the open, the opponent's body up close; a skin without the arm gets no cane", () => {
  const box = PUSH_W / 2 + movesOf("silk").L1.reach * CAST.silk.reach;
  assert.ok(Math.abs(tipLimit("silk", "L1", 9) - box - 0.12) < 1e-9);
  assert.ok(tipLimit("silk", "L1", 1) < 1);
  assert.equal(createCane(new THREE.Group(), new THREE.Group()), null);
});

/** @param {any} r @param {any} c */
const run = (r, c) => (/** @type {any} */ o, n = 1) => { for (let i = 0; i < n; i++) c.update({ state: "idle", move: null, char: "silk", mt: 0, seq: "0", dt: 1 / 60, snap: false, gap: 1.7, ...o }); r.holder.updateMatrixWorld(true); };

test("two-handed: the left glove is on the shaft in the block and through the heavy's hit; the poke leaves the left arm alone", () => {
  const r = rig(), c = /** @type {any} */ (createCane(r.root, r.holder)), go = run(r, c);
  const off = () => { const p = c.prop.worldToLocal(r.hl.localToWorld(new THREE.Vector3(0, 0.1, 0))); return Math.hypot(p.x, p.z); };
  go({ state: "blockstun" }, 30); assert.ok(off() < 0.06, `block: ${off().toFixed(3)} m`);
  const m = movesOf("silk").H; for (let t = 0; t <= m.startup; t += 0.5) go({ state: "attack", move: "H", mt: t, seq: "h" });
  assert.ok(off() < 0.12, `heavy: ${off().toFixed(3)} m`);
  const q = r.hl.parent.quaternion.clone(); go({ state: "attack", move: "L1", mt: 4, seq: "l" }); assert.ok(r.hl.parent.quaternion.angleTo(q) < 1e-6);
  c.dispose();
});

test("he leans on it: the tip stands on the mat in the intro and after a win", () => {
  const r = rig(), c = /** @type {any} */ (createCane(r.root, r.holder)); run(r, c)({ lean: true }, 60);
  assert.ok(Math.abs(c.tip.y - 0.015) < 0.02, `tip at ${c.tip.y.toFixed(3)} m`);
  c.dispose();
});

test("a knockout: the cane leaves the hand, falls, lies flat on the mat and stays there; the next round it is back in his hand", () => {
  const r = rig(), c = /** @type {any} */ (createCane(r.root, r.holder)), go = run(r, c);
  go({}, 5); go({ state: "ko" }, Math.floor(DROP_S * 60) - 1); assert.equal(c.dropped, false);
  go({ state: "ko" }, 120); assert.equal(c.dropped, true);
  const a = c.prop.getWorldPosition(new THREE.Vector3()); assert.ok(a.y > 0 && a.y < 0.1 && Math.abs(c.tip.y - a.y) < 0.02, "flat on the mat");
  r.holder.position.x += 0.3; go({ state: "ko" }); assert.ok(c.prop.getWorldPosition(new THREE.Vector3()).distanceTo(a) < 0.01, "the body's slide does not carry it");
  go({}, 30); assert.equal(c.dropped, false); assert.ok(c.prop.position.y > 0.8);
  let y = 2; for (let t = 0; t < 1.5; t += 0.01) { const d = dropAt(1.2, t); assert.ok(d.y >= 0.04 && Math.abs(d.y - (t ? y : d.y)) < 0.08); y = d.y; }
  c.dispose();
});

test("up close a hold is pulled back, the arm first, then along the shaft; in the open it stays", () => {
  const h = holdAt(CANE_KEYS.L1, 1, GUARD); assert.deepEqual(fitReach(h, 0, 9), { z: h.hand[2], slide: h.slide });
  const near = fitReach(h, 0, 0.8); assert.ok(near.z < h.hand[2] && near.slide > h.slide);
  const hook = holdAt(CANE_KEYS.GRAB, 1, GUARD), n = fitReach(hook, 0, 0.7); assert.ok(n.slide < hook.slide, "a crook move shortens from the handle's side");
});

test("the burst shows at the cane's end, at the height of the blow, on the side he faces; other animals keep the event's own spot", () => {
  const at = (/** @type {string} */ id, f = 1) => /** @type {{ x: number, y: number }} */ (hitSpot({ char: "silk", x: 1, y: 0, facing: f }, id, 1.7));
  assert.ok(at("L1").x > 2 && at("L1", -1).x < 0); assert.ok(at("SWEEP").y < 0.5 && at("UP").y > 1 && at("L3").y > 1.1);
  assert.equal(hitSpot({ char: "snaps", x: 0, facing: 1 }, "L1", 1.2), null); assert.equal(hitSpot({ char: "silk", x: 0, facing: 1 }, "S_UP", 1.2), null);
});

test("sounds: one swish as a move begins, ahead of its hit; wood cracks, gloves do not change", () => {
  const f = (/** @type {any} */ o) => ({ char: "silk", state: "attack", move: "H", mt: 1, ...o });
  const s = swishOf(f({}), f({ state: "idle", move: null })); assert.ok(s && s.heavy && s.at > 0 && s.at < movesOf("silk").H.startup / 30);
  assert.equal(swishOf(f({ mt: 2 }), f({})), null); assert.ok(swishOf(f({ mt: 0 }), f({ mt: 20 })), "the same move again"); assert.equal(swishOf(f({ move: "GRAB" }), null), null);
  assert.ok(soundsFor(s).length > 0);
  for (const e of [{ t: "hit", move: "L1" }, { t: "hit", move: "H" }, { t: "counter", move: "S_OWN" }, { t: "block", move: "L1" }]) assert.notDeepEqual(soundsFor({ ...e, wood: true }), soundsFor(e));
});

test("bodies: the counter cracks back once it caught a hit; he waits upright before the bell, the others stay in their stance", async () => {
  const meta = JSON.parse((await import("node:fs")).readFileSync(new URL("../assets/clips.json", import.meta.url), "utf8"));
  const f = { state: "attack", move: "S_OWN", mt: 6, char: "silk" };
  assert.equal(poseFor(f, meta).clip, "CTR_Stance"); assert.equal(poseFor({ ...f, riposte: 2 }, meta).clip, "FT_Elbow"); assert.equal(poseFor({ ...f, riposte: 40 }, meta).clip, "CTR_Stance");
  const i = { state: "idle", move: null, mt: 0, intro: true }; assert.equal(poseFor({ ...i, char: "silk" }, meta).cel, true); assert.ok(!poseFor({ ...i, char: "snaps" }, meta).cel);
});
