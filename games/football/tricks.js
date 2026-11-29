// @ts-check
// Pure street tricks for Couch Cup (docs/24 §3, FIFA Street 2 style): which trick a stick picks, the panna rule, and
// the numbers behind each move. server.js owns the state and applies them. The stick is read against the
// carrier's HEADING (a lagged facing), so a flick sideways reads as "left/right" even though facing follows the stick.

/** @typedef {{ x: number, y: number }} V */
/** @typedef {{ dx: number, dy: number, vx?: number, vy?: number, fx?: number, fy?: number }} Rel a defender, relative to the carrier */
/** @typedef {"stepover" | "rainbow" | "dragback" | "panna" | "juggle"} Kind */

export const DUR = { stepover: 0.35, rainbow: 0.45, dragback: 0.3, panna: 0.4, juggle: 0.3 }; // each 0.3–0.45 s
export const COOLDOWN = 0.6;       // s from one trick to the next (a juggle chain is exempt, see CHAIN_WINDOW)
export const CHAIN_WINDOW = 0.5;   // a TRICK this soon after a juggle pop chains; SHOOT volleys
export const STEP_DIST = 60;       // step-over sidesteps this far
export const STEP_WINDOW = 0.35;   // front tackles whiff this long after a step-over (tackle.js trickWindow)
export const DRAG_DIST = 40;       // drag-back pulls the carrier + ball this far back and turns 180°
export const PANNA_RANGE = 70;     // the defender must be this close (and in front)
export const SKIN_WINDOW = 0.5;    // a beaten defender who can't reach the ball this long is "skinned"
export const BOT_RANGE = 90;       // bots trick with a defender this close…
export const BOT_CHANCE = 0.25;    // …on about this share of their chances
export const JUGGLE_VZ = 380;      // the pop
export const VOLLEY_SPEED = 950, VOLLEY_VZ = 110;
const STICK_DEAD = 0.3;
const PANNA_CONE = Math.cos((35 * Math.PI) / 180); // stick within 35° of the defender
const FRONT = 0.3;                 // a defender "in front": cos ≥ this against the heading
const FWD = 0.8;                   // forward/back = within ~37° of the heading axis; a 45° diagonal sidesteps
const STILL = 90;                  // a defender slower than this is "still"
const SQUARE = 0.8;                // …or facing the carrier within ~37°
const PANNA_BALL = 420, PANNA_THROUGH = 50, PANNA_SIDE = 36;
const FAIL_BALL = 200, FAIL_SPREAD = 0.9;
const RAINBOW_V = 330, RAINBOW_VZ = 520, RAINBOW_CLEAR = 90, GRAV = 1400;

/** @param {V} v */
const len = (v) => Math.hypot(v.x, v.y);

/** Which trick does this stick pick? `facing` is the carrier's heading, `defender` the nearest one in front (or null).
 * @param {V} stick @param {V} facing @param {Rel | null} defender @returns {{ kind: Kind, side: number }} */
export function chooseTrick(stick, facing, defender) {
  const sl = len(stick), fl = len(facing) || 1;
  if (sl < STICK_DEAD) return { kind: "juggle", side: 0 };
  const u = { x: stick.x / sl, y: stick.y / sl }, f = { x: facing.x / fl, y: facing.y / fl };
  const cross = f.x * u.y - f.y * u.x;
  const side = cross >= 0 ? 1 : -1; // see sideDir
  if (defender) {
    const d = Math.hypot(defender.dx, defender.dy);
    if (d > 0 && d <= PANNA_RANGE) {
      const dd = { x: defender.dx / d, y: defender.dy / d };
      if (dd.x * f.x + dd.y * f.y >= FRONT && dd.x * u.x + dd.y * u.y >= PANNA_CONE) return { kind: "panna", side };
    }
  }
  const fwd = u.x * f.x + u.y * f.y;
  if (fwd >= FWD) return { kind: "rainbow", side };
  if (fwd <= -FWD) return { kind: "dragback", side };
  return { kind: "stepover", side };
}

/** Unit vector for a step side: +1 is the heading turned 90° one way, −1 the other (matches chooseTrick's `side`).
 * @param {V} facing @param {number} side */
export function sideDir(facing, side) {
  const fl = len(facing) || 1;
  return { x: (-facing.y / fl) * side, y: (facing.x / fl) * side };
}

/** Does the panna go through? The defender is within 70 u and either nearly still or square-on (facing the carrier).
 * Otherwise the ball hits his shins. @param {Rel} d */
export function pannaWorks(d) {
  const dist = Math.hypot(d.dx, d.dy);
  if (dist > PANNA_RANGE || dist === 0) return false;
  if (Math.hypot(d.vx ?? 0, d.vy ?? 0) <= STILL) return true;
  const fl = Math.hypot(d.fx ?? 0, d.fy ?? 0);
  if (fl < 1e-6) return false;
  return (((d.fx ?? 0) * -d.dx + (d.fy ?? 0) * -d.dy) / (fl * dist)) >= SQUARE;
}

/** Ball velocity of a successful panna: straight through the legs. @param {Rel} d */
export function pannaBall(d) {
  const l = Math.hypot(d.dx, d.dy) || 1;
  return { vx: (d.dx / l) * PANNA_BALL, vy: (d.dy / l) * PANNA_BALL };
}

/** Ball velocity of a panna that hits the shins: back off the defender, scattered by one roll.
 * @param {Rel} d @param {() => number} rng */
export function pannaFail(d, rng) {
  const l = Math.hypot(d.dx, d.dy) || 1, a = (rng() * 2 - 1) * FAIL_SPREAD, c = Math.cos(a), s = Math.sin(a);
  const bx = -d.dx / l, by = -d.dy / l;
  return { vx: (bx * c - by * s) * FAIL_BALL, vy: (bx * s + by * c) * FAIL_BALL };
}

/** The rainbow's lob: forward, and high enough to be above head height (> 80) at the defender `dist` away.
 * @param {V} facing @param {number | null} dist */
export function rainbowShot(facing, dist) {
  const fl = len(facing) || 1;
  let vz = RAINBOW_VZ;
  if (dist && dist > 0) { const t = dist / RAINBOW_V; vz = Math.max(RAINBOW_VZ, Math.min(700, (RAINBOW_CLEAR + 0.5 * GRAV * t * t) / t)); }
  return { vx: (facing.x / fl) * RAINBOW_V, vy: (facing.y / fl) * RAINBOW_V, vz };
}

/** The carrier's own movement for a trick: a velocity held for the trick's length, plus a turn rate (rad/s).
 * @param {Kind} kind @param {V} facing heading @param {number} side @param {number} speed carrier speed @param {Rel | null} def */
export function motion(kind, facing, side, speed, def) {
  const fl = len(facing) || 1, f = { x: facing.x / fl, y: facing.y / fl }, dur = DUR[kind] ?? 0.3;
  if (kind === "stepover") {
    const s = sideDir(f, side), keep = Math.min(speed, 255) * 0.4;
    return { vx: s.x * (STEP_DIST / dur) + f.x * keep, vy: s.y * (STEP_DIST / dur) + f.y * keep, turn: 0, dur };
  }
  if (kind === "dragback") return { vx: -f.x * (DRAG_DIST / dur), vy: -f.y * (DRAG_DIST / dur), turn: Math.PI / dur, dur };
  if (kind === "panna" && def) {
    const d = Math.hypot(def.dx, def.dy) || 1, u = { x: def.dx / d, y: def.dy / d };
    const s = { x: -u.y * side, y: u.x * side }; // round the defender
    return { vx: u.x * ((d + PANNA_THROUGH) / dur) + s.x * (PANNA_SIDE / dur), vy: u.y * ((d + PANNA_THROUGH) / dur) + s.y * (PANNA_SIDE / dur), turn: 0, dur };
  }
  return { vx: 0, vy: 0, turn: 0, dur };
}

/** @param {{ trickCd: number, trickT: number }} f */
export const canTrick = (f) => f.trickCd <= 0 && f.trickT <= 0;

/** What stick a bot "presses": toward the defender (a panna try) or a sidestep, from two rolls.
 * @param {() => number} rng @param {V} facing @param {Rel} def */
export function botStick(rng, facing, def) {
  const d = Math.hypot(def.dx, def.dy) || 1, r = rng(), r2 = rng();
  if (r < 0.4) return { x: def.dx / d, y: def.dy / d };
  const fl = len(facing) || 1, sgn = r2 < 0.5 ? 1 : -1;
  if (r < 0.8) return { x: (-facing.y / fl) * sgn, y: (facing.x / fl) * sgn };
  return { x: facing.x / fl, y: facing.y / fl };
}
