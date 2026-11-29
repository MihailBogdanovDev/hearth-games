// hud.js / fx.js / cine.js (docs/34 §7): pure maths plus draws against a recording 2D context (Node has no canvas).
import { test } from "node:test";
import assert from "node:assert/strict";
import { barFill, pips, clockText, capText, callout, meterPulse, heldState, drawHud, CALLOUT_H } from "../screen/hud.js";
import { createFx, burstFor, shakePx, shakeOffset, POW_SCALE, SHAKE } from "../screen/fx.js";
import { freezeOf, cineOn, cineSeconds, ultShot, victimsOf, HELD_EVENTS, createHold } from "../screen/cine.js";
import { ULT_IMPACT_S } from "../screen/cam3d.js";
import { readFileSync } from "node:fs";

/** A 2D context that records every call: texts (with the font size set before each), arcs, and a log of everything. */
function rec() {
  const log = /** @type {string[]} */ ([]), texts = /** @type {string[]} */ ([]), sized = /** @type {{ t: string, px: number }[]} */ ([]), rects = /** @type {any[][]} */ ([]);
  let font = "";
  const g = new Proxy({}, {
    get(_t, k) {
      if (k === "log") return log; if (k === "texts") return texts; if (k === "sized") return sized; if (k === "rects") return rects;
      if (k === "measureText") return (/** @type {string} */ s) => ({ width: String(s).length * 8 });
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
    const c = callout(e), g = draw(fightState(), { popups: [{ ...c, age: 0.3, rise: 0 }], reduced: true });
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
    assert.doesNotThrow(() => draw(s, { replay: { stage: "replay", angle: 1 }, project: () => null, flash: { at: null, a: 0.5 }, bursts: [{ word: "POW", scale: 2, at: { x: 0, y: 1 }, age: 0.1, tilt: 0, life: 0.5 }] }));
  }
});

// ---- fx ----
test("POW scale 0.5 / 1 / 2 for light / heavy / ult; the ult's comes with its shot", () => {
  assert.deepEqual([POW_SCALE.light, POW_SCALE.heavy, POW_SCALE.special >= 1 && POW_SCALE.ult], [0.5, 1, 2]);
  const b = (move) => burstFor({ t: "hit", by: "p1", on: "p2", move, x: 0, y: 1 });
  assert.equal(b("L1").scale, 0.5); assert.equal(b("H").scale, 1); assert.equal(b("L1").word, "BAM"); assert.equal(b("H").word, "POW");
  assert.equal(b("ULT"), null, "no burst on the ult's hit event: hud.js draws it at the impact");
  assert.equal(burstFor({ t: "block", move: "H" }), null); assert.equal(burstFor(null), null);
  assert.equal(burstFor({ t: "counter", move: "SIG_COUNTER", x: 1, y: 1 }).scale, 1);
});

test("screen shake only on heavy and above, 2 to 6 px; a heavy flashes white for 1 tick; reduced motion turns it all off", () => {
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
  assert.deepEqual(quiet.shake(), { x: 0, y: 0 }); assert.equal(quiet.bursts.length, 0); assert.equal(quiet.flash(), null);
  assert.equal(quiet.popups.length, 1, "the words stay (information), still");
  const y0 = quiet.popups[0].rise; quiet.step(0.3); assert.equal(quiet.popups[0].rise, y0, "popups do not rise");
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

test("one shared impact constant: the finisher's impact frame, the POW and the shake all use cam3d's ULT_IMPACT_S", () => {
  assert.equal(ULT_IMPACT_S, 1.95);
  for (const f of ["screen/hud.js", "screen/anim3d.js", "screen/index.js"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.ok(/ULT_IMPACT_S/.test(src) && !/CINE_IMPACT_S|ULT_IMPACT_S = 1/.test(src), f);
  }
  assert.ok(!/ULT_IMPACT_S = 1\.95/.test(readFileSync(new URL("../screen/hud.js", import.meta.url), "utf8")));
});
