// Controls layout for the street cage (docs/24 §9): TRICK north, SWITCH on L1, the rest unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { controls } from "../controls.js";
import { CONTROL_SLOTS } from "../../../shared/protocol.js";
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync(new URL("../game.json", import.meta.url), "utf8"));

const by = (id) => controls.buttons.find((b) => b.id === id);

test("north is TRICK (tap) and SWITCH moved to the l1 shoulder (tap)", () => {
  assert.deepEqual([by("trick")?.slot, by("trick")?.mode, by("trick")?.label], ["north", "tap", "TRICK"]);
  assert.deepEqual([by("switch")?.slot, by("switch")?.mode], ["l1", "tap"]);
});

test("PASS, SHOOT and TACKLE are unchanged; every slot is valid and unique", () => {
  assert.deepEqual([by("pass")?.slot, by("shoot")?.slot, by("tackle")?.slot], ["south", "east", "west"]);
  assert.equal(by("shoot")?.mode, "hold");
  const slots = controls.buttons.map((b) => b.slot);
  assert.equal(new Set(slots).size, slots.length);
  for (const s of slots) assert.ok(s && CONTROL_SLOTS.includes(s), String(s));
});

test("manifest: 4 humans, bots on", () => {
  assert.equal(manifest.maxPlayers, 4);
  assert.equal(manifest.bots, true);
});

test("the phone readout: team, score, clock, SIUU prompt", () => {
  assert.deepEqual(controls.readout, ["team", "score", "clock", "siuu"]);
});
