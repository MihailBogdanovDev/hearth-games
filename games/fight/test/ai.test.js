// Bonk Brawl bots (docs/34 §6): the lagged view, the reaction delay per level, the rubber-band, the phone-only output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createBot, botIntent, useOf, LEVELS, RUBBER, VIEW_LAG } from "../ai.js";
import { movesOf } from "../moves.js";
import { simMatch } from "../server.js";
import { mulberry } from "./sim-harness.js";

const me = (o = {}) => ({ x: 0, y: 0, facing: 1, state: "idle", move: null, mt: 0, block: false, hpPct: 100, guard: 100, seq: 0, meter: 0, ls: false, air: false, ...o });
const opp = (o = {}) => ({ x: 1.0, y: 0, facing: -1, state: "idle", move: null, mt: 0, block: false, hpPct: 100, guard: 100, seq: 0, meter: 0, ls: false, air: false, ...o });
const ATTACK = { state: "attack", move: "H", mt: 9, seq: 9 }; // past its startup: the table never reads it as "defend" (whose first entry is a guard)

/** Feed one bot a view script: the opponent idles until view index `k`, then is in an attack. Returns the intents. */
function run(level, seed, k, len, { attack = true, meOpts = {}, oppOpts = {} } = {}) {
  const first = mulberry(seed); let fresh = true;
  const bot = createBot("brawler", level, () => (fresh ? ((fresh = false), first()) : 0)); // only the reaction stream varies by seed: the table always picks its first entry (never a guard)
  const out = [];
  for (let i = 0; i < len; i++) {
    const o = attack && i >= k ? { ...ATTACK, ...oppOpts } : { ...oppOpts };
    out.push(botIntent(bot, { tick: i, me: me(meOpts), opp: opp({ x: 3.5, ...o }) }, i + VIEW_LAG)); // far: the table's first entry is a walk, so no queued press hides a guard
  }
  return out;
}
const firstBlock = (its, from) => its.findIndex((it, i) => i >= from && it.block === true);

test("bot never reacts to a move before its startup tick is on its lagged view", () => {
  const K = 30;
  for (const level of ["easy", "normal", "hard"]) {
    for (let seed = 1; seed <= 60; seed++) {
      const idle = run(level, seed, K, 80, { attack: false }), att = run(level, seed, K, 80);
      // until the attack is on the view (and `react` ticks beyond) the two bots are indistinguishable
      for (let i = 0; i < K; i++) assert.deepEqual(att[i], idle[i], `${level} seed ${seed} tick ${i}`);
      const b = firstBlock(att, K);
      assert.ok(b === -1 || b >= K + LEVELS[level].react, `${level} seed ${seed}: blocked at ${b}, before ${K + LEVELS[level].react}`);
    }
  }
});

test("reaction delay matches level", () => {
  const K = 30;
  for (const level of ["easy", "normal", "hard"]) {
    let hits = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const b = firstBlock(run(level, seed, K, 80, { oppOpts: {} }), K);
      if (b >= 0) { hits++; assert.equal(b, K + LEVELS[level].react, `${level} seed ${seed}`); }
    }
    assert.ok(hits > 0, `${level} blocked at least once in 80 seeds`);
  }
  assert.deepEqual([LEVELS.easy.react, LEVELS.normal.react, LEVELS.hard.react], [15, 10, 7]);
  assert.deepEqual([LEVELS.easy.block, LEVELS.normal.block, LEVELS.hard.block], [0.35, 0.6, 0.8]);
  assert.deepEqual([LEVELS.easy.antiAir, LEVELS.normal.antiAir, LEVELS.hard.antiAir], [0.1, 0.35, 0.6]);
  assert.deepEqual([LEVELS.easy.punish, LEVELS.normal.punish, LEVELS.hard.punish], [0, 0.3, 0.7]);
});

test("bot block chance drops 15 pp when leading by > 40 %", () => {
  const rate = (meHp, oppHp, level = "normal") => {
    let n = 0; const N = 3000;
    for (let seed = 1; seed <= N; seed++) if (firstBlock(run(level, seed * 7, 12, 40, { meOpts: { hpPct: meHp }, oppOpts: { hpPct: oppHp } }), 12) >= 0) n++;
    return n / N;
  };
  assert.equal(RUBBER.lead, 0.4); assert.equal(RUBBER.blockDrop, 0.15);
  const even = rate(100, 100), lead = rate(100, 50), edge = rate(100, 60);
  assert.ok(Math.abs(even - 0.6) < 0.03, `even ${even}`);
  assert.ok(Math.abs(even - lead - 0.15) < 0.03, `leading by 50: ${lead} (even ${even})`);
  assert.ok(Math.abs(edge - even) < 0.03, `leading by exactly 40 is not "more than 40": ${edge}`);
});

test("bots act only via press / block / stick", () => {
  const src = readFileSync(new URL("../ai.js", import.meta.url), "utf8");
  const imports = [...src.matchAll(/^import .* from "(.*)";/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["./moves.js"], "ai.js reaches no sim internals (fighter / hit / server)");
  const bot = createBot("zoner", "hard", mulberry(5)), rng = mulberry(11), seen = new Set();
  const states = ["idle", "walk", "attack", "blockstun", "hitstun", "knockdown", "getup", "air", "land"];
  for (let t = 0; t < 1500; t++) {
    const it = botIntent(bot, { tick: t, me: me({ x: -2 + rng() * 4, state: states[(rng() * states.length) | 0], meter: rng() < 0.2 ? 1000 : 600, guard: rng() * 100 }),
      opp: opp({ x: -2 + rng() * 4, state: states[(rng() * states.length) | 0], move: ["L1", "L3", "H", "RUSH", "SWEEP", "S_OWN"][(rng() * 6) | 0], mt: (rng() * 20) | 0, seq: (rng() * 5) | 0, air: rng() < 0.2, block: rng() < 0.3 }) }, t + VIEW_LAG);
    for (const k of Object.keys(it)) assert.ok(["press", "block", "stick"].includes(k), `unexpected intent field ${k}`);
    if (it.press) { seen.add(it.press.button); assert.ok(["punch", "heavy", "special", "ult"].includes(it.press.button)); assert.ok(Number.isFinite(it.press.dx) && Number.isFinite(it.press.dy)); }
    if (it.stick) assert.ok(Math.abs(it.stick.x) <= 1 && Math.abs(it.stick.y) <= 1);
    if ("block" in it) assert.equal(typeof it.block, "boolean");
  }
  assert.ok(seen.has("punch") && seen.has("heavy") && seen.has("special"), `the bot uses the buttons a phone has: ${[...seen]}`);
});

test("the server hands a bot a view at least VIEW_LAG ticks old, and a scripted driver the same one", () => {
  let n = 0;
  const drive = (v, tick) => { n++; assert.ok(v.tick <= tick - VIEW_LAG, `view of tick ${v.tick} at tick ${tick}`); assert.ok(!("dx" in v.opp) && !("buf" in v.opp) && !("block" in v.opp) && !("block" in v.me), "no inputs in the view (R42: not the held BLOCK)"); return {}; };
  simMatch({ id: "A", char: "ringo" }, { id: "B", char: "snaps" }, mulberry(3), 1, { drive: { a: drive } });
  assert.ok(n > 100);
});

test("bot uses its ult when it can reach, and a Last Stand charge counts", () => {
  const go = (meOpts, oppOpts) => {
    const bot = createBot("brawler", "normal", mulberry(2)); let pressed = false;
    for (let i = 0; i < 40; i++) { const it = botIntent(bot, { tick: i, me: me(meOpts), opp: opp(oppOpts) }, i + VIEW_LAG); if (it.press?.button === "ult") pressed = true; }
    return pressed;
  };
  assert.equal(go({ meter: 1000 }, { state: "blockstun" }), true, "full meter, opponent in blockstun");
  assert.equal(go({ meter: 400, ls: true }, {}), true, "Last Stand ready");
  assert.equal(go({ meter: 400 }, { state: "blockstun" }), false, "no ult without meter or a Last Stand");
});

test("punish and anti-air chances follow the level", () => {
  const punish = (level) => {
    let n = 0; const N = 600;
    for (let s = 1; s <= N; s++) {
      const bot = createBot("brawler", level, mulberry(s * 3)); let got = false;
      for (let i = 0; i < 12; i++) { const it = botIntent(bot, { tick: i, me: me({ state: "blockstun" }), opp: opp({ x: 0.9, state: "attack", move: "L3", mt: 12, seq: 5 }) }, i + VIEW_LAG); if (it.press?.button === "punch" && it.block) got = true; }
      if (got) n++;
    }
    return n / N;
  };
  assert.equal(punish("easy"), 0);
  assert.ok(Math.abs(punish("normal") - 0.3) < 0.07, "normal punishes about 30 % of blocked enders");
  assert.ok(Math.abs(punish("hard") - 0.7) < 0.07, "hard punishes about 70 %");
  const antiAir = (level) => {
    let n = 0; const N = 600;
    for (let s = 1; s <= N; s++) {
      const f = mulberry(s * 5); let fresh = true; const bot = createBot("brawler", level, () => (fresh ? ((fresh = false), f()) : 0)); let got = false; // the table is pinned to its first entry: only the anti-air roll can throw an uppercut
      for (let i = 0; i < 40; i++) { const it = botIntent(bot, { tick: i, me: me(), opp: opp({ x: 1.3, ...(i >= 5 ? { state: "air", air: true, y: 0.8 } : {}) }) }, i + VIEW_LAG); if (it.press?.button === "heavy" && it.press.dy < 0) got = true; }
      if (got) n++;
    }
    return n / N;
  };
  assert.ok(Math.abs(antiAir("easy") - 0.1) < 0.05); assert.ok(Math.abs(antiAir("normal") - 0.35) < 0.07); assert.ok(Math.abs(antiAir("hard") - 0.6) < 0.07);
});

test("a recovery that shows on the view is not punished before the level's reaction delay has passed", () => {
  const K = 20;
  for (const level of ["normal", "hard"]) {
    let exact = 0;
    for (let s = 1; s <= 120; s++) {
      const bot = createBot("brawler", level, mulberry(s * 11)); let first = -1;
      for (let i = 0; i < 60 && first < 0; i++) {
        const o = i >= K ? { x: 0.9, state: "attack", move: "L3", mt: 12, seq: 5 } : { x: 0.9 };
        const it = botIntent(bot, { tick: i, me: me({ state: "blockstun" }), opp: opp(o) }, i + VIEW_LAG);
        if (it.press?.button === "punch" && it.block) first = i;
      }
      if (first >= 0) { assert.ok(first >= K + LEVELS[level].react, `${level} seed ${s}: punished at ${first}, recovery showed at ${K}`); if (first === K + LEVELS[level].react) exact++; }
    }
    assert.ok(exact > 0, `${level} punishes exactly ${LEVELS[level].react} views after the recovery shows`);
  }
});

test("R37: a bot that blocked a string's worth of hits (its own guard drops) holds a punish at its level's chance: grab in reach, else heavy", () => {
  /** feed views: blockstun with `drops` guard drops of 8, opponent idle at `x` (nothing it does is read) */
  const go = (level, s, drops, x) => {
    const bot = createBot("brawler", level, mulberry(s * 13)); let got = null;
    for (let i = 0; i < 20; i++) {
      const g = 100 - 8 * Math.min(drops, Math.floor(i / 3));
      const it = botIntent(bot, { tick: i, me: me({ state: i < 18 ? "blockstun" : "idle", guard: g }), opp: opp({ x }) }, i + VIEW_LAG);
      if (i >= 3 && i < 18 && it.press && !got) got = it.press.button === "punch" && it.block ? "grab" : it.press.button === "heavy" && it.press.dy === 0 ? "heavy" : it.press.button;
    }
    return got;
  };
  for (const level of ["easy", "normal", "hard"]) {
    let n = 0; const N = 600;
    for (let s = 1; s <= N; s++) if (go(level, s, 3, 0.9)) n++;
    assert.ok(Math.abs(n / N - LEVELS[level].punish) < 0.07, `${level}: ${n / N}`);
  }
  let two = 0, grab = 0, heavy = 0;
  for (let s = 1; s <= 300; s++) { if (go("hard", s, 2, 0.9)) two++; const g = go("hard", s, 3, 1.0), h = go("hard", s, 3, 1.5); if (g === "grab") grab++; if (h === "heavy") heavy++; }
  assert.equal(two, 0, "two blocked hits are not a string's worth");
  assert.ok(grab > 150 && heavy > 150, `grab in reach ${grab}, heavy past it ${heavy}`);
});

test("R37 / R39: a jump habit (3 jumps seen in 4 s, reaction-delayed) makes one blocked hit enough for a punish (the uppercut in reach) at the level's chance", () => {
  /** the opponent jumps `jumps` times (12 views in the air each, 20 apart), then the bot blocks one hit (one guard drop) with him at x 0.9 */
  const go = (jumps, s, level = "normal") => {
    const bot = createBot("brawler", level, mulberry(s * 17)); let got = null, i = 0;
    for (let j = 0; j < jumps; j++) for (let k = 0; k < 20; k++, i++) botIntent(bot, { tick: i, me: me(), opp: opp({ x: 3.5, ...(k < 12 ? { state: "air", air: true, y: 0.8 } : {}) }) }, i + VIEW_LAG);
    for (let k = 0; k < 30; k++, i++) {
      const it = botIntent(bot, { tick: i, me: me(k < 12 ? { state: "blockstun", guard: k < 2 ? 100 : 80 } : {}), opp: opp({ x: 0.9 }) }, i + VIEW_LAG);
      if (k >= 2 && k < 12 && it.press && !got) got = it.press.button === "heavy" && it.press.dy < 0 ? "up" : it.press.button;
    }
    return got;
  };
  let three = 0, two = 0;
  for (let s = 1; s <= 100; s++) { if (go(3, s) === "up") three++; if (go(2, s) === "up") two++; }
  assert.equal(three, 100, "a jump habit: always the uppercut after the blocked hit");
  assert.equal(two, 0, "two jumps are no habit: one blocked hit is not a string");
  // R39: the answer is per level (docs/34 §6): Easy punishes the habit about 25 % of the time, Normal and Hard always
  const rate = (level) => { let n = 0; const N = 600; for (let s = 1; s <= N; s++) if (go(3, s, level) === "up") n++; return n / N; };
  assert.ok(Math.abs(rate("easy") - 0.25) < 0.06, `easy ${rate("easy")}`);
  assert.equal(rate("normal"), 1); assert.equal(rate("hard"), 1);
  assert.deepEqual([LEVELS.easy.jumpP, LEVELS.normal.jumpP, LEVELS.hard.jumpP], [0.25, 1, 1]);
  assert.deepEqual([LEVELS.easy.jumpR, LEVELS.normal.jumpR, LEVELS.hard.jumpR], [1.8, 2.6, 2.6]);
});

test("R42: no input reading: a bot's intents are the same whether or not the opponent holds BLOCK (only what the TV shows counts)", () => {
  const run = (block) => {
    const bot = createBot("grappler", "normal", mulberry(21)), rng = mulberry(4), out = [];
    const states = ["idle", "walk", "attack", "blockstun", "idle", "idle", "land"];
    for (let t = 0; t < 1200; t++) {
      const st = states[(rng() * states.length) | 0];
      const it = botIntent(bot, { tick: t, me: me({ x: 0, state: rng() < 0.8 ? "idle" : "blockstun", guard: 40 + rng() * 60 }),
        opp: opp({ x: 0.7 + rng() * 1.5, state: st, move: st === "attack" ? "L1" : null, mt: (rng() * 8) | 0, seq: (t / 20) | 0, block }) }, t + VIEW_LAG);
      out.push(JSON.stringify(it));
    }
    return out;
  };
  const held = run(true), free = run(false);
  assert.deepEqual(held, free);
  assert.ok(held.some((x) => x.includes('"punch"') && x.includes('"block":true')), "the grab still comes (on what is visible)");
});

test("a bot playing silk pokes from beyond the shared L1 reach (it reads its own move table)", () => {
  const punches = (char) => {
    let n = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const bot = createBot("counter", "normal", mulberry(seed));
      for (let i = 0; i < 12; i++) if (botIntent(bot, { tick: i, me: me({ char }), opp: opp({ x: 1.8 }) }, i + VIEW_LAG).press?.button === "punch") n++;
    }
    return n;
  };
  assert.equal(punches("ringo"), 0, "1.8 m is out of the shared string's range: it walks in");
  assert.ok(punches("silk") > 0);
});

test("its second punch landed: Snaps' bot often ends with a sure special (TAIL WHIP or GATOR CHOMP); not without the hit, and the others do not", () => {
  const ends = (persona, char, oppState) => {
    const got = new Set(); let n = 0;
    for (let s = 1; s <= 200; s++) {
      const bot = createBot(persona, "normal", mulberry(s * 7));
      const it = botIntent(bot, { tick: 0, me: me({ char, state: "attack", move: "L2", mt: 4, seq: 2 }), opp: opp({ x: 0.9, state: oppState }) }, VIEW_LAG);
      if (it.press?.button === "special") { n++; got.add(it.press.dy < 0 ? "S_UP" : "S_OWN"); }
    }
    return { n, got: [...got].sort() };
  };
  const snaps = ends("rushdown", "snaps", "hitstun");
  assert.ok(snaps.n > 130, `${snaps.n}`); assert.deepEqual(snaps.got, ["S_OWN", "S_UP"]);
  for (const id of snaps.got) assert.equal(useOf(movesOf("snaps")[id]).sure, true);
  assert.equal(ends("rushdown", "snaps", "idle").n, 0, "a whiff");
  assert.equal(ends("brawler", "christy", "hitstun").n, 0);
});

test("the bot starts DEATH ROLL only from where its grab still reaches a standing target", () => {
  const m = movesOf("snaps").S_FWD, catches = 0.6 + m.reach + (m.travel * (m.startup + m.active - 1)) / (m.startup + m.active);
  assert.ok(Math.abs(catches - 2.6125) < 1e-9);
  const rolls = (dist) => {
    let n = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const bot = createBot("rushdown", "normal", mulberry(seed));
      for (let t = 0; t < 40; t++) { const it = botIntent(bot, { tick: t, me: me({ char: "snaps" }), opp: opp({ x: dist, char: "riot" }) }, t + VIEW_LAG); if (it.press?.button === "special" && it.press.dx === 1) n++; }
    }
    return n;
  };
  assert.ok(rolls(catches - 0.02) > 0); assert.equal(rolls(catches + 0.02), 0);
});
