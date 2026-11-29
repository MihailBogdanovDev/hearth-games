// hud.js / fx.js / sfx.js must not throw on Bonk Brawl's state and events, whatever order or shape they come in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawHud } from "../screen/hud.js";
import { createFx } from "../screen/fx.js";
import { createSfx } from "../screen/sfx.js";

const g = new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s) => ({ width: String(s).length * 8 }) : k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
const fighter = (id, side, x, o = {}) => ({ id, char: side === "a" ? "snaps" : "dart", side, team: side, x, y: 0, facing: side === "a" ? 1 : -1, state: "idle", move: null, mt: 0, hpPct: 80, red: 10, guard: 90, ult: 40, lastStand: null, combo: 0, active: true, hitOn: false, out: false, ...o });
const st = (extra = {}) => ({
  phase: "match", mode: "duel", stage: { half: 4.5, gap: 2 }, match: { round: 1, clock: 40, wins: { a: 0, b: 0 }, toWin: 2, phase: "fight", sudden: false, result: null },
  fighters: [fighter("a", "a", -1), fighter("b", "b", 1)], projectiles: [{ x: 0, y: 0.9, dir: 1, owner: "a" }],
  players: [{ id: "a", name: "Ana", tip: "", ult: 0, role: "fighter", pred: null, haptic: { n: 0, ms: [] } }], pick: null, bracket: null, crowd: { meters: { a: 10, b: 30 }, predictions: 0, split: { a: 0, b: 0 }, awards: [] }, ...extra,
});
const EVENTS = [{ t: "hit", by: "a", on: "b", move: "H", dmg: 100, x: 1, y: 0.9 }, { t: "block", by: "a", on: "b", move: "L1", dmg: 0, x: 1, y: 0.9 }, { t: "grab", by: "a", on: "b", move: "GRAB", dmg: 110, x: 1, y: 0.9 },
  { t: "tech", by: "a", on: "b", move: "GRAB" }, { t: "launch", by: "a", on: "b", move: "UP" }, { t: "wall", by: "a", on: "b" }, { t: "knockdown", by: "a", on: "b", move: "SWEEP" }, { t: "guardCrush", by: "a", on: "b" },
  { t: "combo", by: "a", on: "b", n: 4 }, { t: "special", by: "a", move: "RUSH" }, { t: "projectile", by: "a", x: 0, dir: 1 }, { t: "ultStart", by: "a" }, { t: "ultHit", by: "a", on: "b" }, { t: "ultBlock", by: "a", on: "b" },
  { t: "lastStand", id: "a", on: true }, { t: "ko", on: "b" }, { t: "round", round: 2 }, { t: "fight" }, { t: "timeup" }, { t: "perfect", id: "a" }, { t: "sudden" }, { t: "finish", winner: "a", side: "a" }, { t: "tag", team: "a", in: "a2", out: "a1" }, { t: "shove", by: "a", on: "b" }, { t: "ultImpact" }, null, { t: "x" }];

test("the HUD, fx and sfx do not throw on Bonk Brawl's state and events ", () => {
  const fx = createFx({ reduced: () => false }), sfx = createSfx();
  const states = [st(), st({ phase: "over", match: { round: 3, clock: 0, wins: { a: 2, b: 1 }, toWin: 2, phase: "done", sudden: false, result: { winner: "a", by: "ko" } } }), st({ phase: "pick", pick: { mode: "duel", chooser: "a", warm: 12, picks: [{ id: "a", char: "snaps", ready: true }] } }),
    st({ phase: "champion" }), st({ freeze: { n: 40, of: 75, kind: "cine" } }), st({ match: null, fighters: [] }), st({ fighters: [fighter("a1", "a", -1), fighter("a2", "a", -5.5, { active: false }), fighter("b1", "b", 1), fighter("b2", "b", 5.5, { active: false })] })];
  for (const s of states) {
    fx.step(1 / 60);
    for (const e of EVENTS) { fx.onEvent(e); sfx.play(e); }
    assert.doesNotThrow(() => drawHud(g, 1920, 1080, s, { clock: 1, names: {}, popups: fx.popups, bursts: fx.bursts, flash: fx.flash(), cine: null, reduced: false, replay: null, project: () => ({ x: 0.5, y: 0.5 }) }));
    assert.doesNotThrow(() => drawHud(g, 1920, 1080, s, { clock: 1, names: {}, popups: [], bursts: [], flash: null, cine: { t: 1 }, reduced: false, replay: { stage: "replay", angle: 1 }, project: () => null }));
  }
  sfx.stop();
});
