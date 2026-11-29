// "One fair level" (docs/29 §5, docs/16 §2): over 3 laps on both v2 tracks the AI lap is within 95–108 % of a scripted
// good driver's, with no respawns and little wall contact.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TRACKS_V2 } from "../tracks/index.js";
import { bakeTrack, pointAt, wallOffset } from "../track.js";
import { createBrain, decide, BOX_SEEK } from "../bot.js";
import { createItems, boxLateralAhead } from "../items.js";
import { simulate, refDriver } from "./drivers2.js";

/** The AI as a simulate() driver, with its own brain. */
const botDriver = () => {
  let brain = createBrain();
  const drive = ({ kart, track, dt }) => decide(brain, kart, track, null, dt);
  drive.reset = () => { brain = createBrain(); };
  return drive;
};
const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

for (const def of TRACKS_V2) {
  const t = bakeTrack(def);
  test(`${t.id}: AI laps at 95–108 % of the scripted driver, cleanly`, () => {
    const ref = simulate(t, refDriver(), { laps: 3 }), bot = simulate(t, botDriver(), { laps: 3 });
    assert.ok(ref.finished && bot.finished, `ref ${ref.finished} (${ref.time.toFixed(1)} s) bot ${bot.finished} (${bot.time.toFixed(1)} s)`);
    const ratio = avg(bot.lapTimes) / avg(ref.lapTimes);
    console.log(`  ${t.id}: bot ${avg(bot.lapTimes).toFixed(2)} s, ref ${avg(ref.lapTimes).toFixed(2)} s, ratio ${ratio.toFixed(3)}, walls ${(100 * bot.wallSteps / bot.steps).toFixed(1)} %, respawns ref ${ref.respawns} bot ${bot.respawns}, boosts ${bot.boosts}`);
    assert.ok(ratio >= 0.95 && ratio <= 1.08, `ratio ${ratio.toFixed(3)}`);
    assert.equal(bot.respawns, 0);
    assert.equal(bot.cps, 21);
    assert.ok(bot.wallSteps / bot.steps < 0.02, `wall ${bot.wallSteps}/${bot.steps}`);
  });
}

test("an AI shoved nose-first into the wall recovers and finishes a lap (boardwalk)", () => {
  const t = bakeTrack(/** @type {any} */ (TRACKS_V2.find((d) => d.id === "boardwalk")));
  const p = pointAt(t, 600, wallOffset(t) - 1.5);
  const r = simulate(t, botDriver(), { laps: 1, maxTime: 150, start: { x: p.x, y: p.y, h: p.h + Math.PI / 2 } });
  assert.ok(r.finished, `no lap after ${r.time.toFixed(1)} s`);
});

for (const def of TRACKS_V2) {
  const t = bakeTrack(def);
  test(`${t.id}: an AI always steering through item boxes (empty-handed) stays in the pace band`, () => {
    const world = createItems(t);
    let brain = createBrain();
    const drive = ({ kart, track, dt }) => {
      const sense = { items: true, t: 99, ahead: null, behind: null, near: Infinity, droneIncoming: false, boxLat: boxLateralAhead(world, track, kart.s, kart.lateral, BOX_SEEK) };
      return decide(brain, kart, track, null, dt, sense);
    };
    drive.reset = () => { brain = createBrain(); };
    const ref = simulate(t, refDriver(), { laps: 3 }), bot = simulate(t, drive, { laps: 3 });
    assert.ok(bot.finished);
    const ratio = avg(bot.lapTimes) / avg(ref.lapTimes);
    console.log(`  ${t.id} (box-seeking): ratio ${ratio.toFixed(3)}, walls ${(100 * bot.wallSteps / bot.steps).toFixed(1)} %`);
    assert.ok(ratio >= 0.95 && ratio <= 1.08, `ratio ${ratio.toFixed(3)}`);
    assert.equal(bot.respawns, 0);
    assert.ok(bot.wallSteps / bot.steps < 0.02);
  });
}
