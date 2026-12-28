// @ts-check
// Bonk Brawl server wiring (docs/34, contract docs/07): joins -> two seats (fighters) + crowd, a fixed 30 Hz sim that per tick
// reads the sticks / bots, steps both fighters (fighter.js), resolves hits + projectiles (hit.js, projectile.js), feeds the ult meter and
// Last Stand (meter.js) and runs the round clock (round.js). Hit-stop freezes the whole sim (fighters, projectiles, clock); the ult
// cinematic freezes it 75 t. The night (docs/34 §2): "pick" (animal + READY, 20 s warm-up) -> a knockout bracket of matches (bracket.js;
// bot-vs-bot matches are resolved headless by quickSim, the same sim) with a 5 s linger between -> "champion" (awards, 10 s) -> "pick".
// Phones not in the current match are the crowd (crowd.js). Bots (ai.js) see a view 4 ticks old and act only through press / block / stick, like a phone.
// Tag (2v2, tag.js, docs/34 §5.5): `seats` stays the two ACTIVE fighters (so the sim is the duel sim); `all` holds every fighter, the bench
// ones parked off stage. A bench phone taps any button to TAG IN; the meter is per team (a side).

import { TICK, movesOf, BUFFER_TICKS, dirOf } from "./moves.js";
import { moveName } from "./names.js";
import { CAST, CHARS } from "./cast.js";
import { createFighter, actionable, press, setBlock, stick, startMove, stepFighter, startPush, glide, part, BLOCK_CURVE, STAGE_HALF, MAX_GAP } from "./fighter.js";
import { resolve, wallBounces, regenGuard } from "./hit.js";
import { spawn, stepProjectiles } from "./projectile.js";
import { createMeter, onEvent as meterEvent, canUlt, spendUlt, checkLastStand, canShove, spendShove, SHOVE_DIST, METER_MAX, LAST_STAND_PCT } from "./meter.js";
import { createMatch, stepMatch, INTRO_TICKS, KO_TICKS, BETWEEN_TICKS } from "./round.js";
import { createBot, botIntent, partnerTags, VIEW_LAG } from "./ai.js";
import { createBracket, nextBout, report, setBot, roundsFor, MAX_FIGHTERS } from "./bracket.js";
import * as Crowd from "./crowd.js";
import * as Tag from "./tag.js";

/** @typedef {import('../../shared/contract.js').GameContext} GameContext */
/** @typedef {import('../../shared/contract.js').GameInstance} GameInstance */
/** @typedef {import('../../shared/contract.js').Player} Player */
/** @typedef {import('./fighter.js').Fighter} Fighter */

export const START_X = 1.5;
export const ROUND_LEN = 45;
export const TAG_ROUND_LEN = 99;           // R43: 60 -> 99 s (two fighters a side; bot teams KO near 89 s), so Tag rounds end by KO
export const ULT_START_FREEZE = 4;         // the TV flash
export const ULT_FREEZE = 75;              // 2.5 s cinematic
export const LINGER_TICKS = 150;           // 5 s after the match
/** The phone line: the grab hint for a round's first 3 s, then the two special lines take turns every 3 s. */
const TIP_GRAB_TICKS = 90, TIP_SWAP_TICKS = 90;
export const WARM_TICKS = 600;             // 20 s pick warm-up, from the first READY
export const CHAMP_TICKS = 300;            // 10 s champion screen
export const TAKEN_TICKS = 45;             // 1.5 s: the pick card says TAKEN after a move
export const MOVED_GRACE_TICKS = 15;       // 0.5 s after a move: a READY was meant for the old character, so it is ignored
/** quickSim's cap in ticks (R44): the longest match a first-to-`toWin` can be (2 toWin - 1 rounds) plus two draw rounds, each round a full
 * clock + intro / KO / between + 20 s of hit-stop, cinematics and sudden death; still undecided there -> rng. Duel toWin 2: 10950 (6.1 min), 3: 15330; Tag (99 s): 19050 / 26670.
 * @param {number} toWin @param {number} roundLen seconds */
export const quickSimCap = (toWin, roundLen) => (2 * Math.max(1, toWin) + 1) * (INTRO_TICKS + KO_TICKS + BETWEEN_TICKS + Math.round((roundLen + 20) / TICK));
export const HAPTIC = Object.freeze({
  landLight: [15], landHeavy: [30, 20, 40], blocked: [10], hurtHeavy: [45], knockdown: [200, 60, 200],
  ultHit: [80, 40, 80, 40, 160], ko: [200, 80, 200, 80, 200], ultReady: [20, 30, 20], won: [20, 30, 20, 30, 60],
});
const BUTTONS = new Set(["punch", "heavy", "special", "ult"]);

/** @typedef {{ side: "a"|"b", id: string, pid: string|null, human: boolean, f: Fighter, input: { dx: number, dy: number },
 *   brain: import('./ai.js').Bot | null, ultWas: boolean, projSeq: number, ultAt: number, lagq: any[] }} Seat */

/** Clamp a stick to [-1,1] per axis and normalise to length <= 1; NaN / Infinity / non-numbers read as 0. @param {unknown} x @param {unknown} y */
export function cleanStick(x, y) {
  let a = typeof x === "number" && Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
  let b = typeof y === "number" && Number.isFinite(y) ? Math.max(-1, Math.min(1, y)) : 0;
  const len = Math.hypot(a, b);
  if (len > 1) { a /= len; b /= len; } // a crafted (1, 1) is no faster than a unit stick
  return { dx: a, dy: b };
}
/** Where the attacker lands when `f` shoves it: SHOVE_DIST away from the shover (equal x: along the shover's facing), stage-clamped, never past MAX_GAP.
 * @param {Fighter} f the shover @param {Fighter} o the attacker */
export function shoveX(f, o) {
  const d = Math.sign(o.x - f.x) || f.facing;
  const nx = Math.max(-STAGE_HALF, Math.min(STAGE_HALF, o.x + d * SHOVE_DIST));
  return Math.abs(nx - f.x) > MAX_GAP ? f.x + Math.sign(nx - f.x) * MAX_GAP : nx;
}
const r1 = (/** @type {number} */ v) => Math.round(v * 10) / 10;
const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;
const hpPctOf = (/** @type {Fighter} */ f) => (f.hpNow / f.hpMax) * 100;

/** @param {GameContext} ctx @returns {GameInstance} */
export function createGame(ctx) { return build(ctx, null).game; }

/**
 * Resolve a bot-vs-bot match by running the real sim (the one live matches run) headless: no phones, no rendering.
 * Capped at `quickSimCap` (R44: scales with toWin, so a final always fits); still undecided -> the winner comes from rng. `level` is the bots' level (Normal in the bracket, Hard in the final).
 * @param {{ id: string, char: string }} a @param {{ id: string, char: string }} b @param {() => number} rng @param {number} [toWin]
 * @param {{ level?: import('./ai.js').LevelName }} [opts]
 * @returns {{ winner: "a" | "b", kind: string, secs: number }}
 */
export function quickSim(a, b, rng, toWin = 2, opts = {}) {
  const r = simMatch(a, b, rng, toWin, { level: { a: opts.level ?? "normal", b: opts.level ?? "normal" } });
  return { winner: r.winner, kind: r.kind, secs: r.secs };
}

/** @typedef {{ len: number, end: "ko"|"time", lastStandWinner: boolean|null }} RoundStat */
/** @typedef {(view: any, tick: number) => any} Driver */

/**
 * The balance harness's headless hook (test/sim-harness.js): `quickSim` plus a per-side `drive` (a scripted Driver replaces the bot's brain, same
 * intent shape, same press / block / stick path), a per-side extra input `delay` in ticks, a per-side bot `level`, and per-round stats.
 * `len` = seconds of round clock used; `lastStandWinner` = did the round's winner first drop to <= 25 % HP (null: nobody did).
 * @param {{ id: string, char: string }} a @param {{ id: string, char: string }} b @param {() => number} rng @param {number} [toWin]
 * @param {{ drive?: { a?: Driver, b?: Driver }, delay?: { a?: number, b?: number }, level?: { a?: import('./ai.js').LevelName, b?: import('./ai.js').LevelName }, onEvent?: (e: any) => void }} [opts]
 * @returns {{ winner: "a" | "b", kind: string, secs: number, rounds: RoundStat[] }}
 */
export function simMatch(a, b, rng, toWin = 2, opts = {}) {
  const h = build({ roomCode: "", players: () => [], broadcastEvent: opts.onEvent ?? (() => {}), rng, now: () => 0 }, { a, b, toWin, opts, rounds: [] });
  let n = 0;
  const cap = quickSimCap(toWin, /** @type {any} */ (a).members ? TAG_ROUND_LEN : ROUND_LEN);
  for (; n < cap && !h.result(); n++) h.game.tick(TICK);
  const r = h.result();
  return { winner: r ? r.winner : rng() < 0.5 ? "a" : "b", kind: r ? r.kind : "cap", secs: n * TICK, rounds: h.rounds() };
}

/** @param {GameContext} ctx @param {{ a: { id: string, char: string }, b: { id: string, char: string }, toWin: number, opts: NonNullable<Parameters<typeof simMatch>[4]>, rounds: RoundStat[] } | null} headless */
function build(ctx, headless) {
  /** @type {Player[]} */ const joined = [];
  /** @type {Map<string, { n: number, ms: number[] }>} */ const haps = new Map();
  /** @type {Seat[]} */ let seats = [];
  /** every fighter of the match (Tag: 4, the bench ones too; Duel: the two seats) @type {Seat[]} */ let all = [];
  /** Tag: the two teams (side a, b); null in Duel @type {import('./tag.js').Team[] | null} */ let teams = null;
  /** @type {import('./round.js').Match | null} */ let match = null;
  /** @type {import('./projectile.js').Projectile[]} */ let projectiles = [];
  /** @type {Record<string, import('./meter.js').Meter>} */ let meters = { a: createMeter(), b: createMeter() };
  /** @type {{ winner: "a" | "b", kind: string } | null} */ let outcome = null;
  let tick = 0, acc = 0, freeze = 0, linger = 0, now = 0;
  /** the current freeze's length and kind (the screen's hit-stop / flash / ult cinematic, `getState().freeze`); `on` the one a finisher hit @type {{ of: number, kind: "hit" | "flash" | "cine", on?: string }} */ let freezeInfo = { of: 0, kind: "hit" };
  /** this tick was a frozen one (so `freeze.n` 0 is still reported on the last frozen tick: the screen's cinematic ends when the next state, the first live one, has none) */ let froze = false;
  /** the bots' level this match: Normal in the bracket, Hard in the final @type {import('./ai.js').LevelName} */ let botLevel = "normal";
  /** the round being fought: who first dropped to <= 25 % HP (balance stats; "tie" = both on one tick) @type {"a"|"b"|"tie"|null} */ let lowFirst = null;
  /** what this tick's events asked for: hit-stop, the ult cinematic, the side of a clean hit @type {{ hs: number, cine: boolean, clean: "a"|"b"|null, trade: boolean, flash: boolean, on: string }} */
  let cur = { hs: 0, cine: false, on: "", clean: null, trade: false, flash: false };
  /** The night: pick -> fight (bracket matches) -> champion. null = nobody here.
   * @type {{ stage: "pick" | "fight" | "champion", picks: Map<string, { ci: number, ready: boolean, dir: number, vdir: number, at: number, takenUntil: number }>, mode: "duel" | "tag", warm: number, bracket: import('./bracket.js').Bracket | null,
   *   ents: Map<string, { id: string, char: string }>, teams: Map<string, { id: string, members: { id: string, char: string }[] }>, readyN: number, champ: number, awards: { pundit: string | null, fan: string | null } | null } | null} */
  let night = null;
  let crowd = Crowd.createCrowd();
  /** @type {any[]} the last 20 sim ticks, oldest first (what the bots may look at) */ const hist = [];

  const humans = () => joined.filter((p) => !p.bot);
  /** @param {string} id */
  const seatOf = (id) => all.find((s) => s.pid === id);
  /** @param {Seat} s */
  const opp = (s) => seats[s.side === "a" ? 1 : 0];
  /** @param {string} id */
  const sideOf = (id) => (all.find((s) => s.id === id)?.side ?? "b");
  /** @param {string} id */
  const seatById = (id) => all.find((s) => s.id === id);
  /** @param {"a"|"b"|null|undefined} side */
  const idOfSide = (side) => (side ? seats[side === "a" ? 0 : 1]?.id ?? null : null);
  const live = () => !!match && match.phase === "fight";

  /** @param {Seat | undefined} s @param {number[]} ms */
  function buzz(s, ms) {
    if (!s || !s.human || !s.pid) return;
    const h = haps.get(s.pid) ?? { n: 0, ms };
    h.n++; h.ms = ms; haps.set(s.pid, h);
  }
  /** @param {string} t @param {Record<string, any>} [o] */
  const emit = (t, o = {}) => ctx.broadcastEvent({ t, ...o });

  /** @param {number} i */
  const wrap = (i) => ((i % CHARS.length) + CHARS.length) % CHARS.length;
  /** Crew member by index, never one in `taken` (all six taken: the wanted one). @param {number} want @param {string[]} taken */
  const crew = (want, taken) => { for (let k = 0; k < CHARS.length; k++) if (!taken.includes(CHARS[wrap(want + k)])) return CHARS[wrap(want + k)]; return CHARS[wrap(want)]; };
  /** A bot's character: clear of the first `avoid` list that still leaves one free. @param {number} want @param {...string[]} avoid */
  const botCrew = (want, ...avoid) => crew(want, avoid.find((l) => CHARS.some((c) => !l.includes(c))) ?? []);

  /** @param {"a"|"b"} side @param {{ id: string, pid: string|null, human: boolean, char: string }} e @returns {Seat} */
  function mkSeat(side, e) {
    const f = createFighter({ id: e.id, char: /** @type {import('./cast.js').CharId} */ (e.char), side, x: side === "a" ? -START_X : START_X });
    return { side, id: e.id, pid: e.pid, human: e.human, f, input: { dx: 0, dy: 0 }, brain: null, ultWas: false, projSeq: 0, ultAt: -99, lagq: [] };
  }

  function clearMatch() { seats = []; all = []; teams = null; match = null; projectiles = []; meters = { a: createMeter(), b: createMeter() }; freeze = 0; linger = 0; tick = 0; hist.length = 0; outcome = null; }

  /** @param {{ id: string, char: string }} ea @param {{ id: string, char: string }} eb @param {number} toWin seat the pair and start the intro */
  function seatMatch(ea, eb, toWin, final = false) {
    const humanOf = (/** @type {string} */ id) => !!night && !!night.bracket && !night.bracket.entrants.find((e) => e.id === id)?.bot && joined.some((p) => p.id === id && !p.bot);
    const ha = humanOf(ea.id), hb = humanOf(eb.id);
    let ca = ea.char, cb = eb.char;
    if (ca === cb) { if (!ha && hb) ca = crew(CHARS.indexOf(/** @type {any} */ (ca)) + 1, [cb]); else cb = crew(CHARS.indexOf(/** @type {any} */ (cb)) + 1, [ca]); } // never the same animal in one match
    clearMatch();
    seats = [mkSeat("a", { id: ea.id, pid: ha ? ea.id : null, human: ha, char: ca }), mkSeat("b", { id: eb.id, pid: hb ? eb.id : null, human: hb, char: cb })];
    all = seats.slice();
    match = createMatch({ toWin, roundLen: ROUND_LEN });
    botLevel = final ? "hard" : "normal";
  }

  /** Tag: two teams of two. Four distinct animals; each team's first member starts active, the other is parked. @param {{ id: string, members: { id: string, char: string }[] }} ta @param {{ id: string, members: { id: string, char: string }[] }} tb @param {number} toWin */
  function seatTag(ta, tb, toWin, final = false) {
    const isHuman = (/** @type {string} */ id) => !headless && joined.some((p) => p.id === id && !p.bot);
    clearMatch();
    /** @type {string[]} */ const taken = [];
    /** @type {Map<string, string>} */ const chars = new Map();
    const members = [...ta.members, ...tb.members], wanted = members.map((e) => e.char);
    // humans are seated first; a twin's replacement is a character none of the four asked for, so nobody else is pushed off theirs
    for (const e of members.sort((x, y) => Number(isHuman(y.id)) - Number(isHuman(x.id)))) {
      const ch = taken.includes(e.char) ? crew(CHARS.indexOf(/** @type {any} */ (e.char)) + 1, [...wanted, ...taken]) : e.char;
      taken.push(ch); chars.set(e.id, ch);
    }
    const mk = (/** @type {"a"|"b"} */ side, /** @type {{ id: string, char: string }} */ e) => {
      const h = isHuman(e.id);
      return mkSeat(side, { id: e.id, pid: h ? e.id : null, human: h, char: /** @type {string} */ (chars.get(e.id)) });
    };
    const sa = ta.members.map((e) => mk("a", e)), sb = tb.members.map((e) => mk("b", e));
    all = [...sa, ...sb];
    teams = [Tag.createTeam([sa[0].f, sa[1].f]), Tag.createTeam([sb[0].f, sb[1].f])];
    seats = [sa[0], sb[0]];
    match = createMatch({ toWin, roundLen: TAG_ROUND_LEN });
    botLevel = final ? "hard" : "normal";
  }

  /** @param {Seat} s @returns {import('./tag.js').Team} */
  const teamOf = (s) => /** @type {import('./tag.js').Team[]} */ (teams)[s.side === "a" ? 0 : 1];
  /** @param {Seat} s is this fighter on stage (in the sim)? */
  const onStage = (s) => seats.includes(s);
  /** Put the team's active fighter in its seat slot. @param {import('./tag.js').Team} t */
  function syncSeat(t) {
    const s = all.find((q) => q.f === Tag.activeOf(t)), i = t.side === "a" ? 0 : 1;
    if (!s) return;
    if (seats[i] !== s) seats[i].input = { dx: 0, dy: 0 }; // the one leaving: its stale stick must not drive it back in
    seats[i] = s;
  }
  /** A tag (phone tap or bot rule): the partner rushes in, the active hops out. @param {import('./tag.js').Team} t */
  function doTag(t) {
    if (!live() || freeze > 0) return false; // hit-stop / the ult cinematic: no tags
    const ev = Tag.requestTag(t, tick, seats[t.side === "a" ? 1 : 0].f);
    if (!ev) return false;
    syncSeat(t); emit("tag", { team: ev.team, in: ev.in, out: ev.out });
    return true;
  }
  /** A new round: both back on their marks at full HP and guard; meter and Last Stand ("ready" / "used") carry over. */
  function resetRound() {
    projectiles = []; freeze = 0; hist.length = 0; lowFirst = null;
    for (const s of all) {
      const f = s.f, hpMax = f.hpMax, lastStand = f.lastStand, block = f.block, moveSeq = f.moveSeq; // moveSeq keys hit.js's once-per-move record and the projectile spawn: it never goes back
      Object.assign(f, createFighter({ id: f.id, char: f.char, side: s.side, x: s.side === "a" ? -START_X : START_X }), { hpMax, hpNow: hpMax, lastStand, block, blockAt: tick, moveSeq });
      s.input = { dx: s.input.dx, dy: s.input.dy };
      s.lagq.length = 0; // the harness's late intents never cross into the next round
    }
    if (teams) for (const t of teams) { Tag.resetTeam(t); syncSeat(t); }
  }

  // ---- bots (ai.js): perceive a view REACT_TICKS old, act through the phone path (press / setBlock / stick) ----
  /** A fighter as a bot may see it: what the TV shows (plain numbers; no inputs: a held BLOCK is not drawn, R42; the guard bar is). @param {Seat} s */
  const seen = (s) => ({ char: s.f.char, x: s.f.x, y: s.f.y, facing: s.f.facing, state: s.f.state, move: s.f.move, mt: s.f.mt, hpPct: hpPctOf(s.f), guard: s.f.guard, seq: s.f.moveSeq,
    meter: meters[s.side].v, ls: s.f.lastStand === "ready", air: s.f.y > 0 || s.f.airT >= 0 });

  /** The view a seat's bot gets: the snapshot from `VIEW_LAG` ticks ago, from its own point of view. @param {Seat} s */
  function viewFor(s) {
    let h = null;
    for (let i = hist.length - 1; i >= 0; i--) if (hist[i].tick <= tick - VIEW_LAG) { h = hist[i]; break; }
    if (!h) return null; // younger than the view lag (a fresh round): it sees nothing yet
    const id = s.id;
    return { tick: h.tick, me: h[s.side], opp: h[s.side === "a" ? "b" : "a"], proj: h.proj.map((/** @type {any} */ p) => ({ x: p.x, dir: p.dir, mine: p.owner === id })) };
  }

  /** @param {Seat} s */
  function botThink(s) {
    const drv = headless?.opts.drive?.[s.side];
    if (!s.brain && !drv) s.brain = createBot(CAST[s.f.char].persona, headless?.opts.level?.[s.side] ?? botLevel, ctx.rng);
    const v = viewFor(s);
    if (!v) { s.input = { dx: 0, dy: 0 }; setBlock(s.f, false, tick); return; }
    let it = (drv ? drv(v, tick) : s.brain && botIntent(s.brain, v, tick)) ?? {};
    const dl = headless?.opts.delay?.[s.side] ?? 0; // balance harness: this side's intents arrive `dl` ticks late
    if (dl > 0) { s.lagq.push(it); it = s.lagq.length > dl ? s.lagq.shift() : {}; }
    const st = cleanStick(it.stick?.x, it.stick?.y);
    s.input = st;
    stick(s.f, st.dx, st.dy, tick);
    setBlock(s.f, !!it.block, tick);
    if (it.press) { const q = cleanStick(it.press.dx, it.press.dy); doPress(s, it.press.button, q.dx, q.dy); }
  }

  /** The shared press path of phones and bots. @param {Seat} s @param {string} button @param {number} dx @param {number} dy */
  function doPress(s, button, dx, dy) {
    if (!live() || !BUTTONS.has(button) || s.f.state === "ko") return;
    if (button === "ult") s.ultAt = tick; // buffered like the other presses (BUFFER_TICKS)
    press(s.f, /** @type {any} */ (button), dx, dy, tick);
  }

  /** @param {Seat} s @param {boolean} on */
  function doBlock(s, on) { setBlock(s.f, on, tick); }

  /** @param {Seat} s @param {number} dx @param {number} dy */
  function setStick(s, dx, dy) {
    s.input = { dx, dy };
    if (teams && !onStage(s)) return; // a bench phone's stick is only recorded (no flicks, no dash / jump): its fighter walks on it from its first tick in
    if (live() && freeze <= 0 && onStage(s)) stick(s.f, dx, dy, tick); // frozen: no edges (no dash / jump from flicks); the per-tick feed re-applies the latest input after
  }

  // ---- one sim tick of a live round ----
  /** @param {any[]} evs hit.js / projectile.js events */
  function onHits(evs) {
    for (const e of evs) {
      const by = seatById(e.by), on = seatById(e.on);
      meterEvent(meters, e, (id) => sideOf(id));
      cur.hs = Math.max(cur.hs, e.hitstop ?? 0);
      emit(e.type, { by: e.by, on: e.on, move: e.move, dmg: e.scaled, x: r3(on?.f.x ?? 0), y: r3((on?.f.y ?? 0) + 0.9) });
      const m = movesOf(by?.f.char)[/** @type {import('./moves.js').MoveId} */ (e.move)], heavy = m.kind !== "light";
      if (e.type === "hit" || e.type === "grab") {
        cur.clean = cur.clean ?? (by ? by.side : null);
        buzz(by, heavy ? HAPTIC.landHeavy : HAPTIC.landLight);
        if (heavy) buzz(on, HAPTIC.hurtHeavy);
        if (on && on.f.combo >= 3) emit("combo", { by: e.by, on: e.on, n: on.f.combo });
        if (e.move === "ULT") { emit("ultHit", { by: e.by, on: e.on }); cur.cine = true; cur.on = e.on; buzz(on, HAPTIC.ultHit); }
      } else if (e.type === "counter") { cur.clean = cur.clean ?? (by ? by.side : null); buzz(by, HAPTIC.landHeavy); buzz(on, HAPTIC.hurtHeavy); }
      else if (e.type === "trade") cur.trade = true;
      else if (e.type === "block") { buzz(on, HAPTIC.blocked); if (e.move === "ULT") emit("ultBlock", { by: e.by, on: e.on }); }
      else if (e.type === "knockdown" && e.move !== "ULT") buzz(on, HAPTIC.knockdown); // an ult hit has its own pattern
    }
  }

  function fightStep() {
    hist.push({ tick, a: seen(seats[0]), b: seen(seats[1]), proj: projectiles.map((p) => ({ x: p.x, dir: p.dir, owner: p.owner })) }); if (hist.length > 20) hist.shift();
    // 1. sticks and buffer
    for (const s of seats) {
      if (!s.human) botThink(s);
      else { stick(s.f, s.input.dx, s.input.dy, tick); s.f.blockAt = s.f.block ? tick : s.f.blockAt; } // a phone that is still here keeps its hold fresh
    }
    if (teams) for (const t of teams) { // a bot partner on the bench tags in when its active teammate is under 30 % HP (the same doTag path as a phone), once per round per team (R43)
      const bs = all.find((q) => q.f === Tag.benchOf(t));
      if (bs && !bs.human && !t.rescued && partnerTags(hpPctOf(Tag.activeOf(t)), Tag.canTag(t, tick), hpPctOf(bs.f)) && doTag(t)) t.rescued = true;
    }
    // 2. both pushes glide, then stepFighter x2 (neither side moves first)
    glide(seats[0].f, seats[1].f);
    const was = seats.map((s) => actionable(s.f));
    const outs = seats.map((s) => stepFighter(s.f, opp(s).f, tick));
    part(seats[0].f, seats[1].f);
    // the ult (R27): buffered for BUFFER_TICKS like other presses; fires on the first tick the fighter is actionable + grounded and the meter / a Last Stand charge allows.
    // It has priority: a normal move or dash / jump that only just began this tick is overridden (and its buffered press dropped), so mashing never starves it.
    seats.forEach((s, i) => {
      const f = s.f, out = outs[i];
      if (f.ultReq && tick - s.ultAt > BUFFER_TICKS) f.ultReq = false;
      const fresh = was[i] && (!!out.started || ((f.state === "dash" || f.state === "hop" || f.state === "prejump") && f.mt === 0));
      if (f.ultReq && (actionable(f) || fresh) && f.y <= 0) {
        const how = canUlt(meters[s.side], f);
        if (how) {
          spendUlt(meters[s.side], f, how); startMove(f, "ULT"); f.ultReq = false; s.ultWas = false;
          f.vx = 0; f.dashReq = null; f.jumpReq = null; f.airT = -1; f.string = 0;
          emit("ultStart", { by: f.id }); cur.hs = Math.max(cur.hs, ULT_START_FREEZE); cur.flash = true;
          if (how === "last") emit("lastStand", { id: f.id, on: false });
        }
      }
    });
    // specials and the projectile spawn (after the ult decision: an overridden move never announces itself)
    seats.forEach((s, i) => {
      const out = outs[i];
      if (out.started && out.started === s.f.move && movesOf(s.f.char)[out.started].kind === "special") emit("special", { by: s.id, move: out.started });
      if (out.active && s.f.move && movesOf(s.f.char)[s.f.move].proj && s.projSeq !== s.f.moveSeq) {
        s.projSeq = s.f.moveSeq;
        const p = spawn(projectiles, s.f, tick, s.f.move);
        if (p) emit("projectile", { by: s.id, x: r3(p.x), dir: p.dir });
      }
    });
    // the shove: BLOCK + toward in blockstun costs half the meter, pushes the attacker away, no damage
    for (const s of seats) {
      const f = s.f;
      if (f.shoveReq && canShove(meters[s.side], f)) {
        spendShove(meters[s.side]);
        const o = opp(s).f;
        // the blocked hit that opened the shove may still be pushing him back: what is left of that is added, not dropped
        const rest = o.push?.curve === BLOCK_CURVE ? o.push.dx * o.push.curve.slice(o.push.i).reduce((n, v) => n + v, 0) : 0;
        startPush(o, shoveX(f, { ...o, x: Math.max(-STAGE_HALF, Math.min(STAGE_HALF, o.x + rest)) }) - o.x);
        f.state = "idle"; f.stun = 0; f.mt = 0;
        emit("shove", { by: s.id, on: o.id });
      }
      f.shoveReq = false;
    }
    // 3. hits + projectiles
    onHits(resolve(seats[0].f, seats[1].f, tick));
    onHits(stepProjectiles(projectiles, [seats[0].f, seats[1].f], tick));
    if (teams) for (const t of teams) for (const e of Tag.stepTeam(t, TICK, seats[t.side === "a" ? 1 : 0].f, tick)) { syncSeat(t); emit("tag", { team: e.team, in: e.in, out: e.out, auto: true }); }
    // 4. the meter's "ult ready" buzz, 5. Last Stand
    for (const s of seats) {
      if (s.f.hpNow > 0 && checkLastStand(s.f)) { emit("lastStand", { id: s.id, on: true }); buzz(s, HAPTIC.ultReady); }
      const ready = canUlt(meters[s.side], s.f) !== null;
      if (ready && !s.ultWas) buzz(s, HAPTIC.ultReady);
      s.ultWas = ready;
      regenGuard(s.f, TICK);
    }
    // balance stat: who first dropped to <= 25 % HP this round; both on the same tick = neither credited (lowFirst "tie")
    if (!lowFirst) { const lo = seats.filter((s) => s.f.hpNow / s.f.hpMax <= LAST_STAND_PCT); if (lo.length) lowFirst = lo.length === 2 ? "tie" : lo[0].side; }
  }
  /** Between rounds / after the match: nobody fights, the standing fighters settle. @param {Seat} s */
  function settle(s) {
    const f = s.f;
    if (f.state === "ko") return;
    f.buf = null; f.ultReq = false; f.shoveReq = false; f.dx = 0; f.dy = 0; f.dashReq = null; f.jumpReq = null;
    stepFighter(f, opp(s).f, tick);
  }

  function simTick() {
    now++; froze = false;
    Crowd.decay(crowd, TICK);
    if (!night) return;
    if (night.stage === "pick") { if (night.warm > 0 && --night.warm === 0) startNight(); return; }
    if (night.stage === "champion") { if (--night.champ <= 0) newNight(); return; }
    if (!match || seats.length < 2) return;
    if (freeze > 0) { freeze--; froze = true; stepMatch(match, TICK, { hpPct: hpPcts(), frozen: true }); return; }
    tick++;
    cur = { hs: 0, cine: false, on: "", clean: null, trade: false, flash: false };
    let ko = /** @type {"a"|"b"|"both"|null} */ (null);
    if (match.phase === "fight") {
      fightStep();
      const dead = seats.filter((s) => s.f.hpNow <= 0 && (!teams || !Tag.isOut(teamOf(s), s.f)));
      for (const s of dead) { if (s.f.state !== "ko" && (s.f.state !== "hitstun" || s.f.y > 0)) s.f.wallUsed = true; // only a body knocked back on its feet can still bounce
        s.f.state = "ko"; s.f.move = null; s.f.y = 0; s.f.vy = 0; s.f.stun = 0; buzz(s, HAPTIC.ko); }
      if (teams) { // Tag: a KO is the partner's cue; the ROUND is lost only when both fighters of a team are down
        /** @type {("a"|"b")[]} */ const lost = [];
        for (const s of dead) { if (Tag.onKo(teamOf(s), tick).teamOut) lost.push(s.side); }
        ko = lost.length === 2 ? "both" : lost.length === 1 ? lost[0] : null;
      } else ko = dead.length === 2 ? "both" : dead.length === 1 ? dead[0].side : null;
    } else {
      projectiles = [];
      glide(seats[0].f, seats[1].f); // the finishing blow still carries the body, into the wall too
      for (const s of seats) { s.f.ultReq = false; settle(s); }
      part(seats[0].f, seats[1].f);
      onHits(wallBounces(seats[0].f, seats[1].f));
    }
    const prev = match.phase;
    for (const e of stepMatch(match, TICK, { hpPct: hpPcts(), ko, clean: cur.trade ? null : cur.clean })) onMatchEvent(e);
    if (headless && prev === "fight" && (match.phase === "ko" || match.phase === "timeup")) {
      const r = match.result;
      headless.rounds.push({ len: r3(match.roundLen - match.clock), end: r && r.by === "ko" || !r ? "ko" : "time", lastStandWinner: r && lowFirst && lowFirst !== "tie" ? r.winner === lowFirst : null });
    }
    if (prev === "between" && match.phase === "intro") resetRound();
    freeze = cur.cine ? ULT_FREEZE : cur.hs;
    if (freeze > 0) freezeInfo = { of: freeze, kind: cur.cine ? "cine" : cur.flash ? "flash" : "hit", ...(cur.cine ? { on: cur.on } : {}) };
    if (match.phase === "done" && !headless && linger > 0 && --linger <= 0) nextMatch();
  }

  const hpPcts = () => (teams ? { a: Tag.teamPct(teams[0]), b: Tag.teamPct(teams[1]) } : { a: hpPctOf(seats[0].f), b: hpPctOf(seats[1].f) });

  /** @param {import('./round.js').RoundEvent} e */
  function onMatchEvent(e) {
    switch (e.type) {
      case "round": emit("round", { round: e.round }); break;
      case "fight": if (match && match.round === 1) Crowd.close(crowd); emit("fight"); break;
      case "ko": emit("ko", { on: e.loser === "both" ? "both" : idOfSide(e.loser) }); break;
      case "timeup": emit("timeup"); break;
      case "sudden": emit("sudden"); break;
      case "perfect": emit("perfect", { id: idOfSide(e.side) }); break;
      case "finish": {
        const w = seats.find((s) => s.side === e.winner);
        emit("finish", { winner: w ? w.id : null, side: e.winner });
        for (const q of all) if (q.side === e.winner) buzz(q, HAPTIC.won);
        outcome = { winner: e.winner, kind: match?.result?.by ?? "ko" };
        linger = LINGER_TICKS;
        if (night && night.bracket && w) { report(night.bracket, entrantOf(w.id)); Crowd.settle(crowd, e.winner); }
        break;
      }
    }
  }

  // ---- the night: pick -> bracket matches -> champion ----
  /** The bracket entrant a fighter belongs to: itself in Duel, its team in Tag. @param {string} id */
  const entrantOf = (id) => { if (night && night.mode === "tag") for (const [tid, t] of night.teams) if (t.members.some((m) => m.id === id)) return tid; return id; };
  const pickers = () => humans().slice(0, MAX_FIGHTERS);
  /** Still in the bracket: an entrant (its team in Tag) who has not lost. @param {string} rawId */
  const alive = (rawId) => { const id = entrantOf(rawId); return !!night && !!night.bracket && night.bracket.entrants.some((e) => e.id === id) &&
    !night.bracket.rounds.some((r) => r.some((m) => m.winner !== null && m.winner !== id && (m.a === id || m.b === id))); };
  /** Where a player's pick (or a lobby bot) starts: the alley character, else by slot. @param {Player} p */
  const homeOf = (p) => { const i = CHARS.indexOf(/** @type {any} */ (p.char)); return i < 0 ? wrap(p.slot) : i; };
  /** @param {Player} p */
  function addPicker(p) { if (night && !night.picks.has(p.id)) night.picks.set(p.id, { ci: homeOf(p), ready: false, dir: 0, vdir: 0, at: 0, takenUntil: 0 }); }

  // TAKEN (docs/40 §7): a character belongs to the first who readies on it. More than six pickers: twins are allowed.
  const oneEach = () => !!night && night.picks.size <= CHARS.length;
  const readyHeld = () => [...(night?.picks.values() ?? [])].filter((k) => k.ready).map((k) => k.ci);
  /** Move a pick off a held character, to the next free one, preferably not in `shy`. @param {{ ci: number, takenUntil: number }} pk @param {number[]} held @param {number[]} [shy] */
  function moveOff(pk, held, shy = []) {
    if (!held.includes(pk.ci)) return;
    const free = CHARS.map((_, k) => wrap(pk.ci + k)).filter((i) => !held.includes(i));
    pk.ci = free.find((i) => !shy.includes(i)) ?? free[0] ?? pk.ci;
    pk.takenUntil = now + TAKEN_TICKS;
  }
  /** One each: of two ready twins (left over from seven) the later is un-readied, and nobody unready stays on a ready player's character. */
  function settlePicks() {
    if (!night || !oneEach()) return;
    /** @type {number[]} */ const held = [];
    for (const pk of [...night.picks.values()].filter((k) => k.ready).sort((a, b) => a.at - b.at)) if (held.includes(pk.ci)) pk.ready = false; else held.push(pk.ci);
    for (const pk of night.picks.values()) if (!pk.ready) moveOff(pk, held);
  }

  /** A fresh night at the pick screen (also after the champion). */
  function newNight() {
    clearMatch();
    night = { stage: "pick", picks: new Map(), mode: night ? night.mode : "duel", warm: -1, bracket: null, ents: new Map(), teams: new Map(), readyN: 0, champ: 0, awards: null };
    crowd = Crowd.createCrowd();
    for (const p of humans()) Crowd.join(crowd, p.id);
    for (const p of pickers()) addPicker(p);
  }

  /** Everyone who is here and picking has pressed a button. */
  const allReady = () => !!night && night.picks.size > 0 && [...night.picks.values()].every((p) => p.ready);

  /** @param {string} id */
  function ready(id) {
    const pk = night?.picks.get(id);
    if (!night || !pk || pk.ready || now < pk.takenUntil - TAKEN_TICKS + MOVED_GRACE_TICKS) return;
    pk.ready = true; pk.at = ++night.readyN;
    settlePicks();
    if (night.warm < 0) night.warm = WARM_TICKS;
    if (allReady()) startNight();
  }

  function startNight() {
    if (!night) return;
    const ids = [...night.picks.keys()].filter((id) => joined.some((p) => p.id === id));
    if (!ids.length) return;
    if (oneEach()) { // the timer ran out: the unready share nothing, first in join order first
      const held = readyHeld(), all = [...night.picks.values()];
      for (const pk of all) if (!pk.ready) { moveOff(pk, held, all.filter((k) => k !== pk).map((k) => k.ci)); held.push(pk.ci); }
    }
    night.ents.clear();
    for (const id of ids) night.ents.set(id, { id, char: CHARS[night.picks.get(id)?.ci ?? 0] });
    const held = charsOf();
    const lobby = joined.filter((p) => p.bot).slice(0, Math.max(0, MAX_FIGHTERS - ids.length)); // lobby bots (docs/16) sit after the humans
    for (const p of lobby) night.ents.set(p.id, { id: p.id, char: botCrew(homeOf(p), charsOf(), held) });
    night.teams.clear();
    if (night.mode === "tag") { startTagNight(ids, lobby); return; }
    night.bracket = createBracket([...ids.map((id) => ({ id, bot: false })), ...lobby.map((p) => ({ id: p.id, bot: true }))], { byes: false }, ctx.rng);
    let n = 0;
    for (const e of night.bracket.entrants) if (e.bot && !night.ents.has(e.id)) night.ents.set(e.id, { id: e.id, char: botCrew(++n * 5 + 1, charsOf(), held) });
    night.stage = "fight"; night.warm = -1;
    nextMatch();
  }

  /** The characters of tonight's entrants so far. */
  const charsOf = () => [...(night?.ents.values() ?? [])].map((e) => e.char);

  /** Tag: teams of two in READY order (humans first, bots fill), bracket of 2-4 teams padded with bot teams. @param {string[]} ids pickers @param {Player[]} lobby */
  function startTagNight(ids, lobby) {
    if (!night) return;
    const nt = night, order = [...ids].sort((x, y) => (nt.picks.get(x)?.at || 1e9) - (nt.picks.get(y)?.at || 1e9));
    const ft = Tag.formTeams([...order.map((id) => ({ id, human: true })), ...lobby.map((p) => ({ id: p.id, human: false }))], ctx.rng);
    const humanChars = ids.map((id) => /** @type {string} */ (nt.ents.get(id)?.char));
    let n = 0;
    /** @param {string} id @param {string[]} team */
    const botChar = (id, team) => { const c = botCrew(++n * 5 + 1, [...charsOf(), ...team], [...humanChars, ...team], team); nt.ents.set(id, { id, char: c }); return c; };
    for (const t of ft) {
      const taken = t.members.map((m) => nt.ents.get(m.id)?.char).filter((c) => c);
      for (const m of t.members) if (!nt.ents.has(m.id)) taken.push(botChar(m.id, /** @type {string[]} */ (taken)));
      nt.teams.set(t.id, { id: t.id, members: t.members.map((m) => ({ id: m.id, char: /** @type {{ char: string }} */ (nt.ents.get(m.id)).char })) });
    }
    nt.bracket = createBracket(ft.map((t) => ({ id: t.id, bot: !t.members.some((m) => m.human), members: t.members.map((m) => m.id) })), { byes: false }, ctx.rng);
    for (const e of nt.bracket.entrants) if (!nt.teams.has(e.id)) { // a padded bot team
      const a = botChar(`${e.id}a`, []), b = botChar(`${e.id}b`, [a]);
      nt.teams.set(e.id, { id: e.id, members: [{ id: `${e.id}a`, char: a }, { id: `${e.id}b`, char: b }] });
    }
    nt.stage = "fight"; nt.warm = -1;
    nextMatch();
  }

  /** Resolve bot-vs-bot matches with the real sim, then seat the next real match; or crown the champion. */
  function nextMatch() {
    if (!night || !night.bracket) return;
    const br = night.bracket, ents = night.ents;
    const ent = (/** @type {string} */ id) => { const t = night?.mode === "tag" ? night.teams.get(id) : null; return t ? { id, char: t.members[0].char, members: t.members } : /** @type {{ id: string, char: string }} */ (ents.get(id)); };
    const m = nextBout(br, (a, b, final) => {
      const ea = ent(a), eb = ent(b);
      return quickSim(ea, eb, ctx.rng, roundsFor({ final }), { level: final ? "hard" : "normal" }).winner === "a" ? a : b;
    });
    if (!m) { clearMatch(); night.stage = "champion"; night.champ = CHAMP_TICKS; night.awards = Crowd.awards(crowd, new Set(humans().map((p) => p.id))); return; }
    Crowd.reset(crowd);
    if (night.mode === "tag") seatTag(/** @type {any} */ (night.teams.get(m.a)), /** @type {any} */ (night.teams.get(m.b)), roundsFor(m), m.final);
    else seatMatch(ent(m.a), ent(m.b), roundsFor(m), m.final);
  }

  if (headless) {
    const ha = /** @type {any} */ (headless.a), hb = /** @type {any} */ (headless.b);
    if (ha.members) seatTag(ha, hb, headless.toWin);
    else {
      seats = [mkSeat("a", { id: ha.id, pid: null, human: false, char: ha.char }), mkSeat("b", { id: hb.id, pid: null, human: false, char: hb.char })];
      all = seats.slice();
      match = createMatch({ toWin: headless.toWin, roundLen: ROUND_LEN });
    }
    night = { stage: "fight", picks: new Map(), mode: ha.members ? "tag" : "duel", warm: -1, bracket: null, ents: new Map(), teams: new Map(), readyN: 0, champ: 0, awards: null };
  }

  /** The corner a stick position points at. @param {number} dx @returns {"a"|"b"|null} */
  const corner = (dx) => (dx <= -0.5 ? "a" : dx >= 0.5 ? "b" : null);

  /** The tip for a phone that is not fighting this match (<= 24 chars, game text only). @param {string} id */
  function crowdTip(id) {
    if (night && night.stage === "pick") return "Waiting for the night";
    if (crowd.open && !crowd.pred[id]) return "Stick: pick a corner";
    return "Any button: CHEER";
  }

  /** @param {string} id */
  function tipFor(id) {
    if (!night) return "watching";
    const pk = night.picks.get(id);
    if (night.stage === "pick") return pk ? (pk.ready ? "Ready! Waiting..." : "Stick pick, btn READY") : crowdTip(id);
    const s = seatOf(id);
    if (!s || !s.human || !match || night.stage !== "fight") return crowdTip(id);
    if (match.phase === "done") return outcome && outcome.winner === s.side ? "You win!" : "Good fight";
    if (match.phase === "intro") return "Get ready!";
    if (teams && !onStage(s)) { // the bench phone
      const t = teamOf(s);
      if (Tag.isOut(t, s.f)) return "KO'd: back next round";
      const cd = Tag.cooldownLeft(t, tick);
      return match.phase === "between" ? "Next round" : cd > 0 ? `TAG IN ${Math.ceil(cd * TICK)} s` : "TAP TO TAG IN";
    }
    if (s.f.lastStand === "ready") return "LAST STAND!";
    if (canUlt(meters[s.side], s.f)) return "ULT READY!";
    if (match.phase !== "fight") return "Next round";
    // the moves (docs/42 §7): the grab for the round's first seconds, the forward special while the stick is held toward, else the other two in turn (the sim's ticks: match.t)
    if (match.t < TIP_GRAB_TICKS) return "GRAB = BLOCK+PUNCH";
    if (dirOf(s.input.dx, s.input.dy, s.f.facing) === "f") return `SPECIAL = ${moveName(s.f.char, "S_FWD")}`;
    return Math.floor((match.t - TIP_GRAB_TICKS) / TIP_SWAP_TICKS) % 2 ? `UP+SPEC = ${moveName(s.f.char, "S_UP")}` : `SPECIAL = ${moveName(s.f.char, "S_OWN")}`;
  }

  /** Is this phone fighting the match on screen right now? @param {string} id */
  function inMatch(id) { const s = seatOf(id); return !!s && s.human && !!night && night.stage === "fight"; }

  /** @param {Seat} s 0-100: the meter as a percent, 100 when a Last Stand charge is ready */
  const ultPct = (s) => (s.f.lastStand === "ready" && onStage(s) ? 100 : Math.floor((meters[s.side].v / METER_MAX) * 100));

  /** fighter: on stage / picking / a seated winner; bench: Tag partner waiting; crowd: everyone else (bracket fighters waiting for a later match too). @param {Player} p @returns {"fighter"|"bench"|"crowd"} */
  function roleOf(p) {
    if (!night) return "crowd";
    if (night.stage === "pick") return night.picks.has(p.id) ? "fighter" : "crowd";
    if (night.stage === "champion") return alive(p.id) ? "fighter" : "crowd";
    const s = seatOf(p.id);
    if (!s || !s.human || !match) return "crowd";
    if (match.phase === "done") return alive(p.id) ? "fighter" : "crowd";
    return onStage(s) ? "fighter" : "bench";
  }

  /** Stick for a phone: fighting, picking (animals, the chooser's mode) or the crowd (a corner). @param {Player} p @param {number} x @param {number} y */
  function phoneStick(p, x, y) {
    const { dx, dy } = cleanStick(x, y);
    if (inMatch(p.id)) { setStick(/** @type {Seat} */ (seatOf(p.id)), dx, dy); return; }
    if (!night || p.bot) return;
    const pk = night.picks.get(p.id);
    if (night.stage === "pick" && pk) { // ←/→ cycles the animals once per push; the chooser's ↑/↓ toggles the mode (edge-triggered)
      const d = Math.abs(dx) >= 0.6 ? Math.sign(dx) : Math.abs(dx) < 0.3 ? 0 : pk.dir;
      if (d !== 0 && d !== pk.dir && !pk.ready) {
        const held = oneEach() ? readyHeld() : [];
        for (let k = 0; k < CHARS.length; k++) { pk.ci = wrap(pk.ci + d); if (!held.includes(pk.ci)) break; }
      }
      pk.dir = d;
      const v = Math.abs(dy) >= 0.6 ? Math.sign(dy) : Math.abs(dy) < 0.3 ? 0 : pk.vdir;
      if (v !== 0 && v !== pk.vdir && humans()[0]?.id === p.id) night.mode = night.mode === "duel" ? "tag" : "duel";
      pk.vdir = v;
      return;
    }
    const side = corner(dx);
    if (side) Crowd.predict(crowd, p.id, side);
  }

  /** A phone left / came back: its entrant (Duel: itself; Tag: its team, a bot team once no human is left in it). @param {string} id @param {boolean} [left] */
  function botTeam(id, left = true) {
    if (!night || !night.bracket) return;
    const eid = entrantOf(id), t = night.teams.get(eid);
    setBot(night.bracket, eid, t ? !t.members.some((m) => joined.some((p) => p.id === m.id && !p.bot)) : left);
  }

  /** @type {GameInstance} */
  const game = {
    onPlayerJoin(p) {
      if (joined.some((q) => q.id === p.id)) return;
      joined.push(p);
      if (p.bot) return; // a lobby bot is no picker and no crowd: startNight seats it after the humans, the bracket pads the rest
      Crowd.join(crowd, p.id);
      if (!night) { newNight(); return; }
      if (night.stage === "pick") { if (pickers().some((q) => q.id === p.id)) { addPicker(p); settlePicks(); } return; }
      const own = all.find((s) => s.id === p.id);
      if (own) { own.pid = p.id; own.human = true; own.input = { dx: 0, dy: 0 }; } // reconnect: take the fighter back
      if (night.bracket && night.ents.has(p.id)) botTeam(p.id, false);
    },

    onPlayerLeave(p) {
      const i = joined.findIndex((q) => q.id === p.id);
      if (i >= 0) joined.splice(i, 1);
      haps.delete(p.id);
      Crowd.leave(crowd, p.id);
      const s = seatOf(p.id);
      if (s) { s.human = false; s.input = { dx: 0, dy: 0 }; s.f.ultReq = false; setBlock(s.f, false, tick); } // the phone's hold dies with it; a bot takes the seat (a bench phone too: the match never stalls)
      if (!humans().length) { clearMatch(); night = null; crowd = Crowd.createCrowd(); return; }
      if (!night) return;
      night.picks.delete(p.id);
      if (night.stage === "pick") { // never stall on >8 phones: the next crowd phone takes the empty seat
        for (const q of humans()) if (night.picks.size < MAX_FIGHTERS) addPicker(q);
        settlePicks();
        if (![...night.picks.values()].some((k) => k.ready)) night.warm = -1;
      }
      if (night.bracket && night.ents.has(p.id)) botTeam(p.id); // a fighter's phone left: a bot takes over for the rest of the night
      if (night.stage === "pick" && allReady()) startNight();
    },

    onInput(p, input) {
      if (!input) return;
      phoneStick(p, input.dx, input.dy);
    },

    onAction(p, action, data) {
      if (!night || p.bot) return;
      const isBlock = action === "block";
      if (!isBlock && !BUTTONS.has(action)) return; // unknown ids are ignored
      if (data && typeof data === "object") { const d = /** @type {any} */ (data); if ("x" in d || "y" in d) phoneStick(p, d.x, d.y); }
      if (inMatch(p.id)) {
        const s = /** @type {Seat} */ (seatOf(p.id));
        if (teams && !onStage(s)) { // the bench phone: any button press is TAG IN (a release or a KO'd partner does nothing)
          if (!(isBlock ? data === true : data !== false)) { if (isBlock && data === false) setBlock(s.f, false, tick); return; }
          doTag(teamOf(s));
          return;
        }
        if (isBlock) { if (typeof data === "boolean") doBlock(s, data); return; } // every phase, so a release is never lost
        if (data === false) return;
        const dx = s.input.dx, dy = s.input.dy;
        doPress(s, action, dx, dy);
        return;
      }
      if (isBlock && data !== true) return; // any button (a BLOCK press, not its release)
      if (data === false) return;
      if (night.stage === "pick" && night.picks.has(p.id)) { ready(p.id); return; }
      Crowd.cheer(crowd, p.id, now);
    },

    tick(dt) {
      if (!(dt > 0) || !Number.isFinite(dt)) return;
      acc = Math.min(acc + dt, 0.25);
      while (acc >= TICK - 1e-9) { acc -= TICK; simTick(); }
    },

    getState() {
      const chooser = humans()[0]?.id ?? null;
      return {
        phase: !night ? "waiting" : night.stage === "pick" ? "pick" : night.stage === "champion" ? "champion" : !match ? "waiting" : match.phase === "done" ? "over" : "match",
        mode: night ? night.mode : "duel",
        freeze: freeze > 0 || froze ? { n: freeze, ...freezeInfo } : null,
        stage: { half: STAGE_HALF, gap: seats.length === 2 ? r3(Math.abs(seats[0].f.x - seats[1].f.x)) : 0 },
        match: match
          ? { round: match.round, clock: r1(match.clock), wins: { ...match.wins }, toWin: match.toWin, phase: match.phase, sudden: match.sudden,
            result: match.result ? { winner: idOfSide(match.result.winner), by: match.result.by } : null }
          : null,
        fighters: all.map((s) => {
          const f = s.f, m = f.move ? movesOf(f.char)[f.move] : null;
          return {
            id: s.id, char: f.char, side: s.side, team: s.side, x: r3(f.x), y: r3(f.y), facing: f.facing, state: f.state, move: f.move, mt: f.mt,
            hpPct: r1(hpPctOf(f)), red: r1((f.red / f.hpMax) * 100), guard: Math.round(f.guard), ult: ultPct(s), lastStand: f.lastStand, combo: f.combo,
            active: onStage(s) && !(teams && Tag.isOut(teamOf(s), f)),
            hitOn: !!m && (f.state === "attack" || f.state === "ult") && f.mt >= m.startup && f.mt < m.startup + m.active, out: !!teams && Tag.isOut(teamOf(s), f),
          };
        }),
        projectiles: projectiles.map((q) => ({ x: r3(q.x), y: q.y, dir: q.dir, owner: q.owner })),
        players: joined.map((p) => {
          const s = seatOf(p.id);
          const base = { id: p.id, name: String(p.name ?? "").slice(0, 12), tip: tipFor(p.id).slice(0, 24), ult: s && s.human ? ultPct(s) : 0 };
          return { ...base, role: roleOf(p), pred: crowd.pred[p.id] ?? null, haptic: haps.get(p.id) ?? { n: 0, ms: [] } };
        }),
        pick: night && night.stage === "pick" ? {
          mode: night.mode, chooser,
          warm: night.warm < 0 ? null : r1(night.warm * TICK),
          picks: [...night.picks].map(([id, pk]) => ({ id, char: CHARS[pk.ci], ready: pk.ready, taken: now < pk.takenUntil })),
        } : null,
        bracket: night && night.bracket ? {
          size: night.bracket.size, rounds: night.bracket.rounds.map((r) => r.map((m) => ({ a: m.a, b: m.b, winner: m.winner, bots: m.bots }))),
          cur: night.bracket.cur ? { ...night.bracket.cur } : null, champion: night.bracket.champion,
          chars: Object.fromEntries([...night.ents].map(([id, e]) => [id, e.char])),
        } : null,
        crowd: night ? {
          meters: { a: Math.round(crowd.meters.a), b: Math.round(crowd.meters.b) }, predictions: Crowd.counts(crowd).total,
          split: { a: Crowd.counts(crowd).a, b: Crowd.counts(crowd).b }, awards: night.awards,
        } : null,
      };
    },

    isOver() { return false; },
    end() { clearMatch(); night = null; joined.length = 0; haps.clear(); crowd = Crowd.createCrowd(); },
  };
  return { game, result: () => outcome, rounds: () => (headless ? headless.rounds : []) };
}
