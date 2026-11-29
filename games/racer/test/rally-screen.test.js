// Co-Driver Rally on the big screen, the pure parts: seat tag / callout / role card, the bot co-driver's voice wiring, the pick screen
// mode line, the SWAP banner and the dusk numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rallyModel, createRallyVoice, CARD_SHOW } from "../screen/rally-hud.js";
import { pickModel, createBanners } from "../screen/hud3d.js";
import { DUSK, visibility } from "../screen/rally3d.js";
import { VOICE_GAP } from "../rally.js";

const team = (o = {}) => ({ driver: "ANNA", co: "BOT", driverBot: false, coBot: true, aim: 0, notes: [{ id: 3, d: 50, text: "LEFT 3", say: "left three" }, { id: 4, d: 200, text: "JUMP", say: "jump" }], ...o });
const kart = (o = {}) => ({ id: "p1", human: true, lap: 0, v: 20, team: team(), ...o });

test("rally model: seat tag, bot callout with distance, role card only at the start", () => {
  const m = rallyModel(kart(), { phase: "race", raceTime: 1 });
  assert.equal(m.tag, "ANNA drives  +  BOT calls");
  assert.equal(m.callout.text, "LEFT 3 · 50");
  assert.equal(m.card.title, "CO-DRIVER RALLY");
  assert.match(m.card.lines[1], /BOT · calls the corners out loud/);
  assert.equal(rallyModel(kart(), { phase: "race", raceTime: CARD_SHOW + 0.1 }).card, null);
  assert.ok(rallyModel(kart(), { phase: "countdown" }).card);
  assert.equal(rallyModel({ id: "x" }, { phase: "race" }), null, "a plain kart has no rally block");
});

test("a human co-driver's notes never reach the TV: no callout in the viewport", () => {
  const m = rallyModel(kart({ team: team({ co: "MIA", coBot: false, notes: undefined }) }), { phase: "race", raceTime: 9 });
  assert.equal(m.callout, null);
  assert.equal(m.tag, "ANNA drives  +  MIA calls");
  const far = rallyModel(kart({ team: team({ notes: [{ id: 1, d: 400, text: "RIGHT 2", say: "right two" }] }) }), { phase: "race", raceTime: 9 });
  assert.equal(far.callout, null, "beyond 260 m: nothing yet");
  const bot = rallyModel(kart({ team: team({ driver: "BOT", driverBot: true, co: "MIA", coBot: false, notes: undefined }) }), { phase: "countdown" });
  assert.match(bot.card.lines[0], /DRIVER: BOT/);
});

test("voice: speaks each call once, rate-limited, only in a rally race, only for karts that carry notes", () => {
  const said = [], v = createRallyVoice((t) => said.push(t));
  const st = (k, extra = {}) => ({ mode: "rally", phase: "race", karts: [k], ...extra });
  v.step(st(kart()), 10);
  assert.deepEqual(said, ["left three"]);
  v.step(st(kart()), 10 + VOICE_GAP / 2);
  assert.equal(said.length, 1, "rate limited");
  v.step(st(kart()), 10 + VOICE_GAP + 0.1);
  assert.equal(said.length, 1, "the 200 m note is not due at 20 m/s yet, and left three was spoken");
  v.step(st(kart({ team: team({ notes: [{ id: 4, d: 40, text: "JUMP", say: "jump" }] }) })), 20);
  assert.deepEqual(said, ["left three", "jump"]);
  v.step(st(kart({ lap: 1, team: team({ notes: [{ id: 4, d: 40, text: "JUMP", say: "jump" }] }) })), 30);
  assert.equal(said.at(-1), "jump", "next lap: again");
  const n = said.length;
  v.step(st(kart(), { phase: "countdown" }), 50); v.step({ mode: undefined, phase: "race", karts: [kart()] }, 51);
  v.step(st(kart({ team: team({ notes: undefined }) })), 60);
  assert.equal(said.length, n);
  v.reset();
  v.step(st(kart()), 100);
  assert.equal(said.at(-1), "left three");
});

test("pick model: the mode line, the one-line explainer, team rows 'A + B', solo seat text", () => {
  const base = { phase: "pick", trackName: "Sunny Sprint Park", karts: [{ id: "p1", name: "P1", color: "#fff", seat: 0, human: true, driver: "snaps", team: team({ driver: "P1", co: "P2", coBot: false }) }], pick: { field: 6, items: true, ready: {}, drivers: {} } };
  const race = pickModel(base);
  assert.equal(race.mode, "RACE"); assert.match(race.explain, /own kart/);
  const rally = pickModel({ ...base, pick: { ...base.pick, mode: "rally", role: null } });
  assert.equal(rally.mode, "CO-DRIVER RALLY"); assert.match(rally.explain, /driver drives, the co-driver calls/);
  assert.equal(rally.rows[0].name, "P1 + P2");
  assert.match(pickModel({ ...base, pick: { ...base.pick, mode: "rally", role: "drive" } }).explain, /you drive/);
  assert.match(pickModel({ ...base, pick: { ...base.pick, mode: "rally", role: "codrive" } }).explain, /you co-drive/);
  assert.equal(rally.rows.length, 1);
});

test("SWAP! banner for the team that swapped", () => {
  const b = createBanners();
  b.push({ t: "swap", id: "p1" }, 5);
  assert.equal(b.active("p1", 5.5)?.text, "SWAP!");
  assert.equal(b.active("p2", 5.5), null);
  assert.equal(b.active("p1", 9), null);
});

test("dusk: ~40-55 m of visibility, a dark exposure", () => {
  assert.ok(visibility() >= 40 && visibility() <= 55, `${visibility()} m`);
  assert.ok(DUSK.exposure < 0.8 && DUSK.near < DUSK.far);
});

test("a turret hit flashes the victim's viewport gently (a quarter of an item hit)", async () => {
  const { createFlashes } = await import("../screen/overlays.js");
  const f = createFlashes();
  f.push({ t: "hit", id: "a", kind: "oil" }, 0, false); f.push({ t: "hit", id: "b", kind: "turret" }, 0, false);
  assert.ok(f.alpha("a", 0.01) > 0.5);
  assert.ok(Math.abs(f.alpha("b", 0.01) - 0.25 * f.alpha("a", 0.01)) < 0.01);
  assert.equal(f.alpha("b", 1), 0);
});
