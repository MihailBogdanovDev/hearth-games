// @ts-check
// The trap: who gets the job, choosing, the lock, and who gets caught or clips the debris.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTrap, trapperOf, openTrap, chooseSide, lockTrap, passTrap, closeTrap } from "../trap.js";
import { TRAP_S, DEBRIS_LEN } from "../tuning.js";

/** @param {string} id @param {boolean} bot @param {number} progress */
const r = (id, bot, progress, finished = false) => ({ id, bot, progress, finished });

/** A trap set by "t" on the left road. */
function armed() {
  const t = createTrap(0);
  openTrap(t, "t");
  chooseSide(t, "t", 1);
  lockTrap(t, () => 0);
  return t;
}

/** `id` drives from s0 to s1 on the left road, `lateral` left of its middle.
 * @param {import("../trap.js").Trap} t @param {string} id @param {number} s0 @param {number} s1 */
const drive = (t, id, s0, s1, lateral = 3, /** @type {0 | 1 | -1} */ side = 1) => passTrap(t, { id, side, s0, s1, lateral });
const across = /** @type {const} */ ([TRAP_S - 1, TRAP_S + 1]);

test("the job goes to the last person; bots never get it while two people race", () => {
  assert.equal(trapperOf([r("a", false, 300), r("b", false, 200), r("z", true, 100)]), "b");
  assert.equal(trapperOf([r("a", false, 300), r("z", true, 100)]), "z");
  assert.equal(trapperOf([r("a", false, 100), r("z", true, 300)]), "a");
  assert.equal(trapperOf([r("a", false, 300), r("b", false, 200, true), r("z", true, 100)]), "z");
  assert.equal(trapperOf([r("a", false, 300)]), null);
});

test("of two racers level with each other, the one later in the list has the job", () => {
  assert.equal(trapperOf([r("a", false, 200), r("b", false, 200)]), "b");
});

test("no job without an unfinished person", () => {
  assert.equal(trapperOf([r("y", true, 300), r("z", true, 100)]), null);
  assert.equal(trapperOf([r("a", false, 400, true), r("y", true, 300), r("z", true, 100)]), null);
});

test("only the trapper can choose, once, and only before the lock", () => {
  const t = createTrap(0);
  assert.equal(chooseSide(t, "b", 1), false);
  openTrap(t, "b");
  assert.equal(chooseSide(t, "a", 1), false);
  assert.equal(chooseSide(t, "b", 5), false);
  assert.equal(chooseSide(t, "b", 0), false);
  assert.equal(chooseSide(t, "b", 1), true);
  assert.equal(chooseSide(t, "b", -1), false);
  assert.equal(lockTrap(t, () => 0.9), true);
  assert.deepEqual([t.phase, t.side], ["armed", 1]);
  assert.equal(chooseSide(t, "b", -1), false);
});

test("no choice: the lock picks a side at random", () => {
  for (const [roll, side] of [[0.2, 1], [0.8, -1]]) {
    const t = createTrap(0);
    openTrap(t, "b");
    lockTrap(t, () => roll);
    assert.deepEqual([t.phase, t.side], ["armed", side]);
    assert.equal(chooseSide(t, "b", 1), false);
  }
});

test("calls in the wrong phase change nothing", () => {
  const t = createTrap(2);
  assert.equal(lockTrap(t, () => 0), false);
  assert.equal(drive(t, "a", ...across), null);
  assert.deepEqual(t, createTrap(2));
  assert.equal(openTrap(t, "b"), true);
  assert.equal(openTrap(t, "a"), false);
  assert.equal(drive(t, "a", ...across), null);
  assert.equal(t.trapper, "b");
  assert.equal(closeTrap(t), true);
  assert.equal(closeTrap(t), false);
  assert.equal(openTrap(t, "a"), false);
  assert.equal(lockTrap(t, () => 0), false);
  assert.equal(chooseSide(t, "b", 1), false);
  assert.equal(t.phase, "gone");
});

test("the first kart is caught, the next one is clipped only on the debris side, nobody twice", () => {
  const t = armed();
  assert.equal(drive(t, "a", TRAP_S - 2, TRAP_S - 1), null);
  assert.equal(drive(t, "a", TRAP_S - 1, TRAP_S), "caught"); // reaching the line is crossing it
  assert.deepEqual([t.phase, t.debris], ["sprung", 1]);
  assert.equal(drive(t, "a", TRAP_S, TRAP_S + 1), null);
  assert.equal(drive(t, "c", TRAP_S - 3, TRAP_S - 1), null);
  assert.equal(drive(t, "c", TRAP_S + 3, TRAP_S + 4), "clipped");
  assert.equal(drive(t, "c", TRAP_S + 4, TRAP_S + 5), null);
  assert.equal(drive(t, "d", ...across, -3), null);
  assert.equal(drive(t, "e", TRAP_S + DEBRIS_LEN + 0.1, TRAP_S + DEBRIS_LEN + 1), null);
  assert.equal(drive(t, "f", TRAP_S + DEBRIS_LEN + 1, TRAP_S + DEBRIS_LEN - 1), "clipped"); // backing into it
});

test("caught on the right half of the road: the debris lies there", () => {
  const t = armed();
  assert.equal(drive(t, "a", ...across, -3), "caught");
  assert.equal(t.debris, -1);
  assert.equal(drive(t, "c", ...across, 3), null);
  assert.equal(drive(t, "d", ...across, -3), "clipped");
});

test("the trapper never sets it off or clips it; the other road is always safe", () => {
  const t = armed();
  assert.equal(drive(t, "t", ...across), null);
  assert.equal(drive(t, "a", ...across, 3, -1), null);
  assert.equal(drive(t, "a", ...across, 3, 0), null);
  assert.equal(t.phase, "armed");
  assert.equal(drive(t, "a", ...across), "caught");
  assert.equal(drive(t, "t", ...across), null);
  assert.equal(drive(t, "c", ...across, 3, -1), null);
});

test("two karts crossing in one tick: the first one passed in is caught, the other is only clipped", () => {
  const t = armed();
  assert.equal(drive(t, "a", ...across), "caught");
  assert.equal(drive(t, "c", ...across), "clipped");
  assert.equal(drive(t, "c", ...across), null);
  assert.deepEqual([...t.hit], ["a", "c"]);
});

test("a trap at an older fork still catches after a newer one has opened", () => {
  const older = armed(), newer = createTrap(1);
  openTrap(newer, "a");
  chooseSide(newer, "a", -1);
  assert.equal(drive(older, "a", ...across), "caught");
  assert.deepEqual([newer.phase, newer.side, newer.hit.size], ["choosing", -1, 0]);
});

test("a caught kart that stands still, reverses and crosses again is not hit twice", () => {
  const t = armed();
  assert.equal(drive(t, "a", ...across), "caught");
  assert.equal(drive(t, "a", TRAP_S + 1, TRAP_S + 1), null);
  assert.equal(drive(t, "a", TRAP_S + 1, TRAP_S - 1), null);
  assert.equal(drive(t, "a", ...across), null);
});

test("a kart that enters on the clean half and steers onto the debris is clipped", () => {
  const t = armed();
  drive(t, "a", ...across);
  assert.equal(drive(t, "c", TRAP_S - 1, TRAP_S + 1, -3), null);
  assert.equal(drive(t, "c", TRAP_S + 1, TRAP_S + 2, 1), "clipped");
});
