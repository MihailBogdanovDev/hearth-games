// Frame pacing (screen/pace.js, task 17): one fence per 3D frame; "behind" while MAX_IN_FLIGHT are still on the GPU; never behind for longer than MAX_BEHIND_MS;
// never behind without fences or with a lost context; the wait is bounded even on a frozen clock. The fake context signals fences in order when the test says the GPU caught up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPacer, waitMs, MAX_IN_FLIGHT, MAX_BEHIND_MS, WAIT_MS } from "../screen/pace.js";

function fakeGl({ nullFences = false } = {}) {
  let next = 0, done = 0, lost = false, flushes = 0;
  const live = new Set();
  return {
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117, SYNC_STATUS: 0x9114, SIGNALED: 0x9119, UNSIGNALED: 0x9118,
    fenceSync() { if (nullFences) { next++; return null; } const f = { n: ++next }; live.add(f); return f; },
    flush() { flushes++; },
    getSyncParameter(f, p) { assert.equal(p, 0x9114); if (lost) return null; return f.n <= done ? 0x9119 : 0x9118; },
    deleteSync(f) { assert.ok(live.delete(f), "a fence is deleted once"); },
    isContextLost: () => lost,
    /** the GPU finished every frame up to fence n */ finish(n = next) { done = n; },
    lose() { lost = true; },
    get live() { return live.size; },
    get made() { return next; },
    get flushes() { return flushes; },
  };
}

test("behind only while MAX_IN_FLIGHT frames are queued; the GPU catching up ends it", () => {
  assert.equal(MAX_IN_FLIGHT, 3);
  const gl = fakeGl(), p = createPacer(gl);
  for (let i = 0; i < MAX_IN_FLIGHT; i++) { assert.equal(p.behind(i), false, `frame ${i} goes straight on`); p.submitted(); }
  assert.equal(p.inFlight, 3);
  assert.equal(p.behind(10), true, "three queued: behind");
  assert.equal(p.behind(11), true);
  gl.finish(1); // the oldest frame is done
  assert.equal(p.behind(12), false, "two queued: not behind");
  assert.equal(p.inFlight, 2);
  assert.equal(gl.live, 2, "signalled fences are deleted");
  assert.equal(p.stats.waits, 2);
});

test("never behind for longer than MAX_BEHIND_MS: the fences are dropped", () => {
  const gl = fakeGl(), p = createPacer(gl);
  for (let i = 0; i < 3; i++) { p.behind(0); p.submitted(); }
  assert.equal(p.behind(1000), true);
  assert.equal(p.behind(1000 + MAX_BEHIND_MS), true);
  assert.equal(p.behind(1001 + MAX_BEHIND_MS), false, "a fence that never signals: give up on it");
  assert.equal(p.stats.dropped, 1);
  assert.equal(gl.live, 0);
  assert.equal(p.behind(1002 + MAX_BEHIND_MS), false);
});

test("no fenceSync (no WebGL2, the node stub) or a lost context: never behind, no fences", () => {
  for (const gl of [null, undefined, {}, { fenceSync: 1 }]) {
    const p = createPacer(gl);
    for (let i = 0; i < 10; i++) { assert.equal(p.behind(i), false); p.submitted(); }
    p.dispose();
  }
  const gl = fakeGl(), p = createPacer(gl);
  for (let i = 0; i < 3; i++) { p.behind(0); p.submitted(); }
  gl.lose();
  assert.equal(p.behind(5), false, "a lost context's fences never signal");
  assert.equal(p.inFlight, 0);
  p.submitted();
  assert.equal(gl.made, 3, "no fence on a lost context");
});

test("each fence is flushed as it is made; a fenceSync that returns null (out of memory, a dying context) is not kept, so the pacer never waits", () => {
  const ok = fakeGl(), p = createPacer(ok);
  p.submitted(); p.submitted();
  assert.equal(ok.flushes, 2);
  const gl = fakeGl({ nullFences: true }), q = createPacer(gl);
  for (let i = 0; i < 50; i++) { assert.equal(q.behind(i * 10), false, `frame ${i} never waits`); q.submitted(); }
  assert.equal(gl.made, 50, "it kept asking for a fence");
  assert.equal(q.inFlight, 0);
  assert.equal(q.stats.waits, 0);
  assert.equal(q.stats.dropped, 0);
  assert.equal(gl.flushes, 0, "nothing to flush for");
  q.dispose();
});

test("never keeps more than MAX_IN_FLIGHT fences, even when frames draw without asking; dispose deletes them", () => {
  const gl = fakeGl(), p = createPacer(gl);
  for (let i = 0; i < 20; i++) p.submitted();
  assert.equal(p.inFlight, MAX_IN_FLIGHT);
  assert.equal(gl.live, MAX_IN_FLIGHT);
  p.dispose();
  assert.equal(gl.live, 0);
});

test("waitMs waits the asked time on a moving clock and gives up on a frozen one", () => {
  assert.equal(WAIT_MS, 1);
  let t = 0;
  const waited = waitMs(WAIT_MS, () => (t += 0.01));
  assert.ok(waited >= WAIT_MS && waited < WAIT_MS + 0.05, `waited ${waited}`);
  let reads = 0;
  assert.equal(waitMs(WAIT_MS, () => { reads++; return 5; }, 1000), 0, "a frozen clock: no hang");
  assert.equal(reads, 1001);
});
