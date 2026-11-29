// FR-7.3: per-socket rate limiting. Deterministic tests with a fake clock — no timers, no flake.
import test from "node:test";
import assert from "node:assert/strict";
import { Bucket, makeLimiter, LIMITS } from "../platform/server/ratelimit.js";

test("a burst flood is bounded to the bucket capacity", () => {
  let clock = 1000;
  const b = new Bucket(10, 5, () => clock); // cap 10, refill 5/s, time frozen
  let allowed = 0;
  for (let i = 0; i < 10000; i++) if (b.take()) allowed++;
  assert.equal(allowed, 10); // 10000 attempts, only capacity got through
});

test("tokens refill over elapsed time", () => {
  let clock = 0;
  const b = new Bucket(10, 5, () => clock);
  for (let i = 0; i < 10; i++) b.take(); // drain
  assert.equal(b.take(), false); // empty
  clock += 1000; // +1s => +5 tokens
  let allowed = 0;
  for (let i = 0; i < 100; i++) if (b.take()) allowed++;
  assert.equal(allowed, 5);
});

test("makeLimiter bounds an input flood, isolates channels", () => {
  let clock = 0;
  const lim = makeLimiter(() => clock);
  let input = 0;
  for (let i = 0; i < 100000; i++) if (lim.allow("input")) input++;
  assert.equal(input, LIMITS.input.capacity); // flood bounded to input capacity

  // a separate channel has its own budget, unaffected by the input flood
  let action = 0;
  for (let i = 0; i < 100000; i++) if (lim.allow("action")) action++;
  assert.equal(action, LIMITS.action.capacity);
});
