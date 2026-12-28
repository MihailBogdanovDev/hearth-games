// @ts-check
// Who is where in the alley (docs/40 §3): one body per player, on time, round the others, and nothing left behind.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCast, findPath, distance, CLIPS } from "../platform/client/screen/alley/walk.js";
import { CREW_IDS, REACTIONS } from "../shared/crew.js";
import { parseGlb } from "../platform/tools/alley/glb.js";

const SPOTS = [[-0.74, 3.65], [0.74, 3.65], [-2.2, 3.55], [2.2, 3.55], [-1.48, 2.2], [1.48, 2.2], [-2.94, 2.15], [2.94, 2.15]];
const PLACE = { spots: SPOTS, entry: [[-3.4, 10.6], [3.4, 10.6]], door: [0, -0.5], lanes: [[-1.35, 8], [1.35, 8]], blocks: [[-4, 2.65, 0.64], [3.85, 2.9, 0.45], [3.3, 4.3, 0.24]] };
const FRAME = 1 / 60;
const who = (/** @type {number} */ n, o = {}) => ({ id: `p${n}`, char: CREW_IDS[n % 6], connected: true, ...o });
const crowd = (n = 8) => Array.from({ length: n }, (_, i) => who(i));
const cast = (o = {}) => createCast({ ...PLACE, ...o });
/** @param {ReturnType<typeof cast>} c @param {number} seconds @param {() => void} [each] */
function run(c, seconds, each) { for (let t = 0; t < seconds - 1e-9; t += FRAME) { c.step(FRAME); each?.(); } }
const at = (/** @type {any} */ b, /** @type {number[]} */ s) => Math.hypot(b.x - s[0], b.z - s[1]) < 0.02;
const of = (/** @type {ReturnType<typeof cast>} */ c, id = "p0") => c.bodies().filter((b) => b.playerId === id);
/** Everyone at home and calm. */
function settled(n = 8, o = {}) { const c = cast(o); c.set(crowd(n)); run(c, 8); return c; }

test("the clips are as long as the file says", () => {
  const { json } = parseGlb(readFileSync(new URL("../platform/client/screen/alley/assets/anims.glb", import.meta.url)));
  const real = Object.fromEntries(json.animations.map((/** @type {any} */ a) => [a.name, Math.max(...a.samplers.map((/** @type {any} */ s) => json.accessors[s.input].max[0]))]));
  assert.deepEqual(Object.keys(CLIPS).sort(), Object.keys(real).sort());
  for (const [k, d] of Object.entries(CLIPS)) assert.ok(Math.abs(d - real[k]) < 0.002, `${k}: ${d}, not ${real[k]}`);
});

test("a new character walks to its spot within 4 s, turns to the room, waves, then idles", () => {
  for (let n = 0; n < 8; n++) {
    const c = cast(), all = crowd(8).slice(0, n + 1);
    c.set(all.slice(0, n)); run(c, 8);
    c.set(all);
    /** @type {string[]} */ const clips = [];
    let when = 0, t = 0;
    run(c, 8, () => {
      const [b] = of(c, `p${n}`);
      t += FRAME;
      if (!b) return;
      if (b.clip !== clips.at(-1)) clips.push(b.clip);
      if (!when && at(b, SPOTS[n]) && b.mode === "stand") when = t;
      assert.ok(Math.abs(b.y) < 0.4 && Number.isFinite(b.heading));
    });
    assert.ok(when > 1 && when <= 3.6, `spot ${n} after ${when.toFixed(2)} s`);
    assert.deepEqual(clips.slice(-3), ["Idle_Loop", "Wave", "Idle_Loop"], clips.join());
    assert.equal(clips[0], "Jog_Fwd_Loop");
    assert.ok(clips.includes("Walk_Loop"), "the last stretch is walked");
    assert.ok(Math.abs(of(c, `p${n}`)[0].heading) < 0.4, "faces the camera");
  }
});

test("eight at once: all there within 4 s, none in step with another", () => {
  const c = cast();
  c.set(crowd());
  run(c, 4);
  assert.ok(c.bodies().length === 8 && c.bodies().every((b, i) => at(b, SPOTS[i])), JSON.stringify(c.bodies().map((b) => [b.x, b.z])));
  run(c, 6);
  run(c, 6, () => {
    const t = c.bodies().map((b) => { assert.equal(b.clip, "Idle_Loop"); return b.clipT; }).sort((a, b) => a - b);
    t.forEach((v, i) => assert.ok((i ? v - t[i - 1] : v + CLIPS.Idle_Loop - t[7]) > 0.05, "two in step"));
  });
});

/** Metres a second the feet of each skin push back at, one and the same clip: measured on the skins, Dart's legs are longer. @type {Record<string, number>} */
const LEGS = { snaps: 1, dart: 1.12, riot: 1, ringo: 1, silk: 1, christy: 1 };
for (const char of CREW_IDS) test(`feet keep pace with the ground: ${char}`, () => {
  const c = cast(), clips = new Set();
  c.set([who(0, { char })]);
  let [was] = c.bodies(), off = 0, n = 0;
  run(c, 3, () => {
    const [b] = c.bodies();
    if (was && b.mode === "in" && b.clip === was.clip) {
      const ground = Math.hypot(b.x - was.x, b.z - was.z) / FRAME, feet = b.speed * (b.clip === "Walk_Loop" ? 1.05 : 5.36) * LEGS[char];
      assert.ok(Math.abs(ground - feet) < 0.45, `off by ${ground - feet} m/s`);
      off += feet / ground - 1; n++; clips.add(b.clip);
    }
    was = b;
  });
  assert.equal(clips.size, 2);
  assert.ok(Math.abs(off / n) < 0.03, `feet ${((off / n) * 100).toFixed(1)} % off`);
});

test("nobody walks through one who stands, or through what is built there", () => {
  for (let n = 1; n < 8; n++) {
    const c = settled(8);
    c.set(crowd().filter((_, i) => i !== n)); run(c, 5, () => check(c)); // one off
    c.set(crowd()); run(c, 5, () => check(c));                             // and in again
  }
  /** @param {ReturnType<typeof cast>} c */
  function check(c) {
    const b = c.bodies(), stand = b.filter((x) => x.mode === "stand");
    for (const w of b.filter((x) => x.mode !== "stand")) {
      for (const s of stand) assert.ok(Math.hypot(w.x - s.x, w.z - s.z) > 0.62, `${w.key} through ${s.key}: ${Math.hypot(w.x - s.x, w.z - s.z).toFixed(2)}`);
      for (const [x, z, r] of PLACE.blocks) assert.ok(Math.hypot(w.x - x, w.z - z) > r + 0.25, `${w.key} through a wall at ${x}, ${z}`);
    }
  }
});

test("findPath: straight when free, else round it and not much longer", () => {
  assert.equal(findPath([0, 0], [4, 0], [[2, 3, 1]]).length, 2);
  const round = findPath([0, 0], [4, 0], [[2, 0, 1]]);
  assert.ok(round.length > 2);
  round.slice(1).forEach((p, i) => assert.ok(distance([2, 0], round[i], p) >= 1));
});

test("no character yet: no body, but the spot is kept", () => {
  const c = cast();
  c.set([who(0, { char: null }), who(1)]);
  run(c, 5);
  assert.deepEqual(c.bodies().map((b) => b.playerId), ["p1"]);
  assert.ok(at(c.bodies()[0], SPOTS[1]));
  c.set([who(0), who(1)]); run(c, 4);
  assert.ok(at(of(c)[0], SPOTS[0]));
});

test("five characters in two seconds: one body stands, all others are gone", () => {
  for (const first of [0, 6]) { // while coming, and while standing
    const c = cast();
    c.set([who(0)]); run(c, first);
    for (const char of ["dart", "riot", "ringo", "silk", "christy"]) {
      c.set([who(0, { char })]);
      run(c, 0.4, () => assert.ok(of(c).filter((b) => b.mode !== "off").length <= 1));
    }
    run(c, 4);
    assert.deepEqual(c.bodies().map((b) => [b.char, b.mode]), [["christy", "stand"]]);
    assert.ok(at(c.bodies()[0], SPOTS[0]));
  }
});

test("who leaves is gone within 4 s: from the spot, or on the way in", () => {
  for (const s of [0, 0.2, 1, 2, 3.4, 8]) for (let n = 0; n < 8; n++) {
    const c = cast();
    c.set(crowd()); run(c, s);
    c.set(crowd().filter((_, i) => i !== n)); run(c, 4);
    assert.equal(of(c, `p${n}`).length, 0, `p${n} after ${s} s`);
    assert.equal(c.bodies().length, 7);
  }
});

test("a player keeps the spot while others come and go", () => {
  const c = settled(4);
  c.set([who(0), who(3)]); run(c, 5);
  c.set([who(3), who(5), who(0), who(6)]); run(c, 5);
  assert.ok(at(of(c, "p0")[0], SPOTS[0]) && at(of(c, "p3")[0], SPOTS[3]));
  assert.ok(at(of(c, "p5")[0], SPOTS[1]) && at(of(c, "p6")[0], SPOTS[2]));
});

test("a dropped phone: the body stays, grey, and gets its colours back", () => {
  const c = settled(2);
  c.set([who(0, { connected: false }), who(1)]); c.step(FRAME);
  assert.deepEqual(c.bodies().map((b) => [b.grey, b.mode]), [[true, "stand"], [false, "stand"]]);
  c.set(crowd(2)); c.step(FRAME);
  assert.ok(c.bodies().every((b) => !b.grey));
});

test("reactions: the right clip at once, a new one replaces it, then idle again", () => {
  const c = settled(6), want = (/** @type {string} */ char) => ["Wave", "MX_Cheer", `CEL_${char}`, "FT_Taunt"];
  for (let n = 0; n < 6; n++) REACTIONS.forEach((r, i) => {
    assert.equal(c.react(`p${n}`, r), true);
    run(c, 0.1);
    assert.equal(of(c, `p${n}`)[0].clip, want(CREW_IDS[n])[i]);
  });
  const before = of(c)[0].run;
  c.react("p0", "taunt"); c.step(FRAME);
  assert.ok(of(c)[0].run > before && of(c)[0].clipT < 0.05, "the same one starts again");
  run(c, 7);
  assert.ok(c.bodies().every((b, i) => b.clip === "Idle_Loop" && at(b, SPOTS[i])));
  assert.equal(c.react("p0", "constructor"), false);
  assert.equal(c.react("nobody", "wave"), false);
});

test("to the door: from all eight spots inside within 1.2 s, and gone soon after", () => {
  for (const wild of [false, true]) {
    const c = settled();
    if (wild) for (const [i, r] of ["cheer", "dance", "taunt", "wave", "dance", "dance", "cheer"].entries()) { c.react(`p${i}`, r); run(c, 0.05); }
    assert.equal(c.inside(), false);
    c.toDoor();
    let t = 0;
    while (!c.inside() && t < 3) { c.step(FRAME); t += FRAME; for (const b of c.bodies()) if (b.z < 0.1 && b.z > -0.4) assert.ok(Math.abs(b.x) < 0.85, "through the wall"); }
    assert.ok(t <= 1.2, `${t.toFixed(2)} s`);
    run(c, 0.5);
    assert.equal(c.bodies().length, 0);
    assert.equal(c.inside(), true);
    assert.equal(c.open(), false);
  }
});

test("who joins, picks or leaves during the run: no body before they all come back out", () => {
  const c = settled(3);
  c.toDoor(); run(c, 0.4);
  c.set([who(0), who(1, { char: "silk" }), who(4), who(5, { char: null })]);
  run(c, 3, () => assert.ok(c.bodies().every((b) => ["p0", "p1", "p2"].includes(b.playerId))));
  assert.equal(c.bodies().length, 0);
  assert.equal(c.react("p0", "wave"), false);
  c.fromDoor(); run(c, 4);
  assert.deepEqual(c.bodies().map((b) => [b.playerId, b.char, b.mode]).sort(), [["p0", "snaps", "stand"], ["p1", "silk", "stand"], ["p4", "silk", "stand"]]);
});

test("out of the door: everyone at their own spot, one after the other", () => {
  const c = settled();
  c.toDoor(); run(c, 2);
  c.fromDoor();
  const seen = new Set(), counts = new Set();
  let done = 0, t = 0;
  run(c, 5, () => { t += FRAME; for (const b of c.bodies()) seen.add(b.key); counts.add(c.bodies().length); if (!done && c.bodies().length === 8 && c.bodies().every((b) => b.mode === "stand")) done = t; });
  assert.ok(done && done < 3.5, `${done.toFixed(2)} s`);
  assert.equal(seen.size, 8);
  assert.ok(counts.size > 5, "staggered");
  for (const b of c.bodies()) assert.ok(at(b, SPOTS[Number(b.playerId.slice(1))]));
});

test("a new picture after a game: into the door first, then out of it", () => {
  const c = cast();
  c.toDoor();
  assert.equal(c.inside(), true);
  c.set(crowd(2)); run(c, 1);
  assert.equal(c.bodies().length, 0);
  c.fromDoor(); run(c, 0.4);
  assert.ok(c.bodies().length && c.bodies().every((b) => b.z < 2));
});

test("ten minutes away: nobody past a spot, no old reaction, no fast-forward", () => {
  const c = settled(4);
  c.react("p1", "cheer"); c.react("p2", "dance");
  c.set([...crowd(6).slice(1)]); // one goes, two come
  run(c, 0.5);
  c.step(600);
  assert.equal(c.bodies().length, 5);
  for (const b of c.bodies()) assert.ok(at(b, SPOTS[c.seat(b.playerId)]) && b.clip === "Idle_Loop" && b.y === 0);
  run(c, 1, () => assert.ok(c.bodies().every((b) => b.clip === "Idle_Loop")));
  c.toDoor(); c.step(600);
  assert.ok(c.inside() && !c.bodies().length);
});

test("reduce motion: in place at once, no way in, out or to the door", () => {
  const c = cast({ reduced: true });
  c.set(crowd());
  assert.ok(c.bodies().length === 8 && c.bodies().every((b, i) => at(b, SPOTS[i]) && b.mode === "stand"));
  c.set(crowd(3));
  assert.equal(c.bodies().length, 3);
  c.toDoor();
  assert.ok(c.inside() && !c.bodies().length);
  c.fromDoor();
  assert.ok(c.bodies().length === 3 && c.bodies().every((b) => at(b, SPOTS[c.seat(b.playerId)])));
});

test("heads turn to who comes in, and to who shows off", () => {
  const c = settled(2);
  c.set(crowd(3)); run(c, 1.6);
  const coming = of(c, "p2")[0];
  for (const b of c.bodies().slice(0, 2)) assert.equal(Math.sign(b.look), Math.sign(coming.x - b.x), `${b.key} looks ${b.look}`);
  run(c, 8);
  c.react("p2", "dance"); run(c, 0.7);
  const star = of(c, "p2")[0];
  for (const b of c.bodies().slice(0, 2)) {
    const near = Math.hypot(star.x - b.x, star.z - b.z) < 1.7;
    assert.ok(b.look < -0.25 && b.look > (near ? -0.36 : -1.06), `${b.key} looks ${b.look}`); // next to each other: a glance, no snout in a face
  }
});

test("a new character and the old one pass each other, not through each other", () => {
  for (let i = 0; i < 8; i++) {
    const c = settled(8), all = crowd(8); let near = 9;
    all[i] = who(i, { char: CREW_IDS[(i + 3) % 6] });
    c.set(all);
    run(c, 4, () => { const [a, b] = of(c, `p${i}`); if (a && b && Math.max(a.z, b.z) < 8.5) near = Math.min(near, Math.hypot(a.x - b.x, a.z - b.z)); });
    assert.ok(near > 0.55, `seat ${i}: ${near.toFixed(2)} m`);
  }
});

test("two change their character within two seconds: whoever makes way looks who stands there", () => {
  const bad = /** @type {string[]} */ ([]);
  for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) for (let wait = 0; a !== b && wait <= 2; wait += 0.25) {
    const c = settled(8), all = crowd(8);
    const swap = (/** @type {number} */ i) => { all[i] = who(i, { char: CREW_IDS[(i + 3) % 6] }); c.set(all); };
    const look = () => {
      const l = c.bodies(), on = l.filter((x) => x.mode !== "stand");
      for (const w of on) {
        for (const s of l.filter((x) => x.mode === "stand")) if (Math.hypot(w.x - s.x, w.z - s.z) <= 0.62) bad.push(`${a},${b} after ${wait}: ${w.key} through ${s.key}, ${Math.hypot(w.x - s.x, w.z - s.z).toFixed(2)}`);
        for (const [x, z, r] of PLACE.blocks) if (Math.hypot(w.x - x, w.z - z) <= r + 0.25) bad.push(`${a},${b} after ${wait}: ${w.key} through a wall`);
      }
    };
    swap(a); run(c, wait, look); swap(b); run(c, 4.2, look);
    if (!c.bodies().every((x) => x.mode === "stand") || c.bodies().length !== 8) bad.push(`${a},${b} after ${wait}: not there`);
  }
  assert.equal(new Set(bad.map((x) => x.split(":")[0])).size, 0, bad.slice(0, 5).join("; "));
});

test("the squirrel dances a step nearer to the middle at the outer spots; whoever comes then walks round it there, and it goes home", () => {
  for (const n of [2, 3, 6, 7]) for (const wait of [0, 0.5, 1.5, 3, 3.9]) for (let m = 0; m < 8; m++) {
    if (m === n) continue;
    const c = cast(), all = crowd(8), [x, z] = SPOTS[n]; all[n] = who(n, { char: "dart" });
    c.set(all); run(c, 8);
    c.react(`p${n}`, "dance");
    /** @param {number} s */
    const watch = (s) => run(c, s, () => {
      const l = c.bodies(), dart = l.find((b) => b.playerId === `p${n}`);
      for (const w of l) if (dart && w.mode !== "stand") assert.ok(Math.hypot(w.x - dart.x, w.z - dart.z) > 0.6, `${n}, ${m} after ${wait}: ${Math.hypot(w.x - dart.x, w.z - dart.z).toFixed(2)}`);
    });
    watch(wait);
    all[m] = who(m, { char: CREW_IDS[(m + 3) % 6] }); c.set(all);
    if (wait === 1.5) { const [b] = of(c, `p${n}`); assert.ok(Math.abs(b.x) < Math.abs(x) - 0.15 && Math.abs(b.z - z) < 0.01); }
    watch(5); run(c, 3);
    assert.ok(at(of(c, `p${n}`)[0], SPOTS[n]), `${n} is not home`);
  }
});

test("the squirrel starts to dance while someone passes: no step into their way", () => {
  for (const n of [2, 3, 6, 7]) for (let wait = 0; wait <= 3.2; wait += 0.2) for (let m = 0; m < 8; m++) {
    if (m === n) continue;
    const c = cast(), all = crowd(8); all[n] = who(n, { char: "dart" });
    c.set(all); run(c, 8);
    all[m] = who(m, { char: CREW_IDS[(m + 3) % 6] }); c.set(all); run(c, wait);
    c.react(`p${n}`, "dance");
    run(c, 4, () => {
      const l = c.bodies(), dart = l.find((b) => b.playerId === `p${n}`);
      for (const w of l) if (dart && w.mode !== "stand") assert.ok(Math.hypot(w.x - dart.x, w.z - dart.z) > 0.6, `${n}, ${m} after ${wait}: ${Math.hypot(w.x - dart.x, w.z - dart.z).toFixed(2)}`);
    });
  }
});

test("a step aside never vanishes in one frame: nobody jumps, whatever the phones do", () => {
  let worst = 0, where = "";
  for (let seed = 200; seed < 230; seed++) {
    let n = seed * 7919, next = 0, ids = 0, was = new Map();
    const r = () => (n = (n * 48271) % 2147483647) / 2147483647, any = () => CREW_IDS[Math.floor(r() * 6)];
    const c = cast(), list = Array.from({ length: 2 + Math.floor(r() * 7) }, () => who(ids++));
    for (let f = 0; f < 60 * 25; f++) {
      if (f >= next) { // somebody changes, goes, comes or shows off
        next = f + Math.floor(r() * 90);
        const k = r(), i = Math.floor(r() * list.length);
        if (k < 0.45 && list[i]) list[i] = { ...list[i], char: any() };
        else if (k < 0.6 && list.length) list.splice(i, 1);
        else if (k < 0.75 && list.length < 8) list.push(who(ids++, { char: any() }));
        else if (list[i]) c.react(list[i].id, REACTIONS[Math.floor(r() * REACTIONS.length)]);
        c.set(list);
      }
      c.step(FRAME);
      const now = c.bodies();
      for (const b of now) {
        const a = was.get(b.key), d = a ? Math.hypot(b.x - a.x, b.z - a.z) - 5.8 * FRAME : 0; // over what legs can do
        if (d > worst) { worst = d; where = `seed ${seed}, frame ${f}, ${b.key}`; }
      }
      was = new Map(now.map((b) => [b.key, b]));
    }
  }
  assert.ok(worst < 0.1, `${worst.toFixed(2)} m in one frame: ${where}`);
});
