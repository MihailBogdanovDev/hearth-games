// Pure helpers behind the HUD (docs/24 §6): pop-up lifecycle, meter mapping, crowd intensity, kits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { crowdIntensity, popupFromEvent, createPopups, popupLook, POP_LIFE,
  meterOf, meterFill, KIT, teamName, safeName, courtDims } from "../screen/street.js";

test("crowd intensity rises as the ball nears either goal", () => {
  assert.ok(crowdIntensity(550, 1100) < 0.05);
  assert.ok(crowdIntensity(1050, 1100) > 0.8);
  assert.ok(crowdIntensity(50, 1100) > 0.8);
  assert.ok(crowdIntensity(900, 1100) > crowdIntensity(700, 1100));
  assert.equal(crowdIntensity(NaN, 1100), 0);
  assert.ok(crowdIntensity(550, 1100, 1) === 1, "a cheer boost lifts it");
});

test("pop-ups from events: panna, rainbow, skinned, wall pass, style, goal", () => {
  const st = { ball: { x: 300, y: 200 }, players: [{ id: "a", x: 120, y: 340 }], style: { red: { meter: 40, bank: 55 } }, pitch: { w: 1100, h: 700 } };
  assert.equal(popupFromEvent({ t: "trick", kind: "panna", ok: true, x: 10, y: 20 }, st).text, "PANNA! +20");
  assert.equal(popupFromEvent({ t: "trick", kind: "rainbow", ok: true, by: "a" }, st).text, "RAINBOW +15");
  assert.equal(popupFromEvent({ t: "trick", kind: "rainbow", ok: true, by: "a" }, st).x, 120);
  assert.equal(popupFromEvent({ t: "trick", kind: "panna", ok: false }, st), null);
  assert.equal(popupFromEvent({ t: "trick", kind: "stepover", ok: true }, st), null);
  assert.equal(popupFromEvent({ t: "skinned", on: "a" }, st).text, "SKINNED!");
  assert.equal(popupFromEvent({ t: "wallpass", x: 5, y: 6 }, st).text, "WALL PASS");
  assert.equal(popupFromEvent({ t: "style", team: "red", add: 12 }, st).text, "+12 STYLE");
  assert.equal(popupFromEvent({ t: "style", team: "red", add: 0 }, st), null);
  const g = popupFromEvent({ t: "goal", team: "red" }, st);
  assert.equal(g.text, "STYLE +55");
  assert.equal(popupFromEvent({ t: "goal", team: "blue" }, st), null, "no style total, no pop-up");
  assert.equal(popupFromEvent({ t: "goal", team: "red" }, { ...st, style: undefined }), null);
  assert.equal(popupFromEvent({ t: "kick" }, st), null);
  assert.equal(popupFromEvent(null, st), null);
  assert.equal(popupFromEvent({ t: "wallpass" }, null).text, "WALL PASS");
});

test("pop-up lifecycle: lives about a second, fades, caps the list", () => {
  const pops = createPopups();
  pops.add({ text: "PANNA! +20", x: 1, y: 2, color: "#fff", angle: -0.1, size: 1, dy: 0 });
  assert.equal(pops.list.length, 1);
  const a0 = popupLook(pops.list[0]);
  assert.ok(a0.alpha > 0.9 && a0.scale >= 1);
  pops.step(POP_LIFE * 0.5);
  assert.ok(popupLook(pops.list[0]).alpha < a0.alpha + 1e-9 && popupLook(pops.list[0]).rise > 0);
  pops.step(POP_LIFE * 0.6);
  assert.equal(pops.list.length, 0);
  assert.ok(POP_LIFE >= 0.9 && POP_LIFE <= 1.2);
  for (let i = 0; i < 20; i++) pops.add({ text: "X", x: 0, y: 0, color: "#fff", angle: 0, size: 1, dy: 0 });
  assert.ok(pops.list.length <= 6);
});

test("meter mapping: 0–100 clamps to 0..1, absent hides", () => {
  assert.equal(meterOf({ red: { meter: 40 } }, "red"), 40);
  assert.equal(meterOf(undefined, "red"), null);
  assert.equal(meterOf({ red: {} }, "red"), null);
  assert.equal(meterOf({ red: { meter: "x" } }, "red"), null);
  assert.equal(meterFill(150), 1);
  assert.equal(meterFill(-5), 0);
  assert.equal(meterFill(25), 0.25);
  assert.equal(meterFill(NaN), 0);
});

test("kits: RED and BLUE, a darker keeper shade, and clear of the neon stadium palette", () => {
  assert.equal(teamName("red"), "RED");
  assert.equal(teamName("blue"), "BLUE");
  const lum = (/** @type {string} */ h) => { const n = parseInt(h.slice(1), 16); return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255); };
  for (const t of ["red", "blue"]) {
    assert.notEqual(KIT[t].fill, KIT[t].edge);
    assert.ok(lum(KIT[t].keeper) < lum(KIT[t].fill), `${t} keeper is the darker shade`);
    assert.ok(![ "#ffffff", "#000000", "#f3f3f0", "#16161a" ].includes(KIT[t].fill), "no white or black teams");
  }
  assert.notEqual(KIT.red.fill, KIT.blue.fill);
});

test("player names are control-stripped and capped", () => {
  assert.equal(safeName("A\u0000B\nC<script>x</script>", 12), "ABC<script>x");
  assert.equal(safeName(undefined), "");
  assert.equal(safeName("abcdefghijklmnopq", 5), "abcde");
});

test("courtDims reads state.pitch, then the sim's PITCH, never 1600×1000", () => {
  assert.deepEqual(courtDims({ pitch: { w: 1100, h: 700, goal: 200, depth: 50 } }), { w: 1100, h: 700, goal: 200, depth: 50 });
  const d = courtDims(null);
  assert.ok(d.w > 0 && d.h > 0 && d.goal > 0);
  assert.equal(courtDims({ pitch: { w: -4, h: NaN } }).w, d.w);
});
