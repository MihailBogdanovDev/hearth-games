// @ts-check
// The alley's lights (docs/40 §4): buggy, but the code stays readable and nothing flashes more than three times a second.
import test from "node:test";
import assert from "node:assert/strict";
import { brightness, chase, ON_SECONDS } from "../platform/client/screen/alley/lights.js";

const FPS = 60, SECONDS = 120;
/** One element's brightness from the switch on. @param {(t: number, since: number) => number} f @param {number} [t0] the clock when START is pressed */
const run = (f, t0 = 0) => Array.from({ length: SECONDS * FPS }, (_, n) => f(t0 + n / FPS, n / FPS));
/** Most crossings of the middle of the range in any one second. @param {number[]} v */
function crossings(v) {
  const mid = (Math.min(...v) + Math.max(...v)) / 2;
  /** @type {number[]} */ const at = [];
  for (let n = 1; n < v.length; n++) if ((v[n] > mid) !== (v[n - 1] > mid)) at.push(n);
  return Math.max(0, ...at.map((a) => at.filter((b) => b >= a && b < a + FPS).length));
}
const T0 = [0, 3.7, 1234.56];
const settled = (/** @type {number[]} */ v) => v.slice(Math.ceil(ON_SECONDS * FPS));

test("code letters: never below 60%, never two at once, and they do flicker", () => {
  for (const t0 of T0) {
    const letters = [0, 1, 2, 3, 4, 5].map((i) => settled(run((t, s) => brightness("letter", i, t, s, false), t0)));
    assert.ok(Math.min(...letters.flat()) >= 0.6);
    for (let n = 0; n < letters[0].length; n++) assert.ok(letters.filter((l) => l[n] < 0.95).length <= 1, `two letters at step ${n}`);
    assert.ok(letters.filter((l) => Math.min(...l) < 0.8).length >= 3, "a buggy board: more than one letter has its moments");
  }
});

test("nothing flashes more than three times a second, START included", () => {
  for (const t0 of T0) for (const kind of /** @type {const} */ (["sign", "letter", "lamp"])) for (let i = 0; i < 6; i++) {
    const all = run((t, s) => brightness(kind, i, t, s, false), t0);
    assert.ok(crossings(all) <= 6, `${kind} ${i} from START`);
    assert.ok(crossings(settled(all)) <= 6, `${kind} ${i} afterwards`);
    assert.ok(all.every((b) => b >= 0 && b <= 1));
  }
  for (let i = 0; i < 6; i++) assert.ok(crossings(run((t) => chase(i, t, false))) <= 6, `bulb ${i}`);
});

test("sign and letters never flicker at the same moment: the whole front stays under three a second", () => {
  const all = [0, 1].map((i) => ["sign", i]).concat([0, 1, 2, 3, 4, 5].map((i) => ["letter", i]));
  const v = all.map(([k, i]) => settled(run((t, s) => brightness(/** @type {any} */ (k), Number(i), t, s, false))));
  for (let n = 0; n < v[0].length; n++) assert.ok(v.filter((l) => l[n] < 0.95).length <= 1);
});

test("START: dark, at most three dips, everything on after 1.5 s", () => {
  for (const kind of /** @type {const} */ (["sign", "letter", "lamp"])) for (let i = 0; i < 6; i++) {
    const v = run((t, s) => brightness(kind, i, t, s, false)).slice(0, Math.ceil(ON_SECONDS * FPS) + 1);
    let dips = 0;
    for (let n = 1; n < v.length; n++) if (v[n] < 0.5 && v[n - 1] >= 0.5) dips++;
    assert.ok(dips <= 3);
    assert.ok(v[0] < 0.1 && v[v.length - 1] > 0.95, `${kind} ${i}`);
  }
  assert.ok(ON_SECONDS <= 1.5);
});

test("reduced motion: steady at once", () => {
  for (const kind of /** @type {const} */ (["sign", "letter", "lamp"])) for (let i = 0; i < 6; i++) assert.ok(run((t, s) => brightness(kind, i, t, s, true)).every((b) => b === 1));
  assert.ok(run((t) => chase(3, t, true)).every((b) => b === 1));
});
