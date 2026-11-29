// Photo finish (docs/29 §7): two karts crossing within 0.1 s trigger a ~1.5 s slow replay built from the recent states.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack, pointAt } from "../track.js";
import { downtown } from "../tracks/downtown.js";
import { createPhotoFinish, photoFrame, PHOTO_GAP, PHOTO_LEN } from "../screen/photofinish.js";

const track = bakeTrack(downtown);
/** Two karts approaching the line (a slightly ahead of b), a third far away. @param {number} t */
function sample(t) {
  const at = (/** @type {number} */ s, /** @type {number} */ lat) => { const p = pointAt(track, (s + track.length) % track.length, lat); return { x: p.x, y: p.y }; };
  return { phase: "race", raceTime: t, karts: [{ id: "a", ...at(-30 * (3 - t), -2) }, { id: "b", ...at(-30 * (3 - t) - 1.5, 2) }, { id: "c", ...at(-200, 0) }] };
}
const fill = (/** @type {ReturnType<typeof createPhotoFinish>} */ pf, t1 = 3) => { for (let t = 0; t <= t1 + 1e-9; t += 1 / 30) pf.push(sample(t)); };

test("two finishes within 0.1 s trigger; 0.2 s apart or a single finish do not", () => {
  const pf = createPhotoFinish();
  fill(pf);
  assert.equal(pf.finish({ t: "finish", id: "a", time: 3.0 }, track), null, "first finish alone");
  const rep = pf.finish({ t: "finish", id: "b", time: 3.0 + PHOTO_GAP - 0.01 }, track);
  assert.ok(rep, "second within the gap");
  assert.deepEqual([rep.a.id, rep.b.id], ["a", "b"]);
  assert.ok(Math.abs(rep.gap - (PHOTO_GAP - 0.01)) < 1e-9);
  const pf2 = createPhotoFinish(); fill(pf2);
  pf2.finish({ t: "finish", id: "a", time: 3.0 }, track);
  assert.equal(pf2.finish({ t: "finish", id: "b", time: 3.2 }, track), null);
  assert.equal(pf2.finish({ t: "finish", id: "c", time: 3.21 }, track), null, "a third finish never triggers");
  pf2.reset();
  assert.equal(pf2.finish({ t: "finish", id: "a", time: 5 }, track), null, "reset starts a new race");
});

test("the replay approaches the line, then freezes; distances shrink to 0 and the winner is ahead", () => {
  const pf = createPhotoFinish(); fill(pf);
  pf.finish({ t: "finish", id: "a", time: 3.0 }, track);
  const rep = /** @type {NonNullable<ReturnType<typeof pf.finish>>} */ (pf.finish({ t: "finish", id: "b", time: 3.05 }, track));
  const first = photoFrame(rep, 0), mid = photoFrame(rep, PHOTO_LEN * 0.5), end = photoFrame(rep, PHOTO_LEN), after = photoFrame(rep, PHOTO_LEN + 1);
  assert.ok(first.a.d > mid.a.d && mid.a.d > end.a.d, `a closes in: ${first.a.d} ${mid.a.d} ${end.a.d}`);
  assert.ok(end.a.d <= end.b.d, "a is at least as far as b at the line");
  assert.equal(after.a.d, end.a.d, "frozen after the replay");
  assert.equal(first.frozen, false); assert.equal(end.frozen, true);
  assert.equal(end.winner, "a");
  assert.ok(photoFrame(rep, 99).done);
  assert.ok(!photoFrame(rep, 0.1).done);
  assert.notEqual(first.a.lat, first.b.lat, "lanes differ");
});

test("only race states are buffered, and the buffer is bounded", () => {
  const pf = createPhotoFinish();
  pf.push({ ...sample(1), phase: "pick" });
  assert.equal(pf.size, 0);
  for (let i = 0; i < 1000; i++) pf.push(sample(i / 30));
  assert.ok(pf.size <= 200);
});

test("with no buffered frames it returns null and never throws", () => {
  const pf = createPhotoFinish();
  pf.finish({ t: "finish", id: "a", time: 3 }, track);
  assert.equal(pf.finish({ t: "finish", id: "b", time: 3.02 }, track), null, "nothing to replay");
  assert.equal(pf.finish(null, track), null);
});
