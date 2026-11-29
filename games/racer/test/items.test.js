// Street items (docs/29 §4) — pure module tests incl. plan Review Focus 4: items never stop a kart dead, never target their
// user, a Drone with nothing ahead does nothing. Plus catch-up odds, box respawn, shield, items-off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TRACKS_V2 } from "../tracks/index.js";
import { bakeTrack, pointAt } from "../track.js";
import { createKart, stepKart } from "../kart.js";
import {
  ITEM_KINDS, ITEM_RESPAWN, BOOMBOX_R, SHIELD_T, FLOOR_V, DRONE_MAX_T,
  createItems, clearFx, oddsFor, raceQ, rollItem, step, useItem, snapshot, slowOf, boxLateralAhead,
} from "../items.js";

const track = bakeTrack(TRACKS_V2[0]);
/** Deterministic rng in [0,1). */
const lcg = (seed = 7) => () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;

/** A racer `s` m along the track at `lateral`, moving at `v`. */
function racer(id, s, lateral, pos, v = 20, item = null) {
  const p = pointAt(track, s, lateral);
  const kart = createKart(track, p.x, p.y, p.h);
  kart.v = v; kart.item = item;
  return { id, kart, pos };
}
const evs = (list, t) => list.filter((e) => e.t === t);
/** Step the world for `secs` in `dt` slices, collecting events. */
function run(world, racers, secs, dt = 1 / 30) {
  const out = [];
  for (let t = 0; t < secs - 1e-9; t += dt) out.push(...step(world, racers, dt, lcg()));
  return out;
}
/** Park a kart on the nearest puddle. */
const onto = (k, h) => { k.x = h.x; k.y = h.y; k.z = h.z; };

test("odds tables follow docs/29 §4 and sum to 100", () => {
  const sum = (q) => oddsFor(q).reduce((a, [, w]) => a + w, 0);
  for (const q of [0, 0.1, 0.3, 0.5, 0.7, 1]) assert.equal(Math.round(sum(q)), 100, `q ${q}`);
  assert.deepEqual(Object.fromEntries(oddsFor(0)), { nitro: 30, oil: 35, shield: 25, boombox: 10 });
  assert.deepEqual(Object.fromEntries(oddsFor(1)), { nitro: 25, drone: 30, boombox: 20, paint: 15, shield: 10 });
  assert.deepEqual(oddsFor(0.4).map(([k]) => k).sort(), [...ITEM_KINDS].sort());
  assert.equal(raceQ(1, 6), 0); assert.equal(raceQ(6, 6), 1); assert.equal(raceQ(1, 1), 0);
});

test("catch-up: the back of the pack rolls Drone/Paint/Boombox far more than the front", () => {
  const rng = lcg(), n = 6000, count = (q) => {
    const c = Object.fromEntries(ITEM_KINDS.map((k) => [k, 0]));
    for (let i = 0; i < n; i++) c[rollItem(q, rng)]++;
    return c;
  };
  const front = count(0), back = count(1), mid = count(0.4);
  assert.equal(front.drone + front.paint, 0);
  assert.equal(back.oil, 0);
  assert.ok(back.drone / n > 0.27 && back.drone / n < 0.33, `drone ${back.drone / n}`);
  assert.ok(back.drone + back.paint + back.boombox > 2 * (front.drone + front.paint + front.boombox));
  for (const k of ITEM_KINDS) assert.ok(mid[k] / n > 0.13 && mid[k] / n < 0.2, `${k} ${mid[k] / n}`);
});

test("boxes sit on the item rows across the road, respawn 3 s after pickup", () => {
  const w = createItems(track);
  assert.ok(w.boxes.length >= track.itemRows.length * 3);
  assert.ok(w.boxes.every((b) => b.up));
  const b0 = w.boxes[0], p = pointAt(track, track.itemRows[0].s, b0.lateral);
  assert.ok(Math.hypot(b0.x - p.x, b0.y - p.y) < 0.5);
  const me = racer("a", track.itemRows[0].s, b0.lateral, 1, 10), all = [me];
  const e = step(w, all, 1 / 30, lcg());
  assert.deepEqual(evs(e, "item").map((x) => [x.id, ITEM_KINDS.includes(x.kind)]), [["a", true]]);
  assert.ok(me.kart.item);
  assert.equal(snapshot(w).boxes[0].up, false);
  me.kart.item = null; // drop it, then sit on the empty box
  run(w, all, ITEM_RESPAWN - 0.2);
  assert.equal(snapshot(w).boxes[0].up, false, "still down before 3 s");
  assert.equal(me.kart.item, null, "a down box gives nothing");
  run(w, all, 0.4);
  assert.ok(snapshot(w).boxes[0].up || me.kart.item, "back up (or picked up again) after 3 s");
  assert.ok(snapshot(w).boxes.every((b) => ["i", "x", "y", "z", "up"].every((f) => f in b)));
});

test("a kart already holding an item leaves boxes alone; air karts miss them", () => {
  const w = createItems(track), b = w.boxes[0];
  const full = racer("a", track.itemRows[0].s, b.lateral, 1, 10, "oil");
  step(w, [full], 1 / 30, lcg());
  assert.equal(full.kart.item, "oil"); assert.ok(snapshot(w).boxes[0].up);
  const fly = racer("b", track.itemRows[0].s, b.lateral, 1, 10);
  fly.kart.air = true; fly.kart.z += 4;
  step(w, [fly], 1 / 30, lcg());
  assert.equal(fly.kart.item, null);
});

test("items off: no boxes, no pickup, nothing happens on use", () => {
  const w = createItems(track, { enabled: false });
  assert.deepEqual(snapshot(w), { boxes: [], hazards: [], projectiles: [] });
  const me = racer("a", track.itemRows[0].s, 0, 1, 10, "nitro");
  assert.deepEqual(useItem(w, [me], "a"), []);
  assert.equal(me.kart.boost, 0);
  step(w, [me], 1 / 30, lcg());
  assert.equal(me.kart.item, "nitro");
});

test("Nitro: a 1.5 s boost, item consumed", () => {
  const w = createItems(track), me = racer("a", 300, 0, 1, 20, "nitro");
  const e = useItem(w, [me], "a");
  assert.equal(me.kart.item, null);
  assert.equal(me.kart.boost, 1.5);
  assert.deepEqual(evs(e, "use").map((x) => [x.id, x.kind]), [["a", "nitro"]]);
  assert.ok(evs(e, "boost").some((x) => x.id === "a" && x.src === "nitro"));
});

test("Oil: tap puts a puddle ahead, hold drops it behind; a rival driving in spins 1.0 s at ×0.4, the owner never does", () => {
  const w = createItems(track), me = racer("a", 300, 0, 2, 20, "oil"), foe = racer("b", 270, 0, 3, 24), all = [me, foe];
  useItem(w, all, "a", { drop: true });
  let hz = snapshot(w).hazards;
  assert.equal(hz.length, 1); assert.equal(hz[0].kind, "oil");
  const behind = pointAt(track, 300 - 3, 0);
  assert.ok(Math.hypot(hz[0].x - behind.x, hz[0].y - behind.y) < 1.5, "dropped behind the owner");
  me.kart.item = "oil";
  useItem(w, all, "a", { drop: false });
  hz = snapshot(w).hazards;
  assert.equal(hz.length, 2);
  assert.ok(Math.hypot(hz[1].x - behind.x, hz[1].y - behind.y) > 5, "thrown ahead");
  onto(me.kart, hz[0]); // the owner drives over its own puddle: nothing
  step(w, all, 1 / 30, lcg());
  assert.equal(me.kart.spin, 0);
  onto(foe.kart, hz[0]); foe.kart.v = 24; // the rival does
  const e = step(w, all, 1 / 30, lcg());
  assert.deepEqual(evs(e, "hit").map((x) => [x.id, x.kind, x.by]), [["b", "oil", "a"]]);
  assert.ok(Math.abs(foe.kart.spin - 1) < 0.05);
  assert.equal(snapshot(w).hazards.length, 1, "the puddle that spun a kart is used up");
  run(w, all, 0.5);
  const sp = Math.hypot(foe.kart.v, foe.kart.lat);
  assert.ok(sp <= 0.4 * 24 + 0.5, `speed ${sp}`);
  assert.ok(sp >= FLOOR_V - 0.5, "never below the floor");
  run(w, all, 1);
  assert.equal(foe.kart.spin, 0);
  assert.equal(slowOf(foe.kart), null);
});

test("Boombox: 8 m pulse slows others ×0.6 for 0.8 s; not the user, not beyond 8 m", () => {
  const w = createItems(track), me = racer("a", 300, 0, 2, 25, "boombox");
  const near = racer("b", 300 + BOOMBOX_R - 2, 1, 1, 25), far = racer("c", 300 + BOOMBOX_R + 4, 0, 3, 25), all = [me, near, far];
  const e = useItem(w, all, "a");
  assert.deepEqual(evs(e, "hit").map((x) => [x.id, x.kind, x.by]), [["b", "boombox", "a"]]);
  assert.equal(me.kart.item, null);
  const s = slowOf(near.kart);
  assert.ok(s && Math.abs(s.cap - 15) < 1.5 && Math.abs(s.t - 0.8) < 1e-9, JSON.stringify(s));
  assert.equal(slowOf(far.kart), null); assert.equal(slowOf(me.kart), null);
  run(w, all, 1);
  assert.equal(slowOf(near.kart), null);
});

test("Paint Bomb: lands 25 m ahead, splats a kart within 3 m for 2 s (×0.8 for 0.5 s), not the owner", () => {
  const w = createItems(track), me = racer("a", 300, 0, 3, 20, "paint");
  const hit = racer("b", 325, 1.5, 2, 20), miss = racer("c", 325, -5.9, 1, 20), all = [me, hit, miss];
  const e0 = useItem(w, all, "a", { drop: false });
  assert.equal(evs(e0, "use").length, 1);
  const sn = snapshot(w);
  assert.equal(sn.projectiles.length, 1); assert.equal(sn.projectiles[0].kind, "paint");
  const e = run(w, all, 1.2);
  assert.deepEqual(evs(e, "hit").map((x) => [x.id, x.kind, x.by]), [["b", "paint", "a"]]);
  assert.ok(hit.kart.splat > 1.2 && hit.kart.splat <= 2);
  assert.equal(miss.kart.splat, 0); assert.equal(me.kart.splat, 0);
  assert.equal(snapshot(w).projectiles.length, 0);
});

test("Drone: homes on the kart one place ahead, spin-out 0.8 s; not the owner or anyone else", () => {
  const w = createItems(track), me = racer("a", 300, 0, 3, 20, "drone");
  const one = racer("b", 360, 0, 1, 5), two = racer("c", 330, 3, 2, 5), all = [me, one, two];
  useItem(w, all, "a");
  assert.equal(snapshot(w).projectiles[0].kind, "drone");
  assert.equal(me.kart.item, null);
  let e = [];
  for (let t = 0; t < 3 && !evs(e, "hit").length; t += 1 / 30) e = step(w, all, 1 / 30, lcg());
  assert.deepEqual(evs(e, "hit").map((x) => [x.id, x.kind, x.by]), [["c", "drone", "a"]]);
  assert.ok(two.kart.spin > 0.7 && two.kart.spin <= 0.8, `spin ${two.kart.spin}`);
  assert.equal(one.kart.spin, 0); assert.equal(me.kart.spin, 0);
  assert.equal(snapshot(w).projectiles.length, 0);
});

test("Drone with nobody ahead does nothing (the item is kept); a drone that can't catch up dies after 6 s", () => {
  const w = createItems(track), lead = racer("a", 300, 0, 1, 20, "drone"), back = racer("b", 280, 0, 2, 20);
  assert.deepEqual(useItem(w, [lead, back], "a"), []);
  assert.equal(lead.kart.item, "drone");
  assert.deepEqual(snapshot(w).projectiles, []);
  assert.equal(back.kart.spin, 0);
  // a target that is out of the race (finished) isn't chased
  const me = racer("c", 300, 0, 2, 20, "drone"), gone = racer("d", 330, 0, 1, 20); gone.out = true;
  assert.deepEqual(useItem(w, [me, gone], "c"), []);
  // a target outrunning the drone: the drone is gone after DRONE_MAX_T
  const w2 = createItems(track), a = racer("a", 100, 0, 2, 20, "drone"), far = racer("b", 700, 0, 1, 0);
  far.kart.x += 2000; // well beyond 6 s × 45 m/s
  useItem(w2, [a, far], "a");
  const e = run(w2, [a, far], DRONE_MAX_T + 0.5);
  assert.equal(evs(e, "hit").length, 0);
  assert.equal(snapshot(w2).projectiles.length, 0);
});

test("Shield: blocks one hit then is gone; times out after 6 s", () => {
  const w = createItems(track), me = racer("a", 300, 0, 2, 20, "shield"), foe = racer("b", 330, 0, 1, 20, "oil");
  const all = [me, foe];
  const e = useItem(w, all, "a");
  assert.equal(me.kart.shield, SHIELD_T); assert.equal(me.kart.item, null);
  assert.equal(evs(e, "use")[0].kind, "shield");
  useItem(w, all, "b", { drop: false });
  onto(me.kart, snapshot(w).hazards[0]);
  const e1 = step(w, all, 1 / 30, lcg());
  assert.equal(me.kart.spin, 0, "absorbed");
  assert.equal(me.kart.shield, 0);
  assert.equal(slowOf(me.kart), null);
  assert.ok(evs(e1, "hit").length === 1 && evs(e1, "hit").every((x) => x.blocked === true));
  foe.kart.item = "oil"; useItem(w, all, "b", { drop: true });
  onto(me.kart, snapshot(w).hazards.at(-1));
  step(w, all, 1 / 30, lcg());
  assert.ok(me.kart.spin > 0, "second hit lands");
  me.kart.item = "shield"; useItem(w, all, "a");
  run(w, all, SHIELD_T + 0.1);
  assert.equal(me.kart.shield, 0);
});

test("Review Focus 4: no effect stops a kart dead — even all of them at once, under power", () => {
  const w = createItems(track), me = racer("a", 335, 0, 4, 20, "boombox"); // on the straight: the victim holds no steering, the walls hug the road
  const victim = racer("v", 338, 0, 3, 28), all = [me, victim];
  victim.kart.x = me.kart.x + 3 * Math.cos(me.kart.h); victim.kart.y = me.kart.y + 3 * Math.sin(me.kart.h);
  victim.kart.h = me.kart.h;
  let min = Infinity;
  const drive = (secs) => {
    for (let t = 0; t < secs; t += 1 / 60) {
      stepKart(victim.kart, { dx: 0, gas: true, drift: false }, { track }, 1 / 60);
      step(w, all, 1 / 60, lcg());
      min = Math.min(min, Math.hypot(victim.kart.v, victim.kart.lat));
    }
  };
  useItem(w, all, "a"); // boombox pulse
  me.kart.item = "oil"; useItem(w, all, "a", { drop: true }); onto(victim.kart, snapshot(w).hazards[0]);
  me.kart.item = "paint"; useItem(w, all, "a", { drop: true });
  me.kart.item = "drone"; useItem(w, all, "a");
  drive(4);
  assert.ok(min >= FLOOR_V - 0.6, `slowest ${min.toFixed(2)} m/s`);
  assert.ok(victim.kart.v > 0);
  // a kart already crawling is not slowed further
  const crawl = racer("c", 330, 0, 1, 2), w2 = createItems(track), me2 = racer("d", 320, 0, 2, 20, "boombox");
  useItem(w2, [me2, crawl], "d");
  step(w2, [me2, crawl], 1 / 30, lcg());
  assert.ok(crawl.kart.v >= 1.9, `crawler ${crawl.kart.v}`);
});

test("Review Focus 4: never targets the user — every item, any company", () => {
  for (const kind of ITEM_KINDS) {
    const w = createItems(track), me = racer("a", 300, 0, 2, 20, kind);
    const all = [me, racer("b", 310, 1, 1, 20), racer("c", 292, -1, 3, 20)];
    const e = [...useItem(w, all, "a", { drop: true })];
    me.kart.item = kind; e.push(...useItem(w, all, "a", { drop: false }));
    e.push(...run(w, all, 8));
    assert.ok(evs(e, "hit").every((x) => x.id !== "a" && x.by === "a"), kind);
    assert.equal(me.kart.spin, 0, kind); assert.equal(me.kart.splat, 0, kind); assert.equal(slowOf(me.kart), null, kind);
  }
  // alone on the road: a pulse hits nobody
  const w = createItems(track), solo = racer("a", 300, 0, 1, 20, "boombox");
  assert.deepEqual(evs(useItem(w, [solo], "a"), "hit"), []);
});

test("boxLateralAhead: the up box nearest your line in the next row, null when none close or all down", () => {
  const w = createItems(track), row = track.itemRows[0].s;
  const lat = boxLateralAhead(w, track, row - 30, 0.4, 45);
  assert.ok(lat !== null && Math.abs(lat - 0.4) <= 1.6);
  assert.equal(boxLateralAhead(w, track, row - 30, 0, 10), null);
  for (const b of w.boxes) if (Math.abs(b.s - row) < 1) b.up = false;
  assert.equal(boxLateralAhead(w, track, row - 30, 0, 45), null);
});

test("review: clearFx drops a stale speed cap and puddle immunity (respawn)", () => {
  const w = createItems(track), me = racer("a", 300, 0, 2, 25, "boombox"), foe = racer("b", 304, 0, 1, 25);
  useItem(w, [me, foe], "a");
  assert.ok(slowOf(foe.kart), "boombox capped the rival");
  clearFx(foe.kart);
  assert.equal(slowOf(foe.kart), null);
  clearFx(me.kart); // harmless on a kart with no effects
});

test("review: Drone targets the nearest live kart ahead, skipping finished / ghost karts directly in front", () => {
  const w = createItems(track), me = racer("a", 300, 0, 4, 20, "drone");
  const p3 = racer("c", 310, 0, 3, 5), p2 = racer("d", 330, 0, 2, 5), p1 = racer("e", 360, 0, 1, 5);
  p3.out = true; // a ghost / finished kart one place ahead
  useItem(w, [me, p3, p2, p1], "a");
  assert.equal(snapshot(w).projectiles.length, 1);
  assert.equal(w.projectiles[0].target, "d", "the next live kart ahead, not strictly pos-1");
  // only dead karts ahead: the item is kept
  const w2 = createItems(track), m2 = racer("a", 300, 0, 2, 20, "drone"), g2 = racer("b", 330, 0, 1, 5); g2.out = true;
  assert.deepEqual(useItem(w2, [m2, g2], "a"), []);
  assert.equal(m2.kart.item, "drone");
});

test("review: Paint Bomb ignores an airborne kart and one in another height band at the landing", () => {
  const mk = (tweak) => {
    const w = createItems(track), me = racer("a", 300, 0, 3, 20, "paint"), v = racer("b", 325, 1.5, 2, 20);
    tweak(v.kart);
    useItem(w, [me, v], "a", { drop: false });
    const e = run(w, [me, v], 1.2);
    return [evs(e, "hit").length, v.kart.splat];
  };
  assert.deepEqual(mk(() => {}).map((x) => x > 0), [true, true], "control: a ground kart is splatted");
  assert.deepEqual(mk((k) => { k.air = true; k.z += 4; }), [0, 0], "airborne");
  assert.deepEqual(mk((k) => { k.z += 6; }), [0, 0], "on another level");
});
