// Bot item rules (docs/29 §5): Nitro on straights, Oil/Boombox when someone is close behind/beside, Drone ≤ 40 m behind the
// next kart, Paint at lobbing range, Shield when a Drone is incoming — never in the first 3 s after GO, always after a small
// reaction delay; boxes are picked up when close to the line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TRACKS_V2 } from "../tracks/index.js";
import { bakeTrack, pointAt } from "../track.js";
import { createKart } from "../kart.js";
import { createBrain, decide, radiusAt, ITEM_GATE } from "../bot.js";

const track = bakeTrack(TRACKS_V2[0]);
/** A long straight stretch and a tight corner of the track, by radius. */
let straightS = -1, cornerS = -1;
for (let s = 0; s < track.length; s += 5) {
  if (straightS < 0 && [0, 10, 20, 30, 40, 50, 60, 70, 80, 90].every((d) => radiusAt(track, s + d) > 120)) straightS = s;
  if (cornerS < 0 && radiusAt(track, s) < 28 && radiusAt(track, s + 15) < 28) cornerS = s;
}
const CTX = { items: true, t: 10, ahead: null, behind: null, near: Infinity, droneIncoming: false, boxLat: null };
const kartAt = (s, v = 22, item = null) => { const p = pointAt(track, s, 0), k = createKart(track, p.x, p.y, p.h); k.v = v; k.item = item; return k; };

/** Run `secs` of decisions at 1/60 and report when / how long the item intent was pressed. */
function probe(item, ctx, s = straightS, secs = 2.5, v = 22) {
  const brain = createBrain(1, 0.5), k = kartAt(s, v, item);
  let first = null, ticks = 0;
  for (let i = 0; i < secs * 60; i++) {
    const out = decide(brain, k, track, null, 1 / 60, ctx);
    if (out.item) {
      if (first === null) first = i / 60;
      ticks++;
      // like the server: a tap uses the item at once, Oil / Paint need ITEM held 0.25 s to be dropped
      if ((item !== "oil" && item !== "paint") || ticks / 60 >= 0.25) k.item = null;
    }
  }
  return { first, held: ticks / 60 };
}

test("the track has a straight and a corner to test on", () => { assert.ok(straightS >= 0 && cornerS >= 0, `${straightS} ${cornerS}`); });

test("no item in hand, items off, or before ITEM_GATE s of racing: the item intent is never pressed", () => {
  assert.equal(ITEM_GATE, 3);
  assert.equal(probe(null, CTX).first, null);
  assert.equal(probe("nitro", { ...CTX, items: false }).first, null);
  assert.equal(probe("nitro", { ...CTX, t: 2.9 }).first, null);
  assert.equal(probe("nitro", null).first, null);
});

test("Nitro: on a straight after the reaction delay, as a tap; not in a corner", () => {
  const r = probe("nitro", CTX);
  assert.ok(r.first !== null && r.first >= 0.5 - 1e-6 && r.first <= 0.6, `first ${r.first}`);
  assert.ok(r.held < 0.1, "a tap, not a hold");
  assert.equal(probe("nitro", CTX, cornerS, 2).first, null);
});

test("Oil: dropped (ITEM held ≥ 0.25 s) when someone is close behind; not when nobody is", () => {
  const r = probe("oil", { ...CTX, behind: { dist: 9, lat: 0.5 } });
  assert.ok(r.first !== null && r.held >= 0.25 && r.held <= 0.4, JSON.stringify(r));
  assert.equal(probe("oil", { ...CTX, behind: { dist: 40, lat: 0 } }).first, null);
  assert.equal(probe("oil", CTX).first, null);
});

test("Boombox within ~7 m; Drone ≤ 40 m behind the next kart; Paint at lobbing range", () => {
  assert.ok(probe("boombox", { ...CTX, near: 5 }).first !== null);
  assert.equal(probe("boombox", { ...CTX, near: 20 }).first, null);
  assert.ok(probe("drone", { ...CTX, ahead: { dist: 35, lat: 0 } }).first !== null);
  assert.equal(probe("drone", { ...CTX, ahead: { dist: 80, lat: 0 } }).first, null);
  assert.equal(probe("drone", CTX).first, null);
  assert.ok(probe("paint", { ...CTX, ahead: { dist: 22, lat: 0 } }).first !== null);
  assert.equal(probe("paint", { ...CTX, ahead: { dist: 70, lat: 0 } }).first, null);
});

test("Shield: after the delay when a Drone is incoming, else after holding it a while", () => {
  const r = probe("shield", { ...CTX, droneIncoming: true });
  assert.ok(r.first !== null && r.first <= 0.6);
  const lazy = probe("shield", CTX, straightS, 4);
  assert.ok(lazy.first !== null && lazy.first >= 2, `lazy ${lazy.first}`);
});

test("boxes: with no item in hand the bot steers for a box close to its line; with one it ignores them", () => {
  const dxFor = (item, boxLat) => {
    const brain = createBrain(1, 0.5), k = kartAt(straightS, 22, item);
    let out;
    for (let i = 0; i < 30; i++) out = decide(brain, k, track, null, 1 / 60, { ...CTX, boxLat });
    return out.dx;
  };
  const free = dxFor(null, null);
  assert.ok(dxFor(null, 4) < free - 0.02, "aims toward a box on its left (+lateral): dx falls (+ = the stick's right)");
  assert.ok(dxFor(null, -4) > free + 0.02);
  assert.equal(dxFor("oil", 4), free, "holding an item: boxes are ignored");
});
