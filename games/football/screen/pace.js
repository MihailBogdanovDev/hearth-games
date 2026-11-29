// @ts-check
// Frame pacing for the 3D view (task 17). With the frame rate uncapped, or on a GPU slower than the screen, the CPU can hand the GPU frames faster than
// it draws them. Chrome's GPU process then queues them deeper and deeper, and the page blocks inside whatever WebGL call fills the command buffer:
// frames of 25 to 450 ms (Comic at 1080p on a GTX 1060). So each 3D frame leaves a fence, and when MAX_IN_FLIGHT of them are still unsignalled at the
// start of a rAF, index.js waits WAIT_MS on the CPU before drawing: the queue stays three frames deep and the frame rate settles at what the GPU can do.
// Skipping the draw instead does not work in Chrome: a rAF that draws nothing gets its next callback a refresh later (about 60 fps in total), and one
// that draws only the 2D HUD floods the compositor with full-screen frames, which keeps the GPU just as saturated.
// Pure: `gl` and the clock are injected (a WebGL2 context, or a fake in tests). A context without fenceSync never waits.

/** Our frames the GPU may still have queued before the next one waits. 2 cost about a fifth of the frame rate on a GTX 1060; 4 let the stalls back in. */
export const MAX_IN_FLIGHT = 3;
/** CPU milliseconds a frame gives the GPU when it is behind. */
export const WAIT_MS = 1;
/** Behind for longer than this (ms) without a fence signalling: a driver quirk or a dying context, so drop the fences and stop waiting on them. */
export const MAX_BEHIND_MS = 100;

/** @param {any} gl @param {{ maxInFlight?: number, maxBehindMs?: number }} [o] */
export function createPacer(gl, o = {}) {
  const max = o.maxInFlight ?? MAX_IN_FLIGHT, maxBehind = o.maxBehindMs ?? MAX_BEHIND_MS;
  const ok = !!gl && typeof gl.fenceSync === "function" && typeof gl.getSyncParameter === "function";
  /** @type {any[]} */ const fences = [];
  let behindSince = -1;
  const stats = { waits: 0, dropped: 0 };
  const lost = () => typeof gl.isContextLost === "function" && gl.isContextLost();
  const dropAll = () => { while (fences.length) gl.deleteSync(fences.shift()); };
  return {
    stats,
    get inFlight() { return fences.length; },
    /** Is the GPU still busy with `max` of our frames? Retires the fences it has passed. @param {number} now ms */
    behind(now) {
      if (!ok) return false;
      if (lost()) { fences.length = 0; behindSince = -1; return false; } // the fences died with the context
      while (fences.length && gl.getSyncParameter(fences[0], gl.SYNC_STATUS) === gl.SIGNALED) gl.deleteSync(fences.shift());
      if (fences.length < max) { behindSince = -1; return false; }
      if (behindSince < 0) behindSince = now;
      if (now - behindSince > maxBehind) { dropAll(); behindSince = -1; stats.dropped++; return false; }
      stats.waits++;
      return true;
    },
    /** After the last draw of a 3D frame: fence it, and flush so the fence reaches the GPU now rather than at the end of the task. */
    submitted() {
      if (!ok || lost()) return;
      const f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!f) return; // out of memory, or the context dying before its lost event: a null fence would never signal and every frame would wait
      if (typeof gl.flush === "function") gl.flush();
      fences.push(f);
      while (fences.length > max) gl.deleteSync(fences.shift()); // only the newest `max` are ever asked about
    },
    dispose() { if (ok && !lost()) dropAll(); fences.length = 0; },
  };
}

/** Busy-wait `ms` on `now` (a WebGL fence cannot be waited on in a page: its status only changes between tasks). At most `maxSpins` reads of the clock,
 * so a frozen clock (a test, the harness's virtual clock) cannot hang the page. @param {number} ms @param {() => number} now @param {number} [maxSpins] @returns {number} ms waited */
export function waitMs(ms, now, maxSpins = 100000) {
  const t0 = now();
  let t = t0;
  for (let i = 0; i < maxSpins && t - t0 < ms; i++) t = now();
  return t - t0;
}
