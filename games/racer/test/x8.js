// A synthetic figure-8 (Bernoulli lemniscate) for crossover tests — not a shipped track. The two
// passes through the origin are found from the baked centreline, and ±40 u around each is declared
// as the crossover (fractions of the length, docs/15 §1).
import { bakeTrack } from "../track.js";

const A = 220;
const points = Array.from({ length: 20 }, (_, k) => {
  const t = (k / 20) * Math.PI * 2, d = 1 + Math.sin(t) ** 2;
  return /** @type {[number, number]} */ ([(A * Math.cos(t)) / d, (A * Math.sin(t) * Math.cos(t)) / d]);
});
const raw = bakeTrack({ id: "x8", name: "X8", width: 14, points });
/** s of the samples nearest the origin on each pass. */
const passes = [];
raw.samples.forEach((p, i) => {
  const r = Math.hypot(p.x, p.y), prev = raw.samples[(i - 1 + raw.samples.length) % raw.samples.length], next = raw.samples[(i + 1) % raw.samples.length];
  if (r < 3 && r <= Math.hypot(prev.x, prev.y) && r <= Math.hypot(next.x, next.y)) passes.push(p.s);
});
export const X8_PASSES = passes;
export const X8_DEF = {
  id: "x8", name: "X8", width: 14, points,
  crossover: /** @type {[number, number][]} */ (passes.map((s) => [(s - 40) / raw.length, (s + 40) / raw.length])),
};
export const X8 = bakeTrack(X8_DEF);
