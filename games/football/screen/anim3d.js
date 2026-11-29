// @ts-check
// Neon 3D (docs/26 §2): which Night Crew clip a body plays. Pure, no three.js, no DOM — the actors (actors3d.js)
// ask this module "given how fast it moves and what just happened, which clip, how fast, from where?" and crossfade.
// The sim only sends positions + events, so everything here is derived: speed from position changes, one-shots from
// events (or, in a replay with no events, inferred from the buffered states), falls as a small sequence.

/** Clip names inside assets/crew3d/anims.glb (UAL natives + Mixamo `MX_` clips retargeted onto the UAL rig). */
export const CLIPS = {
  idle: "Idle_Loop", walk: "Walk_Loop", dribble: "MX_Dribble", trot: "MX_Jog_Fwd", jog: "Jog_Fwd_Loop", sprint: "Sprint_Loop",
  kick: "MX_Kick_Shoot", pass: "MX_Pass_Short", loft: "MX_Kick_Short", header: "MX_Header", tackle: "Slide_Start", slideUp: "Slide_Exit",
  tackled: "MX_Tackled_Back", trip: "MX_Trip", stagger: "MX_Shoved_Walk", staggerHard: "MX_Hit_Legs", flinch: "MX_Shoved_Stand", fallen: "MX_Fallen_Idle", standUp: "MX_Stand_Up", trick: "MX_Spin_Move", receive: "MX_Receive",
  keeperIdle: "MX_Keeper_Idle", keeperStep: "MX_Keeper_Step_A", diveA: "MX_Keeper_Dive_A", diveB: "MX_Keeper_Dive_B", catch: "MX_Keeper_Catch", throw: "MX_Keeper_Throw",
  victory: "MX_Victory", cheer: "MX_Cheer", defeated: "MX_Defeated",
  turn180R: "MX_Turn_180_Run", turn180L: "MX_Turn_180_Run_L", turnFastL: "MX_Turn_180_Fast", turnFastR: "MX_Turn_180_Fast_R",
  turnR: "MX_Turn_R_Run", turnL: "MX_Turn_L_Run", turnSprintR: "MX_Turn_Sprint", turnSprintL: "MX_Turn_Sprint_L",
};
/** Sentinel clip name: the personal celebration. Never a real clip; the actor resolves it to `CEL_<char>` (celebrate.glb), else `CLIPS.victory` (docs/32 §8). */
export const CEL = "CEL";
/** Every clip the build script keeps (tools/build-crew3d.js) — and the only ones the renderer may ask for. */
export const CLIPS_NEEDED = [...new Set(Object.values(CLIPS))];
/** Clips that loop; the rest play once and hold their last pose. */
const LOOPING = new Set([CLIPS.idle, CLIPS.walk, CLIPS.dribble, CLIPS.trot, CLIPS.jog, CLIPS.sprint, CLIPS.fallen, CLIPS.keeperIdle, CLIPS.keeperStep, CLIPS.victory, CLIPS.cheer, CLIPS.defeated, CEL]);
/** @param {string} clip */
export const isLoop = (clip) => LOOPING.has(clip);

// ---------- locomotion ----------

/** Speeds in metres per second: the body counts as moving above `idleOn` and as still again below `idleOff`; `stepV` is the keeper's side-step. */
export const GAIT = { idleOn: 1.2, idleOff: 0.6, stepV: 2.4 };
/** Playback rate range: the clip plays at ground speed over its natural speed, kept in here (docs/27 §4.2); outside it the band switches instead. */
export const RATE = { lo: 0.7, hi: 1.3 };
/** How fast each loop's planted foot slides backward at rate 1, m/s, measured on assets/crew3d/anims.glb by tools/measure-gait.js
 * (test/gait.test.js keeps these within 10 % of the tool). The old guesses were 3.4 for the jog and 6.8 for the sprint: the feet skated. */
export const NATURAL = { [CLIPS.walk]: 1.04, [CLIPS.dribble]: 2.28, [CLIPS.trot]: 2.53, [CLIPS.jog]: 5.82, [CLIPS.sprint]: 8.88 };
/** Toe touch-down phases (0..1 of the cycle) per loop and foot, from the same tool. Dribble touches and phase-matched switches hang on them.
 * @type {Record<string, { L: number[], R: number[] }>} */
export const CONTACTS = {
  [CLIPS.walk]: { L: [0.05], R: [0.55] },
  [CLIPS.dribble]: { L: [0.171, 0.648, 0.79], R: [0.386, 0.895] },
  [CLIPS.trot]: { L: [0.29], R: [0.79] },
  [CLIPS.jog]: { L: [0.036], R: [0.536] },
  [CLIPS.sprint]: { L: [0.05], R: [0.6] },
};
/** The clip to play at each ground speed, slowest first. A body steps up to a band at `up` and back down below `down`
 * (hysteresis, so one sitting on an edge doesn't flicker). With the ball: MX_Dribble below 3 m/s (docs/27 §4.2); the jog
 * carries on up to 6 m/s, because the sprint clip at 5.5 m/s would run its feet 13 % faster than the ground. */
export const LADDERS = {
  free: [{ clip: CLIPS.walk, up: 0, down: 0 }, { clip: CLIPS.trot, up: 1.7, down: 1.5 }, { clip: CLIPS.jog, up: 3.9, down: 3.5 }, { clip: CLIPS.sprint, up: 6.4, down: 5.9 }],
  carry: [{ clip: CLIPS.walk, up: 0, down: 0 }, { clip: CLIPS.dribble, up: 1.6, down: 1.4 }, { clip: CLIPS.jog, up: 3.4, down: 3.0 }, { clip: CLIPS.sprint, up: 6.0, down: 5.5 }],
};

/** Playback rate so the feet match the ground: ground speed over the clip's natural speed, kept in RATE.
 * @param {string} clip @param {number} mps */
export function gaitRate(clip, mps) {
  const v = Number.isFinite(mps) ? Math.max(0, mps) : 0;
  if (clip === CLIPS.keeperStep) return Math.max(0.6, Math.min(1.5, v / GAIT.stepV));
  const nat = NATURAL[clip];
  return nat ? Math.max(RATE.lo, Math.min(RATE.hi, v / nat)) : 1;
}

/** Where to start `to` so its feet are where `from`'s are: the same foot, the same fraction of the way between two touch-downs.
 * A clip with no contacts starts from the top. @param {string} from @param {number} u phase of `from` @param {string} to @returns {number} phase of `to`, [0, 1) */
export function matchPhase(from, u, to) {
  const events = (/** @type {string} */ clip) => { const c = CONTACTS[clip]; return c ? [...c.L.map((p) => ({ p, f: "L" })), ...c.R.map((p) => ({ p, f: "R" }))].sort((a, b) => a.p - b.p) : []; };
  const a = events(from), b = events(to);
  if (!a.length || !b.length) return 0;
  const frac = (/** @type {number} */ x) => ((x % 1) + 1) % 1;
  const uu = frac(u);
  let i = a.length - 1; for (let k = 0; k < a.length; k++) if (a[k].p <= uu) i = k;
  const e0 = a[i], e1 = a[(i + 1) % a.length], span = frac(e1.p - e0.p) || 1, w = frac(uu - e0.p) / span;
  // the same-foot touch-down nearest in phase, then the same share of the step after it
  const same = b.map((e, k) => ({ e, k })).filter((x) => x.e.f === e0.f);
  const pick = (same.length ? same : b.map((e, k) => ({ e, k }))).reduce((m, x) => (Math.abs(frac(x.e.p - e0.p + 0.5) - 0.5) < Math.abs(frac(m.e.p - e0.p + 0.5) - 0.5) ? x : m));
  const n0 = pick.e, n1 = b[(pick.k + 1) % b.length], nspan = frac(n1.p - n0.p) || 1;
  return frac(n0.p + w * nspan);
}

/** How far a body leans: forward with acceleration (0.04 rad per m/s², ±0.12), into a turn with yaw rate (0.03 rad per rad/s, ±0.15).
 * `roll` is about the model's forward axis, so a left turn (yaw rate > 0) is negative. @param {number} accel m/s² @param {number} yawRate rad/s */
export function leanOf(accel, yawRate) {
  const c = (/** @type {number} */ x, /** @type {number} */ m) => (Number.isFinite(x) ? Math.max(-m, Math.min(m, x)) : 0);
  return { pitch: c(0.04 * accel, 0.12) + 0, roll: -c(0.03 * yawRate, 0.15) + 0 };
}

// ---------- one-shots ----------

/** The sim's committed windows (tackle.js: LUNGE_LEN, STUMBLE, RECOVERY) and the speed (m/s) above which a dispossessed carrier is hit hard. */
export const LUNGE = 0.4, STUMBLE_LEN = 0.8, RECOVER_LEN = 0.35, STAGGER_HARD = 5;
/** The slide is two Quaternius UAL2 clips (native to the rig; measured on the shipped anims.glb): `Slide_Start` (0.88 s) drops from the run to a foot-first slide on
 * the floor (hips 0.83 -> 0.09 m in 0.4 s, then the same pose held: leaning back on the hands, feet 0.85 m ahead of the hips), `Slide_Exit` (0.54 s) rolls up
 * to standing. Their hips travel < 0.2 m (the sim moves the body; makeInPlace pins the rest). `drop` = where in Slide_Start the body is on the floor,
 * `up` = the length of Slide_Exit. (MX_Tackle_Slide, the Mixamo "soccer tackle (3)", is not a slide: it is an aerial dive that flips head over heels.) */
export const SLIDE = { drop: 0.4, up: 0.54 };
/** @typedef {{ clip: string, start: number, speed: number, dur: number, fade?: number }} Step  `dur` is wall seconds */
/** After a fall: lie a moment, then stand up. Reserved: nothing floors a body in the sim today (docs/27 §5.2). @type {Step[]} */
const GET_UP = [{ clip: CLIPS.fallen, start: 0, speed: 1, dur: 0.4 }, { clip: CLIPS.standUp, start: 0, speed: 1.8, dur: 0.95 }];
/** The rest of a slide that has run `from` s of Slide_Start (none = from the top), fitted to `total` s: the drop to the floor (1.4x, 3x in a short window), a beat lying
 * there if there is time, then Slide_Exit's roll up, ending on its last pose. @param {number | undefined} from @param {number} total @returns {Step[]} */
function slideDown(from, total) {
  const c = Math.max(0, Math.min(from ?? 0, SLIDE.drop)), rate = total > 0.5 ? 1.4 : 3;
  const d = (SLIDE.drop - c) / rate, lie = Math.max(0, total - d - Math.min(0.5, total * 0.6)), upDur = total - d - lie;
  const speed = Math.max(0.8, Math.min(3, (SLIDE.up * 0.95) / upDur));
  /** @type {Step[]} */ const out = [];
  if (d > 1e-6) out.push({ clip: CLIPS.tackle, start: c, speed: rate, dur: d, fade: 0.06 });
  if (lie > 1e-6) out.push({ clip: CLIPS.tackle, start: SLIDE.drop, speed: 0.1, dur: lie });
  out.push({ clip: CLIPS.slideUp, start: Math.max(0, SLIDE.up - speed * upDur), speed, dur: upDur, fade: out.length ? 0.04 : 0.06 });
  return out;
}

/** @typedef {"kick" | "pass" | "loft" | "header" | "tackle" | "trick" | "receive" | "tackled" | "trip" | "stagger" | "flinch" | "whiff" | "recover" | "dive" | "catch" | "throw" | "turn" | "blast" | "celebrate"} Kind */
/** One-shots by kind: priority (a lower one never interrupts a higher one) and the clip steps, trimmed so the
 * contact frame lands when the event arrives. `lock` is the sim's real committed window for that moment (docs/27 §5.1);
 * `cut` shots end early (0.12 s fade) when the body carries the ball, and a `react`ion also when it runs on after `lock`
 * or does something of its own. `side` is for dives (-1 left, +1 right). `from` is where in Slide_Start the slide in progress had got to (when a duel or a stumble
 * follows it, the reaction carries on from that pose instead of popping). `hold` shots are not cut by the body carrying the ball (a slide that won it still gets up).
 * @type {Record<Kind, { prio: number, lock: number, cut?: boolean, react?: boolean, hold?: boolean, steps: (side: number, mps: number, from?: number) => Step[] }>} */
export const SHOTS = {
  receive: { prio: 1, lock: 0, steps: () => [{ clip: CLIPS.receive, start: 0.6, speed: 1.6, dur: 0.55 }] },
  pass: { prio: 2, lock: 0, steps: () => [{ clip: CLIPS.pass, start: 0.5, speed: 1.3, dur: 0.7 }] },
  loft: { prio: 2, lock: 0, steps: () => [{ clip: CLIPS.loft, start: 0, speed: 1.1, dur: 0.5 }] },
  kick: { prio: 2, lock: 0, steps: () => [{ clip: CLIPS.kick, start: 0.75, speed: 1.2, dur: 0.65 }] },
  header: { prio: 2, lock: 0, steps: () => [{ clip: CLIPS.header, start: 0.9, speed: 1.2, dur: 0.8 }] },
  trick: { prio: 2, lock: 0, steps: () => [{ clip: CLIPS.trick, start: 0, speed: 1.5, dur: 0.8 }] },
  // the slide is 0.4 s in the sim (tackle.js LUNGE_LEN): Slide_Start drops the body to the floor in exactly that long (1x), then the floor pose is held
  // until the duel's result (or the stumble) says what next
  tackle: { prio: 3, lock: LUNGE, cut: true, steps: () => [{ clip: CLIPS.tackle, start: 0, speed: SLIDE.drop / LUNGE, dur: LUNGE, fade: 0.06 }, { clip: CLIPS.tackle, start: SLIDE.drop, speed: 0.1, dur: 0.3 }] },
  // a missed slider is on the floor for STUMBLE 0.8 s: what is left of the drop, a beat lying there, then Slide_Exit's roll up, fitted to the sim's window
  whiff: { prio: 3, lock: STUMBLE_LEN, cut: true, react: true, steps: (_side, _mps, from) => slideDown(from, STUMBLE_LEN) },
  // a won / poked slide gets up in RECOVERY 0.35 s: the rest of the drop at pace, then Slide_Exit from its second half
  recover: { prio: 3, lock: RECOVER_LEN, cut: true, react: true, hold: true, steps: (_side, _mps, from) => slideDown(from, RECOVER_LEN) },
  throw: { prio: 3, lock: 0, steps: () => [{ clip: CLIPS.throw, start: 0.4, speed: 1.6, dur: 1.4 }] },
  catch: { prio: 3, lock: 0, steps: () => [{ clip: CLIPS.catch, start: 0, speed: 1.3, dur: 0.8, fade: 0.06 }] },
  dive: { prio: 4, lock: 0, steps: (side) => [{ clip: side < 0 ? CLIPS.diveA : CLIPS.diveB, start: 0.3, speed: 1.5, dur: 1.5, fade: 0.06 }] },
  // the loser of the ball is shoved and staggers upright (never floored): MX_Shoved_Walk, or MX_Hit_Legs when he was at pace
  stagger: { prio: 4, lock: 0.45, cut: true, react: true, steps: (_side, mps) => [mps > STAGGER_HARD ? { clip: CLIPS.staggerHard, start: 0.1, speed: 1.1, dur: 0.45, fade: 0.06 } : { clip: CLIPS.stagger, start: 0.45, speed: 1.3, dur: 0.5, fade: 0.06 }] },
  flinch: { prio: 4, lock: 0.3, cut: true, react: true, steps: () => [{ clip: CLIPS.flinch, start: 0.3, speed: 1.6, dur: 0.32, fade: 0.06 }] },
  // reserved for a future sim state that floors a body; not cued today
  tackled: { prio: 5, lock: 0.75, cut: true, react: true, steps: () => [{ clip: CLIPS.tackled, start: 0, speed: 2.2, dur: 0.75, fade: 0.06 }, ...GET_UP] },
  trip: { prio: 5, lock: 0.8, cut: true, react: true, steps: () => [{ clip: CLIPS.trip, start: 0, speed: 1.7, dur: 0.8, fade: 0.06 }, ...GET_UP] },
  // Street Events: a meteor floors a body for the sim's KO_LEN (events.js, 1 s): the tackled fall fast, a beat on the ground, the get-up quick
  blast: { prio: 5, lock: 1, cut: true, react: true, steps: () => [{ clip: CLIPS.tackled, start: 0, speed: 3, dur: 0.4, fade: 0.06 }, { clip: CLIPS.fallen, start: 0, speed: 1, dur: 0.15 }, { clip: CLIPS.standUp, start: 0, speed: 3.4, dur: 0.5 }] },
  // the SIUU: the body's own celebration for 2.4 s, then back to what it was doing
  celebrate: { prio: 2, lock: 0, steps: () => [{ clip: CEL, start: 0, speed: 1, dur: 2.4, fade: 0.15 }] },
  turn: { prio: 1, lock: 0, steps: () => [] }, // built by startTurn: the clip depends on the angle and the pace
};

/** Seconds a SIUU tapped on the run waits for the body to stop before it is dropped. */
const PEND_CEL = 4;
/** Own-action shots: the sim accepted one, so the body is on its feet and any reaction is over. */
const ACTIONS = new Set(["kick", "pass", "loft", "header", "trick"]);
/** Fade of a cut (docs/27 §5.1), the seconds a fresh reaction ignores `carrying` (the event can beat the state by a tick),
 * the speed (m/s) above which a body counts as running again, the speed under which it counts as held still, and the
 * grace after the lock before the cap. */
export const CUT = { fade: 0.12, guard: 0.1, run: 2.5, still: 0.6, grace: 0.25 };

/** How far a keeper's dive carries it sideways, metres, reached after DIVE_RISE seconds. */
export const DIVE_REACH = 1.1, DIVE_RISE = 0.35;

// ---------- the per-body machine ----------

/** @typedef {{ shot: null | { kind: Kind, prio: number, steps: Step[], t: number, side: number, turn?: Turn }, seq: number, moving: boolean, step: number, lad: string, last: string, cutFade: number, exit: "L" | "R" | null, pendCel?: number }} Machine */
/** @returns {Machine} */
export function createMachine() { return { shot: null, seq: 0, moving: false, step: 0, lad: "", last: "", cutFade: 0, exit: null }; }

/** Start a one-shot unless a higher-priority one is playing (an own action ends any reaction regardless). Returns whether it started.
 * `"carry"` is not a clip: the body just won the ball, so a slide or reaction in progress is cut (a won slide has its own `recover`, which carrying does not cut).
 * `mps` is how fast the body runs now (a harder shove at pace).
 * @param {Machine} m @param {Kind | "carry"} kind @param {number} [side] @param {number} [mps] */
export function trigger(m, kind, side = 0, mps = 0) {
  if (kind === "carry") {
    if (m.shot && SHOTS[m.shot.kind].cut && !SHOTS[m.shot.kind].hold) { m.shot = null; m.cutFade = CUT.fade; }
    return true;
  }
  const def = SHOTS[kind];
  if (!def) return false;
  if (kind === "celebrate" && Number.isFinite(mps) && mps >= GAIT.idleOff) { m.pendCel = PEND_CEL; return false; } // a SIUU on the run: the in-place clip would glide, so wait until the body is still
  if (m.shot && m.shot.prio > def.prio && !(ACTIONS.has(kind) && SHOTS[m.shot.kind].react)) return false;
  if (m.shot && m.shot.kind === kind && m.shot.t < 0.2 && (kind === "whiff" || kind === "tackle")) return false; // the event and the state both say it
  const from = m.shot && m.shot.kind === "tackle" ? slideAt(m.shot) : undefined;
  m.seq++; m.exit = null;
  m.shot = { kind, prio: def.prio, steps: def.steps(side < 0 ? -1 : 1, Number.isFinite(mps) ? mps : 0, from), t: 0, side: side < 0 ? -1 : 1 };
  return true;
}

/** Where in Slide_Start a running tackle shot is now (clip seconds). @param {{ steps: Step[], t: number }} shot */
function slideAt(shot) {
  let at = 0;
  for (const st of shot.steps) { if (shot.t < at + st.dur) return st.start + (shot.t - at) * st.speed; at += st.dur; }
  const l = shot.steps[shot.steps.length - 1]; return l.start + l.dur * l.speed;
}

// ---------- sharp turns ----------

/** @typedef {{ dir: 1 | -1, win: [number, number], frac: number, exit: "L" | "R" }} Turn  `dir` +1 = a left turn (counter-clockwise from above, three's +yaw), `win` the stretch of
 * the clip (0..1) in which it actually turns, `frac` the progress through it (0..1) while it plays, `exit` the foot planted when the clip ends. */
/** The turn clips: where to start, how fast to play (so a turn takes ~0.5 s), the stretch of the clip that does the turning (measured
 * from the retarget's hip-yaw curve), and the foot planted at the end (tools/measure-gait.js turn-exit, pinned by test/gait.test.js).
 * Hip yaw is stripped from these clips (art workspace `unyaw`): the actor turns the whole body by the sim's heading change over `win`.
 * @type {Record<string, { dir: 1 | -1, dur: number, start: number, end: number, speed: number, win: [number, number], exit: "L" | "R" }>} */
export const TURNS = {
  [CLIPS.turn180R]: { dir: -1, dur: 0.708, start: 0, end: 0.708, speed: 1.45, win: [0.04, 0.96], exit: "R" },
  [CLIPS.turn180L]: { dir: 1, dur: 0.708, start: 0, end: 0.708, speed: 1.45, win: [0.04, 0.96], exit: "L" },
  [CLIPS.turnFastL]: { dir: 1, dur: 1.5, start: 0.25, end: 0.95, speed: 1.5, win: [0.12, 0.72], exit: "R" },
  [CLIPS.turnFastR]: { dir: -1, dur: 1.5, start: 0.25, end: 0.95, speed: 1.5, win: [0.12, 0.72], exit: "L" },
  [CLIPS.turnR]: { dir: -1, dur: 0.792, start: 0.05, end: 0.792, speed: 1.4, win: [0.3, 0.95], exit: "R" },
  [CLIPS.turnL]: { dir: 1, dur: 0.792, start: 0.05, end: 0.792, speed: 1.4, win: [0.3, 0.95], exit: "L" },
  [CLIPS.turnSprintR]: { dir: -1, dur: 1.042, start: 0.05, end: 1.0, speed: 1.6, win: [0.15, 0.95], exit: "R" },
  [CLIPS.turnSprintL]: { dir: 1, dur: 1.042, start: 0.05, end: 1.0, speed: 1.6, win: [0.15, 0.95], exit: "L" },
};
/** A change of heading at least this sharp inside `TURN.window` s, on a body running at least this fast (m/s), plays a turn clip: a reversal
 * (`reverse`, ~120°) the 180, anything from `cut` up the lighter one; `fast` m/s picks the sprint variants. */
export const TURN = { window: 0.5, reverse: 115 * Math.PI / 180, cut: 70 * Math.PI / 180, minMps: 3.5, fast: 5.6, again: 0.35 };

/** Which turn clip a heading change plays. `delta` is the signed change in radians (+ = left).
 * @param {number} delta @param {number} mps @returns {string | null} */
export function pickTurn(delta, mps) {
  const a = Math.abs(delta), left = delta > 0;
  if (!(mps >= TURN.minMps) || !(a >= TURN.cut)) return null;
  if (a >= TURN.reverse) return mps >= TURN.fast ? (left ? CLIPS.turnFastL : CLIPS.turnFastR) : (left ? CLIPS.turn180L : CLIPS.turn180R);
  return mps >= TURN.fast ? (left ? CLIPS.turnSprintL : CLIPS.turnSprintR) : (left ? CLIPS.turnL : CLIPS.turnR);
}

/** Start a turn clip (interruptible like any prio-1 shot). Returns whether it started.
 * @param {Machine} m @param {string} clip one of TURNS */
export function startTurn(m, clip) {
  const t = TURNS[clip];
  if (!t || (m.shot && m.shot.prio > SHOTS.turn.prio)) return false;
  m.seq++;
  m.shot = { kind: "turn", prio: SHOTS.turn.prio, steps: [{ clip, start: t.start, speed: t.speed, dur: (t.end - t.start) / t.speed, fade: 0.1 }], t: 0, side: t.dir, turn: { dir: t.dir, win: t.win, frac: 0, exit: t.exit } };
  return true;
}

/** @typedef {"win" | "cheer" | "lose" | null} Mood */
/** @typedef {{ key: string, clip: string, loop: boolean, speed: number, start: number, fade: number, slide: number, from?: string, turn?: number, phase?: number }} Pose
 * `key` changes when a new clip (or a new run of the same clip) should start; `slide` is a dive's sideways offset in metres;
 * `from` (only on the frame a loop hands over to another loop) is the clip it came from, so the actor can phase-match the feet.
 * `turn` (during a turn clip) is the body's share of the turn done, 0..1 (the actor spreads the heading change over it); `phase` (the first frame of a loop after a turn) is where in the loop to start. */

/** Advance a body's machine by `dt` seconds and say what it should play. The sim is the truth: a body it has carrying the ball,
 * or running after its lock, is not on the floor (docs/27 §5.1).
 * @param {Machine} m @param {{ mps: number, carrying?: boolean, keeper?: boolean, mood?: Mood }} inp @param {number} dt @returns {Pose} */
export function stepMachine(m, inp, dt) {
  if (m.pendCel) { // a SIUU waiting for the scorer to stop
    m.pendCel -= Math.max(0, dt || 0);
    if (!(m.pendCel > 0)) m.pendCel = 0;
    else if (!m.shot && Number.isFinite(inp.mps) && inp.mps < GAIT.idleOff) { m.pendCel = 0; trigger(m, "celebrate"); }
  }
  const s = m.shot;
  if (s) {
    s.t += Math.max(0, dt || 0);
    const def = SHOTS[s.kind], v0 = Number.isFinite(inp.mps) ? inp.mps : 0;
    if (s.kind === "turn" && s.t > 0.2 && v0 < GAIT.idleOff) { m.exit = null; m.shot = null; m.cutFade = CUT.fade; }
    else if (def.cut && (
      (inp.carrying && !def.hold && (!def.react || s.t > CUT.guard)) ||
      (def.react && s.t > def.lock && v0 > CUT.run) ||
      (s.t > def.lock + CUT.grace && v0 >= CUT.still)
    )) { m.shot = null; m.cutFade = CUT.fade; }
  }
  if (m.shot) {
    const s = m.shot;
    let at = 0;
    for (let i = 0; i < s.steps.length; i++) {
      const st = s.steps[i];
      if (s.t < at + st.dur) {
        const slide = s.kind === "dive" ? s.side * DIVE_REACH * smooth(s.t / DIVE_RISE) : 0;
        m.last = "";
        /** @type {Pose} */ const pose = { key: `${m.seq}:${i}`, clip: st.clip, loop: isLoop(st.clip), speed: st.speed, start: st.start, fade: st.fade ?? 0.08, slide };
        if (s.turn) {
          const T = TURNS[st.clip], u = ((st.start + (s.t - at) * st.speed) / T.dur - s.turn.win[0]) / (s.turn.win[1] - s.turn.win[0]);
          s.turn.frac = smooth(u); pose.turn = s.turn.frac;
        }
        return pose;
      }
      at += st.dur;
    }
    if (m.shot.turn) m.exit = m.shot.turn.exit;
    m.shot = null;
  }
  const v = Number.isFinite(inp.mps) ? Math.max(0, inp.mps) : 0;
  m.moving = m.moving ? v > GAIT.idleOff : v > GAIT.idleOn;
  let clip = inp.keeper ? CLIPS.keeperIdle : CLIPS.idle, start = 0;
  if (m.moving) {
    if (inp.keeper) clip = CLIPS.keeperStep;
    else {
      const key = inp.carrying ? "carry" : "free", lad = LADDERS[key];
      let i = m.lad === key ? m.step : -1;
      if (i < 0) { i = 0; while (i + 1 < lad.length && v >= lad[i + 1].up) i++; } // the ladder changed (the ball came or went): settle by speed alone
      while (i + 1 < lad.length && v >= lad[i + 1].up) i++;
      while (i > 0 && v < lad[i].down) i--;
      m.lad = key; m.step = i; clip = lad[i].clip;
    }
  } else if (inp.mood === "win") clip = CEL;
  else if (inp.mood === "cheer") clip = CLIPS.cheer;
  else if (inp.mood === "lose") { clip = CLIPS.defeated; start = 0.4; }
  if (!m.moving) m.lad = "";
  const fade = m.cutFade || 0.2; m.cutFade = 0;
  let phase; // the first frame of a loop after a turn: the planted foot of the clip's last frame is the planted foot of the loop
  if (m.exit && m.moving && CONTACTS[clip]) { phase = (CONTACTS[clip][m.exit][0] + 0.04) % 1; }
  m.exit = null;
  const from = m.last && m.last !== clip && CONTACTS[m.last] && CONTACTS[clip] ? m.last : undefined;
  m.last = clip;
  /** @type {Pose} */ const pose = { key: `L:${clip}`, clip, loop: isLoop(clip), speed: gaitRate(clip, v), start, fade, slide: 0 };
  if (from) pose.from = from;
  if (phase !== undefined) pose.phase = phase;
  return pose;
}

/** @param {number} t */
const smooth = (t) => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };

// ---------- motion + facing ----------

const TELEPORT = 120, SMOOTH = 0.1, FACE_SPEED = 90;
/** @typedef {{ x: number, y: number, speed: number, vx: number, vy: number, init: boolean }} Motion  sim units per second */
/** @returns {Motion} */
export function createMotion() { return { x: 0, y: 0, speed: 0, vx: 0, vy: 0, init: false }; }

/** Smoothed velocity from position changes (the state has none). A jump bigger than a stride is a reset, not a sprint.
 * @param {Motion} mo @param {number} x @param {number} y @param {number} dt */
export function stepMotion(mo, x, y, dt) {
  if (!mo.init) { Object.assign(mo, { x, y, init: true, speed: 0, vx: 0, vy: 0 }); return mo; }
  const dx = x - mo.x, dy = y - mo.y, jump = Math.hypot(dx, dy) >= TELEPORT;
  if (dt > 0) {
    const k = 1 - Math.exp(-dt / SMOOTH), vx = jump ? 0 : dx / dt, vy = jump ? 0 : dy / dt;
    mo.vx += (vx - mo.vx) * k; mo.vy += (vy - mo.vy) * k;
    mo.speed = Math.hypot(mo.vx, mo.vy);
  }
  mo.x = x; mo.y = y;
  return mo;
}

/** Which way a body faces (sim units): along its motion when it runs, else its aim, else toward the ball.
 * @param {{ vx: number, vy: number, speed: number }} mo @param {{ fx?: number, fy?: number }} aim @param {{ dx: number, dy: number }} toBall @returns {{ dx: number, dy: number }} */
export function heading(mo, aim, toBall) {
  if (mo.speed > FACE_SPEED) return { dx: mo.vx, dy: mo.vy };
  if (Math.hypot(aim.fx || 0, aim.fy || 0) > 1e-3) return { dx: aim.fx || 0, dy: aim.fy || 0 };
  return { dx: toBall.dx, dy: toBall.dy };
}

/** Model yaw round three's y for a direction on the ground (glTF models face +z; sim y is scene z).
 * @param {number} dx @param {number} dy */
export const faceYaw = (dx, dy) => Math.atan2(dx, dy);

/** Turn `cur` toward `target` the short way at a rate (1/s). @param {number} cur @param {number} target @param {number} dt @param {number} [rate] */
export function turnToward(cur, target, dt, rate = 9) {
  let d = target - cur;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return cur + d * Math.min(1, Math.max(0, dt) * rate);
}

// ---------- events and states → one-shots ----------

/** @typedef {{ body: string, kind: Kind | "carry", side?: number }} Cue  `carry`: the body won the ball, cut any lunge */

/** Id of the body for an event actor id (a phone id maps to its body; keepers are `keeper:<team>`).
 * @param {any} st @param {unknown} id */
function bodyOf(st, id) {
  if (id == null) return null;
  const p = (st.players || []).find((/** @type {any} */ q) => q.id === id || q.body === id);
  return p ? p.body || p.id : null;
}

/** What a server event makes a body do, as cues; unknown or partial events make none.
 * @param {any} e @param {any} st the latest state @returns {Cue[]} */
export function cuesFromEvent(e, st) {
  if (!e || typeof e !== "object" || !st) return [];
  const by = bodyOf(st, e.by), on = bodyOf(st, e.on);
  /** @type {Cue[]} */ const out = [];
  const add = (/** @type {string | null} */ body, /** @type {Kind | "carry"} */ kind, side = 0) => { if (body) out.push({ body, kind, side }); };
  switch (e.t) {
    case "kick": add(by, "kick"); break;
    case "pass": add(by, "pass"); break;
    case "loft": add(by, "loft"); break;
    case "header": add(by, "header"); break;
    case "trick": add(by, "trick"); break;
    case "duel": // docs/27 §5.2: the winner is a dribbler at once, the loser reacts upright, a whiffing slider stays down and gets up
      if (e.result === "won") { add(by, "recover"); add(on, "stagger"); }
      else if (e.result === "poked") { add(by, "recover"); add(on, "flinch"); }
      else if (e.result === "missed") add(by, "whiff");
      break;
    case "steal": add(bodyOf(st, st.ball && st.ball.owner), "flinch"); break; // a bump steal: the old owner (the state is the last before the event)
    case "save": {
      const k = (st.keepers || []).find((/** @type {any} */ q) => q.team === e.team);
      if (!k) break;
      if (e.caught) add(`keeper:${k.team}`, "catch");
      else add(`keeper:${k.team}`, "dive", diveSideOf(k, st.ball && Number.isFinite(e.y) ? { y: e.y } : st.ball));
      break;
    }
    case "throw": add(`keeper:${e.team}`, "throw"); break;
    case "siuu": add(by, "celebrate"); break;
    default: break;
  }
  return out;
}

/** Which way a keeper dives in its own frame: -1 left, +1 right. The keeper faces +x (red, on the left) or -x (blue);
 * scene z is sim y, so facing +x puts the keeper's right at +y.
 * @param {{ team: string, y: number }} keeper @param {{ y: number } | null | undefined} ball */
export function diveSideOf(keeper, ball) {
  const toward = ball && Number.isFinite(ball.y) ? Math.sign(ball.y - keeper.y) || 1 : 1;
  return keeper.team === "red" ? toward : -toward;
}

/** How near (sim units) a lunge must end to the carrier to count as a duel in a replay (tackle.js: 2·PLAYER_R + 4, with slack). */
const DUEL_REACH = 56;

/** Cues from comparing two consecutive states, for what events can't tell a replay (no events are buffered):
 * a body starting a lunge, a ball that suddenly changes velocity next to a body (a kick), a keeper picking the ball
 * up or letting it go, a ball arriving at a new owner. Works on slim replay frames and live states alike.
 * With `opts.duels` (replays, where the duel events are not buffered) a tackler whose lunge ended inside contact range also
 * reads as a duel: owner flipped to him = won, ball loose = poked, owner unchanged = missed (a lunge that ran out far away is nothing).
 * @param {any} prev @param {any} cur @param {{ duels?: boolean }} [opts] @returns {Cue[]} */
export function cuesFromStates(prev, cur, opts = {}) {
  if (!prev || !cur || !prev.ball || !cur.ball) return [];
  /** @type {Cue[]} */ const out = [];
  const key = (/** @type {any} */ p) => p.body || p.id;
  const before = new Map((prev.players || []).map((/** @type {any} */ p) => [key(p), p]));
  for (const p of cur.players || []) {
    const q = before.get(key(p));
    if (p.tackling && q && !q.tackling) out.push({ body: key(p), kind: "tackle" });
    if (p.down && q && !q.down) out.push({ body: key(p), kind: "blast" }); // a meteor floored him (Street Events)
    if (p.stumbling && q && !q.stumbling) out.push({ body: key(p), kind: "whiff" }); // the sim's STUMBLE began (a lunge that found nothing sends no duel event)
  }
  if (opts.duels) {
    const byId = (/** @type {any} */ st, /** @type {unknown} */ id) => (st.players || []).find((/** @type {any} */ q) => id != null && (q.id === id || q.body === id));
    const was = byId(prev, prev.ball.owner);
    for (const p of prev.players || []) {
      const q = byId(cur, p.id);
      if (!p.tackling || !q || q.tackling || !was || was.side === p.side || (p.id !== was.id && Math.hypot(p.x - was.x, p.y - was.y) > DUEL_REACH)) continue;
      const nowOwner = cur.ball.owner;
      if (nowOwner != null && (nowOwner === p.id || nowOwner === p.body)) out.push({ body: key(p), kind: "recover" }, { body: key(was), kind: "stagger" });
      else if (nowOwner == null) out.push({ body: key(p), kind: "recover" }, { body: key(was), kind: "flinch" });
      else if (nowOwner === prev.ball.owner) out.push({ body: key(p), kind: "whiff" });
    }
  }
  const dv = Math.hypot((cur.ball.vx || 0) - (prev.ball.vx || 0), (cur.ball.vy || 0) - (prev.ball.vy || 0));
  const own = cur.ball.owner != null && cur.ball.owner !== prev.ball.owner;
  if (dv > 320 && !own) {
    let best = null, bd = 56;
    for (const p of prev.players || []) { const d = Math.hypot(p.x - prev.ball.x, p.y - prev.ball.y); if (d < bd) { bd = d; best = p; } }
    if (best) out.push({ body: key(best), kind: (cur.ball.z || 0) > 20 || Math.abs(cur.ball.vz || 0) > 200 ? "loft" : "kick" });
  }
  if (own && Math.hypot(prev.ball.vx || 0, prev.ball.vy || 0) > 220) {
    const id = String(cur.ball.owner);
    const p = (cur.players || []).find((/** @type {any} */ q) => q.id === id || q.body === id);
    if (p) out.push({ body: key(p), kind: "receive" });
    else if (id.startsWith("keeper:")) out.push({ body: id, kind: "catch" });
  }
  const kb = new Map((prev.keepers || []).map((/** @type {any} */ k) => [k.team, k]));
  for (const k of cur.keepers || []) {
    const q = kb.get(k.team);
    if (!q) continue;
    if (k.holding && !q.holding) out.push({ body: `keeper:${k.team}`, kind: "catch" });
    else if (!k.holding && q.holding) out.push({ body: `keeper:${k.team}`, kind: "throw" });
  }
  return out;
}

/** Celebrate / full-time mood of a body.
 * @param {any} st @param {{ keeper?: string, id?: string, side?: string }} who player `{ id, side }` or keeper `{ keeper: team }` @returns {Mood} */
export function moodFor(st, who) {
  const team = who.keeper || who.side;
  if (st.phase === "celebrate") {
    const goal = st.celebrate || st.lastGoal;
    const scoring = st.celebrate ? st.celebrate.team : st.lastGoal && st.lastGoal.team;
    const by = st.celebrate ? st.celebrate.by : st.lastGoal && st.lastGoal.scorer;
    if (!goal || !scoring) return null;
    if (who.id && who.id === by && who.side === scoring) return "win";
    return team === scoring ? "cheer" : "lose";
  }
  if (st.phase === "fulltime" && st.result && (st.result.winner === "red" || st.result.winner === "blue")) return team === st.result.winner ? "cheer" : "lose";
  return null;
}

/** Cues from the raw frames of a replay clip that fall in (t0, t1] — events are not buffered, so a replay infers them.
 * A backwards step (the second pass starting) finds nothing. @param {{ t: number, s: any }[]} frames @param {number} t0 @param {number} t1 @returns {Cue[]} */
export function cuesInClip(frames, t0, t1) {
  /** @type {Cue[]} */ const out = [];
  if (!(t1 > t0)) return out;
  for (let i = 1; i < frames.length; i++) if (frames[i].t > t0 && frames[i].t <= t1) out.push(...cuesFromStates(frames[i - 1].s, frames[i].s, { duels: true }));
  return out;
}
