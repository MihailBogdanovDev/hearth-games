// The night (docs/34 §2): pick screen -> bracket matches -> champion; crowd phones; quickSim. Through createGame(ctx).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame, quickSim, simMatch, quickSimCap, ROUND_LEN, TAG_ROUND_LEN } from "../server.js";
import { TICK } from "../moves.js";

const CREW = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
function mulberry(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function night(n, seed = 3, chars = []) {
  const roster = [], events = [];
  const game = createGame({ roomCode: "T", players: () => roster, broadcastEvent: (e) => events.push(e), rng: mulberry(seed), now: () => 0 });
  const join = (i) => { const p = { id: `p${i}`, name: `P${i}`, slot: i - 1, color: "#fff", ...(chars[i - 1] ? { char: chars[i - 1] } : {}) }; roster.push(p); game.onPlayerJoin(p); return p; };
  const leave = (p) => { roster.splice(roster.indexOf(p), 1); game.onPlayerLeave(p); };
  const ps = []; for (let i = 1; i <= n; i++) ps.push(join(i));
  const st = () => game.getState();
  const ticks = (s) => { for (let i = 0; i < Math.round(s * 30); i++) game.tick(1 / 30); };
  const until = (pred, max = 900) => { for (let i = 0; i < max * 30 && !pred(st()); i++) game.tick(1 / 30); return st(); };
  const ready = (...who) => who.forEach((p) => game.onAction(p, "punch"));
  const me = (p) => st().players.find((x) => x.id === p.id);
  const stick = (p, dx, dy = 0) => game.onInput(p, { dx, dy });
  const flick = (p, dx, dy = 0) => { stick(p, dx, dy); stick(p, 0, 0); };
  return { game, roster, events, ps, join, leave, st, ticks, until, ready, me, stick, flick };
}

/** Every human in the current match walks at the opponent and throws heavies: matches end by KO or the clock. */
function brawl(h) {
  let i = 0;
  return () => {
    const s = h.st();
    if (s.match && s.match.phase === "fight" && ++i % 25 === 0) for (const p of h.ps) if (s.fighters.some((f) => f.id === p.id)) h.game.onAction(p, "heavy");
    for (const p of h.ps) { const f = s.fighters.find((x) => x.id === p.id), o = s.fighters.find((x) => x.id !== p.id); if (f && o) h.stick(p, Math.sign(o.x - f.x), 0); }
  };
}

test("pick: phones are pickers, no match yet; the stick cycles the crew once per push, a button readies", () => {
  const { game, ps, st, me, flick } = night(2);
  assert.equal(st().phase, "pick");
  assert.equal(st().fighters.length, 0);
  assert.equal(st().match, null);
  assert.equal(st().bracket, null);
  const pk = () => st().pick.picks.find((f) => f.id === "p1");
  assert.equal(pk().char, "snaps");
  flick(ps[0], 1);
  assert.equal(pk().char, CREW[1]);
  game.onInput(ps[0], { dx: 1, dy: 0 }); game.onInput(ps[0], { dx: 1, dy: 0 }); game.onInput(ps[0], { dx: 0, dy: 0 });
  assert.equal(pk().char, CREW[2], "holding the stick cycles once");
  flick(ps[0], -1); flick(ps[0], -1); flick(ps[0], -1);
  assert.equal(pk().char, CREW[5], "wraps");
  assert.equal(pk().ready, false);
  game.onAction(ps[0], "special");
  assert.equal(pk().ready, true);
  assert.equal(st().phase, "pick", "p2 is not ready yet");
  assert.ok(me(ps[0]).tip.length <= 24);
});

test("pick: the first phone that joined is the chooser; its up / down toggles the mode", () => {
  const { game, ps, st, flick } = night(2);
  assert.equal(st().pick.chooser, "p1");
  assert.equal(st().pick.mode, "duel");
  flick(ps[1], 0, 1); // not the chooser
  assert.equal(st().pick.mode, "duel");
  flick(ps[0], 0, -1);
  assert.equal(st().pick.mode, "tag");
  game.onInput(ps[0], { dx: 0, dy: -1 }); game.onInput(ps[0], { dx: 0, dy: -1 }); game.onInput(ps[0], { dx: 0, dy: 0 });
  assert.equal(st().pick.mode, "duel", "a held push toggles once");
  flick(ps[0], 0, 1);
  assert.equal(st().pick.mode, "tag");
  assert.equal(st().mode, "tag");
  game.onAction(ps[0], "punch"); game.onAction(ps[1], "punch");
  assert.equal(st().phase, "match");
  assert.equal(st().mode, "tag");
  assert.equal(st().fighters.length, 4, "2 humans + 2 bot partners");
});

test("pick: the 20 s warm-up starts at the first ready; all ready starts at once; the night starts with the picked animals", () => {
  const a = night(2);
  assert.equal(a.st().pick.warm, null);
  a.ready(a.ps[0]);
  assert.ok(a.st().pick.warm > 19.9);
  a.ticks(10);
  assert.ok(a.st().pick.warm < 10.2 && a.st().pick.warm > 9.7);
  a.ticks(10.2);
  assert.equal(a.st().phase, "match");
  assert.equal(a.st().match.phase, "intro");
  assert.equal(a.st().fighters.length, 2);
  const b = night(2);
  b.flick(b.ps[1], 1);
  b.ready(b.ps[0], b.ps[1]);
  assert.equal(b.st().phase, "match");
  assert.deepEqual(b.st().fighters.map((f) => f.char), ["snaps", "riot"]);
  assert.deepEqual(b.st().fighters.map((f) => f.x), [-1.5, 1.5]);
});

test("pick: two fighters in one match never share an animal (the second is reassigned)", () => {
  const { ps, ready, st, flick, ticks } = night(2);
  flick(ps[1], -1); // p2: dart -> snaps (same as p1)
  assert.equal(st().pick.picks[1].char, "snaps");
  ready(...ps);
  ticks(0.5); ready(ps[1]); // the press that came with the move was ignored
  const [a, b] = st().fighters;
  assert.equal(a.char, "snaps");
  assert.notEqual(a.char, b.char);
  assert.ok(CREW.includes(b.char));
});

test("one phone alone: a night of 2, human vs bot, final rules (first to 3)", () => {
  const { ready, ps, st } = night(1);
  ready(ps[0]);
  const s = st();
  assert.equal(s.bracket.size, 2);
  assert.equal(s.match.toWin, 3);
  assert.equal(s.players[0].role, "fighter");
  assert.equal(s.fighters[1].id, "bot1");
});

test("rounds: a bracket match is first to 2, the final first to 3", () => {
  const h = night(3);
  h.ready(...h.ps);
  assert.equal(h.st().bracket.size, 4);
  assert.equal(h.st().match.toWin, 2);
});

test("night: pick -> match -> linger -> next match -> champion -> pick, bots filling a 3-player bracket", () => {
  const h = night(3);
  h.ready(...h.ps);
  const step = brawl(h);
  const phases = [], matches = new Set();
  let overTicks = 0, maxOver = 0;
  for (let i = 0; i < 900 * 30 && h.st().phase !== "champion"; i++) {
    step(); h.game.tick(1 / 30);
    const s = h.st();
    if (phases[phases.length - 1] !== s.phase) phases.push(s.phase);
    if (s.fighters.length) matches.add(s.fighters.map((f) => f.id).join("-"));
    overTicks = s.phase === "over" ? overTicks + 1 : 0; maxOver = Math.max(maxOver, overTicks);
  }
  const s = h.st();
  assert.equal(s.phase, "champion", "the night ran to the champion");
  assert.ok(matches.size >= 3, `three matches fought (${[...matches]})`);
  assert.ok(phases.includes("match") && phases.includes("over"), phases.join());
  assert.ok(maxOver >= 140 && maxOver <= 160, `the 5 s linger between matches (${maxOver})`);
  assert.ok(s.bracket.champion, "a champion");
  assert.equal(s.bracket.rounds[1][0].winner, s.bracket.champion);
  assert.ok(s.crowd.awards);
  assert.ok(s.players.every((p) => p.role === "crowd" || p.role === "fighter"));
  h.ticks(10.1);
  assert.equal(h.st().phase, "pick", "back to the pick screen after 10 s");
  assert.equal(h.st().bracket, null);
  assert.equal(h.st().pick.picks.length, 3);
  assert.ok(h.st().pick.picks.every((p) => !p.ready));
});

test("night: bot-vs-bot matches in the bracket are resolved headless at the start", () => {
  const h = night(5);
  h.ready(...h.ps);
  const r0 = h.st().bracket.rounds[0];
  assert.equal(h.st().bracket.size, 8);
  assert.deepEqual(r0.map((m) => m.bots), [0, 0, 1, 2]);
  assert.equal(r0[3].winner, null, "reached lazily: p1-p2 is the first match");
  const step = brawl(h);
  for (let i = 0; i < 400 * 30 && !h.st().bracket.rounds[0][3].winner; i++) { step(); h.game.tick(1 / 30); }
  assert.ok(["bot2", "bot3"].includes(h.st().bracket.rounds[0][3].winner), "the bot match was quickSimmed");
});

test("crowd phones predict and cheer, awards at the champion", () => {
  const h = night(3);
  h.ready(...h.ps);
  // p3 is waiting its turn: its stick picks a corner before the bell, any button cheers
  assert.equal(h.me(h.ps[2]).role, "crowd", "a bracket fighter waiting for a later match is the crowd");
  assert.equal(h.me(h.ps[2]).tip, "Stick: pick a corner");
  h.stick(h.ps[2], -1);
  assert.equal(h.st().crowd.predictions, 1);
  assert.equal(h.me(h.ps[2]).pred, "a");
  assert.deepEqual(h.st().crowd.split, { a: 1, b: 0 });
  h.stick(h.ps[2], 1);
  assert.equal(h.me(h.ps[2]).pred, "b", "the latest pick counts");
  for (let i = 0; i < 6; i++) { h.game.onAction(h.ps[2], "heavy"); h.ticks(0.1); }
  const step = brawl(h);
  h.ticks(0.5);
  h.until((s) => s.match && s.match.phase === "fight", 20);
  h.stick(h.ps[2], -1);
  assert.equal(h.me(h.ps[2]).pred, "b", "predictions lock at the bell");
  for (let i = 0; i < 900 * 30 && h.st().phase !== "champion"; i++) { step(); h.game.tick(1 / 30); }
  const aw = h.st().crowd.awards;
  assert.equal(aw.fan, "p3", "the only cheerer is the Loudest Fan");
  assert.ok(aw.pundit === null || aw.pundit === "p3");
});

test("crowd: a phone that joins mid-night is the crowd; an eliminated fighter is the crowd", () => {
  const h = night(2);
  h.ready(...h.ps);
  const late = h.join(3);
  assert.equal(h.me(late).role, "crowd");
  assert.equal(h.me(late).tip, "Stick: pick a corner");
  h.game.onAction(late, "punch"); // a cheer: never touches the fight
  assert.equal(h.st().match.phase, "intro");
  assert.equal(h.st().fighters.length, 2);
});

test("a fighter's phone leaving mid-night hands the seat to a bot; the night goes on", () => {
  const h = night(2);
  h.ready(...h.ps);
  h.until((s) => s.match.phase === "fight", 10);
  h.leave(h.ps[1]);
  assert.equal(h.st().fighters.length, 2);
  assert.doesNotThrow(() => h.ticks(60));
  assert.deepEqual(h.st().players.map((p) => p.id), ["p1"]);
  assert.ok(h.st().fighters.some((f) => f.id === "p2"), "its fighter stays and plays on as a bot");
  const last = night(1); last.ready(last.ps[0]); last.leave(last.ps[0]);
  assert.equal(last.st().phase, "waiting");
  last.join(2); assert.equal(last.st().phase, "pick");
});

test("quickSim resolves a bot-vs-bot match deterministically from ctx.rng", () => {
  const a = { id: "bot1", char: "snaps" }, b = { id: "bot2", char: "riot" };
  const r1 = quickSim(a, b, mulberry(7)), r2 = quickSim(a, b, mulberry(7));
  assert.deepEqual(r1, r2);
  assert.ok(r1.winner === "a" || r1.winner === "b");
  assert.ok(r1.secs > 0 && r1.secs <= quickSimCap(2, ROUND_LEN) * TICK + 1);
  const outcomes = new Set();
  for (let seed = 1; seed <= 8; seed++) outcomes.add(quickSim(a, b, mulberry(seed), 3).kind);
  assert.ok([...outcomes].every((k) => ["ko", "time", "sudden", "cap"].includes(k)));
});

// ---- Tag (docs/34 §5.5) ----
/** Every human on stage walks at the nearest opposing fighter on stage and throws heavies. */
function tagBrawl(h) {
  let i = 0;
  return () => {
    const s = h.st();
    const on = (f) => f && Math.abs(f.x) <= 4.5 && !f.out && f.hpPct > 0;
    if (s.match && s.match.phase === "fight" && ++i % 25 === 0) for (const p of h.ps) { const f = s.fighters.find((x) => x.id === p.id); if (on(f)) h.game.onAction(p, "heavy"); }
    for (const p of h.ps) {
      const f = s.fighters.find((x) => x.id === p.id), o = s.fighters.find((x) => on(x) && f && x.team !== f.team);
      if (on(f) && o) h.stick(p, Math.sign(o.x - f.x), 0);
    }
  };
}
const tagNight = (n, seed) => { const h = night(n, seed); h.flick(h.ps[0], 0, -1); assert.equal(h.st().pick.mode, "tag"); return h; };

test("night (tag): chooser toggles mode, 4 phones -> 2 teams, match plays to champion", () => {
  const h = tagNight(4);
  h.ready(...h.ps);
  assert.equal(h.st().phase, "match");
  assert.equal(h.st().mode, "tag");
  const fs = h.st().fighters;
  assert.equal(fs.length, 4);
  assert.deepEqual(fs.map((f) => f.team), ["a", "a", "b", "b"]);
  assert.deepEqual(fs.slice(0, 2).map((f) => f.id), ["p1", "p2"], "humans pair in READY order");
  assert.equal(new Set(fs.map((f) => f.char)).size, 4, "four distinct animals");
  assert.equal(h.st().bracket.size, 2);
  assert.equal(h.st().match.toWin, 3, "a 2-team bracket is all final");
  assert.deepEqual(h.st().players.map((p) => p.role), ["fighter", "bench", "fighter", "bench"]);
  assert.ok(fs[1].x < -4.5 && fs[3].x > 4.5, "bench fighters wait off stage at their team's edge");
  assert.ok(fs.every((f) => !("hp" in f)));
  const step = tagBrawl(h);
  for (let i = 0; i < 900 * 30 && h.st().phase !== "champion"; i++) { step(); h.game.tick(1 / 30); }
  assert.equal(h.st().phase, "champion");
  assert.ok(h.st().bracket.champion);
});

test("tag: a bench phone's held stick moves nobody on the bench, and its fighter walks on it from the tag-in (no new input)", () => {
  const h = tagNight(4);
  h.ready(...h.ps);
  h.until((s) => s.match.phase === "fight", 10);
  h.stick(h.ps[1], -1, 0); // held back while benched, never sent again
  const x0 = h.st().fighters[1].x;
  h.ticks(0.3);
  assert.equal(h.st().fighters[1].x, x0, "benched: recorded only");
  h.game.onAction(h.ps[1], "punch");
  const f = () => h.st().fighters.find((x) => x.id === "p2");
  assert.equal(f().move, "RUSH");
  h.until(() => f().state !== "attack", 3);
  const x1 = f().x;
  h.ticks(0.3);
  assert.ok(f().x < x1 - 0.2, `walks back on the held stick after the RUSH: ${x1} -> ${f().x}`);
});

test("tag: a bench phone taps to TAG IN (tip, cooldown, role swap); bench stick does nothing", () => {
  const h = tagNight(4);
  h.ready(...h.ps);
  h.until((s) => s.match.phase === "fight", 10);
  assert.equal(h.me(h.ps[1]).role, "bench");
  assert.equal(h.me(h.ps[1]).tip, "TAP TO TAG IN");
  h.stick(h.ps[1], 1, 0);
  const x0 = h.st().fighters[1].x;
  h.ticks(0.2);
  assert.equal(h.st().fighters[1].x, x0, "the bench stick moves nobody");
  h.game.onAction(h.ps[1], "punch");
  const ev = h.events.filter((e) => e.t === "tag");
  assert.deepEqual(ev.map((e) => [e.team, e.in, e.out]), [["a", "p2", "p1"]]);
  const f = (id) => h.st().fighters.find((x) => x.id === id);
  assert.ok(f("p2").x <= -3.5 && f("p2").x >= -4.5, "from its edge, inside MAX_GAP of the opponent"); assert.equal(f("p2").move, "RUSH");
  assert.equal(h.me(h.ps[1]).role, "fighter"); assert.equal(h.me(h.ps[0]).role, "bench");
  assert.match(h.me(h.ps[0]).tip, /^TAG IN \d s$/);
  h.game.onAction(h.ps[0], "punch");
  assert.equal(h.events.filter((e) => e.t === "tag").length, 1, "within 4 s: refused");
  h.ticks(0.5);
  assert.ok(f("p1").x < -4.5, "the outgoing fighter is on the bench after the hop");
  assert.ok(h.me(h.ps[0]).ult === h.me(h.ps[1]).ult, "the bench phone shows the team meter");
});

test("tag: 3 humans -> 2 teams, the third has a bot partner who tags in at < 30 %", () => {
  const h = tagNight(3);
  h.ready(...h.ps);
  const fs = h.st().fighters;
  assert.deepEqual(fs.map((f) => f.team), ["a", "a", "b", "b"]);
  assert.equal(fs[2].id, "p3");
  assert.notEqual(fs[3].id, "p3");
  assert.deepEqual(h.st().players.map((p) => p.role), ["fighter", "bench", "fighter"]);
  h.until((s) => s.match.phase === "fight", 10);
  // p3's active drops under 30 %: the bot partner (bench) must tag it out; nothing is forced from the phone
  const step = tagBrawl(h);
  let tagged = null;
  for (let i = 0; i < 400 * 30 && !tagged; i++) {
    step(); h.game.tick(1 / 30);
    tagged = h.events.find((e) => e.t === "tag" && e.team === "b" && e.out === "p3");
  }
  assert.ok(tagged, "the bot partner tagged p3 out");
});

test("tag: active KO -> partner auto-in (tag event, auto); out for the round only, a new round resets all four", () => {
  const h = tagNight(4);
  h.ready(...h.ps);
  h.until((s) => s.match.phase === "fight", 10);
  const step = tagBrawl(h);
  let sawOut = false;
  for (let i = 0; i < 400 * 30 && !(h.st().match.wins.a + h.st().match.wins.b); i++) {
    step(); h.game.tick(1 / 30);
    if (h.st().fighters.some((f) => f.out)) sawOut = true;
  }
  assert.ok(sawOut, "somebody was KO'd");
  assert.ok(h.events.some((e) => e.t === "tag" && e.auto === true), "the partner walked in on its own");
  const gone = h.st().fighters.find((f) => f.out);
  assert.equal(gone.active, false);
  h.until((s) => s.match.phase === "intro" && s.match.round === 2, 20);
  assert.equal(h.st().match.round, 2);
  assert.ok(h.st().fighters.every((f) => !f.out && f.hpPct === 100 && f.red === 0), "a new round resets all four");
});

test("tag: both teams tag on the same tick", () => {
  const h = tagNight(4);
  h.ready(...h.ps);
  h.until((s) => s.match.phase === "fight", 10);
  h.game.onAction(h.ps[1], "punch"); h.game.onAction(h.ps[3], "punch");
  const ev = h.events.filter((e) => e.t === "tag");
  assert.deepEqual(ev.map((e) => e.team).sort(), ["a", "b"]);
  assert.deepEqual(h.st().fighters.map((f) => f.active), [false, true, false, true]);
  assert.equal(h.st().fighters.filter((f) => f.active).length, 2);
});

test("tag: a benched fighter never takes damage (blows, projectiles); its HP only rises", () => {
  const h = tagNight(4, 9);
  h.ready(...h.ps);
  h.until((s) => s.match.phase === "fight", 10);
  const step = tagBrawl(h), prev = new Map();
  for (let i = 0; i < 300 * 30 && h.st().phase === "match"; i++) {
    step(); h.game.tick(1 / 30);
    if (i % 90 === 40) for (const p of [h.ps[1], h.ps[3]]) h.game.onAction(p, "punch"); // keep swapping
    for (const f of h.st().fighters) {
      const benched = Math.abs(f.x) > 4.5 && !f.out && h.st().match.phase === "fight";
      if (benched && prev.has(f.id)) assert.ok(f.hpPct >= prev.get(f.id) - 1e-9, `${f.id} lost HP on the bench`);
      prev.set(f.id, benched ? f.hpPct : -1);
    }
  }
  assert.ok(h.events.some((e) => e.t === "tag"));
});

test("tag: a bench phone that leaves becomes a bot partner; the match never stalls", () => {
  const h = tagNight(4);
  h.ready(...h.ps);
  h.until((s) => s.match.phase === "fight", 10);
  h.leave(h.ps[1]);
  assert.equal(h.st().fighters.length, 4);
  h.game.onAction(h.ps[0], "heavy");
  h.leave(h.ps[0]);
  const step = tagBrawl(h);
  for (let i = 0; i < 900 * 30 && h.st().phase !== "champion"; i++) { step(); h.game.tick(1 / 30); }
  assert.equal(h.st().phase, "champion", "bots play on");
});

test("tag: headless quickSim of two bot teams decides a winner (the same sim)", () => {
  const T = (id, a, b) => ({ id, char: a, members: [{ id: `${id}a`, char: a }, { id: `${id}b`, char: b }] });
  const r = quickSim(T("x", "snaps", "dart"), T("y", "riot", "ringo"), mulberry(5), 2);
  assert.ok(r.winner === "a" || r.winner === "b");
  assert.ok(r.secs > 0 && r.secs < quickSimCap(2, TAG_ROUND_LEN) * TICK + 1);
});
test("tag: one human gets a bot partner and a bot team to fight", () => {
  const h = tagNight(1);
  h.ready(h.ps[0]);
  assert.equal(h.st().fighters.length, 4);
  assert.equal(h.st().fighters.filter((f) => f.team === "a").length, 2);
});

test("tag: a quickSim final of two bot teams resolves by the sim, never the rng fallback", () => {
  const T = (id, a, b) => ({ id, char: a, members: [{ id: `${id}a`, char: a }, { id: `${id}b`, char: b }] });
  for (const seed of [1, 2, 3]) {
    const r = quickSim(T("x", "snaps", "dart"), T("y", "riot", "ringo"), mulberry(seed), 3, { level: "hard" });
    assert.notEqual(r.kind, "cap", `seed ${seed}`);
  }
});

test("R44: a Hard first-to-3 Duel final never falls to the cap (the cap scales with toWin)", () => {
  assert.ok(quickSimCap(3, ROUND_LEN) > quickSimCap(2, ROUND_LEN) && quickSimCap(2, TAG_ROUND_LEN) > quickSimCap(2, ROUND_LEN));
  for (let seed = 1; seed <= 24; seed++) {
    const r = quickSim({ id: "A", char: CREW[seed % 6] }, { id: "B", char: CREW[(seed * 5 + 1) % 6] }, mulberry(seed), 3, { level: "hard" });
    assert.notEqual(r.kind, "cap", `seed ${seed}`);
  }
});

/** Seeded Normal bot-team Tag matches (two teams of two, four distinct animals per match) through the real sim. */
function tagMatches(n, onEvent) {
  const rounds = [];
  for (let s = 1; s <= n; s++) {
    const i = s % 6, j = (s * 5 + 1) % 6, k = (s + 2) % 6, l = (s + 3) % 6;
    const T = (id, x, y) => ({ id, char: CREW[x], members: [{ id: `${id}a`, char: CREW[x] }, { id: `${id}b`, char: CREW[y] }] });
    rounds.push(...simMatch(T("t1", i, k), T("t2", j, l), mulberry(s), 2, { level: { a: "normal", b: "normal" }, onEvent }).rounds);
  }
  return rounds;
}

test("R43: Tag between Normal bot teams ends by KO in at least half the rounds", () => {
  const rounds = tagMatches(20);
  const ko = rounds.filter((r) => r.end === "ko").length / rounds.length;
  assert.ok(rounds.length >= 40, `${rounds.length} rounds`);
  assert.ok(ko >= 0.5, `KO share ${(ko * 100).toFixed(1)} %`);
});

test("R43: a bot partner rescue-tags at most once per round per team", () => {
  let round = 0, rescues = 0; const per = new Map();
  tagMatches(12, (e) => {
    if (e.t === "round") round++;
    if (e.t === "tag" && !e.auto) { rescues++; const k = `${round}:${e.team}`; per.set(k, (per.get(k) ?? 0) + 1); }
  });
  assert.ok(rescues > 10, `bots do rescue (${rescues})`);
  assert.ok([...per.values()].every((n) => n <= 1), JSON.stringify([...per]));
});

// ---- your alley character and the TAKEN rule (docs/40 §7) ----
const pickOf = (h, p) => h.st().pick.picks.find((f) => f.id === p.id);
const picks = (h) => h.st().pick.picks.map((p) => p.char);
const lobbyBot = (h, id, slot, char) => { const b = { id, name: id, slot, color: "#888", bot: true, ...(char ? { char } : {}) }; h.roster.push(b); h.game.onPlayerJoin(b); return b; };

test("alley: the pick opens on your character; without one, or with an unknown id, by slot", () => {
  assert.deepEqual(picks(night(4, 3, ["silk", null, "nobody", "snaps"])), ["silk", "dart", "riot", "snaps"]);
});

test("alley: a swap lasts one night; the next opens on your alley character again", () => {
  const h = night(1, 3, ["silk"]);
  h.flick(h.ps[0], 1);
  assert.equal(pickOf(h, h.ps[0]).char, "christy");
  h.ready(h.ps[0]);
  assert.equal(h.st().fighters[0].char, "christy");
  h.until((s) => s.phase === "pick"); // the idle phone loses, then the champion screen
  assert.deepEqual(picks(h), ["silk"]);
});

test("taken: the first to ready has it; the other is moved on, not ready, TAKEN for 1.5 s", () => {
  const h = night(2, 3, ["dart", "dart"]);
  assert.ok(h.st().pick.picks.every((p) => p.taken === false));
  h.ready(h.ps[0]);
  assert.deepEqual(pickOf(h, h.ps[1]), { id: "p2", char: "riot", ready: false, taken: true });
  assert.equal(pickOf(h, h.ps[0]).taken, false);
  assert.equal(h.st().phase, "pick");
  h.ticks(1.4); assert.equal(pickOf(h, h.ps[1]).taken, true);
  h.ticks(0.2); assert.equal(pickOf(h, h.ps[1]).taken, false);
  h.ready(h.ps[1]);
  assert.deepEqual(h.st().fighters.map((f) => f.char), ["dart", "riot"]);
});

test("taken: a move skips a character another ready player holds, and so does the stick, both ways", () => {
  const h = night(3, 3, ["riot", "dart", "dart"]);
  h.ready(h.ps[0], h.ps[1]);
  assert.equal(pickOf(h, h.ps[2]).char, "ringo");
  h.flick(h.ps[2], -1);
  assert.equal(pickOf(h, h.ps[2]).char, "snaps", "over riot and dart");
  h.flick(h.ps[2], 1);
  assert.equal(pickOf(h, h.ps[2]).char, "ringo");
});

test("taken: moved while holding the stick, it does not step again until the stick is let go", () => {
  const h = night(2, 3, ["dart", "snaps"]);
  h.stick(h.ps[1], 1, 0);
  h.ready(h.ps[0]);
  assert.equal(pickOf(h, h.ps[1]).char, "riot", "stepped onto dart, then dart went");
  h.stick(h.ps[1], 1, 0);
  assert.equal(pickOf(h, h.ps[1]).char, "riot");
  h.flick(h.ps[1], 0); h.flick(h.ps[1], 1);
  assert.equal(pickOf(h, h.ps[1]).char, "ringo");
});

test("taken: someone who joins on a held character is moved at once; a ready player who leaves frees it", () => {
  const h = night(2, 3, ["dart", "snaps", "dart"]);
  h.ready(h.ps[0]);
  const late = h.join(3);
  assert.deepEqual(pickOf(h, late), { id: "p3", char: "riot", ready: false, taken: true });
  h.leave(h.ps[0]);
  assert.equal(pickOf(h, late).char, "riot", "nobody is pushed back");
  h.flick(late, -1);
  assert.equal(pickOf(h, late).char, "dart");
});

test("taken: the timer gives a shared character to the first in join order and moves the other to one nobody points at", () => {
  for (const mode of ["duel", "tag"]) {
    const h = night(4, 3, ["dart", "dart", "riot", "snaps"]);
    if (mode === "tag") h.flick(h.ps[0], 0, -1);
    h.ready(h.ps[3]);
    h.ticks(21);
    const s = h.st(), chars = s.bracket.chars;
    assert.equal(s.mode, mode);
    assert.deepEqual(h.ps.map((p) => chars[p.id]), ["dart", "ringo", "riot", "snaps"], mode);
  }
});

test("taken: with seven or eight people twins stay, and one match still never has two the same", () => {
  for (const n of [7, 8]) {
    const h = night(n, 3, Array(n).fill("dart"));
    h.ready(h.ps[0]);
    assert.ok(h.st().pick.picks.every((p) => p.char === "dart" && !p.taken));
    h.flick(h.ps[1], 1); h.flick(h.ps[1], -1);
    assert.equal(pickOf(h, h.ps[1]).char, "dart", "the stick lands on a held one too");
    h.ready(...h.ps.slice(1));
    const s = h.st();
    assert.equal(s.phase, "match");
    assert.equal(new Set(s.fighters.map((f) => f.char)).size, 2);
    assert.ok(h.ps.every((p) => s.bracket.chars[p.id] === "dart"));
  }
});

test("taken: seven down to six, the unready move off what a ready player holds", () => {
  const h = night(7, 3, Array(7).fill("dart"));
  h.ready(h.ps[0]);
  h.leave(h.ps[6]);
  assert.equal(pickOf(h, h.ps[0]).char, "dart");
  assert.ok(h.st().pick.picks.slice(1).every((p) => p.char === "riot" && p.taken));
});

test("taken: seven down to six, of two ready twins the later one is un-readied and moved", () => {
  const h = night(7, 3, Array(7).fill("dart"));
  h.ready(h.ps[1], h.ps[0]); // p2 first: readiness order decides, not join order
  h.leave(h.ps[6]);
  assert.deepEqual(pickOf(h, h.ps[1]), { id: "p2", char: "dart", ready: true, taken: false });
  assert.deepEqual(pickOf(h, h.ps[0]), { id: "p1", char: "riot", ready: false, taken: true });
  assert.equal(h.st().phase, "pick");
});

test("taken: a READY within 0.5 s of being moved is ignored (it was meant for the old character)", () => {
  for (const mode of ["duel", "tag"]) {
    const h = night(2, 3, ["dart", "dart"]);
    if (mode === "tag") h.flick(h.ps[0], 0, -1);
    h.ready(h.ps[0], h.ps[1]);
    assert.equal(h.st().phase, "pick", mode);
    assert.deepEqual(pickOf(h, h.ps[1]), { id: "p2", char: "riot", ready: false, taken: true });
    h.ticks(14 / 30); h.ready(h.ps[1]);
    assert.equal(pickOf(h, h.ps[1]).ready, false, "14 ticks after");
    h.ticks(1 / 30); h.ready(h.ps[1]);
    assert.equal(h.st().phase, "match", mode);
    assert.equal(h.st().mode, mode);
  }
});

test("alley: seven people in Tag, moving one twin never pushes another member off their own character", () => {
  const own = ["dart", "dart", "riot", "ringo", "riot", "ringo", "silk"];
  for (let seed = 1; seed <= 40; seed++) {
    const h = night(7, seed, own);
    h.flick(h.ps[0], 0, -1);
    h.ready(...h.ps);
    const { fighters, bracket } = h.st(), want = fighters.map((f) => bracket.chars[f.id]);
    assert.equal(new Set(fighters.map((f) => f.char)).size, 4, `seed ${seed}`);
    fighters.forEach((f, i) => { if (want.filter((c) => c === want[i]).length === 1) assert.equal(f.char, want[i], `seed ${seed} ${f.id} of ${want}`); });
  }
});

test("alley: lobby bots and filler bots take characters no human holds", () => {
  for (const mode of ["duel", "tag"]) {
    for (let seed = 1; seed <= 6; seed++) {
      const h = night(3, seed, ["riot", "silk", "christy"]);
      if (mode === "tag") h.flick(h.ps[0], 0, -1);
      lobbyBot(h, "b1", 3, "riot"); lobbyBot(h, "b2", 4, "silk");
      h.ready(...h.ps);
      const chars = h.st().bracket.chars, bots = Object.keys(chars).filter((id) => !h.ps.some((p) => p.id === id));
      assert.ok(bots.length >= 2);
      for (const id of bots) assert.ok(!["riot", "silk", "christy"].includes(chars[id]), `${mode} ${seed} ${id} ${chars[id]}`);
    }
  }
  const h = night(2, 3, ["riot", "silk"]);
  lobbyBot(h, "b1", 2, "ringo");
  h.ready(...h.ps);
  assert.equal(h.st().bracket.chars.b1, "ringo", "a lobby bot keeps its own when free");
});

test("alley: six humans in Tag keep their own characters in every match seat; bots are the ones to change", () => {
  const own = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
  for (let seed = 1; seed <= 20; seed++) {
    const h = night(6, seed, own);
    h.flick(h.ps[0], 0, -1);
    h.ready(...h.ps);
    const f = h.st().fighters;
    assert.equal(new Set(f.map((x) => x.char)).size, 4);
    for (const [i, p] of h.ps.entries()) { const x = f.find((q) => q.id === p.id); if (x) assert.equal(x.char, own[i], `seed ${seed} ${p.id}`); }
  }
});
