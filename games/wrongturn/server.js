// @ts-check
// Wrong Turn server (docs/41): seats, phases, input, the race and the trap in play. Up to 4 karts, people before lobby
// bots, nobody added by the game; people five and up (and anyone who joins mid-race) watch. Seats go round: whoever has
// driven the fewest races in a row sits first.
// Phases: ready → countdown → race → results → ready…, never ending on its own (the host returns to the lobby).
// The trapped side stays out of getState() until the clue, so nothing else may depend on it before then, the bots included.
// The course and the roads live in route.js and road.js, the trap's life in trap.js, the physics in kart.js and bot.js.

import { locate, pointAt } from "./road.js";
import { createKart, placeKart, stepKart, collideKarts, slipstream, addBoost, SUBSTEP } from "./kart.js";
import { createBrain, decide } from "./bot.js";
import { ROADS, pickForks, buildRoute, roadOf, advance, progressOf, toFork, wedge, laneTo } from "./route.js";
import { createTrap, trapperOf, openTrap, chooseSide, lockTrap, passTrap, closeTrap } from "./trap.js";
import { createHaptic, cue, flush } from "./haptics.js";
import { SIGN_AT, LOCK_AT, CLUE_AT, TRAP_S, DEBRIS_LEN, CAUGHT, CLIPPED, TRAP_BOOST, HOME_PACE, COUNTDOWN, DNF_AFTER, RESULTS_LEN, RACE_MAX } from "./tuning.js";

/** @typedef {import('../../shared/contract.js').GameContext} GameContext */
/** @typedef {import('../../shared/contract.js').GameInstance} GameInstance */
/** @typedef {import('../../shared/contract.js').Player} Player */
/** @typedef {import('./kart.js').Kart} Kart */
/** @typedef {import('./route.js').Fork} Fork */
/** @typedef {0 | 1 | -1} Side */
/** What a driver policy is told about a kart: `fork` = the next fork (or the one it is on), `signs` = its signs are up.
 * @typedef {{ pos: number, karts: number, leg: number, fork: number, toFork: number | null, progress: number, signs: boolean }} View */
/** For tests and tools/fair.js: replaces the bots' choices, for every kart.
 * @typedef {{ road: (id: string, fork: number) => 1 | -1, trap: (id: string, fork: number, leaderId: string) => 1 | -1,
 *   pace?: (id: string, view: View) => number }} Policy */
/** Tests only: put a seated kart on a road, moving at `v`; returns the live kart.
 * @typedef {(id: string, leg: number, side: Side, s: number, lateral: number, v?: number) => Kart} Place */
/** One per player in the room; `input` and `haptic` outlive a reseat. `races` = driven in a row, up to the last one.
 * @typedef {{ name: string, color: string, bot: boolean, char?: string, races: number, input: { dx: number, drift: boolean, brake: boolean },
 *   haptic: import('./haptics.js').Haptic }} Member */
/** A seated kart. `choice` = the side it means to take at each fork, `seen` = the `s` last shown to the trap, `ds` = what
 * it drove along its road in this step.
 * @typedef {{ id: string, seat: number, name: string, color: string, bot: boolean, driver: string, member: Member, kart: Kart,
 *   pos: import('./route.js').Pos, brain: import('./bot.js').Brain, choice: (1 | -1)[], progress: number, seen: number, ds: number,
 *   slow: { pace: number, t: number, caught: boolean }, stuckT: number, wrongT: number, ghostT: number, finished: boolean,
 *   time: number | null }} Driver */

export const SEATS = 4;
const CREW = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
const GREY = "#9aa0a6", NAME_MAX = 16, ORDINAL = ["1st", "2nd", "3rd", "4th"];
const GRID_S = 10, LANE = 3.5;          // the grid is level, so no seat starts ahead; m between lanes
const WOBBLE = 0.8;                     // s a caught kart wobbles
const BUMP_DODGE = 3.5;                 // m a bot keeps to the clean side of debris
const STUCK_AFTER = 3, STUCK_V = 2, WRONG_AFTER = 1.5, GHOST_LEN = 1;
const OFF_START = 0.5;                  // m behind the start of a road
const BRAKE_BEFORE_END = 25;            // a finished kart stops before the run-off ends

/** A bot takes its home road half the time; `home` 0 = it has none here. @param {Side} home @param {() => number} rng @returns {1 | -1} */
export const botRoad = (home, rng) => (rng() < 0.5 ? home || 1 : /** @type {1 | -1} */ (-home || -1));
/** A bot traps the leader's home road two times in three. @param {Side} home the leader's @param {() => number} rng @returns {1 | -1} */
export const botTrap = (home, rng) => (home ? (rng() < 2 / 3 ? home : /** @type {1 | -1} */ (-home)) : rng() < 0.5 ? 1 : -1);

/** The side of `fork` that is a character's home road, 0 if neither. @param {Fork} fork @param {string} driver @returns {Side} */
const homeSide = (fork, driver) => (ROADS[fork.left].home === driver ? 1 : ROADS[fork.right].home === driver ? -1 : 0);
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));

/** Two karts on opposite roads of one fork: close together at its ends, but through a wall.
 * @param {import('./route.js').Pos} a @param {import('./route.js').Pos} b */
export const apart = (a, b) => a.leg === b.leg && a.side !== b.side;

/** `opts` are for tests and tools/fair.js only: shorter timers, a fixed course, a driver policy for every kart.
 * `hook` hands a test `place`.
 * @param {GameContext} ctx @param {{ countdown?: number, resultsLen?: number, forks?: Fork[], auto?: Policy, hook?: (place: Place) => void }} [opts] @returns {GameInstance} */
export function createGame(ctx, opts = {}) {
  const COUNT = opts.countdown ?? COUNTDOWN, RESULTS = opts.resultsLen ?? RESULTS_LEN, auto = opts.auto;
  /** Everyone in the room, in join order. @type {Map<string, Member>} */
  const roster = new Map();
  /** The karts, by seat. @type {Driver[]} */
  let karts = [];
  /** @type {"ready" | "countdown" | "race" | "results"} */
  let phase = "ready";
  /** @type {Fork[]} */ let forks = [];
  let route = buildRoute(forks);
  /** @type {import('./trap.js').Trap[]} */ let traps = [];
  /** Per fork: 0 nothing yet, 1 signs up, 2 locked, 3 clue showing. @type {number[]} */ let stage = [];
  /** @type {(string | null)[]} */ let trappers = [];
  /** Per fork, once its trap has caught someone: who set it off and when. Public: the trap is in plain sight by then.
   * @type {({ by: string, id: string, name: string, at: number } | null)[]} */ let catches = [];
  let countdown = 0, raceTime = 0, resultsLeft = 0;
  /** @type {number | null} */ let endsIn = null;
  /** @type {Record<string, boolean>} */ let ready = {};
  /** @type {Record<string, number>} */ const tally = {};
  /** @type {{ id: string, name: string, color: string, driver: string, pos: number, time: number | null }[]} */
  let results = [];

  const isAuto = (/** @type {Driver} */ d) => d.bot || auto !== undefined;
  const roadAt = (/** @type {Driver} */ d) => roadOf(route, d.pos);
  const inFork = (/** @type {Driver} */ d) => route.legs[d.pos.leg].kind === "fork";
  /** Race order: finishers by time, then by distance; level karts stay in seat order. */
  const ranking = () => [...karts].sort((a, b) => (a.finished || b.finished
    ? (a.finished ? /** @type {number} */ (a.time) : Infinity) - (b.finished ? /** @type {number} */ (b.time) : Infinity)
    : b.progress - a.progress));

  /** @param {string} id @param {Member} m @param {number} seat @param {number} count @returns {Driver} */
  function makeDriver(id, m, seat, count) {
    const pos = { leg: 0, side: /** @type {Side} */ (0) }, road = roadOf(route, pos);
    const g = pointAt(road, GRID_S, ((count - 1) / 2 - seat) * LANE), kart = createKart(road, g.x, g.y, g.h);
    return { id, seat, name: m.name, color: m.bot ? GREY : m.color, bot: m.bot, member: m, kart, pos,
      driver: m.char && CREW.includes(m.char) ? m.char : CREW[seat % CREW.length], brain: createBrain(), choice: [],
      progress: progressOf(route, pos, kart), seen: 0, ds: 0, slow: { pace: 1, t: 0, caught: false }, stuckT: 0, wrongT: 0, ghostT: 0,
      finished: false, time: null };
  }

  /** The people in the order they get seats: those in `keep`, then fewest races in a row, then join order. @param {string[]} keep */
  function queue(keep) {
    const waiting = [...roster].filter(([id, m]) => !m.bot && !keep.includes(id)).sort(([, a], [, b]) => a.races - b.races);
    return [...keep, ...waiting.map(([id]) => id)];
  }

  const names = (/** @type {string[]} */ ids) => ids.map((id) => roster.get(id)?.name ?? "");

  /** Seat the room on the grid: people first, who has a seat keeps it, then lobby bots. Only before a race. */
  function reseat() {
    const keep = karts.filter((d) => !d.bot && roster.has(d.id)).map((d) => d.id);
    const bots = [...roster].filter(([, m]) => m.bot).map(([id]) => id), seated = [...queue(keep), ...bots].slice(0, SEATS);
    karts = seated.map((id, seat) => makeDriver(id, /** @type {Member} */ (roster.get(id)), seat, seated.length));
    ready = Object.fromEntries(karts.map((d) => [d.id, ready[d.id] ?? false]));
    botsReady();
  }

  /** A bot is ready once every seated person is. */
  function botsReady() {
    const all = karts.some((d) => !d.bot) && karts.every((d) => d.bot || ready[d.id]);
    for (const d of karts) if (d.bot) ready[d.id] = all;
  }

  function toReady() {
    phase = "ready";
    forks = opts.forks ?? pickForks(ctx.rng);
    route = buildRoute(forks);
    traps = forks.map((_, i) => createTrap(i));
    stage = forks.map(() => 0);
    trappers = forks.map(() => null);
    catches = forks.map(() => null);
    countdown = 0; raceTime = 0; endsIn = null; results = []; ready = {};
    karts = []; // the seats are dealt anew
    reseat();
  }

  function endRace() {
    results = ranking().map((d, i) => ({ id: d.id, name: d.name, color: d.color, driver: d.driver, pos: i + 1, time: d.time }));
    if (results[0] && results[0].time !== null) tally[results[0].id] = (tally[results[0].id] || 0) + 1;
    for (const [id, m] of roster) m.races = karts.some((d) => d.id === id) ? m.races + 1 : 0; // only a finished race counts
    phase = "results";
    resultsLeft = RESULTS;
  }

  /** The signs of fork `n` are up: the job goes out, and every driven kart picks its road. @param {number} n @param {Driver[]} order */
  function showSigns(n, order) {
    const id = trapperOf(order), trapper = karts.find((d) => d.id === id);
    const leader = /** @type {Driver} */ (order.find((d) => !d.finished));
    if (trapper && openTrap(traps[n], trapper.id)) {
      trappers[n] = trapper.name;
      cue(trapper.member.haptic, "job");
      if (isAuto(trapper)) chooseSide(traps[n], trapper.id, auto?.trap(trapper.id, n, leader.id) ?? botTrap(homeSide(forks[n], leader.driver), ctx.rng));
    }
    for (const d of karts) if (isAuto(d)) d.choice[n] = auto?.road(d.id, n) ?? botRoad(homeSide(forks[n], d.driver), ctx.rng);
  }

  /** Signs, lock and clue by the leading kart's distance to each fork (each once), and closing what everyone has passed. */
  function marks() {
    const order = ranking(), leader = order.find((d) => !d.finished);
    traps.forEach((trap, n) => {
      const d = leader ? route.legs[2 * n + 1].base - leader.progress : Infinity;
      if (stage[n] === 0 && d <= SIGN_AT) { stage[n] = 1; showSigns(n, order); }
      if (stage[n] === 1 && d <= LOCK_AT) { stage[n] = 2; lockTrap(trap, ctx.rng); }
      if (stage[n] === 2 && d <= CLUE_AT) stage[n] = 3;
      if (trap.phase !== "gone" && karts.every((k) => k.finished || k.pos.leg > 2 * n + 1)) closeTrap(trap);
    });
  }

  /** Bots stay close to the leading person. @param {Driver} d @param {Driver[]} order */
  function paceOf(d, order) {
    if (auto?.pace) {
      const leg = route.legs[d.pos.leg];
      return auto.pace(d.id, { pos: order.indexOf(d) + 1, karts: karts.length, leg: d.pos.leg, fork: leg.fork,
        toFork: toFork(route, d.pos, d.kart), progress: d.progress, signs: (stage[leg.fork] ?? 0) > 0 });
    }
    const person = d.bot ? order.find((o) => !o.bot && !o.finished) : undefined;
    return person ? clamp(1 + (person.progress - 6 - d.progress) / 300, 0.9, 1.04) : 1;
  }

  /** The intent of an AI-driven kart. @param {Driver} d @param {number} h */
  function think(d, h) {
    const road = roadAt(d), k = d.kart, leg = route.legs[d.pos.leg];
    let other = null, near = 40;
    for (const o of karts) {
      if (o === d || o.finished || o.pos.leg !== d.pos.leg || o.pos.side !== d.pos.side) continue;
      const dist = Math.hypot(o.kart.x - k.x, o.kart.y - k.y);
      if (dist < near) { near = dist; other = o.kart; }
    }
    const trap = leg.kind === "fork" ? traps[leg.fork] : null, choice = d.choice[leg.fork];
    const dodge = trap && trap.debris !== 0 && trap.side === d.pos.side && k.s < TRAP_S + DEBRIS_LEN ? -trap.debris * BUMP_DODGE : undefined;
    return decide(d.brain, k, road, other, h, { lane: dodge ?? (choice ? laneTo(route, d.pos, k, choice) : undefined) });
  }

  /** Wedge, physics and handover for one kart. @param {Driver} d @param {Driver[]} order @param {number} h */
  function drive(d, order, h) {
    const k = d.kart, m = d.member.input;
    const input = d.finished ? { dx: 0, gas: false, drift: false, brake: k.v > 1 && roadAt(d).length - k.s < BRAKE_BEFORE_END }
      : isAuto(d) ? think(d, h) : { dx: m.dx, gas: !m.brake, drift: m.drift, brake: m.brake };
    const home = inFork(d) && ROADS[/** @type {import('./route.js').RoadId} */ (roadAt(d).id)].home === d.driver ? HOME_PACE : 1;
    const slowed = d.slow.t > 0;
    const pace = home * (slowed ? d.slow.pace : 1) * paceOf(d, order);
    d.slow.t = Math.max(0, d.slow.t - h);
    wedge(route, d.pos, k);
    const before = k.s;
    for (const e of stepKart(k, input, { road: roadAt(d), pace }, h)) {
      if (e.t === "wall") cue(d.member.haptic, "wall");
      else if (e.t === "drift") cue(d.member.haptic, "drift");
      else if (e.t === "boost" && !slowed) cue(d.member.haptic, "boost");
    }
    if (slowed) k.boost = 0;
    d.ds = k.s - before;
    if (!d.finished) d.stuckT = Math.hypot(k.v, k.lat) < STUCK_V && input.gas ? d.stuckT + h : 0;
    if (advance(route, d.pos, k)) { d.seen = 0; d.brain.hint = k.hint; }
  }

  /** The trap under a kart on a fork road. @param {Driver} d */
  function spring(d) {
    const s0 = d.seen, k = d.kart;
    d.seen = k.s;
    if (d.finished || !inFork(d)) return;
    const trap = traps[route.legs[d.pos.leg].fork];
    const got = passTrap(trap, { id: d.id, side: d.pos.side, s0, s1: k.s, lateral: k.lateral });
    if (!got) return;
    d.slow = { ...(got === "caught" ? CAUGHT : CLIPPED), caught: got === "caught" };
    k.boost = 0;
    cue(d.member.haptic, got === "caught" ? "caught" : "wall");
    if (got !== "caught") return;
    k.spin = WOBBLE;
    catches[trap.fork] = { by: /** @type {string} */ (trap.trapper), id: d.id, name: d.name, at: raceTime };
    const trapper = karts.find((o) => o.id === trap.trapper);
    if (trapper && !trapper.finished && trapper.slow.t <= 0) { addBoost(trapper.kart, "trap", TRAP_BOOST); cue(trapper.member.haptic, "boost"); }
  }

  /** Stuck, or turned round: back on the middle of its own road at the same distance. @param {Driver} d @param {number} h */
  function recover(d, h) {
    d.ghostT = Math.max(0, d.ghostT - h);
    if (d.finished) return;
    const k = d.kart, road = roadAt(d), start = road.samples[0], fast = Math.hypot(k.v, k.lat) > 1;
    // behind the start `s` stays 0, so there only the direction of travel can tell which way it is going
    const off = k.s <= 0 && (k.x - start.x) * start.tx + (k.y - start.y) * start.ty < -OFF_START;
    const [c, s] = [Math.cos(k.h), Math.sin(k.h)];
    const back = off ? (k.v * c - k.lat * s) * start.tx + (k.v * s + k.lat * c) * start.ty < 0 : d.ds < 0 || (d.ds === 0 && d.wrongT > 0);
    d.wrongT = fast && back ? d.wrongT + h : 0;
    if (d.stuckT < STUCK_AFTER - 1e-9 && d.wrongT < WRONG_AFTER - 1e-9) return;
    const p = pointAt(road, k.s, 0);
    placeKart(k, road, p.x, p.y, p.h, k.hint);
    d.seen = k.s; d.stuckT = d.wrongT = 0; d.ghostT = GHOST_LEN;
    d.brain = createBrain();
  }

  /** Bumps and slipstream, then each kart's place on its road again: a push moves it. @param {number} h */
  function contacts(h) {
    const live = karts.filter((d) => !d.finished && d.ghostT <= 0), of = (/** @type {Kart} */ k) => /** @type {Driver} */ (live.find((d) => d.kart === k));
    for (const k of slipstream(live.map((d) => d.kart), h, (a, b) => apart(of(a).pos, of(b).pos))) {
      const d = of(k);
      if (d.slow.t > 0) k.boost = 0; else cue(d.member.haptic, "boost");
    }
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) if (!apart(live[i].pos, live[j].pos)) collideKarts(live[i].kart, live[j].kart);
    for (const d of karts) {
      const loc = locate(roadAt(d), d.kart.x, d.kart.y, d.kart.hint);
      d.kart.s = loc.s; d.kart.lateral = loc.lateral; d.kart.hint = loc.i;
    }
  }

  /** One physics step for every kart, ending at race time `raceTime`. @param {number} h @param {number} now */
  function substep(h, now) {
    const order = ranking(), was = karts.map((d) => d.progress); // before anyone drives: the finish is timed between the two
    for (const d of karts) drive(d, order, h);
    for (const d of karts) d.progress = progressOf(route, d.pos, d.kart);
    for (const d of ranking()) spring(d); // in race order: the first kart over an armed trap is the one caught
    for (const d of karts) recover(d, h);
    contacts(h);
    for (const [i, d] of karts.entries()) {
      d.progress = progressOf(route, d.pos, d.kart);
      if (d.finished || d.progress < route.finish) continue;
      d.finished = true;
      d.time = now - h * clamp((d.progress - route.finish) / (d.progress - was[i] || 1), 0, 1); // where in the step it crossed
      cue(d.member.haptic, "finish");
    }
    marks();
  }

  /** @param {number} dt */
  function step(dt) {
    if (phase === "ready") {
      if (karts.length >= 2 && karts.some((d) => !d.bot) && karts.every((d) => ready[d.id])) { phase = "countdown"; countdown = COUNT; }
      return;
    }
    if (phase === "countdown") {
      countdown -= dt;
      if (countdown > 1e-9) return;
      countdown = 0; phase = "race";
      for (const d of karts) cue(d.member.haptic, "go");
      return;
    }
    if (phase === "results") {
      resultsLeft -= dt;
      if (resultsLeft <= 1e-9) toReady();
      return;
    }
    const n = Math.max(1, Math.ceil(dt / SUBSTEP - 1e-9)), h = dt / n;
    for (let i = 0; i < n; i++) { raceTime += h; substep(h, raceTime); }
    if (!karts.some((d) => d.finished) && endsIn === null) {
      if (raceTime >= RACE_MAX - 1e-9) endRace(); // nobody is getting there: the watchers have waited long enough
      return;
    }
    endsIn = endsIn === null ? DNF_AFTER : endsIn - dt;
    if (endsIn <= 1e-9 || karts.every((d) => d.finished)) endRace();
  }

  /** The line at the top of a phone: the job, or that it is done. Never which side. @param {string} id */
  function trapText(id) {
    const open = traps.find((t) => t.trapper === id && t.phase === "choosing" && !t.side);
    if (open) return `YOU'RE LAST! ◀ ${ROADS[forks[open.fork].left].name} or ${ROADS[forks[open.fork].right].name} ▶`;
    return traps.some((t) => t.trapper === id && (t.phase === "choosing" || t.phase === "armed")) ? "TRAP SET" : "";
  }

  opts.hook?.((id, leg, side, s, lateral, v = 0) => {
    const d = /** @type {Driver} */ (karts.find((k) => k.id === id));
    Object.assign(d.pos, { leg, side });
    const road = roadAt(d), p = pointAt(road, s, lateral);
    placeKart(d.kart, road, p.x, p.y, p.h);
    d.kart.v = v; d.seen = d.kart.s; d.progress = progressOf(route, d.pos, d.kart);
    return d.kart;
  });

  toReady();

  return {
    onPlayerJoin(p) {
      const old = roster.get(p.id);
      roster.set(p.id, { name: String(p.name ?? "").slice(0, NAME_MAX), color: p.color, bot: p.bot === true, char: p.char,
        races: old?.races ?? 0, input: old?.input ?? { dx: 0, drift: false, brake: false }, haptic: old?.haptic ?? createHaptic() });
      if (phase === "ready") reseat(); // otherwise they watch until the next race
    },

    onPlayerLeave(p) {
      if (!roster.delete(p.id)) return;
      if (phase === "ready") { reseat(); return; }
      karts = karts.filter((d) => d.id !== p.id); // nobody takes the kart over
      delete ready[p.id];
      if (!karts.some((d) => !d.bot)) toReady();
      else if (karts.length < 2) traps.forEach(closeTrap); // the last one drives on without traps
    },

    onInput(p, input) {
      const m = roster.get(p.id);
      if (m && !m.bot && Number.isFinite(input?.dx)) m.input.dx = clamp(input.dx, -1, 1);
    },

    onAction(p, action, data) {
      const m = roster.get(p.id), d = karts.find((k) => k.id === p.id);
      if (!m || m.bot) return;
      if (action === "left" || action === "right") {
        const trap = traps.find((t) => t.phase === "choosing" && t.trapper === p.id);
        if (data === undefined && phase === "race" && d && trap) chooseSide(trap, p.id, action === "left" ? 1 : -1);
        return;
      }
      if ((action !== "drift" && action !== "brake") || typeof data !== "boolean") return;
      const fresh = data && !m.input[action];
      m.input[action] = data;
      if (action === "drift" && fresh && phase === "ready" && d) { ready[p.id] = !ready[p.id]; botsReady(); }
    },

    tick(dt) {
      step(dt);
      for (const m of roster.values()) flush(m.haptic);
    },

    getState() {
      const racing = phase === "race" || phase === "results";
      const order = racing ? ranking() : [];
      return {
        phase, countdown, raceTime, endsIn,
        forks: forks.map((f) => ({ ...f })),
        // never the trap itself: `side` is the secret until it goes off
        traps: traps.map((t, n) => ({ phase: t.phase, trapper: trappers[n], clue: t.phase === "armed" && stage[n] === 3 ? t.side : 0,
          debris: t.debris, side: t.debris ? t.side : 0, got: catches[n] })),
        karts: karts.map((d) => {
          const k = d.kart;
          return {
            id: d.id, name: d.name, color: d.color, driver: d.driver, human: !d.bot,
            x: k.x, y: k.y, z: k.z, h: k.h, v: k.v, steer: k.steer, bank: k.bank, pitch: k.pitch, air: k.air, vz: k.vz,
            drift: k.drift, driftTier: k.driftTier, boost: k.boost, spin: k.spin, ghost: d.ghostT > 0,
            leg: d.pos.leg, side: d.pos.side, s: k.s, toFork: toFork(route, d.pos, k),
            pos: order.indexOf(d) + 1, finished: d.finished, time: d.time, caught: d.slow.caught && d.slow.t > 0,
          };
        }),
        ready: { ...ready }, tally: { ...tally }, results,
        // who watched this one and drives the next, and who then sits out
        next: phase === "results" ? names(queue([]).slice(0, SEATS).filter((id) => !karts.some((d) => d.id === id))) : [],
        out: phase === "results" ? names(queue([]).slice(SEATS)) : [],
        players: [...roster].map(([id, m]) => {
          const d = karts.find((k) => k.id === id);
          return {
            id, name: m.name, color: m.color, pos: d ? ORDINAL[order.indexOf(d)] ?? "" : m.bot ? "" : "watching",
            trap: d && !m.bot ? trapText(id) : "", haptic: m.bot ? null : { n: m.haptic.n, ms: m.haptic.ms }, bot: m.bot,
          };
        }),
      };
    },

    isOver() { return false; },
    end() { karts = []; roster.clear(); },
  };
}
