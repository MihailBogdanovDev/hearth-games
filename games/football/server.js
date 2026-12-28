// @ts-check
// Couch Cup — street 3v3 in a walled cage for 2–4 phones (docs/13, v2: docs/14, street: docs/24). Glue between the pure
// modules: teams.js (team rules), match.js (phases/clock/score), physics.js (movement, ball in 3D,
// walls, goals), ball.js (possession, kicks, lofts, headers, tackles), keeper.js (AI keepers),
// ai.js (AI teammates) and control.js (which body each phone drives).
//
// v2 model: *humans* (phones: identity, team, ready, stick) are separate from *bodies* (the outfield
// players on the court: 2 per team, slots fwd/def; each side also has an AI keeper). Each human controls one body; AI drives
// the rest. Physics and possession run on bodies. Everything reported in getState() uses state ids:
// a body's controller's phone id when a human drives it, else the body id ("ai:red:def").

import { provisionalTeam, teamFromStick, canStart, balance, rebalanceAfterLeave, countTeams, SIDE_MAX } from "./teams.js";
import { createMatch, CLOCK } from "./match.js";
import { createSiuu } from "./siuu.js";
import { PITCH, BALL_R, PLAYER_R, FOOT_Z, GOAL, goalGeo, stepPlayer, stepBall, carryTo, clampBall } from "./physics.js";
import { REACH, CAPTURE_SPEED, frontDist, findCapturer, carry, kick, blockBall, chargePower, passTarget, shotVz, loftVz, loftTime, headerReach, LOFT_SPEED, LOFT_DEFAULT } from "./ball.js";
import { KEEPER_R, HOLD, HOLD_HUMAN, THROW_LOCK, createKeeper, stepKeeper, saveKind, deflect, holdSpot, throwAt, aimThrow, obstacle } from "./keeper.js";
import { AI, decide } from "./ai.js";
import { LUNGE_LEN, RECOVERY, STUMBLE, TACKLE_COOLDOWN, RECOVER_MULT, STUMBLE_MULT, SHIELD_LEN, SHIELD_COOLDOWN, SHIELD_MULT, resolve, AI_TACKLE_BASE, approachCos, FRONT_COS, pokeVelocity, lungeSpeed, slideSpeed, assistDir, inReach, HAPTIC } from "./tackle.js";
import { DUR, COOLDOWN, CHAIN_WINDOW, SKIN_WINDOW, BOT_RANGE, BOT_CHANCE, JUGGLE_VZ, VOLLEY_SPEED, VOLLEY_VZ, STEP_WINDOW, chooseTrick, pannaWorks, pannaBall, pannaFail, rainbowShot, motion, canTrick, botStick } from "./tricks.js";
import * as St from "./style.js";
import { wallPlan } from "./wall.js";
import { nearestFree, shouldSwitch, receiverTakeover, nearestHuman } from "./control.js";
import { createEvents, hitBodies, blast, dodge, KO_LEN, KINDS } from "./events.js";

/** @typedef {import('../../shared/contract.js').GameContext} GameContext */
/** @typedef {import('../../shared/contract.js').GameInstance} GameInstance */
/** @typedef {import('../../shared/contract.js').Player} Player */
/** @typedef {import('./teams.js').Team} Team */
/** @typedef {import('./match.js').MatchOpts} MatchOpts */
/** @typedef {import('./ai.js').Slot} Slot */

const SPEED = 300;           // owner play-test: players felt slow at 260
const CARRY_MULT = 0.85;
const ANTI_STEAL = 0.3;
const KICK_LOCK = 0.25;      // a kicker can't recapture their own kick for this long
const LOSE_LOCK = 0.3;       // a tackled carrier can't instantly recapture
const CHARGE_FULL = 0.8;
const PASS_SPEED = 700;
const LOFT_HOLD = 0.25;      // PASS held at least this long → lofted pass / cross
const HEADER_PASS = 450, HEADER_SHOT = 800, HEADER_SHOT_VZ = 60;
const HEAD_BUFFER = 0.5;     // an early PASS/SHOOT press on an incoming high ball heads it once it's in reach
const HEAD_NEAR = 200;       // …if the ball is airborne and this close
const HEAD_LOCK = 0.3;       // after a header, nobody can head the ball again for this long
const AIM_DEAD = 0.3;
const MIN_HOLD = 0.35;       // a keeper's hand throw can't fire in the first moments after the catch (a mashed PASS)
const TRAP_SPEED = 900;      // a teammate's pass slower than this is controlled on contact; harder and it's deflected
const TOAST_LEN = 3;
const SIUU_BUZZ = [40, 30, 40, 30, 200]; // the scorer's phone, on a SIUU
const ACTIONS = new Set(["shoot", "pass", "tackle", "switch", "trick"]);
const HEADING_TAU = 0.25;    // the trick heading trails the facing by this (s), so a stick flick reads as left/right of it
const JUGGLE_REACH = 60;     // a juggled ball this close to the carrier can be chained / volleyed
const SKIN_REACH = 45;       // a beaten defender within this of a grounded ball "reached" it
const TRICK_HAPTIC = 25, PANNA_HAPTIC = [20, 30, 60];
const MANUAL_HOLD = 1.6;      // after a SWITCH press, auto-switch leaves that phone alone this long (s)
const FREE_PASS = 260;
const GB_HAPTIC = [30, 40, 30, 40, 120]; // the Gamebreaker team's phones
const ROB_LOCK = 0.8, BUMP_GUARD = 0.6; // after a bump steal: the robbed body can't win it straight back; the new carrier is safe briefly        // pass preview length when no teammate is in the cone
const BUMP_FRONT = 0.8;      // a walk-in steal needs the ball within ~60° of the stealer's facing
const LABEL = { red: "Red", blue: "Blue" };
/** @type {Slot[]} fill order for humans: forward first */
const SLOTS = ["fwd", "def"];
const NUMBER = { fwd: 9, def: 4 };
const ROLE = { fwd: "fwd", def: "def" };

/** Kickoff spot for slot `index` (0 fwd, 1 def) on `team`; red attacks +x, blue mirrors.
 * (`count` is kept for the v1 signature.)
 * @param {Team} team @param {number} index @param {number} count @param {boolean} isKickoffTeam
 * @param {{ w: number, h: number }} pitch */
export function formation(team, index, count, isKickoffTeam, pitch) {
  const mid = pitch.w / 2;
  const red = [
    { x: mid - (isKickoffTeam ? 40 : 120), y: pitch.h / 2 }, // fwd
    { x: mid - 250, y: pitch.h / 2 },                         // def
  ][Math.min(1, Math.max(0, index))];
  return team === "red" ? red : { x: pitch.w - red.x, y: red.y };
}

/** COUCH_EVENT_KINDS=blackout,meteor — a live check can pin which events run. */
function eventKindsEnv() {
  const k = (process.env.COUCH_EVENT_KINDS || "").split(",").map((x) => x.trim()).filter((x) => /** @type {string[]} */ (KINDS).includes(x));
  return /** @type {import('./events.js').Kind[]} */ (k.length ? k : KINDS);
}

/** @param {GameContext} ctx @param {Partial<MatchOpts> & { fill?: boolean, styleMult?: number, mode?: "classic" | "street", events?: any, eventFirst?: number, eventKinds?: import('./events.js').Kind[], expose?: boolean }} [opts] tests only — the platform passes ctx alone
 * @returns {GameInstance} */
export function createGame(ctx, opts = {}) {
  const match = createMatch({
    matchLen: opts.matchLen ?? (Number(process.env.MATCH_LEN) || CLOCK),
    pickLen: opts.pickLen ?? (Number(process.env.PICK_LEN) || 20),
    endLinger: opts.endLinger ?? (Number(process.env.END_LINGER) || 6000) / 1000,
  });
  const FILL = opts.fill !== false; // street: always 3v3 (2 outfield + AI keeper); tests may turn it off for v1's one-body-per-phone

  /** `bot`: a lobby bot (docs/16 §3) — a team member that is always ready and never drives a body.
   * @typedef {{ id: string, name: string, color: string, team: Team, ready: boolean, switchedAt: number, joinedAt: number,
   *   dx: number, dy: number, body: string | null, sinceSwitch: number, buzzN: number, buzzMs: number | number[], bot: boolean, char: string | null }} Human */
  /** @typedef {{ id: string, team: Team, slot: Slot, controlledBy: string | null, x: number, y: number, vx: number, vy: number,
   *   fx: number, fy: number, dx: number, dy: number, charging: boolean, chargeT: number, passing: boolean, passT: number,
   *   headIntent: number, headShot: boolean, tackleT: number, stumbleT: number, recoverT: number, shieldT: number, lungeV: number, lunge: boolean, trickWindow: number, trickT: number, trickCd: number, trickKind: string | null, trickVx: number, trickVy: number, trickTurn: number, downT: number,
   *   juggleT: number, hx: number, hy: number, skin: { on: string, left: number, kind: string } | null, cooldown: number, antiSteal: number, kickLock: number,
   *   think: number, tx: number, ty: number, aimOverride: { x: number, y: number } | null }} Footballer */
  /** @type {Map<string, Human>} */
  const humans = new Map();
  /** @type {Map<string, Footballer>} */
  const bodies = new Map();
  /** lastTouch: the body (or keeper) that last touched it — team logic. touchSid: *who* touched it,
   * frozen at that moment (or the current controller while someone dribbles) — credit for goals.
   * @type {{ x: number, y: number, vx: number, vy: number, z: number, vz: number, owner: string | null,
   *   lastTouch: string | null, touchSid: string | null, headLock: number }} */
  const ball = { x: PITCH.w / 2, y: PITCH.h / 2, vx: 0, vy: 0, z: 0, vz: 0, owner: null, lastTouch: null, touchSid: null, headLock: 0 };
  const keepers = [createKeeper("red"), createKeeper("blue")];
  /** @param {string | null} id */
  const keeperOf = (id) => keepers.find((k) => id === `keeper:${k.team}`);
  let seq = 0;
  /** @type {string | null} */
  let toast = null;
  let toastLeft = 0;
  /** @type {{ seq: number, kind: string, by: string, ok: boolean } | null} */
  let lastTrick = null;
  let trickSeq = 0;
  /** Style meter + Gamebreaker (style.js): per team bank/meter/chain, and the running Gamebreaker. */
  const style = St.createStyle(opts.styleMult ?? 1); // styleMult scales points: tests and live checks only

  /** Street Events (events.js): "classic" is the default and never creates a scheduler. TRICK in team pick flips it; the scheduler
   * is born at the opening kickoff and ended at every later one. Env: COUCH_MODE, COUCH_EVENT_FIRST (s), COUCH_EVENT_KINDS (a,b). */
  let mode = opts.mode ?? (process.env.COUCH_MODE === "street" ? "street" : "classic");
  /** @type {ReturnType<typeof createEvents> | null} */
  let ev = null;
  /** The goals right now (physics.js Geo): bigger during BIG GOALS. */
  /** @type {import('./physics.js').Geo} */
  let geo = GOAL;

  /** SIUU double-tap (siuu.js): armed for the scorer's phone at a goal, live only during `celebrate`. */
  const siuu = createSiuu();
  let siuuDone = false;

  const people = () => [...humans.values()];
  /** The members holding a phone: only they ever get a body. */
  const phones = () => people().filter((h) => !h.bot);
  const all = () => [...bodies.values()];
  const live = () => match.phase === "play" || match.phase === "golden";
  /** State id for a body (or keeper / null): the controlling phone's id, else the body's own. @param {string | null} id */
  const sid = (id) => (id && bodies.get(id)?.controlledBy) || id;
  /** @param {Human} h */
  const bodyOf = (h) => (h.body ? bodies.get(h.body) : undefined);
  /** The character of the only phone on a side: whoever switches between its footballers sees it on both (docs/40 §7). @param {Team} team */
  const soleChar = (team) => { const hs = phones().filter((h) => h.team === team); return hs.length === 1 ? hs[0].char : null; };
  /** Record a touch by a body or keeper, with who drives it right now. @param {string} id */
  const setTouch = (id) => { ball.lastTouch = id; ball.touchSid = sid(id); };
  /** Mid-action: charging, holding PASS, tackling, or waiting to head. @param {Footballer} f */
  const isBusy = (f) => f.charging || f.passing || f.tackleT > 0 || f.stumbleT > 0 || f.headIntent > 0 || f.trickT > 0;

  /** @param {Footballer} f */
  function place(f) {
    const spot = formation(f.team, SLOTS.indexOf(f.slot), 0, f.team === match.kickoffTeam, PITCH);
    f.x = spot.x; f.y = spot.y; f.fx = f.team === "red" ? 1 : -1; f.fy = 0; f.hx = f.fx; f.hy = 0;
  }

  /** @param {Team} team @param {Slot} slot @returns {Footballer} */
  function makeBody(team, slot) {
    const f = { id: `ai:${team}:${slot}`, team, slot, controlledBy: null, x: 0, y: 0, vx: 0, vy: 0, fx: 1, fy: 0, dx: 0, dy: 0,
      charging: false, chargeT: 0, passing: false, passT: 0, headIntent: 0, headShot: false, tackleT: 0, stumbleT: 0, recoverT: 0, shieldT: 0, lungeV: 0, lunge: false, trickWindow: 0, trickT: 0, trickCd: 0, trickKind: null, trickVx: 0, trickVy: 0, trickTurn: 0, downT: 0, juggleT: 0, hx: 1, hy: 0, skin: null, cooldown: 0,
      antiSteal: 0, kickLock: 0, think: SLOTS.indexOf(slot) * (AI.THINK / 2), tx: 0, ty: 0, aimOverride: null };
    place(f); f.tx = f.x; f.ty = f.y;
    return f;
  }

  /** @param {Footballer} f */
  function clearActions(f) {
    f.charging = f.passing = false; f.chargeT = f.passT = f.headIntent = 0; f.dx = f.dy = 0;
  }

  /** Rebuild the line-up after humans change. With fill: 2 bodies per team, AI on every slot no human
   * drives. Without (tests): one body per human. A human keeps their body; newcomers take the first
   * free slot (fwd, def); a leaver's body goes to the AI (fill) or off the pitch. */
  function lineup() {
    for (const team of /** @type {Team[]} */ (["red", "blue"])) {
      const hs = phones().filter((h) => h.team === team).sort((a, b) => a.joinedAt - b.joinedAt);
      for (const f of all()) { // drop stale links (leavers, team changes)
        if (f.team !== team || !f.controlledBy) continue;
        const h = humans.get(f.controlledBy);
        if (!h || h.team !== team || h.body !== f.id) { f.controlledBy = null; clearActions(f); }
      }
      for (const h of hs) {
        const f = h.body ? bodies.get(h.body) : undefined;
        if (!(f && f.team === team && f.controlledBy === h.id)) h.body = null;
      }
      if (FILL) for (const slot of SLOTS) if (!bodies.has(`ai:${team}:${slot}`)) bodies.set(`ai:${team}:${slot}`, makeBody(team, slot));
      for (const h of hs) {
        if (h.body) continue;
        const slot = SLOTS.find((s) => !bodies.get(`ai:${team}:${s}`)?.controlledBy);
        if (!slot) continue; // more humans than slots: they wait for one
        const id = `ai:${team}:${slot}`;
        if (!bodies.has(id)) bodies.set(id, makeBody(team, slot));
        const f = /** @type {Footballer} */ (bodies.get(id));
        f.controlledBy = h.id; h.body = id; h.sinceSwitch = Infinity; clearActions(f);
      }
      if (!FILL) for (const f of all()) { // v1 mode: no body without a human
        if (f.team !== team || f.controlledBy) continue;
        if (ball.owner === f.id) ball.owner = null; // it keeps rolling
        bodies.delete(f.id);
      }
    }
  }

  /** In team pick, keep the sides within 1 by moving bots (never a phone): while one side has 2+
   * more members and a bot, its latest-joined bot crosses over. */
  function botBalance() {
    if (match.phase !== "pick") return;
    for (;;) {
      const c = countTeams(people());
      if (Math.abs(c.red - c.blue) < 2) return;
      const from = c.red > c.blue ? "red" : "blue";
      const b = people().filter((h) => h.bot && h.team === from).sort((x, y) => y.joinedAt - x.joinedAt)[0];
      if (!b) return;
      b.team = from === "red" ? "blue" : "red"; b.switchedAt = ++seq;
    }
  }

  /** Hand body `f` to human `h` (their old body goes back to the AI). @param {Human} h @param {Footballer} f */
  function switchTo(h, f) {
    const old = bodyOf(h);
    if (old === f) return;
    if (old) { old.controlledBy = null; clearActions(old); old.think = 0; }
    f.controlledBy = h.id; h.body = f.id; h.sinceSwitch = 0;
    clearActions(f);
  }

  function resetFormation() {
    if (FILL) { // every kickoff starts from the default line-up: humans back on fwd, def
      for (const f of all()) f.controlledBy = null;
      for (const h of humans.values()) h.body = null;
      lineup();
    }
    for (const f of all()) {
      place(f);
      f.vx = f.vy = 0; clearActions(f);
      f.lunge = false; f.tackleT = f.stumbleT = f.recoverT = f.shieldT = f.trickWindow = f.cooldown = f.antiSteal = f.kickLock = 0;
      f.trickT = f.trickCd = f.juggleT = f.trickTurn = f.downT = 0; f.trickKind = null; f.skin = null; f.think = SLOTS.indexOf(f.slot) * (AI.THINK / 2);
      f.tx = f.x; f.ty = f.y; f.aimOverride = null;
    }
    Object.assign(ball, { x: PITCH.w / 2, y: PITCH.h / 2, vx: 0, vy: 0, z: 0, vz: 0, owner: null, lastTouch: null, touchSid: null, headLock: 0 });
    lastTrick = null;
    St.lose(style, "red"); St.lose(style, "blue"); // a kickoff starts a fresh chain
    for (const k of keepers) Object.assign(k, createKeeper(k.team));
  }

  /** Seconds a keeper holds: a team with a phone gets the hand-throw window, an all-bot side auto-throws sooner.
   * @param {import('./keeper.js').Keeper} k */
  const holdFor = (k) => (phones().some((h) => h.team === k.team) ? HOLD_HUMAN : HOLD);
  /** The keeper currently holding the ball, if any. */
  const holder = () => keepers.find((k) => ball.owner === `keeper:${k.team}`);

  /** Throw by hand or auto from keeper `k`'s hold spot. @param {import('./keeper.js').Keeper} k
   * @param {import('./keeper.js').Throw} t @param {string} by */
  function throwFrom(k, t, by) {
    const id = `keeper:${k.team}`;
    kick(ball, t.x, t.y, t.speed, t.vz); // lastTouch is already this keeper (set when it caught)
    k.holding = 0; k.lock = THROW_LOCK;
    ctx.broadcastEvent({ t: "throw", team: k.team, x: ball.x, y: ball.y, tx: t.tx, ty: t.ty, by, kind: t.kind });
    return id;
  }

  /** The keeper's own teammates and the opposing bodies, as plain points. @param {import('./keeper.js').Keeper} k */
  const sides = (k) => ({ mates: all().filter((f) => f.team === k.team), opps: all().filter((f) => f.team !== k.team) });

  /** The ball touched keeper `k`: catch it or knock it away. @param {import('./keeper.js').Keeper} k */
  function save(k) {
    const id = `keeper:${k.team}`;
    const toucher = ball.lastTouch ? bodies.get(ball.lastTouch) : undefined;
    const fromOpponent = !toucher || toucher.team !== k.team; // a back-pass isn't a save
    if (saveKind(ball) === "catch") {
      ball.owner = id; ball.vx = ball.vy = ball.vz = 0; ball.z = 0; k.holding = holdFor(k);
      Object.assign(ball, holdSpot(k));
      setTouch(id); // the keeper's throw is credited to the keeper
    } else {
      ball.owner = null; deflect(k, ball); // lastTouch stays the shooter: a parry that goes in is theirs
    }
    if (fromOpponent && ball.owner === id) won(k.team);
    if (fromOpponent) ctx.broadcastEvent({ t: "save", team: k.team, caught: ball.owner === id, x: ball.x, y: ball.y });
  }

  /** @param {{ id: string, team: Team }} move */
  function applyMove({ id, team }) {
    const h = humans.get(id); if (!h) return;
    h.team = team;
    lineup();
    const f = bodyOf(h);
    if (f && !live()) place(f); // during a freeze, line up in the new team's half
    ctx.broadcastEvent({ t: "moved", name: h.name, team });
    toast = `↔ ${h.name} moved to ${LABEL[team]}`; toastLeft = TOAST_LEN;
  }

  /** Feet on the ball: carrying it, or a loose ball at foot height in reach. @param {Footballer} f */
  const canReach = (f) => f.downT <= 0 && (ball.owner === f.id || (ball.owner === null && ball.z < FOOT_Z && frontDist(f, ball) <= REACH));
  /** Head on the ball: a loose ball in the header window over this player. @param {Footballer} f */
  const canHead = (f) => f.downT <= 0 && ball.owner === null && ball.headLock <= 0 && headerReach(f, ball);

  /** The AI's chosen aim, else the stick if pushed, else facing. @param {Footballer} f */
  function aim(f) {
    if (f.aimOverride) return f.aimOverride;
    return Math.hypot(f.dx, f.dy) > AIM_DEAD ? { x: f.dx, y: f.dy } : { x: f.fx, y: f.fy };
  }

  /** @param {Footballer} f @param {number} dx @param {number} dy @param {number} speed @param {number} [vz] */
  function kickBy(f, dx, dy, speed, vz = 0) {
    kick(ball, dx, dy, speed, vz);
    setTouch(f.id);
    f.kickLock = KICK_LOCK;
  }

  /** Vibrate the phone driving this body, if any (the controller buzzes when the counter changes).
   * @param {Footballer} f @param {number | number[]} ms */
  function buzz(f, ms) {
    const h = f.controlledBy ? humans.get(f.controlledBy) : undefined;
    if (h) { h.buzzN++; h.buzzMs = ms; }
  }

  /** @param {Team} team @param {number} add @param {number} x @param {number} y @param {Record<string, unknown>} [extra] */
  function styleEvent(team, add, x, y, extra = {}) {
    ctx.broadcastEvent({ t: "style", team, add, bank: style[team].bank, meter: style[team].meter, x, y, ...extra });
  }

  /** Body `f` earned style for a move (tricks, wall pass, juggles). @param {Footballer} f @param {string} kind */
  function earn(f, kind) {
    const add = St.earn(style, f.team, kind);
    if (add) styleEvent(f.team, add, f.x, f.y, { by: sid(f.id) });
  }

  /** Start a Gamebreaker if a meter is full and none is running: every human on the team buzzes. */
  function checkGamebreaker() {
    const team = St.ready(style);
    if (!team) return;
    St.start(style, team);
    for (const h of phones()) if (h.team === team) { h.buzzN++; h.buzzMs = GB_HAPTIC; }
    ctx.broadcastEvent({ t: "gamebreaker", team, on: true });
  }

  /** Bank `f`'s chain into its meter. @param {Footballer} f @param {number} mult */
  function bankStyle(f, mult) {
    const r = St.bank(style, f.team, mult);
    if (r.gain > 0) styleEvent(f.team, 0, ball.x, ball.y, { banked: r.gain });
    checkGamebreaker();
  }

  /** Right after a shot kick: on target banks the chain x1. @param {Footballer} f */
  function shotTaken(f) { if (St.onTarget(ball, f.team, geo)) bankStyle(f, St.SHOT_MULT); }

  /** `team` won the ball from the other side (tackle won, interception, keeper catch): its chain is gone. @param {Team} team */
  function won(team) {
    const o = St.other(team), lost = St.lose(style, o);
    if (lost > 0) styleEvent(o, 0, ball.x, ball.y, { lost });
  }

  /** Keep bodies from overlapping: push each touching pair apart along the line between them. */
  function separate() {
    const list = all(), min = 2 * PLAYER_R;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (d >= min) continue;
        if (d < 1e-6) { dx = 1; dy = 0; d = 1; } // exactly on top: split sideways
        const push = (min - d) / 2, nx = dx / d, ny = dy / d;
        a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
        for (const f of [a, b]) { f.x = Math.max(PLAYER_R, Math.min(PITCH.w - PLAYER_R, f.x)); f.y = Math.max(PLAYER_R, Math.min(PITCH.h - PLAYER_R, f.y)); }
      }
    }
  }

  /** Manual SWITCH: hop to the free teammate nearest the ball (never while carrying it). @param {Human} h */
  function manualSwitch(h) {
    const cur = bodyOf(h);
    if (!FILL || !cur || ball.owner === cur.id) return;
    const taken = new Set(all().filter((f) => f.controlledBy && f.controlledBy !== h.id).map((f) => f.id));
    taken.add(cur.id);
    const cand = /** @type {Footballer | null} */ (nearestFree(all().filter((f) => f.team === h.team), ball, taken));
    if (!cand) return;
    switchTo(h, cand);
    h.sinceSwitch = -MANUAL_HOLD; // auto-switch waits out the hold plus its usual cooldown
  }

  /** Where a ground pass from this carrier would go right now (the big-screen preview). @param {Footballer} f */
  function passPreview(f) {
    const a = aim(f);
    const to = passTarget({ ...f, x: ball.x, y: ball.y }, a.x, a.y, mates(f));
    return to ? { x: to.x, y: to.y, mate: true } : { x: ball.x + a.x * FREE_PASS, y: ball.y + a.y * FREE_PASS, mate: false };
  }

  /** @param {Footballer} f */
  function shoot(f) {
    if (!canReach(f)) return;
    const a = aim(f), power = St.shotPower(style, f.team, chargePower(f.chargeT));
    buzz(f, Math.round(25 + 45 * Math.max(0, Math.min(1, (power - 500) / 800))));
    kickBy(f, a.x, a.y, power, shotVz(f.chargeT));
    ctx.broadcastEvent({ t: "kick", power, x: ball.x, y: ball.y, by: sid(f.id) });
    shotTaken(f);
  }

  /** @param {Footballer} f */
  const mates = (f) => all().filter((o) => o.team === f.team && o !== f);

  /** @param {Footballer} f */
  function pass(f) {
    if (!canReach(f)) return;
    const a = aim(f);
    if (f.aimOverride || Math.hypot(f.dx, f.dy) > AIM_DEAD) { // a stick (or a bot's aim) with no teammate in the cone but a wall near: off the wall (docs/24 §2)
      const plan = wallPlan(f, a, mates(f), all().filter((o) => o.team !== f.team));
      if (plan) {
        kickBy(f, plan.hit.x - ball.x, plan.hit.y - ball.y, plan.speed);
        ctx.broadcastEvent({ t: "pass", x: ball.x, y: ball.y, by: sid(f.id) });
        ctx.broadcastEvent({ t: "wallpass", by: sid(f.id), x: plan.hit.x, y: plan.hit.y });
        earn(f, "wallpass");
        return;
      }
    }
    // the cone is measured from the ball (where the kick starts), not the player behind it
    const to = passTarget({ ...f, x: ball.x, y: ball.y }, a.x, a.y, mates(f));
    if (to) kickBy(f, to.x - ball.x, to.y - ball.y, PASS_SPEED);
    else kickBy(f, a.x, a.y, PASS_SPEED);
    ctx.broadcastEvent({ t: "pass", x: ball.x, y: ball.y, by: sid(f.id) });
  }

  /** A lofted pass / cross: to the teammate in the cone (arriving at head height), else a long ball.
   * @param {Footballer} f */
  function loft(f) {
    if (!canReach(f)) return;
    const a = aim(f);
    const to = passTarget({ ...f, x: ball.x, y: ball.y }, a.x, a.y, mates(f));
    if (to) { // lead the runner: aim where they'll be when the ball arrives (a longer aim = a longer flight, so iterate)
      let tx = to.x, ty = to.y;
      for (let i = 0; i < 4; i++) {
        const t = loftTime(Math.hypot(tx - ball.x, ty - ball.y));
        const lead = Number.isFinite(t) ? t : 0;
        tx = Math.max(0, Math.min(PITCH.w, to.x + to.vx * lead)); ty = Math.max(0, Math.min(PITCH.h, to.y + to.vy * lead));
      }
      kickBy(f, tx - ball.x, ty - ball.y, LOFT_SPEED, loftVz(Math.hypot(tx - ball.x, ty - ball.y)));
    } else kickBy(f, a.x, a.y, LOFT_SPEED, loftVz(LOFT_DEFAULT));
    ctx.broadcastEvent({ t: "loft", x: ball.x, y: ball.y, by: sid(f.id) });
  }

  /** @param {Footballer} f @param {boolean} shot */
  function header(f, shot) {
    f.charging = f.passing = false; f.headIntent = 0; // the header replaces any charge or hold
    const a = aim(f);
    kickBy(f, a.x, a.y, shot ? St.shotPower(style, f.team, HEADER_SHOT) : HEADER_PASS, shot ? HEADER_SHOT_VZ : 0);
    ball.headLock = HEAD_LOCK;
    ctx.broadcastEvent({ t: "header", x: ball.x, y: ball.y, by: sid(f.id) });
    if (shot) shotTaken(f);
  }

  /** TACKLE: a lunge for a player without the ball; the carrier's press is a SHIELD instead (tackle.js).
   * @param {Footballer} f */
  function tackle(f) {
    if (f.cooldown > 0 || f.stumbleT > 0) return;
    if (ball.owner === f.id) { // the carrier braces: slower, front standing tackles miss
      f.shieldT = SHIELD_LEN; f.cooldown = SHIELD_COOLDOWN;
      ctx.broadcastEvent({ t: "shield", x: f.x, y: f.y, by: sid(f.id) });
      return;
    }
    const a = aim(f), l = Math.hypot(a.x, a.y) || 1; // lunge toward the stick, else the facing, bent toward the ball
    const d = assistDir(f, { x: a.x / l, y: a.y / l }, ball);
    f.fx = d.x; f.fy = d.y;
    f.lungeV = lungeSpeed(Math.hypot(f.vx, f.vy), SPEED); // never faster than the run the tackler was already on
    f.tackleT = LUNGE_LEN; f.lunge = true; f.cooldown = TACKLE_COOLDOWN;
    buzz(f, 30);
    ctx.broadcastEvent({ t: "tackle", x: f.x, y: f.y });
  }

  /** The nearest opponent in front of `f` (by its trick heading), as a position relative to f, or null.
   * @param {Footballer} f @param {number} maxD @param {number} [minCos] */
  function defenderAhead(f, maxD, minCos = 0.3) {
    let best = null, bestD = maxD;
    for (const o of all()) {
      if (o.team === f.team) continue;
      const dx = o.x - f.x, dy = o.y - f.y, d = Math.hypot(dx, dy);
      if (d > bestD || d < 1e-6 || (dx * f.hx + dy * f.hy) / d < minCos) continue;
      best = o; bestD = d;
    }
    return best && { o: best, rel: { dx: best.x - f.x, dy: best.y - f.y, vx: best.vx, vy: best.vy, fx: best.fx, fy: best.fy } };
  }

  /** Announce a trick and remember it for getState().lastTrick. @param {Footballer} f @param {string} kind @param {boolean} ok */
  function announce(f, kind, ok) {
    const by = String(sid(f.id));
    lastTrick = { seq: ++trickSeq, kind, by, ok };
    ctx.broadcastEvent({ t: "trick", kind, by, ok, x: f.x, y: f.y });
  }

  /** A defender has been beaten by `kind` (style: stepover/dragback 10, rainbow 15, panna 20). @param {Footballer} f @param {Footballer} o @param {string} kind */
  function skinned(f, o, kind) {
    earn(f, kind);
    buzz(o, HAPTIC.lost);
    ctx.broadcastEvent({ t: "skinned", by: sid(f.id), on: sid(o.id), x: o.x, y: o.y });
  }

  /** Pop the ball up for a juggle (or a chain), where it will fall back to the carrier. @param {Footballer} f */
  function pop(f) {
    ball.owner = null; ball.vz = JUGGLE_VZ; ball.z = FOOT_Z + 2; ball.vx = f.vx; ball.vy = f.vy;
    setTouch(f.id); f.juggleT = CHAIN_WINDOW;
  }

  /** TRICK from the carrier (or a juggler): the stick vs the heading picks the move; applied to the authoritative ball and
   * body (docs/24 §3). Returns whether a trick fired. @param {Footballer} f @param {number} sx @param {number} sy */
  function doTrick(f, sx, sy) {
    if (!live()) return false;
    if (f.juggleT > 0 && ball.owner === null && ball.lastTouch === f.id && Math.hypot(ball.x - f.x, ball.y - f.y) <= JUGGLE_REACH) {
      pop(f); announce(f, "juggle", true); buzz(f, TRICK_HAPTIC); earn(f, "juggle"); // a chain: no cooldown, the window re-arms
      return true;
    }
    if (ball.owner !== f.id || !canTrick(f) || f.tackleT > 0 || f.stumbleT > 0) return false;
    const near = defenderAhead(f, 200);
    const pick = chooseTrick({ x: sx, y: sy }, { x: f.hx, y: f.hy }, near && near.rel);
    const kind = /** @type {keyof typeof DUR} */ (pick.kind);
    const head = { x: f.hx, y: f.hy };
    const m = motion(kind, head, pick.side, Math.hypot(f.vx, f.vy), near && near.rel);
    f.trickKind = kind; f.trickT = DUR[kind]; f.trickCd = COOLDOWN; f.trickWindow = kind === "stepover" ? STEP_WINDOW : DUR[kind];
    f.charging = f.passing = false; f.skin = null; f.juggleT = 0;
    let ok = true;
    if (kind === "stepover" || kind === "dragback") {
      f.trickVx = m.vx; f.trickVy = m.vy; f.trickTurn = m.turn;
      if (kind === "stepover" && near && Math.hypot(near.rel.dx, near.rel.dy) <= 110) f.skin = { on: near.o.id, left: SKIN_WINDOW + DUR.stepover, kind };
      if (kind === "dragback" && near && Math.hypot(near.rel.dx, near.rel.dy) <= 110) f.skin = { on: near.o.id, left: SKIN_WINDOW + DUR.dragback, kind };
    } else if (kind === "rainbow") {
      const sh = rainbowShot(head, near ? Math.hypot(near.rel.dx, near.rel.dy) : null);
      ball.owner = null; ball.vx = sh.vx; ball.vy = sh.vy; ball.vz = sh.vz; ball.z = FOOT_Z + 2; ball.headLock = 0.3; // over the head
      setTouch(f.id);
      if (near && Math.hypot(near.rel.dx, near.rel.dy) <= 150) f.skin = { on: near.o.id, left: SKIN_WINDOW, kind };
    } else if (kind === "panna" && near) {
      ok = pannaWorks(near.rel);
      if (ok) {
        const b = pannaBall(near.rel);
        ball.owner = null; ball.vx = b.vx; ball.vy = b.vy; ball.vz = 0; ball.z = 0; setTouch(f.id);
        near.o.kickLock = 0.45; // through the legs: his feet don't block it or grab it
        f.trickVx = m.vx; f.trickVy = m.vy;
      } else {
        const b = pannaFail(near.rel, ctx.rng);
        ball.owner = null; ball.vx = b.vx; ball.vy = b.vy; ball.vz = 0; ball.z = 0; setTouch(f.id);
        f.kickLock = LOSE_LOCK; f.trickWindow = 0;
      }
    } else if (kind === "juggle") pop(f);
    announce(f, kind, ok);
    if (kind === "juggle" || (kind !== "panna" && !f.skin)) earn(f, "trick"); // beats nobody: +3 (capped per chain); a beat pays when skinned
    if (kind === "panna") {
      buzz(f, ok ? PANNA_HAPTIC : HAPTIC.pokedCarrier);
      if (ok && near) skinned(f, near.o, "panna");
      else if (near) buzz(near.o, HAPTIC.pokedTackler);
    } else buzz(f, TRICK_HAPTIC);
    return true;
  }

  /** Watch the defenders step-over / rainbow beat: skinned once the window passes with no touch. @param {Footballer} f @param {number} dt */
  function stepSkin(f, dt) {
    if (!f.skin) return;
    const o = bodies.get(f.skin.on), holder2 = ball.owner ? bodies.get(ball.owner) : undefined;
    const reached = o && (o.tackleT > 0 || ((ball.z || 0) < FOOT_Z && Math.hypot(o.x - ball.x, o.y - ball.y) <= SKIN_REACH));
    const lost = !!holder2 && holder2.team !== f.team;
    if (!o || lost || reached) { if (o && reached && !lost) earn(f, "trick"); f.skin = null; return; }
    if ((f.skin.left -= dt) <= 0) { const kind = f.skin.kind; f.skin = null; skinned(f, o, kind); }
  }

  /** A lunge met the carrier: decide the duel once and apply it (won / poked / missed, docs/24 §5).
   * @param {Footballer} f the tackler @param {Footballer} carrier */
  function duel(f, carrier) {
    const { result } = resolve(f, { ...carrier, shielding: carrier.shieldT > 0 }, ball, ctx.rng, f.controlledBy ? undefined : AI_TACKLE_BASE);
    f.tackleT = 0; f.lunge = false; // the lunge ends at contact
    const at = { x: carrier.x, y: carrier.y };
    if (result !== "missed") f.recoverT = RECOVERY;
    if (result === "won") {
      ball.owner = f.id; setTouch(f.id); f.antiSteal = BUMP_GUARD; carrier.kickLock = LOSE_LOCK;
      buzz(carrier, HAPTIC.lost); buzz(f, HAPTIC.won);
      won(f.team);
    } else if (result === "poked") {
      const v = pokeVelocity(carrier, ball, ctx.rng);
      ball.owner = null; ball.vx = v.vx; ball.vy = v.vy; ball.vz = 0; setTouch(f.id);
      carrier.kickLock = LOSE_LOCK; f.kickLock = KICK_LOCK; // loose: neither can instantly collect it
      buzz(carrier, HAPTIC.pokedCarrier); buzz(f, HAPTIC.pokedTackler);
    } else {
      f.stumbleT = STUMBLE;
      buzz(carrier, HAPTIC.skinned); buzz(f, HAPTIC.whiff);
    }
    if (result !== "missed") ctx.broadcastEvent({ t: "steal", x: ball.x, y: ball.y });
    ctx.broadcastEvent({ t: "duel", result, x: at.x, y: at.y, by: sid(f.id), on: sid(carrier.id) });
  }

  /** Ball over the bar at `end`: goal kick to the keeper defending it. @param {"left" | "right"} end */
  function goalKick(end) {
    const k = keepers.find((kp) => kp.team === (end === "left" ? "red" : "blue"));
    if (!k) return;
    const id = `keeper:${k.team}`;
    Object.assign(ball, { vx: 0, vy: 0, z: 0, vz: 0, owner: id }, holdSpot(k));
    setTouch(id);
    k.holding = holdFor(k);
    won(k.team);
    ctx.broadcastEvent({ t: "whistle", kind: "goalkick" });
  }

  /** Which team has the ball (a body or its keeper), or null when loose. @returns {Team | null} */
  function possession() {
    if (!ball.owner) return null;
    const f = bodies.get(ball.owner);
    if (f) return f.team;
    return keeperOf(ball.owner)?.team ?? null;
  }

  /** Defending or loose: each human may hop to the free teammate nearest the ball. @param {number} dt */
  function autoSwitch(dt) {
    const has = possession();
    for (const h of phones().sort((a, b) => a.joinedAt - b.joinedAt)) {
      h.sinceSwitch += dt;
      const cur = bodyOf(h);
      if (!cur || has === h.team) continue;
      const taken = new Set(all().filter((f) => f.controlledBy && f.controlledBy !== h.id).map((f) => f.id));
      const cand = /** @type {Footballer | null} */ (nearestFree(all().filter((f) => f.team === h.team), ball, taken));
      if (!cand || cand === cur) continue;
      const busy = isBusy(cur);
      const d = (/** @type {Footballer} */ f) => Math.hypot(f.x - ball.x, f.y - ball.y);
      if (shouldSwitch(d(cur), d(cand), h.sinceSwitch, busy)) switchTo(h, cand);
    }
  }

  /** An AI teammate just won the ball: a human who passed it takes it, else the nearest human.
   * @param {Footballer} f @param {string | null} prevTouch */
  function takeOver(f, prevTouch) {
    if (f.controlledBy) return;
    const team = phones().filter((h) => h.team === f.team && bodyOf(h));
    if (!team.length) return;
    const passer = prevTouch ? bodies.get(prevTouch) : undefined;
    const ids = new Set(team.map((h) => h.id));
    const who = (passer && passer.team === f.team && receiverTakeover(passer.controlledBy, f, ids))
      || nearestHuman(f, team.map((h) => { const b = /** @type {Footballer} */ (bodyOf(h)); return { id: h.id, x: b.x, y: b.y }; }));
    const h = who ? humans.get(who) : undefined;
    const cur = h && bodyOf(h);
    if (h && cur && !isBusy(cur)) {
      switchTo(h, f);
      if (ball.owner === f.id) ball.touchSid = sid(f.id); // the human now carrying it gets the credit
    }
  }

  /** AI bodies: think every AI.THINK s, then act through the same code as the buttons. @param {number} dt */
  function thinkAI(dt) {
    const carrier = ball.owner ? bodies.get(ball.owner) ?? null : null;
    /** @type {Record<Team, Footballer | null>} */
    const presser = { red: null, blue: null };
    /** @type {Record<Team, Footballer | null>} */
    const chaser = { red: null, blue: null };
    for (const team of /** @type {Team[]} */ (["red", "blue"])) {
      const side = all().filter((f) => f.team === team);
      const near = (/** @type {{ x: number, y: number }} */ p, /** @type {Footballer[]} */ list) =>
        list.reduce((/** @type {Footballer | null} */ a, b) => (!a || Math.hypot(b.x - p.x, b.y - p.y) < Math.hypot(a.x - p.x, a.y - p.y) ? b : a), null);
      if (carrier && carrier.team !== team) presser[team] = near(carrier, side.filter((f) => !f.controlledBy));
      if (!ball.owner) { const n = near(ball, side); chaser[team] = n && !n.controlledBy ? n : null; }
    }
    for (const f of all()) {
      if (f.controlledBy || f.downT > 0) continue;
      if ((f.think -= dt) > 0) continue;
      f.think = AI.THINK / AI.LEVEL;
      const w = { ball, mates: mates(f), opps: all().filter((o) => o.team !== f.team), carrier,
        presser: presser[f.team] === f, chaser: chaser[f.team] === f, goalW: geo.w };
      const d = decide(f, w);
      f.tx = d.tx; f.ty = d.ty;
      if ((!d.act || d.act === "pass" || d.act === "loft") && carrier === f && canTrick(f) && f.tackleT <= 0 && f.stumbleT <= 0) {
        // a defender in the way: ~25 % of chances, a trick instead of the pass (never instead of a shot)
        const def = defenderAhead(f, BOT_RANGE, -1); // any side: the stick picks the move
        if (def && ctx.rng() < BOT_CHANCE) {
          const st = botStick(ctx.rng, { x: f.hx, y: f.hy }, def.rel);
          if (doTrick(f, st.x, st.y)) continue;
        }
      }
      if (!d.act) continue;
      f.aimOverride = d.aim ?? null;
      if (d.act === "shoot") { f.chargeT = (d.charge ?? 0.6) * CHARGE_FULL; shoot(f); f.chargeT = 0; }
      else if (d.act === "pass") pass(f);
      else if (d.act === "loft") loft(f);
      else if (d.act === "tackle") {
        if (d.aim) { const e = (ctx.rng() * 2 - 1) * AI.AIM_ERR, c = Math.cos(e), sn = Math.sin(e); f.aimOverride = { x: d.aim.x * c - d.aim.y * sn, y: d.aim.x * sn + d.aim.y * c }; } // the AI misjudges its lunge
        tackle(f);
      }
      f.aimOverride = null;
    }
    const sky = ev ? ev.meteors() : [];
    for (const f of all()) { // steer toward the target, easing off when close
      if (f.controlledBy || f.downT > 0) continue;
      const to = dodge(f, { tx: f.tx, ty: f.ty }, sky); // bots keep out of the warning circles
      const dx = to.tx - f.x, dy = to.ty - f.y, l = Math.hypot(dx, dy);
      const k = l > 1 ? Math.min(1, l / 40) / l : 0;
      f.dx = dx * k; f.dy = dy * k;
    }
  }

  /** @param {Footballer} c */
  function capture(c) {
    const prev = ball.lastTouch;
    ball.owner = c.id; setTouch(c.id); c.antiSteal = ANTI_STEAL;
    won(c.team);
    if (FILL) takeOver(c, prev);
  }

  /** A loose ground ball met body `f`'s feet. A slow ball in reach of its front is collected; so is a pass from a
   * teammate (controlled, up to TRAP_SPEED); anything else is blocked and deflected off the body (#212).
   * @param {Footballer | undefined} f */
  function feetBlock(f) {
    if (!f) return;
    const sp = Math.hypot(ball.vx, ball.vy), lastId = ball.lastTouch;
    const lastTeam = lastId ? bodies.get(lastId)?.team ?? keeperOf(lastId)?.team : undefined; // a keeper's throw is a pass too
    const slow = sp < CAPTURE_SPEED && frontDist(f, ball) <= REACH;
    const received = lastId !== f.id && lastTeam === f.team && sp < TRAP_SPEED;
    if ((slow || received) && ball.headLock <= 0) { capture(f); return; }
    blockBall(ball, f);
    clampBall(ball, geo);
  }

  /** A meteor landed at `at`: bodies in its 1.5 m go down for KO_LEN (a carrier drops the ball), the ball is kicked away.
   * @param {{ x: number, y: number }} at */
  function impact(at) {
    const ids = hitBodies(at, all());
    for (const id of ids) {
      const f = /** @type {Footballer} */ (bodies.get(id));
      f.downT = KO_LEN; f.vx = f.vy = 0; clearActions(f);
      f.lunge = false; f.tackleT = f.stumbleT = f.recoverT = f.shieldT = f.trickT = f.trickWindow = 0; f.skin = null;
      buzz(f, [120, 60, 120]);
    }
    const carrier = ball.owner ? bodies.get(ball.owner) : undefined;
    const dropped = !!carrier && carrier.downT > 0;
    let k = blast(at, ball, ctx.rng);
    if (!k && dropped) k = blast(at, { x: at.x + (ball.x - at.x) * 0.1, y: at.y + (ball.y - at.y) * 0.1 }, ctx.rng); // carried a step off the rim: still popped loose
    if (k && ball.owner && !keeperOf(ball.owner)) { // a keeper's held ball is out of reach (nothing lands near the goals)
      ball.owner = null; ball.vx = k.vx; ball.vy = k.vy; ball.vz = k.vz; ball.z = Math.max(ball.z, 2);
      ball.lastTouch = ball.touchSid = null; // credit nobody for what a meteor does
    } else if (k && !ball.owner) {
      ball.vx = k.vx; ball.vy = k.vy; ball.vz = k.vz; ball.z = Math.max(ball.z, 2);
      ball.lastTouch = ball.touchSid = null;
    } else if (dropped) { ball.owner = null; }
    ctx.broadcastEvent({ t: "meteor", x: at.x, y: at.y, hit: ids.map(sid), ball: !!k });
  }

  /** @param {number} dt */
  function simulate(dt) {
    if (ev) {
      geo = goalGeo(ev.goal().w, ev.goal().h);
      const r = ev.step(dt, { clock: match.clock, diff: Math.abs(match.score.red - match.score.blue), ball, bodies: all() });
      for (const e of r.out) ctx.broadcastEvent(e);
      for (const at of r.impacts) impact(at);
      geo = goalGeo(ev.goal().w, ev.goal().h);
    }
    const gbDone = St.step(style, dt);
    if (gbDone) ctx.broadcastEvent({ t: "gamebreaker", team: gbDone, on: false });
    checkGamebreaker();
    if (FILL) autoSwitch(dt);
    for (const h of phones()) { const f = bodyOf(h); if (f) { f.dx = h.dx; f.dy = h.dy; } }
    thinkAI(dt);

    for (const f of all()) {
      if (f.downT > 0) { // flattened by a meteor: no steering, no actions, no ball
        f.downT -= dt; f.vx = f.vy = 0; clearActions(f);
        f.lunge = false; f.tackleT = f.stumbleT = f.recoverT = f.shieldT = f.trickT = f.trickWindow = 0; f.skin = null;
        continue;
      }
      if (f.charging) f.chargeT += dt;
      if (f.passing) f.passT += dt;
      if (f.headIntent > 0) f.headIntent -= dt;
      const tricking = f.trickT > 0 && (f.trickVx !== 0 || f.trickVy !== 0 || f.trickTurn !== 0);
      f.tackleT -= dt; f.stumbleT -= dt; f.trickWindow = Math.max(0, f.trickWindow - dt); f.trickT = Math.max(0, f.trickT - dt); f.trickCd -= dt; f.juggleT -= dt; f.cooldown -= dt; f.recoverT -= dt; f.shieldT -= dt; f.antiSteal -= dt; f.kickLock -= dt;
      if (f.lunge && f.tackleT <= 0) { f.lunge = false; f.stumbleT = STUMBLE; } // the lunge found nothing: stumble
      const tackling = f.tackleT > 0;
      const aiMult = f.controlledBy ? 1 : AI.SPEED_MULT * AI.LEVEL;
      const carrying = ball.owner === f.id;
      const max = SPEED * aiMult * (f.stumbleT > 0 ? STUMBLE_MULT : f.recoverT > 0 ? RECOVER_MULT : carrying ? CARRY_MULT * (f.shieldT > 0 ? SHIELD_MULT : 1) : 1);
      if (tricking) { // a trick's own move: held velocity (and a turn), the stick ignored
        f.vx = f.trickVx; f.vy = f.trickVy;
        stepPlayer(f, f.trickVx, f.trickVy, dt, Math.hypot(f.trickVx, f.trickVy));
        if (f.trickTurn) { const a = f.trickTurn * dt, c = Math.cos(a), sn = Math.sin(a); [f.fx, f.fy] = [f.fx * c - f.fy * sn, f.fx * sn + f.fy * c]; }
      }
      else if (tackling) { // a committed slide: steering locked, from the speed the tackler pressed with (never above SPEED) easing down
        const sv = slideSpeed(f.lungeV, f.tackleT + dt); // eases to half speed over LUNGE_LEN (the first tick is the full lungeV)
        f.vx = f.fx * sv; f.vy = f.fy * sv;
        stepPlayer(f, f.fx, f.fy, dt, sv);
      }
      else {
        stepPlayer(f, f.dx, f.dy, dt, max);
        const l = Math.hypot(f.dx, f.dy);
        if (l > 0.1) { f.fx = f.dx / l; f.fy = f.dy / l; }
      }
      if (f.trickT <= 0 && f.trickKind) { f.trickVx = f.trickVy = f.trickTurn = 0; f.trickKind = null; }
      { // the trick heading trails the facing (a reversal lags ~0.25 s)
        const k = 1 - Math.exp(-dt / HEADING_TAU);
        let hx = f.hx + (f.fx - f.hx) * k, hy = f.hy + (f.fy - f.hy) * k;
        const hl = Math.hypot(hx, hy);
        if (hl < 0.2) { hx = f.fx; hy = f.fy; } else { hx /= hl; hy /= hl; }
        f.hx = hx; f.hy = hy;
      }
      stepSkin(f, dt);
    }
    separate();

    if (ball.headLock > 0) ball.headLock -= dt;
    let headed = false;
    for (const f of all()) { // humans first: a buffered header by the first player whose head meets the ball
      if (f.controlledBy && f.headIntent > 0 && canHead(f)) { header(f, f.headShot); headed = true; break; }
    }
    if (!headed) for (const f of all()) { // then AI heads automatically: at goal in the attacking third, else a clearance
      if (f.controlledBy || !canHead(f)) continue;
      const attacking = f.team === "red" ? f.x > (PITCH.w * 2) / 3 : f.x < PITCH.w / 3;
      f.aimOverride = { x: f.team === "red" ? 1 : -1, y: attacking ? (PITCH.h / 2 - f.y) / 260 : 0 };
      header(f, attacking); f.aimOverride = null;
      break;
    }

    for (const k of keepers) {
      stepKeeper(k, ball, dt, St.keeperSlow(style, k.team), geo);
      if (ball.owner !== `keeper:${k.team}`) continue;
      if (k.holding > 0) { Object.assign(ball, holdSpot(k)); continue; }
      const { mates: ms, opps } = sides(k);
      throwFrom(k, throwAt(k, ms, opps), `keeper:${k.team}`); // hold up: the auto-throw (never at an opponent)
    }

    const carrier = ball.owner ? bodies.get(ball.owner) : undefined;
    if (carrier && carrier.antiSteal <= 0) {
      for (const f of all()) {
        if (f === carrier || f.team === carrier.team) continue;
        const bump = f.downT <= 0 && f.kickLock <= 0 && f.stumbleT <= 0 && f.tackleT <= 0 && f.cooldown <= 0 && !(carrier.shieldT > 0 && approachCos(f, carrier) >= FRONT_COS) && (ball.z || 0) < FOOT_Z && Math.hypot(f.x - ball.x, f.y - ball.y) <= PLAYER_R + BALL_R + 2 && ((ball.x - f.x) * f.fx + (ball.y - f.y) * f.fy) > BUMP_FRONT * Math.hypot(f.x - ball.x, f.y - ball.y); // ran into the ball, facing it
        const tackled = f.tackleT > 0 && (ball.z || 0) < FOOT_Z && inReach(f, { x: f.fx, y: f.fy }, ball);
        if (!tackled && !bump) continue;
        if (tackled) { duel(f, carrier); break; } // one resolution per contact (tackle.js)
        ball.owner = f.id; setTouch(f.id); f.antiSteal = BUMP_GUARD; // walking into the ball takes it
        carrier.kickLock = ROB_LOCK;
        won(f.team);
        buzz(carrier, [60, 40, 60]); buzz(f, 25);
        ctx.broadcastEvent({ t: "steal", x: ball.x, y: ball.y });
        break;
      }
    }

    /** @type {Team | null} */
    let goal = null;
    const owner = ball.owner ? bodies.get(ball.owner) : undefined;
    if (owner) {
      const px = ball.x, py = ball.y;
      carry(ball, owner); // sets the carry point + velocity; then sweep the ball there
      ball.z = ball.vz = 0; // a carried ball is at the player's feet
      ball.touchSid = sid(owner.id); // whoever drives the dribbler owns the touch
      const tx = ball.x, ty = ball.y;
      ball.x = px; ball.y = py;
      const r = carryTo(ball, tx, ty, geo);
      if (r.post) {
        ball.owner = null; owner.kickLock = LOSE_LOCK;
        ctx.broadcastEvent({ t: "post", x: ball.x, y: ball.y });
      }
      goal = r.goal;
      const k = !goal && ball.owner === owner.id
        ? keepers.find((kp) => obstacle(kp) && Math.hypot(ball.x - kp.x, ball.y - kp.y) < KEEPER_R + BALL_R) : undefined;
      if (k) save(k); // dribbling into a keeper: the carried ball is slow, so it's caught
    } else if (!keeperOf(ball.owner)) {
      ball.owner = null;
      const obstacles = /** @type {{ id: string, x: number, y: number, r: number, maxZ?: number }[]} */ (keepers.map(obstacle).filter(Boolean));
      for (const f of all()) { // bodies' feet block a ground ball (a kicker, or a robbed carrier, is exempt briefly)
        if (f.kickLock <= 0 && f.downT <= 0) obstacles.push({ id: `body:${f.id}`, x: f.x, y: f.y, r: PLAYER_R, maxZ: FOOT_Z });
      }
      const r = stepBall(ball, dt, obstacles, geo);
      if (r.post) ctx.broadcastEvent({ t: "post", x: ball.x, y: ball.y });
      if (r.bar) ctx.broadcastEvent({ t: "bar", x: ball.x, y: ball.y });
      if (r.over) { goalKick(r.over); return; }
      const k = keeperOf(r.hit);
      if (k) save(k);
      else if (r.hit?.startsWith("body:")) feetBlock(/** @type {Footballer} */ (bodies.get(r.hit.slice(5))));
      goal = r.goal;
    }

    if (goal) {
      if (match.goal(goal, ball.touchSid ?? "")) { // credit whoever touched it, as recorded at the touch
        ball.vx = ball.vy = 0; ball.owner = null;
        ev?.freeze(); // the goals stay as they were for the celebration and replay; meteors and spotlights stop
        const wasGb = style.gb && style.gb.team === goal;
        const r = St.goal(style, goal); // chain x1.5, or a Gamebreaker goal ends it
        if (wasGb) ctx.broadcastEvent({ t: "gamebreaker", team: goal, on: false });
        else if (r.gain > 0) styleEvent(goal, 0, ball.x, ball.y, { banked: r.gain });
        const sc = humans.get(ball.touchSid ?? "");
        siuu.arm(sc && !sc.bot && sc.team === goal ? sc.id : null); siuuDone = false; // scorer's own phone only
        ctx.broadcastEvent({ t: "goal", team: goal, style: Math.round(r.gain) });
      }
      return;
    }
    if (ball.owner === null) {
      const c = findCapturer(ball, all().filter((f) => f.downT <= 0));
      if (c) capture(c);
    }
    const held = ball.owner ? bodies.get(ball.owner) : undefined;
    if (FILL && held && !held.controlledBy) takeOver(held, null); // a human who was busy takes it once free
  }

  /** @param {number} s */
  function clockText(s) {
    if (match.golden) return "GOLDEN";
    const t = Math.ceil(s);
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  }

  return {
    /** @param {Player} p */
    onPlayerJoin(p) {
      const bot = p.bot === true;
      humans.set(p.id, { id: p.id, name: String(p.name).slice(0, 12), color: p.color, team: provisionalTeam(people()),
        ready: bot, switchedAt: ++seq, joinedAt: seq, dx: 0, dy: 0, body: null, sinceSwitch: Infinity, buzzN: 0, buzzMs: 0, bot, char: p.char ?? null });
      botBalance();
      lineup();
    },

    /** @param {Player} p */
    onPlayerLeave(p) {
      const h = humans.get(p.id);
      if (!h) return;
      humans.delete(p.id);
      const f = bodyOf(h);
      if (f) { f.controlledBy = null; clearActions(f); }
      if (match.phase === "pick") botBalance(); // bots fill the gap now, so pick's end never moves a phone
      else {
        const move = rebalanceAfterLeave(people());
        // a side emptied: send a bot across if that side has one, so no phone loses its body mid-match
        const from = move && (move.team === "red" ? "blue" : "red");
        const bot = from && people().filter((o) => o.bot && o.team === from).sort((x, y) => y.joinedAt - x.joinedAt)[0];
        if (move) applyMove(bot ? { id: bot.id, team: move.team } : move);
      }
      lineup();
      if (match.phase !== "pick" && humans.size < 2) match.finish();
    },

    onInput(p, { dx, dy }) {
      const h = humans.get(p.id); if (!h || h.bot) return; // bots never send input (docs/07 §Bots)
      h.dx = dx; h.dy = dy;
      const body = bodyOf(h);
      if (body) { body.dx = dx; body.dy = dy; } // so an action in the same tick aims with this stick
      if (match.phase !== "pick") return;
      const team = teamFromStick(dx);
      if (team && team !== h.team && phones().filter((o) => o.team === team).length < SIDE_MAX) { // a side holds 2 phones (bots make room)
        h.team = team; h.ready = false; h.switchedAt = ++seq;
        botBalance();
        lineup();
        const f = bodyOf(h); if (f) place(f);
      }
    },

    /** @param {Player} p @param {string} action @param {unknown} [data] */
    onAction(p, action, data) {
      const h = humans.get(p.id);
      if (!h || h.bot || typeof action !== "string" || !ACTIONS.has(action)) return;
      if (action === "shoot" && typeof data !== "boolean") return;
      if (action === "pass" && data !== undefined && typeof data !== "boolean") return;
      const f = bodyOf(h);
      if (action === "trick") { // tap, no data; only in play, only the carrier (or a juggler). In team pick it flips the mode (never readies)
        if (data === undefined && match.phase === "pick") {
          mode = mode === "street" ? "classic" : "street";
          ctx.broadcastEvent({ t: "mode", mode });
        } else if (data === undefined && f && live() && f.downT <= 0) doTrick(f, h.dx, h.dy);
        return;
      }
      if (match.phase === "pick") {
        if (data === false) { if (f) f.charging = f.passing = false; return; } // a release never toggles ready
        h.ready = !h.ready;
        return;
      }
      if (action === "pass" && match.phase === "celebrate" && data !== false) { // the only live input after a goal
        if ((data === undefined || data === true) && siuu.tap(h.id)) {
          siuuDone = true;
          h.buzzN++; h.buzzMs = SIUU_BUZZ;
          ctx.broadcastEvent({ t: "siuu", by: h.id });
        }
        return;
      }
      if (!f) return;
      if (data === false) { // a release always lands, any phase
        if (action === "shoot") { if (f.charging && live()) shoot(f); f.charging = false; }
        if (action === "pass") { if (f.passing && live()) (f.passT >= LOFT_HOLD ? loft : pass)(f); f.passing = false; }
        return;
      }
      if (!live() || f.downT > 0) return;
      if (action === "pass") { // a keeper holding for this phone's team: PASS throws it, the stick aims
        const k = holder();
        if (k && k.team === h.team && holdFor(k) === HOLD_HUMAN && holdFor(k) - k.holding >= MIN_HOLD) {
          throwFrom(k, aimThrow(k, h.dx, h.dy, sides(k).mates), h.id);
          return;
        }
      }
      if (action === "shoot" && f.juggleT > 0 && ball.owner === null && ball.lastTouch === f.id
        && Math.hypot(ball.x - f.x, ball.y - f.y) <= JUGGLE_REACH) { // SHOOT on a juggled ball: a volley
        const a = aim(f);
        f.juggleT = 0;
        const power = St.shotPower(style, f.team, VOLLEY_SPEED);
        kickBy(f, a.x, a.y, power, VOLLEY_VZ);
        buzz(f, 60);
        ctx.broadcastEvent({ t: "kick", power, x: ball.x, y: ball.y, by: sid(f.id) });
        shotTaken(f);
        return;
      }
      if ((action === "shoot" || action === "pass") && canHead(f)) { header(f, action === "shoot"); return; }
      if ((action === "shoot" || action === "pass") && !canReach(f) && ball.owner === null && ball.z > 0
        && Math.hypot(ball.x - f.x, ball.y - f.y) < HEAD_NEAR) { // early press on an incoming high ball
        f.headIntent = HEAD_BUFFER; f.headShot = action === "shoot";
        return;
      }
      if (action === "shoot") { f.charging = true; f.chargeT = 0; }
      else if (action === "pass" && data === true) { f.passing = true; f.passT = 0; }
      else if (action === "pass") pass(f); // no data (bots, old clients): instant ground pass
      else if (action === "tackle") tackle(f);
      else if (action === "switch") manualSwitch(h);
    },

    /** @param {number} dt */
    tick(dt) {
      if (!(dt > 0) || !Number.isFinite(dt)) return; // a bad clock step never corrupts positions
      const from = match.phase;
      const changed = match.step(dt, { canStart: canStart(people()), players: humans.size });
      if (changed) {
        if (from === "celebrate") siuu.disarm();
        if (from === "pick") for (const move of balance(people())) applyMove(move);
        if (changed === "kickoff") {
          if (from === "pick") ev = mode === "street" ? opts.events ?? createEvents(ctx.rng, { first: opts.eventFirst ?? (Number(process.env.COUCH_EVENT_FIRST) || undefined), kinds: opts.eventKinds ?? eventKindsEnv() }) : null;
          else ev?.cancel(); // every later kickoff (after a goal, or into sudden death) ends the event
          geo = GOAL;
          resetFormation();
          ctx.broadcastEvent({ t: "whistle", kind: match.golden && from === "play" ? "golden" : "kickoff" });
        }
        if (changed === "fulltime") {
          ev?.cancel(); geo = GOAL;
          ctx.broadcastEvent({ t: "whistle", kind: "fulltime" });
          const gb = St.end(style);
          if (gb) ctx.broadcastEvent({ t: "gamebreaker", team: gb, on: false });
        }
      }
      if (live()) simulate(dt);
      else if (match.phase === "celebrate") siuu.step(dt);
      if (toastLeft > 0 && (toastLeft -= dt) <= 0) toast = null;
    },

    getState() {
      const score = `${match.score.red}–${match.score.blue}`, clock = clockText(match.clock);
      return {
        phase: match.phase,
        mode,
        ev: ev ? ev.view() : null,
        pickLeft: match.phase === "pick" ? Math.max(0, match.phaseLeft) : 0,
        clock: match.clock,
        golden: match.golden,
        score: { ...match.score },
        pitch: { w: PITCH.w, h: PITCH.h, goal: PITCH.goal, depth: PITCH.depth },
        ball: { x: ball.x, y: ball.y, vx: ball.vx, vy: ball.vy, z: ball.z, vz: ball.vz, owner: sid(ball.owner), touch: ball.touchSid },
        keepers: keepers.map((k) => ({ team: k.team, x: k.x, y: k.y, holding: k.holding > 0 })),
        keeperHold: (() => { const k = holder(); return k && k.holding > 0 ? { team: k.team, left: k.holding } : null; })(),
        players: all().map((f) => {
          const h = f.controlledBy ? humans.get(f.controlledBy) : undefined;
          return {
            id: h ? h.id : f.id, name: h ? h.name : "", color: h ? h.color : null, team: LABEL[f.team], side: f.team,
            ai: !h, role: ROLE[f.slot], number: NUMBER[f.slot], controlledBy: h ? h.id : null,
            x: f.x, y: f.y, fx: f.fx, fy: f.fy, charge: f.charging ? Math.min(1, f.chargeT / CHARGE_FULL) : 0,
            charging: f.charging, ready: h ? h.ready : true, tackling: f.tackleT > 0, shielding: f.shieldT > 0, stumbling: f.stumbleT > 0,
            down: f.downT > 0, trick: f.trickT > 0 ? f.trickKind : null, trickWindow: f.trickWindow, score, clock,
            body: f.id, haptic: h ? { n: h.buzzN, ms: h.buzzMs } : null, look: h ? h.char : soleChar(f.team),
            siuu: h && match.phase === "celebrate" && siuu.armed && h.id === siuu.by ? "Double-tap PASS: SIUU!" : h && siuuDone && match.phase === "celebrate" && h.id === match.lastGoal?.scorer ? "SIUU!" : null,
            passTo: h && ball.owner === f.id && live() ? passPreview(f) : null,
          };
        }),
        bots: people().filter((h) => h.bot).map((h) => ({ id: h.id, name: h.name, side: h.team, ready: h.ready })),
        toast,
        style: St.view(style),
        gamebreaker: style.gb ? { team: style.gb.team, left: style.gb.left } : null,
        lastTrick: lastTrick && { ...lastTrick },
        celebrate: match.phase === "celebrate" && match.lastGoal ? { by: match.lastGoal.scorer || null, team: match.lastGoal.team, siuu: siuuDone } : null,
        lastGoal: match.lastGoal,
        result: match.result,
      };
    },

    isOver() { return match.isOver(); },
    end() { humans.clear(); bodies.clear(); },
    ...(opts.expose ? { sim: { ball, bodies, keepers, get ev() { return ev; } } } : {}), // tests only: the platform passes no opts
  };
}
