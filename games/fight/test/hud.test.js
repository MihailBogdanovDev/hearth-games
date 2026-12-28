// hud.js / fx.js / cine.js (docs/34 §7): pure maths plus draws against a recording 2D context (Node has no canvas).
import { test } from "node:test";
import assert from "node:assert/strict";
import { barFill, pips, clockText, capText, callout, meterPulse, heldState, drawHud, burstSpot, CORNER, CALLOUT_H } from "../screen/hud.js";
import { createFx, burstFor, callName, shakePx, shakeOffset, POW_SCALE, SHAKE } from "../screen/fx.js";
import { freezeOf, cineOn, cineSeconds, ultShot, victimsOf, HELD_EVENTS, createHold } from "../screen/cine.js";
import { ULT_IMPACT_S, sideCam, ndc } from "../screen/cam3d.js";
import { NAMES } from "../names.js";
import { readFileSync } from "node:fs";

/** A 2D context that records every call: texts (with the font size set before each), arcs, and a log of everything. */
function rec(em = 0) {
  const log = /** @type {string[]} */ ([]), texts = /** @type {string[]} */ ([]), sized = /** @type {{ t: string, px: number }[]} */ ([]), rects = /** @type {any[][]} */ ([]);
  let font = "";
  const g = new Proxy({}, {
    get(_t, k) {
      if (k === "log") return log; if (k === "texts") return texts; if (k === "sized") return sized; if (k === "rects") return rects;
      if (k === "measureText") return (/** @type {string} */ s) => ({ width: String(s).length * (em ? em * Number(/(\d+)px/.exec(font)?.[1]) : 8) }); // em: glyphs that grow with the font
      if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} });
      return (/** @type {any[]} */ ...a) => {
        log.push(`${String(k)}(${a.join(",")})`);
        if (k === "fillText" || k === "strokeText") { texts.push(String(a[0])); sized.push({ t: String(a[0]), px: Number(/(\d+)px/.exec(font)?.[1]) }); }
        if (k === "fillRect") rects.push(a);
      };
    },
    set(_t, k, v) { if (k === "font") font = String(v); else log.push(`${String(k)}=${v}`); return true; },
  });
  return /** @type {any} */ (g);
}
const fighter = (id, side, extra = {}) => ({ id, char: side === "a" ? "snaps" : "dart", side, team: side, x: side === "a" ? -1 : 1, y: 0, facing: side === "a" ? 1 : -1, state: "idle", move: null, mt: 0, hpPct: 80, red: 10, guard: 90, ult: 40, lastStand: null, combo: 0, active: true, hitOn: false, out: false, ...extra });
const fightState = (a = {}, b = {}, extra = {}) => ({
  phase: "match", mode: "duel", stage: { half: 4.5, gap: 2 }, freeze: null,
  match: { round: 1, clock: 42.3, wins: { a: 1, b: 0 }, toWin: 2, phase: "fight", sudden: false, result: null },
  fighters: [fighter("p1", "a", a), fighter("p2", "b", b)], projectiles: [],
  players: [{ id: "p1", name: "Alice", tip: "", ult: 0, role: "fighter", pred: null, haptic: { n: 0, ms: [] } }, { id: "p2", name: "Bob", tip: "", ult: 0, role: "fighter", pred: null, haptic: { n: 0, ms: [] } }],
  pick: null, bracket: null, crowd: { meters: { a: 20, b: 60 }, predictions: 0, split: { a: 0, b: 0 }, awards: null }, ...extra,
});
const names = (st) => Object.fromEntries(((st && st.players) || []).map((p) => [p.id, p.name]));
const draw = (st, o = {}) => { const g = rec(); drawHud(g, 1920, 1080, st, { clock: 1, names: names(st), project: () => ({ x: 0.5, y: 0.5 }), popups: [], bursts: [], flash: null, cine: null, ...o }); return g; };

// ---- pure helpers ----
test("callout text for each event", () => {
  const t = (e) => callout(e)?.text ?? null;
  assert.equal(t({ t: "round", round: 1 }), "ROUND 1"); assert.equal(t({ t: "round", round: 3 }), "ROUND 3");
  assert.equal(t({ t: "fight" }), "FIGHT!"); assert.equal(t({ t: "ko", on: "p2" }), "KO!"); assert.equal(t({ t: "timeup" }), "TIME!"); assert.equal(t({ t: "perfect", id: "p1" }), "PERFECT");
  assert.equal(t({ t: "lastStand", id: "p1", on: true }), "LAST STAND!"); assert.equal(t({ t: "lastStand", id: "p1", on: false }), null, "spent, not ready: no callout");
  assert.equal(t({ t: "combo", by: "p1", on: "p2", n: 4 }), "COMBO ×4"); assert.equal(t({ t: "combo", n: 3 }), "COMBO ×3");
  assert.equal(t({ t: "combo", n: 2 }), null, "a 2-hit is not a combo callout");
  assert.equal(t({ t: "tech", by: "p1", on: "p2" }), "TECH!"); assert.equal(t({ t: "counter", by: "p2", on: "p1" }), "COUNTER!");
  assert.equal(t({ t: "guardCrush", on: "p2" }), "GUARD CRUSH"); assert.equal(t({ t: "wall", on: "p2" }), "WALL!");
  assert.equal(t({ t: "hit" }), null); assert.equal(t(null), null); assert.equal(t({ t: "round" }), null);
  assert.ok(callout({ t: "ko" }).big && callout({ t: "fight" }).ms > 0);
  assert.ok(!callout({ t: "combo", n: 5, on: "p2" }).big && callout({ t: "combo", n: 5, on: "p2" }).id === "p2", "a combo floats over the one being hit");
  assert.notEqual(callout({ t: "perfect" }).row, callout({ t: "ko" }).row, "PERFECT stacks under KO!");
});

test("bars: the red segment is drawn between hp and hp + red; clamped", () => {
  assert.deepEqual(barFill(60, 15), { hp: 0.6, redTo: 0.75 });
  assert.deepEqual(barFill(100, 30), { hp: 1, redTo: 1 }, "never past the bar");
  assert.deepEqual(barFill(-5, 200), { hp: 0, redTo: 1 }); assert.deepEqual(barFill(NaN, NaN), { hp: 0, redTo: 0 });
  const plain = draw(fightState({ red: 0 })).rects, red = draw(fightState({ red: 20 })).rects;
  assert.ok(red.length > plain.length, "the recoverable part is a rectangle of its own");
  const seg = red.filter((r) => !plain.some((p) => p.join() === r.join()));
  assert.ok(seg.length >= 1 && seg.every((r) => r[2] > 0));
});

test("pips for toWin 2 and 3", () => {
  assert.deepEqual(pips(0, 2), [false, false]); assert.deepEqual(pips(1, 2), [true, false]); assert.deepEqual(pips(2, 2), [true, true]);
  assert.deepEqual(pips(1, 3), [true, false, false]); assert.equal(pips(0, 3).length, 3); assert.equal(pips(0, NaN).length, 2);
  const g = draw(fightState());
  const full = g.log.filter((l) => /^arc\(.*,\s*0,6\.28/.test(l) || l.startsWith("arc(")).length;
  assert.ok(full >= 4, "four pips on the bars (2 + 2)");
});

test("the ult meter pulses when full or a Last Stand is ready, and only then", () => {
  assert.equal(meterPulse(50, 1), 0); assert.equal(meterPulse(99, 0.3), 0);
  const vals = [0, 0.1, 0.2, 0.3, 0.4].map((t) => meterPulse(100, t));
  assert.ok(vals.every((v) => v >= 0 && v <= 1) && Math.max(...vals) - Math.min(...vals) > 0.5, `pulses: ${vals}`);
  assert.ok(meterPulse(10, 0.1, true) > 0 || meterPulse(10, 0.2, true) > 0, "a ready Last Stand pulses at any meter");
  const calm = draw(fightState({ ult: 30 })).log.join("\n"), full0 = draw(fightState({ ult: 100 }), { clock: 0 }).log.join("\n"), full1 = draw(fightState({ ult: 100 }), { clock: 0.125 }).log.join("\n");
  assert.notEqual(calm, full0); assert.notEqual(full0, full1, "the full meter animates with the clock");
  assert.ok(draw(fightState({ ult: 100 })).texts.includes("ULT READY") && draw(fightState({ ult: 20, lastStand: "ready" })).texts.includes("LAST STAND"));
});

test("clock text, and player names drawn on the canvas are escaped and length-capped", () => {
  assert.equal(clockText(42.3), "0:43"); assert.equal(clockText(60), "1:00"); assert.equal(clockText(0), "0:00"); assert.equal(clockText(-3), "0:00");
  const evil = '<img src=x onerror="alert(1)">'.repeat(5);
  const c = capText(evil, 12);
  assert.ok(c.length <= 12 && !/[<>"&\p{Cc}]/u.test(c), c);
  assert.equal(capText(undefined, 5), ""); assert.equal(capText("a\nb\tc", 9), "a b c");
  const st = fightState(); st.players[0].name = evil;
  assert.ok(draw(st).texts.every((t) => t.length <= 60 && !/[<>]/.test(t)), "nothing raw reaches fillText");
});

test("HUD text height >= 4 % of 1080: every callout is drawn at least that tall", () => {
  assert.ok(CALLOUT_H.small >= 0.04 && CALLOUT_H.mid >= 0.04 && CALLOUT_H.big >= 0.04);
  for (const e of [{ t: "round", round: 1 }, { t: "fight" }, { t: "ko", on: "p2" }, { t: "timeup" }, { t: "perfect" }, { t: "lastStand", id: "p1", on: true }, { t: "combo", on: "p2", n: 4 }, { t: "tech", on: "p2", x: 0, y: 1 }, { t: "counter", on: "p2", x: 0, y: 1 }, { t: "guardCrush", on: "p2" }, { t: "wall", on: "p2" }]) {
    const c = callout(e), g = draw(fightState(), { popups: [{ ...c, age: 0.3 }], reduced: true });
    const hit = g.sized.filter((s) => s.t === c.text);
    // ROUND n is also the clock box's small label: the callout is the draw that is not that label
    const big = hit.filter((s) => s.px >= 0.04 * 1080);
    assert.ok(big.length > 0 && (/^ROUND/.test(c.text) ? hit.length === big.length + 1 : big.length === hit.length), `${c.text}: ${JSON.stringify(hit)}`);
  }
});

// ---- the screens ----
test("the fight HUD draws both names, animals, the clock and the round label; names are capped to 12", () => {
  const g = draw(fightState());
  assert.ok(g.texts.includes("Alice") && g.texts.includes("Bob") && g.texts.includes("0:43") && g.texts.includes("SNAPS") && g.texts.includes("DART") && g.texts.includes("ROUND 1"), g.texts.join("|"));
  assert.ok(!g.texts.some((t) => /stamina|momentum|HEAD|BODY/i.test(t)));
  const long = fightState(); long.players[0].name = "A".repeat(40);
  assert.ok(draw(long).texts.every((t) => t.length <= 20));
  assert.ok(draw(fightState({}, {}, { match: { ...fightState().match, sudden: true } })).texts.includes("SUDDEN"));
  assert.notEqual(draw(fightState({ hpPct: 80 })).log.join(), draw(fightState({ hpPct: 30 })).log.join(), "health changes the bar");
  assert.notEqual(draw(fightState({ guard: 90 })).log.join(), draw(fightState({ guard: 20 })).log.join(), "and the guard bar");
});

test("Tag: in the 30 t auto-in window (nobody active) the bars stay on the KO'd last active member, no swap to the bench one", () => {
  const side = (a2) => [fighter("a1", "a", { active: false, char: "riot", x: -5.5, hpPct: 70 }), fighter("a2", "a", { char: "silk", x: -1, ...a2 }), fighter("b1", "b"), fighter("b2", "b", { active: false, char: "christy", x: 5.5 })];
  const before = draw(fightState({}, {}, { mode: "tag", fighters: side({ active: true, hpPct: 4 }) }));
  const win = draw(fightState({}, {}, { mode: "tag", fighters: side({ active: false, out: true, state: "ko", hpPct: 0 }) }));
  for (const t of [before, win]) { assert.ok(t.texts.includes("SILK") && !t.texts.includes("RIOT"), `the main bar is silk's: ${t.texts.join("|")}`); assert.ok(t.texts.includes("BENCH")); }
});

test("Tag: the partner's portrait and bar sit under the active bar (and not in Duel)", () => {
  const duel = draw(fightState());
  const tag = fightState({}, {}, { mode: "tag", fighters: [fighter("a1", "a"), fighter("a2", "a", { active: false, char: "riot", hpPct: 55, red: 5 }), fighter("b1", "b"), fighter("b2", "b", { active: false, char: "silk", out: true, state: "ko", hpPct: 0 })] });
  const t = draw(tag);
  assert.ok(t.log.length > duel.log.length && t.texts.includes("BENCH") && t.texts.includes("KO"), "bench label and the KO'd partner's");
  assert.ok(t.log.filter((l) => l.startsWith("arc(")).length > duel.log.filter((l) => l.startsWith("arc(")).length + 4, "two portraits");
  assert.ok(!duel.texts.includes("BENCH"));
});

test("the pick screen shows the animals, each pick with READY, and the mode the chooser holds", () => {
  const base = { phase: "pick", mode: "duel", fighters: [], match: null, pick: { mode: "duel", chooser: "p1", warm: 12.2, picks: [{ id: "p1", char: "dart", ready: true }, { id: "p2", char: "riot", ready: false }] } };
  const duel = draw(fightState({}, {}, base)), tag = draw(fightState({}, {}, { ...base, mode: "tag", pick: { ...base.pick, mode: "tag" } }));
  assert.ok(duel.texts.some((t) => /READY/.test(t)) && duel.texts.includes("Alice") && duel.texts.includes("Bob") && duel.texts.includes("DUEL") && duel.texts.includes("TAG") && duel.texts.includes("13"), duel.texts.join("|"));
  assert.ok(["Snaps", "Dart", "Riot", "Ringo", "Silk", "Christy"].every((a) => duel.texts.includes(a)), "all six animals");
  assert.ok(duel.texts.some((t) => /Alice picks the mode/.test(t)));
  assert.notEqual(duel.log.join(), tag.log.join(), "the chosen mode is lit");
});

test("a moved picker's card says TAKEN; a ready one does not", () => {
  const card = (k) => draw(fightState({}, {}, { phase: "pick", fighters: [], match: null, pick: { mode: "duel", chooser: "p1", warm: 9, picks: [{ id: "p1", char: "dart", ...k }] } })).texts;
  assert.ok(card({ ready: false, taken: true }).includes("TAKEN"));
  assert.ok(!card({ ready: false, taken: false }).includes("TAKEN"));
  assert.ok(!card({ ready: true, taken: true }).includes("TAKEN"));
});

test("the bracket card between matches (with how it ended), and the champion with awards", () => {
  const bracket = { size: 4, rounds: [[{ a: "p1", b: "p2", winner: "p1", bots: 0 }, { a: "bot1", b: "bot2", winner: "bot1", bots: 2 }], [{ a: "p1", b: "bot1", winner: null, bots: 1 }]], cur: { r: 1, m: 0 }, champion: null, chars: { p1: "snaps", p2: "dart", bot1: "riot", bot2: "silk" } };
  const over = draw(fightState({}, {}, { phase: "over", bracket, match: { round: 2, clock: 0, wins: { a: 2, b: 0 }, toWin: 2, phase: "done", sudden: false, result: { winner: "p1", by: "ko" } } }));
  assert.ok(over.texts.includes("Alice") && over.texts.includes("Bob") && over.texts.includes("FINAL") && over.texts.includes("KNOCKOUT") && over.texts.includes("Alice wins"), over.texts.join("|"));
  assert.ok(draw(fightState({}, {}, { phase: "over", bracket, match: { round: 2, clock: 0, wins: { a: 1, b: 1 }, toWin: 2, phase: "done", sudden: true, result: { winner: "p2", by: "sudden" } } })).texts.includes("SUDDEN DEATH"));
  const champ = draw(fightState({}, {}, { phase: "champion", fighters: [], bracket: { ...bracket, champion: "p1" }, crowd: { meters: { a: 0, b: 0 }, predictions: 2, split: { a: 1, b: 1 }, awards: { pundit: "p2", fan: "p1" } } }));
  assert.ok(champ.texts.includes("CHAMPION") && champ.texts.includes("Alice") && champ.texts.includes("BEST PUNDIT") && champ.texts.includes("LOUDEST FAN"), champ.texts.join("|"));
  assert.doesNotThrow(() => draw(fightState({}, {}, { phase: "champion", bracket: { ...bracket, champion: "t1" }, crowd: { meters: { a: 0, b: 0 }, predictions: 0, split: { a: 0, b: 0 }, awards: [] } })));
  assert.ok(draw(fightState({}, {}, { phase: "champion", bracket: { ...bracket, champion: "t2" } })).texts.includes("TEAM 2"), "a Tag team is named by its number");
});

test("the ult cinematic: letterbox bars, the POW only once the shot reaches the blow; the HP drop is held (R23)", () => {
  const st = fightState({ state: "ult" }, { state: "ko", hpPct: 0, red: 0 });
  const early = draw(st, { cine: { t: 0.5 } }), late = draw(st, { cine: { t: 2.2 } }), none = draw(st);
  assert.ok(early.log.length > none.log.length - 1 && !early.texts.includes("POW") && late.texts.includes("POW"));
  assert.ok(early.rects.some((r) => r[3] > 0 && r[2] >= 1920), "a full-width bar");
  const before = fightState({ state: "idle" }, { hpPct: 70, red: 0 }), held = heldState(st, before);
  assert.equal(held.fighters[1].hpPct, 70, "the bar still shows the hp from before the hit"); assert.equal(held.fighters[0].id, "p1");
  assert.equal(held.match.wins.a, 1);
  const after = fightState({ state: "ult" }, { state: "ko", hpPct: 0 }); after.match.wins = { a: 2, b: 0 };
  assert.equal(heldState(after, before).match.wins.a, 1, "the round pip waits for the shot too");
  assert.equal(heldState(st, null), st); assert.equal(heldState(null, before), null);
});

test("the HUD does not throw on Bonk Brawl's states (match, over, pick, champion, no match, Tag, replay badge)", () => {
  const states = [fightState(), fightState({}, {}, { phase: "over", match: { round: 3, clock: 0, wins: { a: 2, b: 1 }, toWin: 2, phase: "done", sudden: false, result: { winner: "p1", by: "ko" } } }),
    fightState({}, {}, { phase: "pick", pick: { mode: "duel", chooser: "p1", warm: null, picks: [] } }), fightState({}, {}, { phase: "champion" }), fightState({}, {}, { match: null, fighters: [] }), null];
  for (const s of states) {
    assert.doesNotThrow(() => draw(s));
    assert.doesNotThrow(() => draw(s, { replay: { stage: "replay", angle: 1 }, project: () => null, flash: { at: null, a: 0.5 }, bursts: [{ word: "POW", scale: 0.5, at: { x: 0, y: 1 }, victim: { x: 0, y: 0 }, age: 0.1, tilt: 0, life: 0.3 }] }));
  }
});

// ---- fx ----
test("the finisher's POW in Tag: the one hit is out at once (not active), and it shows over him, not over the partner who was out before", () => {
  const st = fightState({ state: "ult", x: 0 }, { state: "ko", active: false, x: 1.1 }, { freeze: { n: 9, of: 75, kind: "cine", on: "p2" } }); st.fighters.splice(1, 0, { ...st.fighters[1], id: "p0", x: -3 });
  const at = []; const d = draw(st, { cine: { t: 2.2 }, project: (p) => { at.push(p.x); return { x: 0.5, y: 0.5 }; } }); assert.ok(d.texts.includes("POW")); assert.ok(at.includes(1.1) && !at.includes(-3));
});

test("bursts: a light is a small star with no word, heavy / special / grab a half-size POW for 0.3 s, beside the head of the one hit; the ult's comes with its shot", () => {
  assert.deepEqual(POW_SCALE, { light: 0.25, heavy: 0.5, special: 0.5, grab: 0.5 });
  const b = (move, o = {}) => burstFor({ t: "hit", by: "p1", on: "p2", move, x: 1.5, y: 0.9, ...o });
  assert.deepEqual([b("L1").word, b("L1").scale], ["", 0.25]);
  for (const m of ["H", "S_OWN", "GRAB"]) assert.deepEqual([b(m).word, b(m).scale], ["POW", 0.5], m);
  assert.equal(b("ULT"), null, "no burst on the ult's hit event: hud.js draws it at the impact");
  assert.equal(burstFor({ t: "block", move: "H" }), null); assert.equal(burstFor(null), null);
  assert.deepEqual(b("H").victim, { x: 1.5, y: 0 });
  assert.ok(Math.abs(b("H", { y: 1.9 }).victim.y - 1) < 1e-9, "a body in the air");
  assert.deepEqual(b("H", { x: 0.4, y: 1.3, vx: 1.5, vy: 0.9, wood: true }).victim, { x: 1.5, y: 0 }, "a cane hit: still the victim, not the cane's end");
  const fx = createFx(); fx.onEvent({ t: "hit", move: "H", x: 0, y: 0.9 }); fx.step(0.29); assert.equal(fx.bursts.length, 1); fx.step(0.02); assert.equal(fx.bursts.length, 0);
  assert.ok(!draw(fightState(), { bursts: [{ ...b("L1"), age: 0.1, tilt: 0, life: 0.3 }] }).texts.some((t) => t === "" || t === "BAM"));
});

// ---- where the star goes, through the real side camera ----
const camera = (a, b, W, H) => { const aspect = W / H, shot = sideCam(a, b, { aspect }); return (p) => { const v = ndc(shot, aspect, p); return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 }; }; };
/** the share of a standing body's screen box (0.9 m by 2 m, lifted by its jump) that the disc covers */
const covered = (project, body, W, H, x, y, r) => {
  const lo = project({ x: body.x - 0.45, y: body.y, z: 0 }), hi = project({ x: body.x + 0.45, y: body.y + 2, z: 0 });
  let n = 0; for (let i = 0; i < 40; i++) for (let j = 0; j < 80; j++) if (Math.hypot((lo.x + (hi.x - lo.x) * (i + 0.5) / 40) * W - x, (lo.y + (hi.y - lo.y) * (j + 0.5) / 80) * H - y) < r) n++;
  return n / 3200;
};
test("the star sits beside the victim's head, away from the attacker: below the name row, on screen, off both bodies, on the ground or in the air", () => {
  let cases = 0;
  for (const [W, H] of [[1920, 1080], [1440, 1080]]) for (const vx of [-4.5, -2, -0.5, 0.5, 2, 4.5]) for (const side of [-1, 1]) for (const up of [0, 0.3, 0.5, 0.8, 2.2]) for (const [scale, gap] of [[0.25, 0.9], [0.5, 1.3], [0.5, 4]]) {
    const victim = { x: vx, y: up }, att = { x: vx + side * gap, y: 0 };
    if (Math.abs(att.x) > 4.5) continue;
    const project = camera(att, victim, W, H), r = 110 * scale, p = burstSpot(project, victim, Math.sign(victim.x - att.x), r, W, H, []), tag = `${W} victim ${vx},${up} att ${att.x} r ${r}: ${Math.round(p.x)},${Math.round(p.y)}`, reach = 1.1 * r;
    cases++;
    assert.ok(p.y - reach >= 190, `over the names: ${tag}`);
    assert.ok(p.x - reach >= 0 && p.x + reach <= W && p.y + reach <= H, `off screen: ${tag}`);
    for (const body of [victim, att]) assert.ok(covered(project, body, W, H, p.x, p.y, reach) <= 0.1, `covers ${covered(project, body, W, H, p.x, p.y, reach)} ${tag}`);
    if (!up) assert.equal(Math.sign(p.x - project({ ...victim, z: 0 }).x * W), Math.sign(victim.x - att.x), `on the far side: ${tag}`);
  }
  assert.ok(cases > 200);
});

test("the burst follows the drawn body: side by the attacker's position, or behind the victim's back", () => {
  const spikes = (st, o = {}) => { const g = draw(st, { project: (p) => ({ x: 0.5 + p.x / 10, y: 0.6 - p.y / 10 }), bursts: [{ word: "POW", scale: 0.5, by: "p1", on: "p2", victim: { x: 0, y: 0 }, age: 0.1, tilt: 0, life: 0.3 }], ...o });
    const xs = g.log.filter((l) => l.startsWith("lineTo(")).slice(-23).map((l) => Number(l.slice(7).split(",")[0])); return (Math.min(...xs) + Math.max(...xs)) / 2; };
  const at = (a, b, f) => fightState({ x: a }, { x: b, ...f });
  assert.ok(spikes(at(-1, 1)) > 960 + 192, "right of a victim whose attacker is on the left");
  assert.ok(spikes(at(1, -1)) < 960 - 192, "left of him when the attacker is on the right");
  assert.ok(spikes(at(0, 0, { facing: -1 })) > 960 && spikes(at(0, 0, { facing: 1 })) < 960, "on top of each other: behind the victim");
  assert.ok(spikes(at(-1, 1), { bodies: at(1, -1).fighters }) < 960, "the replay's bodies, when it is on");
});

test("small call-outs hang in the player's own corner, under the name (in Tag above the ult meter), never on each other; a star under them drops below", () => {
  const pop = (t, o) => ({ ...callout({ t, ...o }), age: 0.3 }), popups = [pop("combo", { on: "p1", n: 4 }), pop("lastStand", { id: "p1", on: true }), pop("counter", { on: "p2" })];
  for (const [w, reduced] of [[1920, false], [1440, true]]) {
    const g = rec(), st = fightState();
    drawHud(g, w, 1080, st, { clock: 1, names: names(st), project: () => null, popups, bursts: [], reduced });
    const [c, l, k] = ["COMBO ×4", "LAST STAND!", "COUNTER!"].map((t) => at(g, t)[0]);
    assert.deepEqual([c[0], l[0], k[0]], [48, 48, w - 48]);
    assert.ok(c[1] - 36 >= 162 && l[1] - c[1] >= 63 && k[1] === c[1], `${c[1]} ${l[1]} ${k[1]}`);
  }
  const tag = fightState({}, {}, { mode: "tag", fighters: [fighter("p1", "a"), fighter("a2", "a", { active: false }), fighter("p2", "b"), fighter("b2", "b", { active: false })] });
  for (const [, y] of ["COMBO ×4", "LAST STAND!"].map((t) => at(draw(tag, { popups: popups.map((p) => ({ ...p, lane: undefined })) }), t)[0])) assert.ok(y - 36 >= 830 && y + 36 <= 1009, `above the ult meter, under the heads: ${y}`);
  assert.ok(at(draw(fightState(), { popups, replay: { stage: "replay", angle: 0 } }), "COUNTER!")[0][1] - 36 >= 238, "under the REPLAY badge");
  const flat = () => ({ x: 0.05, y: 0.1 });
  const p = burstSpot(flat, { x: 0, y: 0 }, -1, 55, 1920, 1080, [{ x0: 48, x1: 400, y1: 320 }]);
  assert.ok(p.y - 1.1 * 55 >= 320, `${p.y}`);
});

test("a newer COMBO takes the older one's row; a call-out keeps its row until it ends", () => {
  const fx = createFx(), y = (g, t) => at(g, t)[0]?.[1], paint = () => draw(fightState(), { popups: fx.popups, project: () => null });
  fx.onEvent({ t: "counter", on: "p1" }); fx.onEvent({ t: "combo", on: "p1", n: 3 }); const g = paint(), low = y(g, "COMBO ×3");
  assert.ok(low - y(g, "COUNTER!") >= 63);
  fx.step(0.5); fx.onEvent({ t: "combo", on: "p1", n: 4 }); const h = paint();
  assert.deepEqual([y(h, "COMBO ×3"), y(h, "COMBO ×4")], [undefined, low]);
  fx.step(0.5); assert.equal(y(paint(), "COMBO ×4"), low, "COUNTER! is gone, the row under it stays where it was");
  fx.onEvent({ t: "tech", on: "p1" }); assert.equal(y(paint(), "TECH!"), y(g, "COUNTER!"), "a new one takes the free row");
});

test("Tag: a hit star and the finisher's star keep off the BENCH block; the finisher's keeps off the call-outs, still with reduced motion", () => {
  const tag = fightState({}, {}, { mode: "tag", fighters: [fighter("p1", "a", { state: "ult" }), fighter("a2", "a", { active: false }), fighter("p2", "b", { state: "hitstun" }), fighter("b2", "b", { active: false })] });
  const top = () => ({ x: 0.1, y: 0.2 }), ys = (g, n) => g.log.filter((l) => l.startsWith("lineTo(")).slice(-n).map((l) => parseFloat(l.slice(7).split(",")[1]));
  const hit = draw(tag, { project: top, bursts: [{ word: "POW", scale: 0.5, by: "p1", on: "p2", victim: { x: 0, y: 0 }, age: 0.1, tilt: 0, life: 0.3 }] });
  assert.ok(Math.min(...ys(hit, 23)) >= 239, `${Math.min(...ys(hit, 23))}`);
  const [, fy] = at(draw(tag, { project: top, cine: { t: 2.2 } }), "POW")[0];
  assert.ok(fy - 140 >= 239, `${fy}`);
  const duel = fightState({ state: "ult", x: -1 }, { state: "hitstun", x: 1 }), popups = [{ ...callout({ t: "lastStand", id: "p2", on: true }), age: 0.3 }];
  const [, under] = at(draw(duel, { popups, project: () => ({ x: 0.85, y: 0.3 }), cine: { t: 2.2 } }), "POW")[0];
  assert.ok(under - 140 >= 244, `${under}`);
  const still = (reduced) => draw(duel, { cine: { t: 2.51 - 0.5 }, reduced }).log.filter((l) => l.startsWith("lineTo("));
  assert.deepEqual(still(true), draw(duel, { cine: { t: 2.3 }, reduced: true }).log.filter((l) => l.startsWith("lineTo(")), "no pop: the same star at any time");
});

test("the corner colours are the arena's", async () => {
  const arena = (await import("../screen/arena3d.js")).CORNER, hex = (n) => `#${n.toString(16).padStart(6, "0")}`;
  assert.deepEqual(CORNER, { a: hex(arena.red), b: hex(arena.blue) });
});

// ---- names (docs/42 §7) ----
const special = { t: "special", by: "p1", move: "S_FWD" };
test("a special's name is called for 0.9 s, also with reduced motion; a move without a name is not", () => {
  assert.deepEqual(callName(special, { p1: "snaps" }), { id: "p1", text: "DEATH ROLL" });
  assert.equal(callName({ t: "special", by: "p1", move: "RUSH" }, { p1: "snaps" }), null);
  assert.equal(callName({ t: "hit", by: "p1", move: "S_FWD" }, { p1: "snaps" }), null); assert.equal(callName(special, {}), null); assert.equal(callName(null, {}), null);
  for (const reduced of [false, true]) {
    const fx = createFx({ reduced: () => reduced });
    fx.onEvent(special, { p1: "snaps" }); fx.onEvent({ t: "special", by: "p1", move: "RUSH" }, { p1: "snaps" });
    assert.deepEqual(fx.names.map((n) => n.text), ["DEATH ROLL"]);
    fx.step(0.89); assert.equal(fx.names.length, 1); fx.step(0.02); assert.equal(fx.names.length, 0);
  }
  const fx = createFx(); fx.onEvent(special, { p1: "snaps" }); fx.onEvent({ ...special, move: "S_UP" }, { p1: "snaps" });
  assert.deepEqual(fx.names.map((n) => n.text), ["GATOR CHOMP"], "one a fighter");
  fx.clear(); assert.equal(fx.names.length, 0);
});

const at = (g, text) => g.log.filter((l) => l.startsWith(`fillText(${text},`)).map((l) => l.slice(0, -1).split(",").slice(1).map(Number));
const colorOf = (g, text) => { const i = g.log.findIndex((l) => l.startsWith(`fillText(${text},`)); return g.log.slice(0, i).findLast((l) => l.startsWith("fillStyle=")).slice(10); };
test("the called name is drawn once on its side, under the bar between the pips and the clock box, in the corner's colour", () => {
  for (const [w, id, red] of [[1920, "p1", true], [1920, "p2", false], [1440, "p1", true], [1440, "p2", false]]) {
    const g = rec(), st = fightState();
    drawHud(g, w, 1080, st, { clock: 1, names: names(st), project: () => null, popups: [], bursts: [], calls: [{ id, text: "DEATH ROLL", age: 0.1 }] });
    const hits = at(g, "DEATH ROLL"); assert.equal(hits.length, 1);
    const [[x, y]] = hits, cx = w / 2, off = red ? cx - x : x - cx;
    assert.ok(off > 125 && off < 184, `its inner end between the clock box (125) and the innermost pip (184): ${off}`);
    assert.ok(g.log.includes(`textAlign=${red ? "right" : "left"}`));
    assert.ok(y > 127 && y < 185, `under the pips, over the Tag partner's bar: ${y}`);
    assert.equal(colorOf(g, "DEATH ROLL"), red ? "#e5512f" : "#5a78ee");
  }
});

test("the move card: all four names per side in round 1's intro, none in round 2 or in the fight", () => {
  const m = (o) => fightState({}, {}, { match: { ...fightState().match, ...o } }), all = [...Object.values(NAMES.snaps), ...Object.values(NAMES.dart)];
  const one = draw(m({ phase: "intro" }));
  for (const n of new Set(all)) assert.equal(at(one, n).length, all.filter((x) => x === n).length, n);
  for (const n of Object.values(NAMES.snaps)) assert.ok(at(one, n)[0][0] < 960, "Snaps on the left");
  assert.ok(at(one, "ACORN THROW")[0][0] > 960);
  for (const n of all) for (const [, y] of at(one, n)) assert.ok(y - 15 > 848 && y + 15 < 1080 - 64, `on the floor, under the feet and over the ult meter: ${n} at ${y}`);
  for (const s of [m({ phase: "intro", round: 2 }), m({ phase: "fight" })]) assert.ok(!draw(s).texts.some((t) => all.includes(t)));
});

/** the rounded boxes of the pick cards, from the path calls: moveTo(x + r, y) then arcTo(x + w, y, x + w, y + h, r) */
const boxes = (g, w) => g.log.flatMap((l, i) => {
  if (!l.startsWith("arcTo(") || !g.log[i - 1].startsWith("moveTo(")) return [];
  const [x1, y, , y1, r] = l.slice(6, -1).split(",").map(Number), x = Number(g.log[i - 1].slice(7).split(",")[0]) - r;
  return Math.abs(x1 - x - w) < 0.01 ? [{ x, y, w, h: y1 - y }] : [];
});
test("one pick card for 1-8 phones, the four names at 22 units; rows do not overlap; the countdown sits by the mode pills", () => {
  const pick = (n, W = 1920) => { const g = rec(), st = fightState({}, {}, { phase: "pick", fighters: [], match: null, pick: { mode: "duel", chooser: "p1", warm: 12.2, picks: Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, char: "snaps", ready: false })) } });
    drawHud(g, W, 1080, st, { clock: 1, names: names(st), project: () => null, popups: [], bursts: [] }); return g; };
  for (const n of [1, 4, 5, 8]) {
    const g = pick(n, 1440), px = 22;
    for (const t of Object.values(NAMES.snaps)) assert.ok(g.sized.filter((s) => s.t === t).every((s) => s.px === px), `${n}: ${t}`);
    assert.equal(at(g, "DEATH ROLL").length, n);
    const cards = boxes(g, 330); assert.equal(cards.length, n);
    for (const a of cards) assert.ok(a.x >= 0 && a.x + a.w <= 1440 && a.y + a.h <= 1080);
    for (const a of cards) for (const b of cards) if (a !== b) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${n}: cards overlap`);
    for (const [x, y] of at(g, "DEATH ROLL")) assert.ok(cards.some((c) => x > c.x && x < c.x + c.w && y > c.y && y < c.y + c.h - px / 2), "the names are inside their card");
    for (const a of cards) assert.equal(a.h, 226);
    if (n > 4) assert.deepEqual([cards[0].y, cards[4].y], [500, 740]);
    const [[cx, cy]] = at(g, "13"); assert.ok(cy === 190 && cx > 720 + 214 && cx < 1440, `countdown ${cx},${cy}`);
  }
});

test("finisher: its name large and low for the first 1.1 s; the POW star is 140 units, 220 from the one hit on the side away from the attacker and 160 above", () => {
  const st = fightState({ state: "ult", x: -1 }, { state: "hitstun", x: 1 });
  for (const reduced of [false, true]) {
    const g = draw(st, { cine: { t: 0 }, reduced });
    assert.equal(at(g, "SWAMP SPIN").length, 1);
    assert.ok(Math.abs(at(g, "SWAMP SPIN")[0][1] - 0.86 * 1080) < 0.01 && at(g, "SWAMP SPIN")[0][0] === 960);
    assert.equal(g.sized.find((s) => s.t === "SWAMP SPIN").px, Math.round(0.09 * 1080));
    assert.equal(at(draw(st, { cine: { t: 1.09 }, reduced }), "SWAMP SPIN").length, 1);
    assert.equal(at(draw(st, { cine: { t: 1.11 }, reduced }), "SWAMP SPIN").length, 0);
  }
  const g = draw(st, { cine: { t: 2.2 } });
  assert.deepEqual(at(g, "POW")[0], [960 + 220, 540 - 160], "the attacker on the left (or on him): to the right");
  assert.deepEqual(at(draw(fightState({ state: "ult", x: 1 }, { state: "hitstun", x: -1 }), { cine: { t: 2.2 } }), "POW")[0], [960 - 220, 540 - 160], "the attacker on the right: to the left");
  const pts = g.log.filter((l) => l.startsWith("lineTo(")).map((l) => l.slice(7, -1).split(",").map(Number)).filter(([x, y]) => Math.hypot(x - 1180, y - 380) < 200);
  const far = Math.max(...pts.map(([x, y]) => Math.hypot(x - 1180, y - 380)));
  assert.ok(far >= 139 && far <= 140 * 1.11, `star radius ${far}`);
});

test("screen shake only on heavy and above, 2 to 6 px; a heavy flashes white for 1 tick; reduced motion stops the motion", () => {
  assert.equal(shakePx("light"), 0); assert.equal(shakePx("grab"), 0);
  assert.ok(shakePx("heavy") >= SHAKE.min && shakePx("ult") <= SHAKE.max && shakePx("heavy") < shakePx("special") && shakePx("special") < shakePx("ult"));
  const fx = createFx({ reduced: () => false });
  fx.onEvent({ t: "hit", by: "p1", on: "p2", move: "L1", x: 0, y: 1 });
  assert.deepEqual(fx.shake(), { x: 0, y: 0 }); assert.equal(fx.flash(), null, "a light: no shake, no flash"); assert.equal(fx.bursts.length, 1);
  fx.onEvent({ t: "hit", by: "p1", on: "p2", move: "H", x: 1, y: 1 });
  assert.ok(fx.flash() && fx.flash().at && fx.flash().a === 1, "a heavy flashes at the spot");
  fx.step(1 / 60); assert.ok(fx.flash(), "still there after half a tick"); fx.step(1 / 60); fx.step(1 / 60); assert.equal(fx.flash(), null, "gone after 1 tick (33 ms)");
  let max = 0; for (let i = 0; i < 30; i++) { const s = fx.shake(); max = Math.max(max, Math.abs(s.x), Math.abs(s.y)); fx.step(1 / 60); }
  assert.ok(max > 0 && max <= 6 && max <= shakePx("heavy") + 1e-9, `heavy shake max ${max}`);
  for (let i = 0; i < 60; i++) fx.step(1 / 60);
  assert.deepEqual(fx.shake(), { x: 0, y: 0 }, "it dies away"); assert.equal(fx.bursts.length, 0);
  fx.onEvent({ t: "ultStart", by: "p1" }); assert.ok(fx.flash() && fx.flash().at === null, "the ult's start flashes the screen");
  fx.clear(); fx.onEvent({ t: "ultImpact" }); let big = 0; for (let i = 0; i < 20; i++) { big = Math.max(big, Math.abs(fx.shake().x)); fx.step(1 / 60); } assert.ok(big > 2 && big <= 6);
  for (let c = 0; c < 4; c += 0.037) { const s = shakeOffset(6, c, false); assert.ok(Math.abs(s.x) <= 6 && Math.abs(s.y) <= 6); }
  const quiet = createFx({ reduced: () => true });
  quiet.onEvent({ t: "hit", by: "p1", on: "p2", move: "H", x: 0, y: 1 }); quiet.onEvent({ t: "combo", on: "p2", n: 4 });
  assert.deepEqual(quiet.shake(), { x: 0, y: 0 }); assert.equal(quiet.flash(), null);
  assert.deepEqual(quiet.bursts.map((b) => [b.word, b.tilt]), [["POW", 0]], "the POW is information: it shows, unmoving");
  assert.equal(quiet.popups.length, 1, "the words stay (information), still");
});

test("callouts: the big ones replace each other per row, expire, and are capped", () => {
  const fx = createFx({ reduced: () => false });
  fx.onEvent({ t: "round", round: 1 }); fx.onEvent({ t: "fight" });
  assert.deepEqual(fx.popups.map((p) => p.text), ["FIGHT!"], "FIGHT! takes ROUND 1's place");
  fx.onEvent({ t: "ko" }); fx.onEvent({ t: "perfect" });
  assert.deepEqual(fx.popups.map((p) => p.text).sort(), ["KO!", "PERFECT"]);
  for (let i = 0; i < 9; i++) fx.onEvent({ t: "combo", on: "p2", n: 3 + i });
  assert.ok(fx.popups.length <= 5);
  for (let i = 0; i < 200; i++) fx.step(1 / 60);
  assert.equal(fx.popups.length, 0);
});

// ---- cine: the state-keyed cinematic ----
test("cine.js reads the server's freeze: kind, seconds into the shot (0..2.5, ending exactly at n = 0), the shot's pair", () => {
  assert.equal(freezeOf(fightState()), null); assert.equal(freezeOf({ freeze: { n: 3, of: 6, kind: "nope" } }), null);
  const at = (n, extra = {}) => fightState({ state: "ult", y: 0 }, { state: "ko", y: 0.4 }, { freeze: { n, of: 75, kind: "cine" }, ...extra });
  assert.ok(cineOn(at(75)) && !cineOn(fightState({}, {}, { freeze: { n: 3, of: 6, kind: "hit" } })));
  assert.equal(cineSeconds(at(75), 0), 0); assert.ok(Math.abs(cineSeconds(at(45), 0) - 1) < 1e-9);
  assert.ok(Math.abs(cineSeconds(at(75), 0.5) - 1 / 30) < 1e-9, "between states it advances by at most one tick");
  assert.ok(Math.abs(cineSeconds(at(0), 0) - 2.5) < 1e-9 && cineSeconds(at(0), 9) === 2.5, "the last frozen tick is the end of the shot");
  assert.equal(cineSeconds(fightState(), 1), 0, "no freeze: no shot");
  const s = ultShot(at(30), 0);
  assert.equal(s.attId, "p1"); assert.equal(s.defId, "p2"); assert.equal(s.def.y, 0.4); assert.ok(Math.abs(s.t - 1.5) < 1e-9);
  assert.equal(ultShot(fightState(), 0), null); assert.equal(ultShot(at(30, { fighters: [fighter("p1", "a"), fighter("p2", "b")] }), 0), null, "nobody is in the ult state");
  assert.ok(HELD_EVENTS.has("perfect") && HELD_EVENTS.has("ko") && HELD_EVENTS.has("combo") && HELD_EVENTS.has("knockdown") && !HELD_EVENTS.has("finish"));
  assert.deepEqual(victimsOf({ t: "hit", by: "p1", on: "p2" }), ["p2"]); assert.deepEqual(victimsOf({ t: "trade", by: "p1", on: "p2" }).sort(), ["p1", "p2"]); assert.deepEqual(victimsOf({ t: "ko", on: "p2" }), []);
});

test("the hold queue: an ult KO at full HP plays KO! then PERFECT only after the freeze ends; combo emitted before ultHit in the same batch is held too; a normal KO plays at once", () => {
  const fx = createFx({ reduced: () => false }), texts = () => fx.popups.map((p) => p.text);
  const play = (list) => { for (const e of list) fx.onEvent(e); };
  const h = createHold();
  // the tick's batch: hit, combo (BEFORE ultHit), ultHit, knockdown, ko, perfect: only ultHit plays at once
  const batch = [{ t: "hit", move: "ULT", by: "a", on: "b" }, { t: "combo", by: "a", on: "b", n: 4 }, { t: "ultHit", by: "a", on: "b" }, { t: "knockdown", by: "a", on: "b" }, { t: "ko", on: "b" }, { t: "perfect", id: "a" }];
  const now = [];
  for (const e of batch) if (!h.event(e, 10)) now.push(e);
  assert.deepEqual(now.map((e) => e.t), ["hit", "ultHit"]);
  // the freeze state has not arrived yet (the event came first), then it does; nothing leaks through
  play(h.frame(false, 10.016)); assert.deepEqual(texts(), []); assert.equal(h.size, 4);
  for (let t = 10.03; t < 12.5; t += 0.033) play(h.frame(true, t));
  assert.deepEqual(texts(), [], "no KO!, PERFECT or COMBO while the shot runs");
  play(h.frame(false, 12.55));
  assert.deepEqual(texts().sort(), ["COMBO \u00d74", "KO!", "PERFECT"]);
  const order = []; const h2 = createHold(); for (const e of batch.slice(1)) h2.event(e, 0); h2.frame(true, 0.01);
  for (const e of h2.frame(false, 3)) order.push(e.t);
  assert.deepEqual(order, ["combo", "knockdown", "ko", "perfect"], "released in the order they came: KO! before PERFECT");
  // a plain KO: nothing is held (next frame plays the batch)
  const h3 = createHold(); h3.event({ t: "ko", on: "b" }, 5); h3.event({ t: "perfect", id: "a" }, 5);
  assert.deepEqual(h3.frame(false, 5.016).map((e) => e.t), ["ko", "perfect"]);
  // an ultHit whose freeze never shows up: released after the grace period
  const h4 = createHold(); h4.event({ t: "ultHit" }, 1); h4.event({ t: "ko" }, 1); assert.deepEqual(h4.frame(false, 1.016), []); assert.deepEqual(h4.frame(false, 1.7).map((e) => e.t), ["ko"]);
});

test("the hold queue: what came while the tab was hidden is dropped, what waits for a running finisher is not", () => {
  const h = createHold(); h.event({ t: "ko", on: "b" }, 5, 100); h.event({ t: "perfect", id: "a" }, 5, 107.5);
  assert.deepEqual(h.frame(false, 5.1, 108).map((e) => e.t), ["perfect"], "the screen's clock stood still; the wall's did not");
  const c = createHold(); c.event({ t: "ultHit" }, 1, 50); c.event({ t: "ko" }, 1, 50); c.frame(true, 1.01, 50.01);
  assert.deepEqual(c.frame(true, 1.1, 52), [], "back while the shot still runs"); assert.deepEqual(c.frame(false, 1.6, 52.5).map((e) => e.t), ["ko"], "it waited for the shot, not for the tab");
  const g = createHold(); g.event({ t: "ultHit" }, 1, 50); g.event({ t: "ko" }, 1, 50); g.frame(true, 1.01, 50.01);
  assert.deepEqual(g.frame(false, 1.1, 60), [], "the shot ended while the tab was hidden"); assert.equal(g.size, 0);
});

test("one shared impact constant: the finisher's impact frame, the POW and the shake all use cam3d's ULT_IMPACT_S", () => {
  assert.equal(ULT_IMPACT_S, 1.95);
  for (const f of ["screen/hud.js", "screen/anim3d.js", "screen/index.js"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.ok(/ULT_IMPACT_S/.test(src) && !/CINE_IMPACT_S|ULT_IMPACT_S = 1/.test(src), f);
  }
  assert.ok(!/ULT_IMPACT_S = 1\.95/.test(readFileSync(new URL("../screen/hud.js", import.meta.url), "utf8")));
});

test("a long name is fitted to its pick card: shrunk, then cut with an ellipsis; a short one keeps its size", () => {
  const name = (n) => {
    const g = rec(0.95), st = fightState({}, {}, { phase: "pick", fighters: [], match: null, pick: { mode: "duel", chooser: null, warm: 9, picks: [{ id: "p1", char: "dart", ready: false }] } });
    drawHud(g, 1920, 1080, st, { clock: 1, names: { p1: n }, project: () => null, popups: [], bursts: [] });
    return g.sized.filter((t) => t.t.startsWith(n[0]) && t.t !== "Dart" && !Object.values(NAMES.dart).includes(t.t)).at(-1);
  };
  assert.deepEqual(name("Ben"), { t: "Ben", px: 28 });
  const mid = name("Maximilian"); assert.equal(mid.t, "Maximilian"); assert.ok(mid.px < 28 && mid.px >= 20);
  const wide = name("WWWWWWWWWWWW");
  assert.ok(wide.t.endsWith("…") && wide.px === 20, `${wide.t} ${wide.px}`);
  assert.ok(wide.t.length * 0.95 * wide.px <= 218, "inside the card");
});
