// @ts-check
// The race: seats, phases, the trap in play, finishing, resets, leaving and joining, junk input and the bots' choices.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame, botRoad, botTrap, apart } from "../server.js";
import { buildRoute, roadOf, laneTo } from "../route.js";
import { pointAt, locate } from "../road.js";
import { slipstream } from "../kart.js";
import { createBrain, decide } from "../bot.js";
import { SIGN_AT, LOCK_AT, CLUE_AT, DNF_AFTER, RESULTS_LEN, FORKS, TRAP_S, DEBRIS_LEN, TRAP_BOOST, RACE_MAX } from "../tuning.js";

const DT = 1 / 30;
/** @typedef {import('../route.js').Fork} Fork */
/** @type {Fork} */ const FORK = { left: "sewer", right: "roofs" };

/** @param {number} a */
const seeded = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** @param {string} id */
const person = (id, char = "riot") => ({ id, name: id.toUpperCase(), slot: 0, color: `#${id}`, char });
/** @param {string} id */
const bot = (id, char = "riot") => ({ ...person(id, char), bot: true });

/** A started race between two people, with the hook that places karts.
 * @param {Parameters<typeof createGame>[1]} [opts] */
function placed(opts = {}) {
  /** @type {import('../server.js').Place} */
  let place = () => assert.fail("no hook");
  const m = make([person("a"), person("b")], { ...opts, hook: (p) => { place = p; } });
  m.start();
  return { ...m, place };
}

/** A game with `players` in the lobby, on a short course unless told otherwise.
 * @param {ReturnType<typeof person>[]} players @param {Parameters<typeof createGame>[1]} [opts] */
function make(players, opts = {}) {
  const rng = seeded(7);
  const game = createGame({ roomCode: "TEST", players: () => players, broadcastEvent: () => {}, rng, now: () => 0 }, { countdown: 0.1, forks: [FORK], ...opts });
  for (const p of players) game.onPlayerJoin(p);
  const state = () => /** @type {any} */ (game.getState());
  const kart = (/** @type {string} */ id) => state().karts.find((/** @type {any} */ k) => k.id === id);
  const player = (/** @type {string} */ id) => state().players.find((/** @type {any} */ p) => p.id === id);
  const press = (/** @type {string} */ id, action = "drift") => { game.onAction(person(id), action, true); game.onAction(person(id), action, false); };
  /** Tick until `done`, calling `each` before every tick. */
  const run = (/** @type {(s: any) => boolean} */ done, each = (/** @type {any} */ _s) => {}, limit = 200, dt = DT) => {
    for (let t = 0; t < limit; t += dt) { const s = state(); if (done(s)) return s; each(s); game.tick(dt); }
    assert.fail(`not reached in ${limit} s`);
  };
  /** Everyone presses READY, then on to the first tick of the race. */
  const start = () => { for (const p of players) if (!("bot" in p)) press(p.id); return run((s) => s.phase === "race"); };
  return { game, state, kart, player, press, run, start };
}

/** Drives a person's kart through the stick, as a phone would. @param {ReturnType<typeof make>} m @param {string} id @param {1 | -1} side */
function chauffeur(m, id, side = 1) {
  const brain = createBrain();
  return (/** @type {any} */ s) => {
    const k = s.karts.find((/** @type {any} */ q) => q.id === id), route = buildRoute(s.forks), road = roadOf(route, k);
    const me = { ...k, hint: -1 };
    const input = decide(brain, me, road, null, DT, { lane: laneTo(route, k, me, side) });
    m.game.onInput(person(id), { dx: input.dx, dy: 0, ax: 0, ay: 0 });
  };
}

/** Both people drive themselves; "b" is a touch slower, so it is last and has the job. */
const policy = (/** @type {Partial<import('../server.js').Policy>} */ p = {}) => ({ road: () => /** @type {1} */ (1), trap: () => /** @type {1} */ (1), pace: (/** @type {string} */ id) => (id === "b" ? 0.97 : 1), ...p });

test("no bots appear by themselves: two people give two karts, one alone cannot start", () => {
  const two = make([person("a"), person("b")]);
  assert.deepEqual(two.state().karts.map((/** @type {any} */ k) => [k.id, k.human, k.color]), [["a", true, "#a"], ["b", true, "#b"]]);
  const one = make([person("a")]);
  one.press("a");
  one.game.tick(DT);
  assert.equal(one.state().karts.length, 1);
  assert.equal(one.state().phase, "ready");
});

test("ready, countdown, race, results and ready again, with a new course and READY taken back", () => {
  const m = make([person("a"), person("b")], { auto: policy(), forks: undefined, countdown: 1, resultsLen: 1 });
  assert.equal(m.state().forks.length, FORKS);
  const first = m.state().forks;
  m.press("a");
  m.game.tick(DT);
  assert.deepEqual([m.state().phase, m.state().ready], ["ready", { a: true, b: false }]);
  m.press("a");
  assert.equal(m.state().ready.a, false);
  m.press("a");
  m.press("b");
  m.game.tick(DT);
  assert.equal(m.state().phase, "countdown");
  assert.ok(m.state().countdown > 0.9);
  assert.deepEqual([m.state().karts[0].pos, m.player("a").pos], [0, ""]);
  m.run((s) => s.phase === "race");
  m.game.tick(DT);
  assert.deepEqual([m.player("a").pos, m.player("b").pos].sort(), ["1st", "2nd"]);
  m.run((s) => s.phase === "results");
  m.run((s) => s.phase === "ready");
  assert.deepEqual(m.state().ready, { a: false, b: false });
  assert.notDeepEqual(m.state().forks, first);
  assert.equal(m.kart("a").leg, 0);
  assert.equal(m.game.isOver?.(), false);
});

test("four karts at most, people before bots; phones five and up are 'watching' and drive in the next race", () => {
  const m = make([bot("x"), person("a"), bot("y"), person("b"), person("c")], { auto: policy(), resultsLen: 0.1 });
  assert.deepEqual(m.state().karts.map((/** @type {any} */ k) => k.id), ["a", "b", "c", "x"]);
  m.game.onPlayerJoin(person("d")); // a person takes the bot's seat
  assert.deepEqual(m.state().karts.map((/** @type {any} */ k) => k.id), ["a", "b", "c", "d"]);
  m.game.onPlayerJoin(person("e"));
  assert.deepEqual([m.player("e").pos, m.player("x").pos, m.state().karts.length], ["watching", "", 4]);
  for (const id of ["a", "b", "c", "d"]) m.press(id); // the watcher never blocks
  m.run((s) => s.phase === "race");
  m.game.onPlayerLeave(person("c"));
  assert.equal(m.state().karts.length, 3);
  assert.equal(m.player("e").pos, "watching");
  m.run((s) => s.phase === "ready");
  assert.deepEqual(m.state().karts.map((/** @type {any} */ k) => k.id), ["e", "a", "b", "d"]); // the watcher first
});

/** The seats of a ready phase, as letters. @param {ReturnType<typeof make>} m */
const seats = (m) => m.state().karts.map((/** @type {any} */ k) => k.id).join("");
/** Everyone seated presses READY, they race, and on to the next ready phase. @param {ReturnType<typeof make>} m */
function raceOnce(m) {
  for (const id of seats(m)) m.press(id);
  m.run((s) => s.phase === "race");
  const s = m.run((s) => s.phase === "results");
  m.run((s) => s.phase === "ready");
  return s;
}
const room = (/** @type {string} */ ids) => make([...ids].map((id) => person(id)), { auto: policy(), resultsLen: 0.1 });

test("seats go round: whoever has driven the fewest races in a row, then by join order", () => {
  const m = room("abcde"), seen = [seats(m)], said = [];
  for (let i = 0; i < 3; i++) { said.push(raceOnce(m).next); seen.push(seats(m)); }
  assert.deepEqual(seen, ["abcd", "eabc", "deab", "cdea"]);
  assert.deepEqual(said, [["E"], ["D"], ["C"]], "the results say who comes in");
});

test("with eight people everyone drives every second race", () => {
  const m = room("abcdefgh"), seen = [];
  for (let i = 0; i < 4; i++) { seen.push(seats(m)); raceOnce(m); }
  assert.deepEqual(seen, ["abcd", "efgh", "abcd", "efgh"]);
});

test("a seat left in the ready phase goes to the next in line, and the others keep theirs", () => {
  const m = room("abcde");
  raceOnce(m);
  assert.equal(seats(m), "eabc");
  m.game.onPlayerLeave(person("a"));
  assert.equal(seats(m), "ebcd");
});

test("a joiner during the ready phase unseats nobody; who leaves and comes back is new", () => {
  const m = room("abcd");
  raceOnce(m);
  m.game.onPlayerJoin(person("e")); // fewer races than anyone, but the seats are taken
  assert.deepEqual([seats(m), m.player("e").pos], ["abcd", "watching"]);
  m.game.onPlayerLeave(person("a"));
  m.game.onPlayerJoin(person("a")); // behind e now
  assert.deepEqual([seats(m), m.player("a").pos], ["bcde", "watching"]);
  raceOnce(m);
  assert.equal(seats(m), "aebc"); // a has not driven, e once, the others twice: d sits out
});

test("a joiner during the ready phase takes a bot's seat, and bots get only what is left", () => {
  const m = make([person("a"), bot("x"), bot("y"), bot("z")], { auto: policy(), resultsLen: 0.1 });
  m.game.onPlayerJoin(person("b"));
  assert.equal(seats(m), "abxy");
});

test("the character is the lobby's, else by seat; bots are grey", () => {
  const m = make([person("a", "snaps"), { ...person("b"), char: /** @type {any} */ ("nobody") }, bot("x", "dart")]);
  assert.deepEqual(m.state().karts.map((/** @type {any} */ k) => k.driver), ["snaps", "dart", "dart"]);
  assert.notEqual(m.kart("x").color, "#x");
});

test("signs at 260 m, lock at 130 m, clue at 60 m, all measured from the leading kart", () => {
  const m = make([person("a"), person("b")], { auto: policy() });
  m.start();
  const to = (/** @type {any} */ s) => Math.min(...s.karts.map((/** @type {any} */ k) => k.toFork));
  for (const [mark, done] of /** @type {const} */ ([[SIGN_AT, (/** @type {any} */ t) => t.phase !== "idle"], [LOCK_AT, (/** @type {any} */ t) => t.phase === "armed"], [CLUE_AT, (/** @type {any} */ t) => t.clue !== 0]])) {
    let before = Infinity;
    const s = m.run((s) => done(s.traps[0]), (s) => { before = to(s); });
    assert.ok(to(s) <= mark && before > mark, `${mark}: ${before} → ${to(s)}`);
    assert.deepEqual([s.traps[0].trapper, s.traps[0].side, s.traps[0].debris], ["B", 0, 0]);
  }
});

test("the secret: until the clue, the state is the same whichever side is trapped", () => {
  const games = ["left", "right"].map((tap) => {
    const m = make([person("a"), person("b"), bot("x")]);
    m.start();
    return { m, tap, tapped: false };
  });
  for (let i = 0; ; i++) {
    assert.ok(i < 3000, "the clue never showed");
    const [l, r] = games.map((g) => g.m.state());
    if (l.traps[0].clue) { assert.deepEqual([l.traps[0].clue, r.traps[0].clue], [1, -1]); break; }
    assert.deepEqual(l, r);
    assert.ok(l.traps.every((/** @type {any} */ t) => t.got === null), "nobody is named before a trap goes off");
    for (const g of games) {
      const t = g.m.state().traps[0];
      const id = g.m.state().players.find((/** @type {any} */ p) => p.trap)?.id;
      if (t.phase === "choosing" && !g.tapped && id) { g.m.game.onAction(person(id), g.tap, undefined); g.tapped = true; }
      g.m.game.tick(DT);
    }
  }
  assert.ok(games.every((g) => g.tapped));
});

test("phone text: the job names this fork's roads, then TRAP SET; everyone else reads nothing", () => {
  const m = make([person("a"), person("b"), person("c"), person("d"), person("e")], { forks: [{ left: "roofs", right: "sewer" }] });
  m.start();
  const s = m.run((s) => s.traps[0].phase === "choosing");
  const id = s.players.find((/** @type {any} */ p) => p.trap).id;
  const texts = () => m.state().players.map((/** @type {any} */ p) => [p.id, p.trap]);
  const only = (/** @type {string} */ text) => ["a", "b", "c", "d", "e"].map((q) => [q, q === id ? text : ""]);
  assert.deepEqual(texts(), only("YOU'RE LAST! ◀ ROOFTOPS or SEWER ▶"));
  assert.equal(m.player(id).haptic.n > 0, true);
  m.game.onAction(person(id), "left", undefined);
  assert.deepEqual(texts(), only("TRAP SET"));
  m.run((s) => s.traps[0].phase === "armed");
  assert.deepEqual(texts(), only("TRAP SET"));
});

/** One fork, "a" leading on the left road, "b" (the trapper) on the right one; `side` is trapped. */
function trapRace(/** @type {1 | -1} */ side) {
  const m = make([person("a"), person("b")], { auto: policy({ road: (id) => (id === "a" ? 1 : -1), trap: () => side }) });
  m.start();
  let t = 0, boost = 0, caught = false;
  m.run((s) => s.karts[0].leg === 2, (s) => {
    t += 1 / 60; caught ||= s.karts[0].caught;
    if (s.karts[0].leg === 1 && s.karts[0].s >= TRAP_S) boost = Math.max(boost, s.karts[1].boost); // from the trap on: no slipstream left over
  }, 200, 1 / 60);
  return { ...m, t, boost, caught };
}

test("the caught kart loses 1.7 to 2.3 s against the same race without a trap, and the trapper gets TRAP_BOOST s of boost", () => {
  const hit = trapRace(1), miss = trapRace(-1);
  assert.equal(hit.caught, true);
  assert.ok(hit.t - miss.t >= 1.7 && hit.t - miss.t <= 2.3, `lost ${hit.t - miss.t}`);
  assert.ok(hit.boost > TRAP_BOOST - 0.1 && hit.boost <= TRAP_BOOST, `boost ${hit.boost}`);
  assert.equal(hit.state().traps[0].side, 1);
  assert.equal(hit.state().traps[0].clue, 0);
  assert.notEqual(hit.state().traps[0].debris, 0);
  const got = hit.state().traps[0].got;
  assert.deepEqual([got.by, got.id, got.name], ["b", "a", "A"]);
  assert.ok(got.at > 0 && got.at < hit.state().raceTime, `at ${got.at}`);
  assert.equal(miss.state().traps[0].got, null);
});

/** Three people, "c" far behind with the job and the left road trapped. */
function threeWithTrap(/** @type {Parameters<typeof createGame>[1]} */ opts = {}) {
  /** @type {import('../server.js').Place} */
  let place = () => assert.fail("no hook");
  const m = make([person("a"), person("b"), person("c")], { auto: policy(), ...opts, hook: (p) => { place = p; } });
  m.start();
  return { ...m, place };
}

test("two karts over the trap line in one step: the one ahead in the race is caught, whatever its seat", () => {
  const m = threeWithTrap();
  m.place("a", 1, 1, 5, -3); m.place("b", 1, 1, 8, 3);
  m.game.tick(1 / 60); // signs and lock, with "c" still at the start
  assert.equal(m.state().traps[0].phase, "armed");
  m.place("a", 1, 1, TRAP_S - 0.2, -3, 20); m.place("b", 1, 1, TRAP_S - 0.1, 3, 20); // "b", second seat, is ahead
  m.game.tick(1 / 60);
  assert.ok(m.kart("a").s >= TRAP_S && m.kart("b").s >= TRAP_S, "both crossed in the step");
  assert.deepEqual([m.kart("a").caught, m.kart("b").caught], [false, true]);
  assert.equal(m.state().traps[0].got.id, "b");
});

test("an older trap still catches a straggler after the next fork's trap has opened", () => {
  const m = threeWithTrap({ forks: [FORK, FORK] });
  m.place("a", 2, 0, 100, 0); // 190 m before the second fork
  m.game.tick(1 / 60);
  assert.deepEqual(m.state().traps.map((/** @type {any} */ t) => t.phase), ["armed", "choosing"]);
  m.place("b", 1, 1, TRAP_S - 0.1, 3, 20);
  m.game.tick(1 / 60);
  assert.deepEqual([m.kart("b").caught, m.state().traps[1].phase], [true, "choosing"]);
  assert.deepEqual(m.state().traps.map((/** @type {any} */ t) => t.got?.id ?? null), ["b", null]);
});

test("nobody caught: no boost, and the side stays secret", () => {
  const miss = trapRace(-1);
  assert.deepEqual([miss.caught, miss.boost], [false, 0]);
  assert.deepEqual([miss.state().traps[0].side, miss.state().traps[0].debris, miss.state().traps[0].clue], [0, 0, -1]); // armed for "b": only the lamp
  miss.run((s) => s.traps[0].phase === "gone");
  assert.deepEqual([miss.state().traps[0].side, miss.state().traps[0].debris, miss.state().traps[0].clue, miss.kart("b").boost < 1], [0, 0, 0, true]);
});

/** Seconds "a", driving as `char`, spends on the fork road on `side`; "b" takes the other one. */
function forkTime(/** @type {string} */ char, /** @type {1 | -1} */ side) {
  const m = make([person("a", char), person("b")], { auto: policy({ road: (id) => (id === "a" ? side : side > 0 ? -1 : 1), trap: () => (side > 0 ? -1 : 1) }) });
  m.start();
  let t = 0;
  m.run((s) => s.karts[0].leg === 2, (s) => { if (s.karts[0].leg === 1) t += 1 / 60; }, 200, 1 / 60);
  return t;
}

// the followers are far enough back to move over: a kart right on the heels of the caught one has no time to
test("once a trap has gone off, driven karts pass the debris on the clean side", () => {
  const m = make([person("a"), person("b"), person("c")], { auto: policy({ pace: (id) => ({ a: 1, b: 0.9, c: 0.94 })[id] ?? 1 }) });
  m.start();
  const passed = new Set();
  m.run((s) => s.karts.every((/** @type {any} */ k) => k.leg === 2), (s) => {
    const { debris } = s.traps[0];
    for (const k of s.karts) {
      if (!debris || k.leg !== 1 || k.caught || k.s < TRAP_S || k.s > TRAP_S + DEBRIS_LEN) continue;
      const road = roadOf(buildRoute(s.forks), k);
      if (locate(road, k.x, k.y).lateral * debris < 0) passed.add(k.id); else assert.fail(`${k.id} in the debris`);
    }
  });
  assert.equal(passed.size, 2);
});

test("no slipstream through the wall between the two roads of a fork", () => {
  const karts = () => [0, 8].map((x) => /** @type {any} */ ({ x, y: 0, z: 0, h: 0, v: 20, air: false, slip: 0.999, boost: 0 }));
  assert.equal(slipstream(karts(), 1 / 60).length, 1);
  for (const [sideB, fired] of /** @type {const} */ ([[1, 1], [-1, 0]])) {
    const list = karts(), pos = (/** @type {any} */ k) => ({ leg: 1, side: /** @type {1 | -1} */ (k === list[0] ? 1 : sideB) });
    assert.equal(slipstream(list, 1 / 60, (a, b) => apart(pos(a), pos(b))).length, fired);
  }
});

test("the race itself drafts by that rule: from a kart ahead on the same road, not through the wall", () => {
  for (const [sideB, fired] of /** @type {const} */ ([[1, true], [-1, false]])) {
    const m = placed();
    const a = m.place("a", 1, 1, 2, -5.75, 20), b = m.place("b", 1, sideB, 11, sideB < 0 ? 5.75 : -5.75, 20);
    a.h = Math.atan2(b.y - a.y, b.x - a.x); // nose on the other kart
    a.slip = 0.999;
    m.game.tick(1 / 60);
    assert.equal(a.boost > 0, fired, `side ${sideB}`);
  }
});

test("home road: Snaps saves 0.5 to 0.9 s on Sewer, Riot saves nothing anywhere", () => {
  const sewer = forkTime("riot", 1), roofs = forkTime("riot", -1);
  const saved = sewer - forkTime("snaps", 1);
  assert.ok(saved >= 0.5 && saved <= 0.9, `saved ${saved}`);
  assert.ok(Math.abs(forkTime("snaps", -1) - roofs) < 0.02); // away from home all drive the same
  assert.ok(Math.abs(forkTime("ringo", 1) - sewer) < 0.02 && Math.abs(forkTime("ringo", -1) - roofs) < 0.02);
});

test("first over the line wins; the race ends when all are home or 20 s after the first", () => {
  const both = make([person("a"), person("b")], { auto: policy({ pace: (id) => (id === "b" ? 0.9 : 1) }) });
  both.start();
  let waited = 0;
  const s = both.run((s) => s.phase === "results", (s) => { if (s.endsIn !== null) waited += DT; });
  assert.ok(waited < 5, `waited ${waited}`);
  assert.deepEqual(s.results.map((/** @type {any} */ r) => [r.id, r.name, r.color, r.pos]), [["a", "A", "#a", 1], ["b", "B", "#b", 2]]);
  assert.ok(s.results[0].time < s.results[1].time);
  assert.deepEqual([s.tally, s.endsIn === null, both.player("a").pos, both.kart("a").finished], [{ a: 1 }, false, "1st", true]);
  both.run((s) => s.phase === "ready", undefined, RESULTS_LEN + 1);
  assert.deepEqual([both.state().tally, both.state().results, both.state().endsIn, both.state().raceTime], [{ a: 1 }, [], null, 0]);

  const slow = make([person("a"), person("b")], { auto: policy({ pace: (id) => (id === "b" ? 0.4 : 1) }) });
  slow.start();
  let after = 0;
  const end = slow.run((s) => s.phase === "results", (s) => {
    if (s.endsIn === null) return;
    after += DT;
    assert.ok(s.endsIn <= DNF_AFTER);
    const a = s.karts[0], road = roadOf(buildRoute(s.forks), a);
    assert.ok(a.finished && a.s < road.length, `rolled off the road: ${a.s}`); // rolls out on the run-off
  });
  assert.ok(Math.abs(after - DNF_AFTER) < 0.2, `after ${after}`);
  assert.deepEqual(end.results.map((/** @type {any} */ r) => [r.id, r.time === null]), [["a", false], ["b", true]]);
});

test("a person leaves while choosing: their kart goes, the lock picks a side, the race goes on", () => {
  const m = make([person("a"), person("b"), person("c")], { auto: undefined });
  m.start();
  const s = m.run((s) => s.traps[0].phase === "choosing");
  const id = s.players.find((/** @type {any} */ p) => p.trap).id, name = id.toUpperCase();
  m.game.onPlayerLeave(person(id));
  assert.equal(m.state().karts.length, 2);
  const locked = m.run((s) => s.traps[0].clue !== 0);
  assert.deepEqual([locked.phase, locked.traps[0].phase, locked.traps[0].trapper], ["race", "armed", name]);
});

test("one kart left: it can finish, and no trap opens or stays set", () => {
  const m = make([person("a"), person("b")], { forks: [FORK, FORK] });
  m.start();
  m.run((s) => s.traps[0].phase === "choosing", chauffeur(m, "a"));
  m.game.onPlayerLeave(person("b"));
  assert.deepEqual(m.state().traps.map((/** @type {any} */ t) => t.phase), ["gone", "gone"]);
  const drive = chauffeur(m, "a");
  const end = m.run((s) => s.phase === "results", (s) => { assert.ok(s.traps.every((/** @type {any} */ t) => t.phase === "gone" && !t.debris)); drive(s); });
  assert.equal(end.results[0].id, "a");
  assert.ok(end.results[0].time > 40);
});

test("everyone leaves: back to ready, no throw", () => {
  const m = make([person("a"), person("b"), bot("x")]);
  m.start();
  m.run((s) => s.raceTime > 1);
  m.game.onPlayerLeave(person("a"));
  assert.equal(m.state().phase, "race");
  m.game.onPlayerLeave(person("b"));
  assert.equal(m.state().phase, "ready");
  m.game.onPlayerLeave(bot("x"));
  m.game.tick(DT);
  assert.deepEqual([m.state().phase, m.state().karts, m.state().players], ["ready", [], []]);
  m.game.end?.();
});

test("a join in the middle of a race: watching now, a kart in the next race", () => {
  const m = make([person("a"), person("b")], { auto: policy(), resultsLen: 0.1 });
  m.start();
  m.game.onPlayerJoin(person("c"));
  m.game.tick(DT);
  assert.deepEqual([m.player("c").pos, m.player("c").trap, m.state().karts.length, m.state().phase], ["watching", "", 2, "race"]);
  m.run((s) => s.phase === "ready");
  assert.deepEqual(m.state().karts.map((/** @type {any} */ k) => k.id), ["c", "a", "b"]);
});

/** The kart is on the middle of its own road. @param {any} s @param {any} k */
function centred(s, k) {
  const p = pointAt(roadOf(buildRoute(s.forks), k), k.s, 0);
  assert.ok(Math.hypot(k.x - p.x, k.y - p.y) < 0.01, `off the middle: ${k.x - p.x} ${k.y - p.y}`);
}

test("stuck against a wall for 3 s: back on the middle of its own road at the same distance", () => {
  const m = make([person("a"), person("b")]);
  m.start();
  m.game.onInput(person("a"), { dx: -1, dy: 0, ax: 0, ay: 0 }); // full lock: nose into the wall
  let stopped = 0, at = 0;
  const s = m.run((s) => s.karts[0].ghost, (s) => { const k = s.karts[0]; if (Math.abs(k.v) < 2 && s.raceTime > 0.5) stopped += DT; at = k.s; }, 12);
  assert.ok(stopped > 2.8 && stopped < 3.3, `stopped ${stopped}`);
  assert.ok(Math.abs(s.karts[0].s - at) < 0.1, `${at} → ${s.karts[0].s}`);
  centred(s, s.karts[0]);
  m.run((s) => !s.karts[0].ghost, undefined, 2);
});

test("reversing for 1.5 s, or back past the start of a road: put back on that road, on a fork road too", () => {
  for (const leg of [0, 1]) {
    const m = make([person("a"), person("b")]);
    m.start();
    const drive = chauffeur(m, "a", -1), other = chauffeur(m, "b", 1);
    if (leg) m.run((s) => (s.karts[0].toFork ?? 99) < 8, (s) => { drive(s); other(s); }); // brakes to a stop just inside the fork road
    m.game.onInput(person("a"), { dx: 0, dy: 0, ax: 0, ay: 0 });
    m.game.onAction(person("a"), "brake", true);
    let t = 0;
    const s = m.run((s) => s.karts[0].ghost, (s) => { t += DT; if (leg) other(s); }, 12);
    const a = s.karts[0];
    assert.deepEqual([a.leg, a.side], [leg, leg ? -1 : 0]);
    assert.ok(a.s < (leg ? 0.01 : 2), `leg ${leg}: ${a.s}`); // on the fork road it was beyond the start, where s stays 0
    centred(s, a);
    assert.ok(t < 8, `took ${t}`);
  }
});

test("turned round and driving away past the start of a road: put back, facing along it", () => {
  const m = make([person("a"), person("b")]);
  m.start();
  let away = 0;
  const s = m.run((s) => s.karts[0].ghost, (s) => { // steer for a point far behind the start
    const k = s.karts[0], err = Math.atan2(-k.y, -500 - k.x) - k.h;
    m.game.onInput(person("a"), { dx: Math.max(-1, Math.min(1, -3 * Math.atan2(Math.sin(err), Math.cos(err)))), dy: 0, ax: 0, ay: 0 });
    if (k.s === 0 && k.x < -1 && k.v > 0) away += DT;
  }, 12);
  assert.ok(away > 0.2, `drove away for ${away} s`);
  assert.deepEqual([s.karts[0].leg, s.karts[0].s < 0.01], [0, true]);
  assert.ok(Math.cos(s.karts[0].h) > 0.99);
  centred(s, s.karts[0]);
});

test("a trapper who leaves and comes back is a watcher: their taps set nothing", () => {
  const clues = ["left", "right"].map((tap) => {
    const m = make([person("a"), person("b"), person("c")]);
    m.start();
    const s = m.run((s) => s.traps[0].phase === "choosing");
    const id = s.players.find((/** @type {any} */ p) => p.trap).id;
    m.game.onPlayerLeave(person(id));
    m.game.onPlayerJoin(person(id));
    assert.deepEqual([m.player(id).pos, m.player(id).trap, m.state().traps[0].phase], ["watching", "", "choosing"]);
    m.game.onAction(person(id), tap, undefined);
    return m.run((s) => s.traps[0].clue !== 0).traps[0].clue;
  });
  assert.equal(clues[0], clues[1]);
});

test("two karts over the line in one step are ranked by who crossed first, not by who got further", () => {
  const m = placed();
  const route = buildRoute(m.state().forks), line = route.finish - route.legs[2].base;
  const before = m.state().raceTime, h = 1 / 60;
  m.place("a", 2, 0, line - 0.01, 3.5, 5); // slow and almost there: over early in the step
  m.place("b", 2, 0, line - 0.3, -3.5, 30); // fast and further back: over later, but ends up further past
  m.game.tick(h);
  const a = m.kart("a"), b = m.kart("b");
  assert.ok(a.finished && b.finished);
  assert.deepEqual([a.pos, b.pos], [1, 2]);
  assert.ok(Math.abs(a.time - (before + 0.12 * h)) < 0.1 * h, `a ${(a.time - before) / h}`);
  assert.ok(Math.abs(b.time - (before + 0.6 * h)) < 0.1 * h, `b ${(b.time - before) / h}`);
});

test("nobody gets to the line: the race ends after 6 minutes with no winner", () => {
  const m = make([person("a"), person("b")]);
  m.start();
  for (const id of ["a", "b"]) m.game.onAction(person(id), "brake", true);
  const s = m.run((s) => s.phase === "results", undefined, RACE_MAX + 5);
  assert.ok(Math.abs(s.raceTime - RACE_MAX) < 0.1, `after ${s.raceTime}`);
  assert.equal(RACE_MAX, 360);
  assert.deepEqual([s.results.map((/** @type {any} */ r) => r.time), s.tally, s.endsIn], [[null, null], {}, null]);
});

/** 2.5 m apart, near the start of a fork: on one road that is a bump, on opposite roads there is a wall between. */
test("karts on opposite roads of a fork pass each other by; on one road the same gap is a bump", () => {
  const apartBy = (/** @type {1 | -1} */ sideB) => {
    const m = placed();
    m.place("a", 1, 1, 2, -5.75); // left road, against its inner wall
    m.place("b", 1, sideB, 2, sideB < 0 ? 5.75 : -3.25); // 2.5 m to the right of it, or 2.5 m to the left
    const before = Math.abs(m.kart("a").y - m.kart("b").y);
    m.game.tick(1 / 60);
    assert.ok(Math.abs(before - 2.5) < 0.05, `placed ${before}`);
    return Math.abs(m.kart("a").y - m.kart("b").y);
  };
  assert.ok(Math.abs(apartBy(-1) - 2.5) < 0.05, `${apartBy(-1)}`);
  assert.ok(apartBy(1) > 2.75);
});

test("after a bump each kart's s, lateral and hint are those of where it was pushed to", () => {
  const m = placed();
  const karts = [m.place("a", 0, 0, 100, 0), m.place("b", 0, 0, 101.5, 1)];
  const road = roadOf(buildRoute(m.state().forks), { leg: 0, side: 0 });
  m.game.tick(1 / 60);
  assert.ok(Math.hypot(karts[0].x - karts[1].x, karts[0].y - karts[1].y) > 2.75, "no bump");
  for (const k of karts) {
    const loc = locate(road, k.x, k.y);
    assert.deepEqual([k.s, k.lateral, k.hint], [loc.s, loc.lateral, loc.i]);
  }
});

test("junk input is ignored: NaN and text sticks, unknown actions, objects as data, TRAP outside the job", () => {
  const [clean, junk] = [0, 1].map(() => { const m = make([person("a"), person("b")]); m.start(); return m; });
  const throwAt = () => {
    for (const id of ["a", "b", "zz"]) {
      for (const input of [{ dx: NaN, dy: 0 }, { dx: "1", dy: 0 }, {}, null, undefined, { dx: Infinity }]) junk.game.onInput(person(id), /** @type {any} */ (input));
      for (const [action, data] of [["fly", true], ["drift", {}], ["drift", "yes"], ["brake", 1], ["brake", undefined], ["left", { side: 1 }], ["right", true], ["__proto__", true]]) junk.game.onAction(person(id), /** @type {string} */ (action), data);
      if (!junk.player(id)?.trap) { junk.game.onAction(person(id), "left", undefined); junk.game.onAction(person(id), "right", undefined); }
    }
  };
  for (let i = 0; i < 360; i++) { throwAt(); clean.game.tick(DT); junk.game.tick(DT); }
  assert.notEqual(junk.state().traps[0].phase, "idle");
  assert.deepEqual(junk.state(), clean.state());
  junk.game.onInput(person("a"), { dx: 50, dy: 0, ax: 0, ay: 0 });
  clean.game.onInput(person("a"), { dx: 1, dy: 0, ax: 0, ay: 0 });
  for (let i = 0; i < 10; i++) { clean.game.tick(DT); junk.game.tick(DT); }
  assert.deepEqual(junk.state(), clean.state());
  assert.deepEqual(JSON.parse(JSON.stringify(junk.state())), junk.state());
});

test("bots are ready by themselves once every person is, and drive a race to the end with one", () => {
  const m = make([person("a"), bot("x"), bot("y")], { forks: [FORK, FORK] });
  assert.deepEqual(m.state().ready, { a: false, x: false, y: false });
  m.press("a");
  assert.deepEqual(m.state().ready, { a: true, x: true, y: true });
  assert.equal(m.player("x").haptic, null);
  m.run((s) => s.phase === "race");
  const end = m.run((s) => s.phase === "results", chauffeur(m, "a"));
  assert.ok(end.results.every((/** @type {any} */ r) => r.time !== null));
});

test("bots take their home road half the time, and trap the leader's home two times in three", () => {
  const rng = seeded(1), N = 600;
  const share = (/** @type {() => number} */ draw, /** @type {number} */ side) => Array.from({ length: N }, draw).filter((d) => d === side).length / N;
  for (const home of /** @type {const} */ ([1, -1])) {
    assert.ok(Math.abs(share(() => botRoad(home, rng), home) - 1 / 2) < 0.06);
    assert.ok(Math.abs(share(() => botTrap(home, rng), home) - 2 / 3) < 0.06);
  }
  assert.ok(Math.abs(share(() => botRoad(0, rng), 1) - 1 / 2) < 0.06);
  assert.ok(Math.abs(share(() => botTrap(0, rng), 1) - 1 / 2) < 0.06);
});
