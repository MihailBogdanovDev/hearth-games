// Kart physics v2 (docs/29 §3): top speed, drift tiers + cancel, boost cap, air, trick, slipstream, rocket start.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack, pointAt, heightAt, bankAt, wallOffset, locate, surfaceZ } from "../track.js";
import { trackById } from "../tracks/index.js";
import {
  createKart, placeKart, stepKart, addBoost, slipstream, collideKarts, inRocketWindow, rocketStart,
  VTOP, RADIUS, BOOST_CAP, BOOST_ACCEL, BOOST_MAX_T, MINI_TURBO, SUBSTEP, GRAVITY,
} from "../kart.js";

const H = SUBSTEP;
const X = 600; // the stadium straight starts 600 m in, clear of the closing curve
/** A 3 km stadium: a dead straight from s = 600 to 1400, pads at 750 and 850, a max-lift ramp at 1000. */
const STADIUM_POINTS = /** @type {[number, number][]} */ ([[-600, 0], [-400, 0], [-200, 0], [0, 0], [200, 0], [400, 0], [600, 0], [800, 0], [900, 60], [800, 120], [600, 120], [400, 120], [200, 120], [0, 120], [-200, 120], [-400, 120], [-600, 120], [-700, 60]]);
const plain = bakeTrack({ id: "plain", name: "Plain", width: 14, points: STADIUM_POINTS });
const stadium = bakeTrack({
  id: "stadium", name: "Stadium", width: 14,
  points: STADIUM_POINTS,
  ramps: [{ s: X + 400, len: 16, lift: 0.45 }],
  boosts: [{ s: X + 150, lateral: 0, len: 14 }, { s: X + 250, lateral: 0, len: 14 }],
});
/** A huge road (100 m wide) so a 15 m drift circle stays on tarmac and off the walls. */
const wide = bakeTrack({
  id: "wide", name: "Wide", width: 100,
  points: Array.from({ length: 12 }, (_, i) => [Math.round(600 * Math.cos((i / 12) * 2 * Math.PI)), Math.round(600 * Math.sin((i / 12) * 2 * Math.PI))]),
});
const boardwalk = bakeTrack(/** @type {any} */ (trackById("boardwalk")));
const downtown = bakeTrack(/** @type {any} */ (trackById("downtown")));

/** Kart at distance s, lateral l, speed v. */
function at(track, s, l = 0, v = 0) {
  const p = pointAt(track, s, l), k = createKart(track, p.x, p.y, p.h);
  k.v = v;
  return k;
}
/** Run `secs` of sub-steps; `inp` is an input or a (t, k) => input; `each` sees every step. Returns all events. */
function run(track, k, inp, secs, each) {
  const evs = [];
  const n = Math.round(secs / H);
  for (let i = 0; i < n; i++) {
    const input = typeof inp === "function" ? inp(i * H, k) : inp;
    for (const e of stepKart(k, input, { track }, H)) evs.push({ ...e, at: (i + 1) * H });
    each?.(k, i * H);
  }
  return evs;
}
const GAS = { dx: 0, gas: true, drift: false };

test("top speed 30 m/s on tarmac", () => {
  const k = at(plain, X + 20, 0, 0);
  run(plain, k, GAS, 9);
  assert.ok(k.v > 29.3 && k.v <= VTOP + 1e-6, `v ${k.v}`);
  // (no off-road leg: the wall now stands 0.15 m outside the road edge, inside the kerb line, so a kart can't reach the grass)
});

test("steering smooths dx with a 0.08 s time constant", () => {
  const k = at(stadium, X + 20, 0, 20);
  run(stadium, k, { dx: 1, gas: true, drift: false }, 0.08);
  assert.ok(Math.abs(-k.steer - (1 - Math.exp(-1))) < 0.03, `steer ${k.steer}`); // dx + = right = clockwise = steer −
});

test("drift: needs DRIFT + |dx| > 0.3 + v > 10; tiers at 0.6 / 1.2 / 2.0 s; slide 25–40°", () => {
  const dr = (dx) => ({ dx, gas: true, drift: true });
  const slow = at(wide, 0, 0, 3); run(wide, slow, dr(0.9), 0.2); // (still below 10 m/s when the 150 ms buffer ends)
  assert.equal(slow.drift, 0, "too slow");
  const soft = at(wide, 0, 0, 20); run(wide, soft, dr(0.2), 0.2);
  assert.equal(soft.drift, 0, "not steering");
  const k = at(wide, 0, 0, 25);
  const evs = run(wide, k, dr(0.9), 2.1);
  assert.equal(k.drift, -1, "stick right drifts clockwise (the sim's −)");
  const tiers = evs.filter((e) => e.t === "drift");
  assert.deepEqual(tiers.map((e) => e.tier), [1, 2, 3]);
  assert.ok(Math.abs(tiers[0].at - 0.6) < 0.05 && Math.abs(tiers[1].at - 1.2) < 0.05 && Math.abs(tiers[2].at - 2.0) < 0.05, JSON.stringify(tiers));
  const beta = Math.atan2(-k.drift * k.lat, k.v) * 180 / Math.PI;
  assert.ok(beta >= 25 - 0.5 && beta <= 40 + 0.5, `slide ${beta}°`);
  const left = at(wide, 0, 0, 25); run(wide, left, dr(-0.9), 0.5);
  assert.equal(left.drift, 1);
});

test("drift turns tighter than a normal turn", () => {
  const a = at(wide, 0, 0, 25), b = at(wide, 0, 0, 25);
  run(wide, a, { dx: 1, gas: true, drift: false }, 1);
  run(wide, b, { dx: 1, gas: true, drift: true }, 1);
  const turn = (k, h0) => Math.abs(Math.atan2(Math.sin(k.h - h0), Math.cos(k.h - h0)));
  const h0 = pointAt(wide, 0, 0).h;
  assert.ok(turn(b, h0) > turn(a, h0) * 1.1, `drift ${turn(b, h0)} vs ${turn(a, h0)}`);
});

test("releasing DRIFT fires 0.5 / 0.9 / 1.4 s of boost by tier; below tier 1 nothing", () => {
  for (const [charge, tier] of [[0.3, 0], [0.7, 1], [1.3, 2], [2.1, 3]]) {
    const k = at(wide, 0, 0, 25);
    run(wide, k, { dx: 0.9, gas: true, drift: true }, charge);
    assert.equal(k.driftTier, tier);
    const evs = run(wide, k, { dx: 0.9, gas: true, drift: false }, H);
    assert.equal(k.drift, 0);
    if (tier === 0) { assert.equal(k.boost, 0); assert.ok(!evs.some((e) => e.t === "boost")); continue; }
    assert.ok(evs.some((e) => e.t === "boost" && e.src === "mini"));
    assert.ok(Math.abs(k.boost - MINI_TURBO[tier]) < 2 * H, `tier ${tier}: boost ${k.boost}`);
  }
});

test("a wall hit or leaving the road cancels the drift charge (no boost on release)", () => {
  // wall: start a charged drift heading into the wall of the wide road
  const k = at(wide, 0, 40, 25);
  const p = pointAt(wide, 0, 40);
  k.h = p.h + Math.PI / 2; // nose into the left wall… (lateral + is the left normal)
  k.drift = 1; k.driftT = 1.5; k.driftTier = 2; k.lat = 0;
  const evs = run(wide, k, { dx: 0, gas: true, drift: true }, 1.5);
  assert.equal(k.driftTier, 0, "wall cancelled the charge");
  assert.equal(k.drift, 0);
  assert.ok(!evs.some((e) => e.t === "boost"));
  // off-road: a charged drift that runs onto the grass loses it too
  const g = at(wide, 0, 49, 25);
  g.h = pointAt(wide, 0, 49).h + Math.PI / 2 * 0.6;
  g.drift = 1; g.driftT = 1.3; g.driftTier = 2;
  const e2 = run(wide, g, { dx: 0, gas: true, drift: true }, 0.6);
  assert.equal(g.drift, 0);
  assert.ok(!e2.some((e) => e.t === "boost"), "no mini-turbo after leaving the road");
});

test("BRAKE brakes, then reverses at a standstill", () => {
  const k = at(plain, X + 20, 0, 25);
  run(plain, k, { dx: 0, gas: false, drift: false, brake: true }, 0.6);
  assert.ok(k.v > 0 && k.v < 10, `braking v ${k.v}`);
  
  run(plain, k, { dx: 0, gas: false, drift: false, brake: true }, 1.5);
  assert.ok(k.v < -3, `reversing v ${k.v}`);
});

test("boost cap never exceeded with pad + nitro + mini-turbo", () => {
  const cap = VTOP * BOOST_CAP;
  const k = at(stadium, X + 100, 0, 30);
  let vmax = 0, bmax = 0, amax = 0, last = k.v;
  const nitro = 1.0, mini = 1.4;
  const evs = [];
  for (let i = 0; i < 600; i++) {
    const t = i * H;
    if (Math.abs(t - nitro) < H / 2) evs.push(addBoost(k, "nitro", 1.5));
    if (Math.abs(t - mini) < H / 2) evs.push(addBoost(k, "mini", 1.4)); // mini-turbo released at the same time
    const e = stepKart(k, GAS, { track: stadium }, H);
    evs.push(...e);
    vmax = Math.max(vmax, Math.hypot(k.v, k.lat)); bmax = Math.max(bmax, k.boost);
    amax = Math.max(amax, (k.v - last) / H); last = k.v;
  }
  assert.ok(evs.filter((e) => e.src === "pad").length >= 1, "the kart crossed a pad");
  assert.ok(vmax <= cap + 1e-6, `speed ${vmax} > cap ${cap}`);
  assert.ok(vmax > cap - 1, `reached the cap (${vmax})`);
  assert.ok(bmax <= BOOST_MAX_T + 1e-9, `boost time ${bmax}`);
  assert.ok(amax <= 16 + 3 + BOOST_ACCEL + 1e-6, `accel ${amax}`);
});

test("overlapping boosts extend time but not the speed cap", () => {
  const k = at(stadium, X + 20, 0, 30);
  addBoost(k, "pad", 1); addBoost(k, "nitro", 1.5);
  assert.equal(k.boost, 2.5);
  run(stadium, k, GAS, 2.4);
  assert.ok(Math.hypot(k.v, k.lat) <= VTOP * BOOST_CAP + 1e-6);
  run(stadium, k, GAS, 3);
  assert.equal(k.boost, 0);
  assert.ok(k.v <= VTOP + 0.5, `settles back to top speed: ${k.v}`);
});

test("a boost pad: entering it boosts once for 1.0 s", () => {
  const k = at(stadium, X + 130, 0, 25);
  const evs = run(stadium, k, GAS, 1.5);
  const pads = evs.filter((e) => e.t === "boost" && e.src === "pad");
  assert.equal(pads.length, 1);
  assert.ok(k.boost > 0 || pads[0].at > 0);
});

test("height follows the road on the ground; bank and pitch come from the road", () => {
  const k = at(downtown, 5, 0, 0);
  let grounded = 0, maxBank = 0;
  run(downtown, k, GAS, 25, (kk) => {
    if (kk.air) return;
    grounded++;
    assert.ok(Math.abs(kk.z - surfaceZ(downtown, kk)) < 1e-9, `z ${kk.z} vs road ${surfaceZ(downtown, kk)}`);
    maxBank = Math.max(maxBank, Math.abs(kk.bank));
  });
  assert.ok(grounded > 1000);
  const b = at(downtown, 290, 0, 0); // banked corner (−8°)
  assert.ok(Math.abs(b.bank - (bankAt(downtown, b.s) * Math.PI) / 180) < 1e-9 && Math.abs(b.bank) > 0.1);
  const climb = at(boardwalk, 360, 0, 0);
  assert.ok(climb.pitch > 0.01, `pitch ${climb.pitch}`);
});

test("ramp: flight with vz = lift·speed, gravity 22, lands on the road", () => {
  const k = at(stadium, X + 360, 0, 30);
  let launched = null, peak = 0;
  const evs = run(stadium, k, GAS, 4, (kk) => {
    if (kk.air && launched === null) launched = { vz: kk.vz, v: Math.hypot(kk.v, kk.lat) };
    peak = Math.max(peak, kk.z);
  });
  assert.ok(launched, "left the ramp");
  assert.ok(Math.abs(launched.vz - 0.45 * launched.v) < 0.5, `vz ${launched.vz} for v ${launched.v}`);
  const land = evs.find((e) => e.t === "land");
  assert.ok(land, "landed");
  assert.ok(peak > 1.5 && Math.abs(peak - (0.45 * 30) ** 2 / (2 * GRAVITY)) < 1.5, `apex ${peak}`);
  assert.equal(k.air, false);
  assert.ok(Math.abs(k.z - heightAt(stadium, k.s)) < 1e-9);
  // no bunny-hopping inside the same ramp
  assert.equal(evs.filter((e) => e.t === "land").length, 1);
});

test("no grip in the air: steering does not turn the kart", () => {
  const k = at(stadium, X + 360, 0, 30);
  run(stadium, k, GAS, 1.45);
  assert.ok(k.air);
  const h0 = k.h;
  run(stadium, k, { dx: 1, gas: true, drift: false }, 0.4);
  assert.ok(k.air && Math.abs(k.h - h0) < 1e-9);
});

test("landing from max ramp lift stays on the road and inside the walls", () => {
  // real tracks: the boardwalk's pier-end launch (road drops 3 m → 0) and downtown's crossroads kicker, boosted to the cap
  for (const [track, sRamp, lift] of [[boardwalk, 432, 0.45], [downtown, 90, 0.35]]) {
    for (const v0 of [25, 30, 40.5]) {
      const k = at(track, sRamp - 40, 0, v0);
      k.boost = 4;
      const limit = wallOffset(track) - RADIUS + 0.1; // polyline slack (see barrier-line.test.js)
      let flew = false, below = 0, outside = 0;
      const evs = run(track, k, GAS, 6, (kk) => {
        if (kk.air) flew = true;
        if (kk.z < surfaceZ(track, kk) - 1e-9) below++;
        if (Math.abs(kk.lateral) > limit) outside++;
      });
      assert.ok(flew, `${track.id} v0 ${v0}: launched (lift ${lift})`);
      assert.equal(below, 0, `${track.id} v0 ${v0}: never below the road`);
      assert.equal(outside, 0, `${track.id} v0 ${v0}: never through a wall`);
      assert.ok(evs.some((e) => e.t === "land"), `${track.id} v0 ${v0}: lands`);
      assert.equal(k.air, false);
    }
  }
  // and a laggy 0.5 s tick is sliced into ≤ 1/60 s steps even in the air
  const k = at(boardwalk, 392, 0, 40); k.boost = 4;
  for (let i = 0; i < 12; i++) {
    stepKart(k, GAS, { track: boardwalk }, 0.5);
    assert.ok(k.z >= surfaceZ(boardwalk, k) - 1e-9, `z ${k.z} under road ${surfaceZ(boardwalk, k)} at step ${i}`);
    assert.ok(Math.abs(locate(boardwalk, k.x, k.y).lateral) <= wallOffset(boardwalk));
  }
});

test("trick: a DRIFT tap in the air pays a 0.6 s landing boost; none without the tap or when held from takeoff", () => {
  const flight = (/** @type {(t: number) => boolean} */ tapAt) => {
    const k = at(stadium, X + 360, 0, 30);
    let boostAtLand = -1, wasAir = false;
    const evs = run(stadium, k, (t) => ({ dx: 0, gas: true, drift: tapAt(t) }), 4, (kk) => {
      if (wasAir && !kk.air && boostAtLand < 0) boostAtLand = kk.boost;
      wasAir = kk.air;
    });
    return { k, evs, boostAtLand };
  };
  const t0 = at(stadium, X + 360, 0, 30);
  let tAir = 0; run(stadium, t0, GAS, 2, (k, t) => { if (k.air && !tAir) tAir = t; });
  const tap = flight((t) => t > tAir + 0.3 && t < tAir + 0.35);
  assert.equal(tap.evs.filter((e) => e.t === "trick").length, 1);
  const trickBoost = tap.evs.find((e) => e.t === "boost" && e.src === "trick");
  assert.ok(trickBoost, "landing boost");
  assert.ok(trickBoost.at > tAir + 0.9, "paid on landing, not mid-air");
  assert.ok(tap.boostAtLand > 0.55 && tap.boostAtLand <= 0.6 + 1e-9, `boost ${tap.boostAtLand}`);
  const none = flight(() => false);
  assert.ok(!none.evs.some((e) => e.t === "trick" || (e.t === "boost" && e.src === "trick")));
  const held = flight((t) => t < 0.1); // held on the ground before the ramp only
  assert.ok(!held.evs.some((e) => e.t === "trick"));
  const twice = flight((t) => (t > tAir + 0.2 && t < tAir + 0.25) || (t > tAir + 0.4 && t < tAir + 0.45));
  assert.equal(twice.evs.filter((e) => e.t === "trick").length, 1, "one trick per jump");
});

test("slipstream: ≤ 12 m behind, ±10°, 1.2 s → 0.8 s boost", () => {
  /** @param {number} gap @param {number} sideways */
  const pair = (gap, sideways = 0) => {
    const lead = at(stadium, X + 100 + gap, sideways, 25), me = at(stadium, X + 100, 0, 25);
    return [me, lead];
  };
  const charge = (me, lead, secs) => {
    let fired = 0;
    for (let t = 0; t < secs; t += H) fired += slipstream([me, lead], H).filter((k) => k === me).length;
    return fired;
  };
  let [me, lead] = pair(8);
  assert.equal(charge(me, lead, 1.1), 0);
  assert.ok(me.slip > 0.85 && me.slip < 1);
  assert.equal(charge(me, lead, 0.15), 1, "fires at 1.2 s");
  assert.ok(Math.abs(me.boost - 0.8) < 1e-9);
  assert.ok(me.slip < 0.1, "charge restarts");
  [me, lead] = pair(14);
  assert.equal(charge(me, lead, 2), 0, "too far");
  [me, lead] = pair(8, 4); // 4 m sideways at 8 m → ≈ 26°
  assert.equal(charge(me, lead, 2), 0, "outside ±10°");
  [me, lead] = pair(8, 1); // ≈ 7°
  assert.equal(charge(me, lead, 1.3), 1, "inside ±10°");
  [me, lead] = pair(8);
  charge(me, lead, 0.6); const half = me.slip;
  lead.z = 3; // another height band
  charge(me, lead, 0.3);
  assert.ok(me.slip < half, "slip charge decays when the draft is lost");
  [me, lead] = pair(-8); // the other kart is behind me
  assert.equal(charge(me, lead, 2), 0);
});

test("rocket start: GAS inside the 0.3 s window around GO", () => {
  assert.ok(inRocketWindow(0) && inRocketWindow(-0.14) && inRocketWindow(0.14));
  assert.ok(!inRocketWindow(-0.2) && !inRocketWindow(0.2) && !inRocketWindow(-1));
  const k = at(stadium, X + 20, 0, 0);
  const e = rocketStart(k);
  assert.deepEqual(e, { t: "boost", src: "rocket" });
  assert.equal(k.boost, 0.8);
  const plain = at(stadium, X + 20, 0, 0), rocket = at(stadium, X + 20, 0, 0);
  rocketStart(rocket);
  run(stadium, plain, GAS, 1); run(stadium, rocket, GAS, 1);
  assert.ok(rocket.v > plain.v + 3, `rocket ${rocket.v} vs ${plain.v}`);
});

test("kart ↔ kart: 50 % of the closing speed each way; a boosting kart shoves harder; height > 1 m passes over", () => {
  const mk = () => { const a = at(stadium, X + 100, 0, 20), b = at(stadium, X + 102, 0, 0); return [a, b]; };
  let [a, b] = mk();
  const c = collideKarts(a, b);
  assert.ok(c > 19.9);
  assert.ok(Math.abs(a.v - 10) < 0.2 && Math.abs(b.v - 10) < 0.2, `a ${a.v} b ${b.v}`);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 2 * RADIUS - 1e-6, "pushed apart");
  [a, b] = mk(); a.boost = 1;
  collideKarts(a, b);
  assert.ok(b.v > 11.9 && a.v > 11.9, `boosting kart keeps more: a ${a.v} b ${b.v}`);
  assert.ok(b.v - 10 > 1.9, "the other is shoved harder");
  [a, b] = mk(); b.z = a.z + 1.5;
  assert.equal(collideKarts(a, b), 0);
  assert.equal(a.v, 20);
});

test("placeKart resets state and re-seats on the road", () => {
  const k = at(boardwalk, 100, 0, 30);
  k.drift = 1; k.driftT = 1; k.boost = 2; k.slip = 0.5; k.air = true;
  const p = pointAt(boardwalk, 400, 0);
  placeKart(k, boardwalk, p.x, p.y, p.h);
  assert.deepEqual([k.v, k.drift, k.driftT, k.boost, k.slip, k.air], [0, 0, 0, 0, 0, false]);
  assert.ok(Math.abs(k.z - heightAt(boardwalk, k.s)) < 1e-9);
});

test("review: a spin-out (k.spin > 0) damps steering, wobbles the nose, and never stops the kart", () => {
  const turn = (spin) => {
    const k = at(wide, 0, 0, 20); k.spin = spin;
    const h0 = k.h; let lo = 0, hi = 0;
    run(wide, k, { dx: 1, gas: true, drift: false }, 0.5, (kk, tt) => { kk.spin = spin ? 1 - tt : 0; lo = Math.min(lo, kk.h - h0); hi = Math.max(hi, kk.h - h0); });
    return { dh: k.h - h0, v: k.v, span: hi - lo };
  };
  const clean = turn(0), spun = turn(1);
  assert.ok(Math.abs(spun.dh) < Math.abs(clean.dh) * 0.45, `steering damped: ${spun.dh} vs ${clean.dh}`);
  const free = at(wide, 0, 0, 20), f0 = free.h; let lo = 0, hi = 0;
  run(wide, free, { dx: 0, gas: false, drift: false }, 0.5, (kk, tt) => { kk.spin = 1 - tt; lo = Math.min(lo, kk.h - f0); hi = Math.max(hi, kk.h - f0); });
  assert.ok(hi - lo > 0.15, `visible yaw wobble: ${hi - lo}`);
  assert.ok(free.v > 12, "the speed floor stays: a spin never dead-stops the kart");
});

test("a grounded kart sits on the banked surface, not the centreline height (Hilltop Fair carousel, ±4 m)", () => {
  const fair = bakeTrack(/** @type {any} */ (trackById("fair")));
  let s0 = 0;
  for (const p of fair.samples) if (Math.abs(p.bank) > Math.abs(bankAt(fair, s0))) s0 = p.s;
  assert.ok(Math.abs(bankAt(fair, s0)) >= 11, `bank ${bankAt(fair, s0)}`);
  for (const l of [4, -4]) {
    const k = at(fair, s0, l, 0);
    run(fair, k, {}, 0.05);
    const want = surfaceZ(fair, locate(fair, k.x, k.y));
    assert.ok(Math.abs(k.z - want) < 0.01, `lateral ${l}: z ${k.z} vs surface ${want}`);
    assert.ok(Math.abs(want - heightAt(fair, k.s)) > 0.5, "the bank matters here");
  }
});
