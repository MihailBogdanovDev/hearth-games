// @ts-check
// How often and how sharp the alley is drawn (docs/40 §6 "Budgets"): less sharp on a computer that cannot keep up, 30 a second when nothing happens. Pure.
// A display may offer only 24 or 30 frames a second (a TV, a battery saver) and that is no fault of the computer. So before anything is taken away, nothing is
// drawn for a few frames: if they come no faster then, it is the display.

const FAST = 40, SLOW_S = 3;       // under so many pictures a second for so long is slow ...
const MISSED = 0.75;               // ... if it is also under so much of what the display offers
const HOPELESS = 20, GIVE_UP_S = 10; // under this, and less sharp did not help: the plain lobby
const STEP = 0.25, LEAST = 0.5, GAIN = 1.1; // a step that does not make it a tenth faster is taken back
const APART_S = 10;                // between two changes, so nobody sees it pump
const TRY_S = 30, TRY_MOST_S = 960; // well for so long: a step sharper again; twice as long after each try that failed
const LOOK = 6, BLIND = 2;         // frames of a look at the display; the first ones still wait for the last picture
const CALM_S = 60, CALM = 30;

export function createPace() {
  let ratio = 1, over = false;
  let beat = 1 / 60;               // seconds between two frames the display offers, as far as we know
  /** @type {number[]} */ let second = []; // the waits of this second
  let time = 0, slow = 0, well = 0, hopeless = 0;
  let since = APART_S, wait = TRY_S, tried = false, trying = false; // since the last change; until a sharper try; less sharp did not help; a try is on
  /** @type {Map<number, number>} */ const speed = new Map(); // pictures a second at each sharpness, when it was slow
  /** @type {number[] | null} */ let look = null;
  let still = 0, undrawn = 0, rate = 60, todo = "";

  const bar = (/** @type {number} */ fps) => Math.min(fps, MISSED / beat);
  function change(/** @type {number} */ to) { ratio = to; since = slow = well = hopeless = 0; }

  /** Slow, and the display is not to blame. @param {number} fps */
  function lower(fps) {
    speed.set(ratio, fps);
    if (trying) { trying = false; wait = Math.min(TRY_MOST_S, wait * 2); }
    if (ratio > LEAST) return change(fps < HOPELESS ? LEAST : ratio - STEP);
    tried = true;
    if (fps < bar(HOPELESS)) return; // about to give up
    const most = Math.max(...speed.values()), best = Math.max(...[...speed].filter(([, v]) => v * GAIN >= most).map(([r]) => r));
    if (best !== ratio) change(best);
  }

  /** What a whole second was like. @returns {"" | "lower" | "giveUp"} what to do, if the display is not to blame */
  function judge() {
    const sorted = second.slice().sort((a, b) => a - b), n = sorted.length;
    beat = Math.min(beat, sorted[Math.floor(n / 4)]); // it is at least as fast as frames come
    if (n > 7) { time -= sorted[n - 1]; sorted.pop(); } // one long wait is a hiccup
    const fps = rate = sorted.length / time;
    slow = fps < bar(FAST) ? slow + 1 : 0; well = slow ? 0 : well + 1;
    hopeless = fps < bar(HOPELESS) && (ratio === LEAST || tried) ? hopeless + 1 : 0;
    if (well >= APART_S) { trying = false; tried = false; }
    if (well >= wait && ratio < 1 && since >= APART_S) { trying = true; speed.clear(); change(Math.min(1, ratio + STEP)); }
    if (hopeless >= GIVE_UP_S && !over) return "giveUp";
    return slow >= SLOW_S && since >= APART_S && !tried ? "lower" : "";
  }
  return {
    /** Once for each frame the browser offers. @param {number} dt seconds since the last one @param {boolean} changed is something going on?
     * @returns {{ skip: boolean, ratio: number, giveUp: boolean }} skip: do not draw this one; giveUp: true once */
    frame(dt, changed) {
      if (!(dt > 0)) return { skip: false, ratio, giveUp: false };
      let giveUp = false;
      still = changed ? 0 : still + dt;
      undrawn += dt;
      if (look) {
        look.push(dt);
        if (look.length < LOOK) return { skip: true, ratio, giveUp };
        const seen = look.slice(BLIND).sort((a, b) => a - b); // the middle wait: one frame that came early says nothing
        beat = (seen[1] + seen[2]) / 2; look = null;
        if (rate >= bar(todo === "giveUp" ? HOPELESS : FAST)) slow = hopeless = 0; // the display it is
        else if (todo === "lower") lower(rate);
        else over = giveUp = true;
        second = []; time = 0;
      } else {
        second.push(dt); time += dt; since += dt;
        if (time >= 1) {
          todo = judge();
          second = []; time = 0;
          if (todo) { look = []; return { skip: true, ratio, giveUp }; }
        }
      }
      const skip = still > CALM_S && undrawn + beat <= 1.03 / CALM; // the next one is soon enough
      if (!skip) undrawn = 0;
      return { skip, ratio, giveUp };
    },
  };
}
