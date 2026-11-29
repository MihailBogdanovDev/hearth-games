import { test } from "node:test";
import assert from "node:assert/strict";
import { CAST, CHARS } from "../cast.js";

test("cast stats stay within ±10 % (docs/34 §5.3)", () => {
  assert.deepEqual(CHARS, ["snaps", "dart", "riot", "ringo", "silk", "christy"]);
  for (const id of CHARS) { const c = CAST[id]; assert.ok(c.hp >= 900 && c.hp <= 1100); assert.ok(c.walk >= 0.9 && c.walk <= 1.1); assert.ok(c.reach >= 1 && c.reach <= 1.1); }
  assert.equal(CAST.riot.signature, "SIG_CMDGRAB"); assert.equal(CAST.silk.signature, "SIG_COUNTER");
  assert.equal(CAST.snaps.ultClip, "FT_Butterfly_Kick"); assert.equal(CAST.christy.persona, "brawler");
  assert.ok(Object.isFrozen(CAST) && Object.isFrozen(CAST.snaps));
});
