// @ts-check
// SIUU (docs/23 §5): during `celebrate` the scorer's phone double-taps PASS (two presses inside 0.4 s)
// for one `siuu` event per goal. Pure: advanced by step(dt), armed by the server at the goal.

export const DOUBLE_TAP = 0.4; // seconds between the two presses

export function createSiuu() {
  const s = {
    /** @type {string | null} the scorer's phone id, or null when nothing is armed */
    by: null,
    armed: false,
    clock: 0,
    last: -Infinity,

    /** A goal by phone `by` (null: an AI, a keeper or an own goal — nobody may SIUU). @param {string | null} by */
    arm(by) { s.by = by; s.armed = by != null; s.clock = 0; s.last = -Infinity; },
    disarm() { s.by = null; s.armed = false; },
    /** @param {number} dt */
    step(dt) { if (dt > 0 && Number.isFinite(dt)) s.clock += dt; },
    /** A PASS press by phone `id`. True exactly once per goal: the scorer's second press within the window.
     * @param {string} id */
    tap(id) {
      if (!s.armed || id !== s.by) return false;
      const fire = s.clock - s.last <= DOUBLE_TAP;
      if (fire) s.armed = false;
      s.last = s.clock;
      return fire;
    },
  };
  return s;
}
