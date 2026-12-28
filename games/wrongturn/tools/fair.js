// @ts-check
// Robots check that Wrong Turn is fair (docs/41 §8): races without a screen, through the real game.
//   node games/wrongturn/tools/fair.js [races=800] [--seed=0] [--all]
// Prints a table with PASS or FAIL per check (exit code 1 on a FAIL); --all adds numbers for information. Everything is seeded by
// the race number, so a run repeats exactly; --seed shifts the race numbers, for races the numbers were not tuned on. The batches run on worker threads; the solo measurements on the main one.
// Every kart is a person under the game's `auto` policy, so "the last person traps" applies to all four.

import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { createGame, botRoad, botTrap } from "../server.js";
import { ROADS, buildRoute, roadOf, laneTo } from "../route.js";
import { pointAt, wallAt, indexAt } from "../road.js";
import { createBrain, decide } from "../bot.js";
import { SIGN_AT, TRAP_S, DEBRIS_LEN, CAUGHT, TRAP_BOOST, HOME_PACE, DNF_AFTER, RACE_MAX } from "../tuning.js";

/** @typedef {import('../route.js').Fork} Fork */
/** How the hanging-back kart goes about it: it slows to `hold` on the shared road before each fork in `forks` (0 = the
 * first), and with `before` on the fork road before that too, until it is `behind` m behind every other kart or that
 * fork's signs are up. `cheap` = only when it is already third or fourth with at most 30 m back to the last of the others.
 * `dodge` = as the trapper it takes the road it did not trap.
 * @typedef {{ forks: number[], before: boolean, hold: number, behind: number, cheap: boolean, dodge: boolean }} Strategy */
/** What one race of a batch is: the characters by seat, the seat of the kart that hangs back (−1 = none) and how.
 * @typedef {{ n: number, chars: string[], hanger: number, how: Strategy | null }} Spec */
/** `off` = the furthest a kart's middle got past the barrier or past an end of its road (m), `follow` = the karts that
 * reached a sprung trap's road after the catch: how long after (s) and whether they hit the debris.
 * `jobs` = the forks at which the hanger was the trapper, `lateJobs` = the same among the last two.
 * @typedef {{ finished: boolean, off: number, winner: number, snaps: boolean, place: number, jobs: number, lateJobs: number,
 *   sprung: number, forks: number, leads: number, lastWon: boolean, follow: { after: number, clipped: boolean }[] }} Result */

const DT = 1 / 30, FINE = 1 / 60, SEATS = 4;
const PLAIN = ["riot", "riot", "riot", "riot"];       // nobody has a home road
const PAIRS = [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2]]; // the seats the two Snaps get
const CHEAP = 30;                                     // m: the most a `cheap` hanger gives away to get last
// The three strongest ways of hanging back that a sweep found over where (every fork, the last two, the last, the first;
// shared road only or the fork road before it too), how hard (0.95 to 0.6), how close (5 or 1 m) and when (always or only
// when cheap). All hold back for the last two forks only, from the fork road before, and only when it is cheap. They are
// too close to tell apart, so all three are checked and the worst one is judged (docs/41 §8: hanging back must not pay).
/** @param {number} hold @param {number} behind @returns {[string, Strategy]} */
const lastTwo = (hold, behind) => [`at ${hold}, until ${behind} m behind`, { forks: [3, 4], before: true, hold, behind, cheap: true, dodge: true }];
const HANGING = [lastTwo(0.8, 5), lastTwo(0.85, 5), lastTwo(0.9, 1)];
const OFF_START = 0.5;                                // m past an end of its road before the game calls it wrong
const HANG_RACES = 1600, HANG_MOST = 0.28;            // races per way of hanging back; the win share it may not pass
/** A measuring loop that the game never ends must not run for ever. @param {number} t seconds of race */
const inTime = (t) => { if (t > RACE_MAX + DNF_AFTER) throw new Error(`a measuring run is still going after ${t.toFixed(0)} s`); };
/** @type {Fork[]} */ const COURSES = [{ left: "sewer", right: "roofs" }, { left: "roofs", right: "sewer" }];

/** @param {number} a */
const seeded = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** @param {number} i */
const person = (i, char = "riot") => ({ id: `k${i}`, name: `k${i}`, slot: i, color: "#888888", char, bot: false });
const mean = (/** @type {number[]} */ a) => a.reduce((s, v) => s + v, 0) / a.length;

/** A game with one person per character, taken up to the first tick of the race.
 * @param {string[]} chars @param {() => number} rng @param {Parameters<typeof createGame>[1]} opts */
function start(chars, rng, opts) {
  const players = chars.map((c, i) => person(i, c));
  const game = createGame({ roomCode: "FAIR", players: () => players, broadcastEvent: () => {}, rng, now: () => 0 }, { countdown: 0, ...opts });
  for (const p of players) game.onPlayerJoin(p);
  for (const p of players) { game.onAction(p, "drift", true); game.onAction(p, "drift", false); }
  const state = () => /** @type {any} */ (game.getState());
  while (state().phase !== "race") game.tick(FINE);
  return { game, state, players };
}

/** Each takes its home road half the time and traps the leader's home road two times in three.
 * @param {string[]} chars @param {() => Fork[]} forks @param {() => number} rng */
function choices(chars, forks, rng) {
  const home = (/** @type {number} */ fork, /** @type {string} */ id) => {
    const f = forks()[fork], c = chars[Number(id.slice(1))];
    return /** @type {0 | 1 | -1} */ (ROADS[f.left].home === c ? 1 : ROADS[f.right].home === c ? -1 : 0);
  };
  return { road: (/** @type {string} */ id, /** @type {number} */ fork) => botRoad(home(fork, id), rng),
    trap: (/** @type {string} */ _id, /** @type {number} */ fork, /** @type {string} */ leader) => botTrap(home(fork, leader), rng) };
}

/** One whole race of four. @param {Spec} spec @returns {Result} */
export function race({ n, chars, hanger, how }) {
  const seed = Math.imul(n + 1, 0x9e3779b1), dice = seeded(seed ^ 0x55555555), rng = seeded(seed ^ 0x2222);
  /** A pace per kart and leg, 0.98 to 1, so equal robots do not tie. */
  const paces = chars.map(() => Array.from({ length: 16 }, () => 0.98 + 0.02 * dice()));
  /** @type {Record<string, number>} */ const at = {};
  /** The leader's progress at which each fork's signs go up. */ let signsAt = /** @type {number[]} */ ([]);
  let forks = /** @type {Fork[]} */ ([]);
  const pace = (/** @type {string} */ id, /** @type {import('../server.js').View} */ view) => {
    const i = Number(id.slice(1));
    at[id] = view.progress;
    if (i === hanger && how) {
      const others = Object.entries(at).filter(([o]) => o !== id).map(([, p]) => p);
      const lead = Math.max(view.progress, ...others), low = Math.min(...others);
      const fork = how.forks.find((f) => lead < signsAt[f]); // the next one it wants the job for
      if (fork !== undefined && (view.leg === 2 * fork || (how.before && view.leg === 2 * fork - 1))
        && others.length === chars.length - 1 && low - view.progress < how.behind
        && (!how.cheap || (others.filter((p) => p > view.progress).length >= 2 && view.progress - low <= CHEAP))) return how.hold;
    }
    return paces[i][view.leg];
  };
  const picks = choices(chars, () => forks, rng), mine = /** @type {(1 | -1)[]} */ ([]); // the hanger's own traps
  const auto = {
    road: (/** @type {string} */ id, /** @type {number} */ fork) => {
      const side = picks.road(id, fork); // always drawn, so `dodge` changes nothing else in the race's luck
      return how?.dodge && id === `k${hanger}` && mine[fork] ? /** @type {1 | -1} */ (-mine[fork]) : side;
    },
    trap: (/** @type {string} */ id, /** @type {number} */ fork, /** @type {string} */ leader) => {
      const side = picks.trap(id, fork, leader);
      if (id === `k${hanger}`) mine[fork] = side;
      return side;
    },
    pace,
  };
  const m = start(chars, seeded(seed), { auto });
  let s = m.state();
  forks = s.forks;
  const route = buildRoute(forks);
  signsAt = forks.map((_, f) => route.legs[2 * f + 1].base - SIGN_AT);

  let off = 0, leader = "", leads = 0, lastAt5 = "";
  /** @type {(number | null)[]} */ const sprungAt = forks.map(() => null);
  /** @type {Map<string, { fork: number, after: number, clipped: boolean }>} */ const follow = new Map();
  const before = new Map();
  while (s.phase === "race") {
    m.game.tick(DT);
    s = m.state();
    s.traps.forEach((/** @type {any} */ t, /** @type {number} */ f) => { if (t.debris && sprungAt[f] === null) sprungAt[f] = s.raceTime; });
    for (const k of s.karts) {
      const road = roadOf(route, k), p = pointAt(road, k.s, 0);
      const lateral = (k.y - p.y) * Math.cos(p.h) - (k.x - p.x) * Math.sin(p.h); // not locate(): it is most of a run's time
      const side = Math.abs(lateral) - wallAt(road, { i: indexAt(road, k.s), s: k.s }, lateral < 0 ? -1 : 1);
      const along = (k.x - p.x) * Math.cos(p.h) + (k.y - p.y) * Math.sin(p.h);
      const past = k.s <= 0 || k.s >= road.length ? Math.abs(along) - OFF_START : 0; // behind its start or past its end
      off = Math.max(off, side, past);
      if (k.pos === 1 && k.id !== leader) { if (leader) leads++; leader = k.id; }
      const was = before.get(k.id);
      before.set(k.id, { leg: k.leg, s: k.s });
      if (k.leg % 2 !== 1) continue;
      const f = (k.leg - 1) / 2, t = s.traps[f], when = sprungAt[f], key = `${f}:${k.id}`;
      if (when === null || k.side !== t.side || k.name === t.trapper) continue;
      // reached the trap after it went off (the kart that set it off got there as it did)
      if (was?.leg === k.leg && was.s < TRAP_S && k.s >= TRAP_S && s.raceTime - when > DT + 1e-9) follow.set(key, { fork: f, after: s.raceTime - when, clipped: false });
      const got = follow.get(key);
      if (got && k.s >= TRAP_S && k.s <= TRAP_S + DEBRIS_LEN && (lateral < 0 ? -1 : 1) === t.debris) got.clipped = true;
    }
    if (!lastAt5 && s.traps[forks.length - 1].trapper) lastAt5 = s.traps[forks.length - 1].trapper;
  }
  const order = s.results, me = `k${hanger}`;
  return {
    finished: order.every((/** @type {any} */ r) => r.time !== null), off,
    winner: Number(order[0].id.slice(1)), snaps: order[0].driver === "snaps",
    place: order.findIndex((/** @type {any} */ r) => r.id === me) + 1,
    jobs: s.traps.filter((/** @type {any} */ t) => t.trapper === me).length,
    lateJobs: s.traps.slice(-2).filter((/** @type {any} */ t) => t.trapper === me).length,
    sprung: s.traps.filter((/** @type {any} */ t) => t.debris).length, forks: forks.length, leads,
    lastWon: order[0].name === lastAt5, follow: [...follow.values()].map(({ after, clipped }) => ({ after, clipped })),
  };
}

/** Four equal karts, nobody hanging back. @param {number} n @returns {Spec} */
export const equal = (n) => ({ n, chars: PLAIN, hanger: -1, how: null });
/** One against three equals who hang back on purpose; the seat rotates. @param {number} n @returns {Spec} */
export const hanging = (n, how = HANGING[0][1]) => ({ ...equal(n), hanger: n % SEATS, how });
/** Two Snaps against two Darts, every pair of seats in turn. @param {number} n @returns {Spec} */
export const duel = (n) => ({ ...equal(n), chars: [0, 1, 2, 3].map((i) => (PAIRS[n % 6].includes(i) ? "snaps" : "dart")) });
/** The hanging back again, with two Snaps and two Darts: every pair with every seat. @param {number} n @returns {Spec} */
export const hangingHome = (n) => ({ ...duel(n), hanger: Math.floor(n / 6) % SEATS, how: HANGING[0][1] });

/** Seconds a kart of this character, alone on the course, spends on the fork road on `side`.
 * @param {string} char @param {Fork} fork @param {1 | -1} side */
export function forkTime(char, fork, side) {
  const m = start([char, "riot"], seeded(1), { forks: [fork], auto: { road: () => side, trap: () => 1 } });
  m.game.onPlayerLeave(m.players[1]);
  let t = 0, enter = 0;
  for (;;) {
    m.game.tick(FINE);
    inTime(t += FINE);
    const k = m.state().karts[0];
    if (k.leg === 1 && !enter) enter = t - k.s / k.v;
    if (k.leg === 2) return t - k.s / k.v - enter;
  }
}

/** Race time of a leading kart with a trap on its own road, or on the other one; the trapper follows far behind.
 * @param {Fork} fork @param {1 | -1} side the leader's @param {boolean} caught */
function leaderTime(fork, side, caught) {
  const other = side > 0 ? -1 : 1;
  const m = start(["riot", "riot"], seeded(1), { forks: [fork], auto: { road: (id) => (id === "k0" ? side : other),
    trap: () => (caught ? side : other), pace: (id) => (id === "k0" ? 1 : 0.6) } });
  let s = m.state(), slowed = false, t = 0; // its own clock: the game resets raceTime
  while (!s.karts[0].finished) { m.game.tick(FINE); s = m.state(); slowed ||= s.karts[0].caught; inTime(t += FINE); }
  if (slowed !== caught) throw new Error(`the trap ${caught ? "missed" : "caught"} the leader`);
  return /** @type {number} */ (s.karts[0].time);
}

/** The first three checks: each road, both sides of the fork. */
export function solo() {
  const runs = COURSES.flatMap((fork) => /** @type {const} */ ([1, -1]).map((side) => ({ fork, side, road: side > 0 ? fork.left : fork.right })));
  const times = (/** @type {string} */ char, /** @type {string} */ road) => mean(runs.filter((r) => r.road === road).map((r) => forkTime(char, r.fork, r.side)));
  const sewer = times("riot", "sewer"), roofs = times("riot", "roofs");
  return {
    sewer, roofs,
    snaps: sewer - times("snaps", "sewer"), dart: roofs - times("dart", "roofs"),
    caught: runs.map((r) => leaderTime(r.fork, r.side, true) - leaderTime(r.fork, r.side, false)),
  };
}

/** @param {ReturnType<typeof solo>} m @returns {{ name: string, value: string, pass: boolean }[]} */
export function soloChecks(m) {
  const within = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => v >= lo && v <= hi;
  return [
    { name: "Two roads, no home road: within 0.3 s", value: `sewer ${m.sewer.toFixed(2)} s, rooftops ${m.roofs.toFixed(2)} s`, pass: Math.abs(m.sewer - m.roofs) <= 0.3 },
    { name: "Home road saves 0.5 to 0.9 s", value: `Snaps ${m.snaps.toFixed(2)} s, Dart ${m.dart.toFixed(2)} s`, pass: within(m.snaps, 0.5, 0.9) && within(m.dart, 0.5, 0.9) },
    { name: "Being caught costs 1.7 to 2.3 s", value: `${Math.min(...m.caught).toFixed(2)} to ${Math.max(...m.caught).toFixed(2)} s`, pass: m.caught.every((c) => within(c, 1.7, 2.3)) },
  ];
}

/** Seconds lost by a kart at 30 m/s that changes its mind just before the fork: `d` m before it, `lat` m on the wrong side
 * of the middle, heading `angle` rad across. Against the same kart already on the road it takes. A sharp stick-only
 * driver; a person steers worse. */
export function wedgeLoss() {
  const time = (/** @type {number} */ d, /** @type {number} */ lat, /** @type {number} */ angle) => {
    /** @type {import('../server.js').Place} */ let place = () => { throw new Error("no hook"); };
    const m = start(["riot", "riot"], seeded(1), { forks: [COURSES[0]], hook: (p) => { place = p; } });
    m.game.onPlayerLeave(m.players[1]);
    const route = buildRoute(m.state().forks), brain = createBrain(), len = roadOf(route, { leg: 0, side: 0 }).length;
    const live = place("k0", 0, 0, len - d, lat, 30);
    live.h += angle;
    let t = 0;
    for (;;) { // the target side is the left one
      const k = m.state().karts[0];
      if (k.leg === 1 && k.s >= 300) return t - (k.s - 300) / k.v;
      const me = { ...k, hint: -1 };
      const input = decide(brain, me, roadOf(route, k), null, FINE, { lane: laneTo(route, k, me, 1) });
      m.game.onInput(m.players[0], { dx: input.dx, dy: 0, ax: 0, ay: 0 });
      m.game.tick(FINE);
      inTime(t += FINE);
    }
  };
  /** @type {number[]} */ const lost = [];
  for (const d of [3, 6, 9, 12]) {
    const straight = time(d, 3.5, 0);
    for (const lat of [-0.5, -1.5, -2.5]) for (const angle of [0.3, 0.4, 0.5, 0.6]) lost.push(time(d, lat, angle) - straight);
  }
  return lost.sort((a, b) => a - b);
}

/** Run the races on `threads` workers, one race at a time each. @param {Spec[]} specs @param {number} threads @returns {Promise<Result[]>} */
async function batch(specs, threads) {
  /** @type {Result[]} */ const out = new Array(specs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(threads, specs.length) }, () => new Promise((done, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: "fair" });
    let i = -1;
    const feed = () => { if (next >= specs.length) { w.terminate().then(done); return; } i = next++; w.postMessage(specs[i]); };
    w.on("message", (r) => { out[i] = r; feed(); });
    w.on("error", fail);
    feed();
  })));
  return out;
}

const pct = (/** @type {number} */ v) => `${(100 * v).toFixed(1)} %`;
const share = (/** @type {number} */ k, /** @type {number} */ n) => (n ? `${pct(k / n)} (${k} of ${n})` : "none");

/** @param {Result[]} list @param {Spec[]} specs */
function hangStats(list, specs) {
  const n = list.length, wins = list.filter((r, i) => r.winner === specs[i].hanger).length, p = wins / n;
  return { n, wins: p, err: 2 * Math.sqrt((p * (1 - p)) / n), place: mean(list.map((r) => r.place)),
    job: list.reduce((a, r) => a + r.jobs, 0) / list.reduce((a, r) => a + r.forks, 0),
    lateJob: list.reduce((a, r) => a + r.lateJobs, 0) / (2 * n) };
}
/** @param {ReturnType<typeof hangStats>} h */
const hangLine = (h) => `wins ${pct(h.wins)} ± ${pct(h.err)}, average place ${h.place.toFixed(2)}, had the job at ${pct(h.job)} of all forks and ${pct(h.lateJob)} of the last two`;
/** The win share and how far it is from a fair quarter. @param {ReturnType<typeof hangStats>} h */
const fromQuarter = (h) => `${(100 * (h.wins - 0.25)).toFixed(1)} ± ${(100 * h.err).toFixed(1)} points from 25 %`;

async function main() {
  const args = process.argv.slice(2), began = Date.now(), all = args.includes("--all");
  const rest = args.filter((a) => a !== "--all" && !a.startsWith("--seed=")), seed = Number(args.find((a) => a.startsWith("--seed="))?.slice(7) ?? 0);
  const races = Number(rest[0] ?? 800), hangRaces = rest.length ? races : HANG_RACES;
  if (rest.length > 1 || !Number.isInteger(races) || races < 1 || !Number.isInteger(seed) || seed < 0) throw new Error("usage: fair.js [races] [--seed=offset] [--all]");
  const threads = Math.max(1, Math.min(12, availableParallelism() - 2));
  /** Every race run, for the last check. @type {Result[]} */ const ran = [];
  const run = async (/** @type {(n: number) => Spec} */ make, /** @type {number} */ count) => {
    const specs = Array.from({ length: count }, (_, n) => make(seed + n)), list = await batch(specs, threads);
    ran.push(...list);
    return { specs, list };
  };
  const checks = soloChecks(solo());
  /** @type {{ name: string, h: ReturnType<typeof hangStats> }[]} */ const hung = [];
  for (const [name, how] of HANGING) {
    const r = await run((n) => hanging(n, how), hangRaces);
    hung.push({ name, h: hangStats(r.list, r.specs) });
  }
  const worst = Math.max(...hung.map((w) => w.h.wins));
  const duels = await run(duel, races), snaps = duels.list.filter((r) => r.snaps).length / races;
  checks.push(
    { name: `Hanging back wins at most ${Math.round(HANG_MOST * 100)} %, the worst of three ways, ${hangRaces} races each`,
      value: [`worst ${pct(worst)}`, ...hung.map((w) => `        ${w.name}: ${hangLine(w.h)}; ${fromQuarter(w.h)}`)].join("\n"), pass: worst <= HANG_MOST },
    { name: "Two Snaps against two Darts: Snaps win 45 to 55 %", value: pct(snaps), pass: snaps >= 0.45 && snaps <= 0.55 },
  );
  /** @type {string[]} */ const info = [];
  if (all) {
    const homes = await run(hangingHome, races), plain = await run(equal, Math.ceil(races / 4));
    info.push(`  The first way with home roads (two Snaps, two Darts): ${hangLine(hangStats(homes.list, homes.specs))}`);
    for (const [name, list] of /** @type {const} */ ([["four equal karts", plain.list], ["Snaps v Darts", duels.list]])) info.push(`  ${name}:`, ...raceStats(list));
    const lost = wedgeLoss();
    info.push(`  Crossing the wedge at the last moment (30 m/s, 0.3 to 0.6 rad) loses ${lost[0].toFixed(2)} to ${lost[lost.length - 1].toFixed(2)} s, median ${lost[lost.length >> 1].toFixed(2)} s; over 0.5 s in ${share(lost.filter((v) => v > 0.5).length, lost.length)} (the design says at most 0.5 s)`);
  }
  const unfinished = ran.filter((r) => !r.finished).length, off = Math.max(...ran.map((r) => r.off));
  checks.push({ name: "Every race finishes and no kart leaves its road", value: `${unfinished} unfinished, ${off.toFixed(2)} m past the edge`, pass: !unfinished && off <= 0.05 });

  console.log(`\nWrong Turn fairness, ${races} races per batch unless a row says otherwise. TRAP_BOOST ${TRAP_BOOST}, HOME_PACE ${HOME_PACE}, CAUGHT pace ${CAUGHT.pace} for ${CAUGHT.t} s.`);
  for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}: ${c.value}`);
  if (all) console.log(["\nFor information:", ...info].join("\n"));
  console.log(`\nEvery batch starts at race number ${seed} (--seed) and counts up, so batches share their races' luck: rows are not independent.`);
  console.log(`\n${((Date.now() - began) / 1000).toFixed(0)} s on ${threads} threads`);
  if (checks.some((c) => !c.pass)) process.exitCode = 1;
}

/** How often traps catch, the lead changes, the last kart at fork 5 wins and a follower clips the debris. @param {Result[]} list */
function raceStats(list) {
  const forks = list.reduce((a, r) => a + r.forks, 0), follow = list.flatMap((r) => r.follow);
  const clips = /** @type {const} */ ([["within 0.5 s", 0, 0.5], ["0.5 to 1 s", 0.5, 1], ["more than 1 s", 1, Infinity]]).map(([label, lo, hi]) => {
    const near = follow.filter((f) => f.after > lo && f.after <= hi);
    return `    following a caught kart ${label}, clips the debris: ${share(near.filter((f) => f.clipped).length, near.length)}`;
  });
  return [`    a trap catches someone: ${share(list.reduce((a, r) => a + r.sprung, 0), forks)}`,
    `    first place changes per race: ${mean(list.map((r) => r.leads)).toFixed(2)}`,
    `    the kart last at fork 5 still wins: ${share(list.filter((r) => r.lastWon).length, list.length)}`, ...clips];
}

if (workerData === "fair") parentPort?.on("message", (spec) => parentPort?.postMessage(race(spec)));
else if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
