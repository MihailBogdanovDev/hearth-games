// @ts-check
// Sofa Speedway v2 server (docs/29 §3, §5, §6). Up to 8 karts: 1–4 phones drive (phones 5+ spectate and take a free seat at
// the next pick), lobby bots drive like phones but are steered by the AI, and AI fillers make up the field (pick.field 4 / 6 / 8).
// Phases: pick → countdown → race → results → podium → pick…, never ending on its own (the host returns to the lobby).
// A human who leaves mid-race hands the kart to the AI (no reset to pick). Physics runs in ≤ 1/60 s sub-steps (also airborne)
// so a slow tick can't tunnel a kart through a wall. Pure maths lives in track.js, kart.js, race.js and bot.js.
// Items (docs/29 §4, items.js): boxes / puddles / projectiles live in `world`; ITEM presses use the held item (a tap throws,
// ITEM held 0.25 s drops Oil / Paint behind); AIs press ITEM through bot.js rules. `opts.items` / the ITEM button on the pick
// screen switch them off. State shape: docs/superpowers/racer-v2/state-contract.md.

import { bakeTrack, indexAt } from "./track.js";
import { createKart, placeKart, stepKart, collideKarts, slipstream, rocketStart, ROCKET_WINDOW, SUBSTEP } from "./kart.js";
import { createItems, snapshot, useItem, step as stepItems, boxLateralAhead, clearFx, turretHit } from "./items.js";
import { createEntry, progress, order, watch, gridSlots, gridS, respawnAt, wrapDelta, LAPS, COUNTDOWN, DNF_AFTER, RESULTS_LEN, SEATS, FIELD_MAX, GRID_STAGGER } from "./race.js";
import { TRACKS_V2 } from "./tracks/index.js";
import { createHaptic, cue, rumble, flush } from "./haptics.js";
import { createBrain, decide, reactFor, itemIntent, BOX_SEEK } from "./bot.js";
import { pairTeams, roleOf, trySwap, stickAim, slewAim, traceShot, botAim, paceNotes, upcoming, noteText, noteSay, modeLine,
  FIRE_INTERVAL, BOT_FIRE_INTERVAL, BOT_FIRE_GATE, INTRO_T, TURRET_RANGE, TURRET_IMMUNE, NOTE_LOOKAHEAD } from "./rally.js";

/** @typedef {import('../../shared/contract.js').GameContext} GameContext */
/** @typedef {import('../../shared/contract.js').GameInstance} GameInstance */
/** @typedef {import('./kart.js').Kart} Kart */
/** @typedef {import('./race.js').Entry} Entry */
/** @typedef {"snaps" | "dart" | "riot" | "ringo" | "silk" | "christy"} Crew */
/** @typedef {{ id: string, seat: number, kart: Kart, entry: Entry, hint: number, filler: boolean, bot: boolean, takeover: boolean,
 *   name: string, color: string, driver: Crew, cam: "chase" | "bumper", input: { dx: number, gas: boolean, drift: boolean, brake: boolean, item: boolean },
 *   haptic: import('./haptics.js').Haptic, brain: import('./bot.js').Brain, readyT: number, wrongWay: boolean,
 *   armX: boolean, armY: boolean, gasT: number | null, rocketed: boolean, pressQ: boolean, itemPrev: boolean, pend: number | null, team: Team | null }} Driver */
/** Co-Driver Rally (rally.js): the two seats of one kart. `driver` / `co` are phone ids or null (a bot). `id` is the kart's id.
 * @typedef {{ id: string, driver: string | null, co: string | null, camAt: Record<string, number>, stick: { dx: number, dy: number }, aim: number, cool: number,
 *   fire: boolean, firePend: boolean, itemHeld: boolean, immune: number, coBrain: import('./bot.js').Brain }} Team */

export const DRIVERS = /** @type {Crew[]} */ (["snaps", "dart", "riot", "ringo", "silk", "christy"]);
export const PODIUM_LEN = 5, FIELDS = [4, 6, 8], DEFAULT_FIELD = 6;
const BOT_READY_AFTER = 1.5, BOT_GAS_AT = 0.1;
const ITEM_HOLD = 0.25;                 // ITEM held this long (Oil / Paint) drops it behind instead of throwing (docs/29 §4)
const NAME_MAX = 16, PICK_STICK = 0.6, PICK_REARM = 0.3, PICK_REPEAT = 0.3, BUMP_MIN = 1;
const GREY = "#9aa0a6", FILLER_NAMES = ["Zip", "Dash", "Nova", "Turbo", "Blip", "Vroom", "Skid", "Pixel"];
const ORDINAL = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th"];
const HOLD = new Set(["gas", "drift", "brake", "item"]);
const RALLY_PICK_HOLD = new Set(["gas", "drift", "brake", "item"]);
const LAUNCH = /** @type {("gas" | "drift" | "item")[]} */ (["gas", "drift", "item"]); // a fresh press of any of these inside the rocket window launches (BRAKE doesn't); "gas" is the pre-split pad, still accepted

/** `opts` exist for tests only (shorter timers, a synthetic track list, the field size).
 * `items: false` starts with items off; `giveItem` ({ driverId | "*": kind }) hands out a held item at the grid.
 * @param {GameContext} ctx @param {{ countdown?: number, resultsLen?: number, podiumLen?: number, dnfAfter?: number, field?: number, tracks?: import('./track.js').TrackDef[],
 *   items?: boolean, giveItem?: Record<string, string>, mode?: "race" | "rally", role?: "drive" | "codrive" }} [opts] @returns {GameInstance} */
export function createGame(ctx, opts = {}) {
  const LIST = opts.tracks?.length ? opts.tracks : TRACKS_V2;
  const COUNT = opts.countdown ?? COUNTDOWN, RESULTS = opts.resultsLen ?? RESULTS_LEN, PODIUM = opts.podiumLen ?? PODIUM_LEN, DNF = opts.dnfAfter ?? DNF_AFTER;
  /** The field size chosen in pick (docs/29 §5): 4 / 6 / 8 karts, cycled by CAM on the pick screen. */
  let field = FIELDS.includes(opts.field ?? DEFAULT_FIELD) ? opts.field ?? DEFAULT_FIELD : DEFAULT_FIELD;
  /** Everyone in the room, in join order; `char` is the alley character (if it is one of ours), then whatever was swapped to. @type {Map<string, { name: string, color: string, bot: boolean, char?: Crew }>} */
  const roster = new Map();
  /** Seat → driver id (a phone, a lobby bot, an AI filler or a human whose kart the AI took over). @type {(string | null)[]} */
  const seats = Array(FIELD_MAX).fill(null);
  /** @type {Map<string, Driver>} */
  const drivers = new Map();
  /** Last haptic count per phone id (the controller buzzes on any change of `n`, so it never goes backwards). @type {Map<string, number>} */
  const hapticN = new Map();
  /** Game mode chosen in pick (BRAKE): "race" (the default, solo karts) or "rally" (Co-Driver Rally, rally.js). A lone human's seat in rally. */
  let mode = opts.mode === "rally" ? "rally" : "race";
  /** @type {"drive" | "codrive"} */ let soloRole = opts.role === "codrive" ? "codrive" : "drive";
  /** Rally: phone id -> id of the kart (team) it sits in; per-phone pick state; sim clock for the swap window. @type {Map<string, string>} */
  const memberOf = new Map();
  /** @type {Map<string, { armX: boolean, armY: boolean, held: Record<string, boolean> }>} */ const pickOf = new Map();
  let simT = 0;
  /** @type {"pick" | "countdown" | "race" | "results" | "podium"} */
  let phase = "pick";
  let trackIdx = 0, track = bakeTrack(LIST[0]);
  /** @type {{ id: string, notes: import('./rally.js').Note[] } | null} */ let noteCache = null;
  const notesOf = () => (noteCache && noteCache.id === track.id ? noteCache : (noteCache = { id: track.id, notes: paceNotes(track) })).notes;
  let itemsOn = opts.items !== false, world = createItems(track, { enabled: itemsOn });
  let countdown = 0, raceTime = 0, resultsLeft = 0, podiumLeft = 0, pickCool = 0;
  /** @type {number | null} */ let dnfLeft = null;
  /** @type {Record<string, boolean>} */ let ready = {};
  /** @type {Record<string, number>} */ const tally = {};
  /** @type {{ id: string, name: string, color: string, driver: Crew, human: boolean, pos: number, time: number | null, bestLap: number | null }[]} */
  let results = [];

  /** The sim steers this kart (bots, fillers, takeovers, and a rally team with no human driver). */
  const aiDriven = (/** @type {Driver} */ d) => d.bot || d.filler || d.takeover || (d.team !== null && d.team.driver === null);
  const isHumanKart = (/** @type {Driver} */ d) => !d.bot && !d.filler && !d.takeover;
  const platformSeated = () => [...drivers.values()].filter((d) => !d.filler && !d.takeover).length;
  const humansSeated = () => [...drivers.values()].filter((d) => !d.filler && !d.takeover && !d.bot).length;
  const rngPick = (/** @type {number} */ n) => Math.min(n - 1, Math.floor(ctx.rng() * n));
  const fieldSize = () => FIELDS.find((f) => f >= Math.max(field, platformSeated())) ?? FIELD_MAX;
  const grid = () => gridSlots(track, FIELD_MAX, GRID_STAGGER);

  /** @param {string} id @param {number} seat @param {boolean} filler @param {boolean} bot @param {string} name @param {string} color @param {Crew} [char] @returns {Driver} */
  function makeDriver(id, seat, filler, bot, name, color, char) {
    const g = grid()[seat];
    return { id, seat, kart: createKart(track, g.x, g.y, g.h), entry: createEntry(), hint: 0, filler, bot, takeover: false, name, color, team: null,
      driver: char ?? (bot || filler ? DRIVERS[rngPick(DRIVERS.length)] : DRIVERS[seat % DRIVERS.length]), cam: "chase", input: { dx: 0, gas: false, drift: false, brake: false, item: false },
      haptic: { ...createHaptic(), n: hapticN.get(id) ?? 0 }, brain: createBrain(filler || bot ? 0.94 + 0.06 * ctx.rng() : 1, reactFor(ctx.rng())),
      readyT: 0, wrongWay: false, armX: true, armY: true, gasT: null, rocketed: false, pressQ: false, itemPrev: false, pend: null };
  }

  /** A fresh brain with the same pace and reaction delay. @param {Driver} d */
  const newBrain = (d) => createBrain(d.brain.pace, d.brain.react);

  /** Put every kart back on the grid, stopped, with a fresh race entry. */
  function toGrid() {
    const slots = grid();
    world = createItems(track, { enabled: itemsOn });
    for (const d of drivers.values()) {
      const g = slots[d.seat];
      d.kart = createKart(track, g.x, g.y, g.h, indexAt(track, gridS(track, d.seat, GRID_STAGGER)));
      d.kart.item = itemsOn ? opts.giveItem?.[d.id] ?? opts.giveItem?.["*"] ?? null : null;
      d.entry = createEntry(); d.entry.s = d.kart.s;
      d.hint = d.kart.hint; d.brain = newBrain(d); d.readyT = 0; d.wrongWay = false; d.gasT = null; d.rocketed = false;
      d.pressQ = false; d.pend = null; d.itemPrev = false;
      if (d.team) resetTeam(d.team);
    }
  }

  /** @param {string} id @param {string | null} driver @param {string | null} co @returns {Team} */
  function newTeam(id, driver, co) {
    return { id, driver, co, camAt: {}, stick: { dx: 0, dy: 0 }, aim: 0, cool: 0, fire: false, firePend: false, itemHeld: false, immune: 0, coBrain: createBrain(1, reactFor(ctx.rng())) };
  }
  /** @param {Team} t */
  function resetTeam(t) { t.stick = { dx: 0, dy: 0 }; t.aim = 0; t.cool = 0; t.fire = false; t.firePend = false; t.itemHeld = false; t.immune = 0; t.camAt = {}; t.coBrain = createBrain(1, reactFor(ctx.rng())); }

  /** Rally seating (rally.js pairTeams): humans pair in join order, one kart per team; lobby bots are bot teams; fillers make up the
   * field (field size counts karts). Rebuilt on every pick, so the previous race's takeovers and seats vanish. */
  function fillSeatsRally() {
    const crew = new Map([...drivers].map(([id, d]) => [id, d.driver]));
    drivers.clear(); seats.fill(null); memberOf.clear();
    const humans = [...roster].filter(([, r]) => !r.bot).map(([id]) => id).slice(0, SEATS);
    const plans = new Map(pairTeams(humans, soloRole).map((t) => [t.id, t]));
    for (const [id, r] of roster) { // seats in join order, a pair at its first member
      const seat = seats.indexOf(null), t = plans.get(id);
      if (t) {
        seats[seat] = id;
        const d = makeDriver(id, seat, false, false, r.name, r.color, r.char);
        d.driver = crew.get(id) ?? d.driver;
        d.team = newTeam(id, t.driver, t.co);
        drivers.set(id, d);
        for (const m of [t.driver, t.co]) if (m) memberOf.set(m, id);
      } else if (r.bot && platformSeated() < FIELD_MAX) {
        seats[seat] = id;
        const d = makeDriver(id, seat, false, true, r.name, GREY, r.char);
        d.team = newTeam(id, null, null);
        drivers.set(id, d);
      }
    }
    if (platformSeated() === 0) return;
    const want = fieldSize();
    let n = 1;
    while (drivers.size < want) {
      const seat = seats.indexOf(null), id = `ai:${n++}`;
      if (drivers.has(id)) continue;
      seats[seat] = id;
      const d = makeDriver(id, seat, true, false, FILLER_NAMES[seat % FILLER_NAMES.length], GREY);
      d.team = newTeam(id, null, null);
      drivers.set(id, d);
    }
  }

  /** Seat the room: drop last race's fillers and AI takeovers, seat waiting phones (≤ 4 humans) and lobby bots in free
   * seats in join order, then fill the field with AI fillers. Only between races. */
  function fillSeats() {
    if (mode === "rally") { fillSeatsRally(); return; }
    memberOf.clear();
    for (const [id, d] of [...drivers]) if (d.filler || d.takeover || d.team || !roster.has(id)) { drivers.delete(id); seats[d.seat] = null; }
    for (let i = 0; i < seats.length; i++) if (seats[i] !== null && !drivers.has(/** @type {string} */ (seats[i]))) seats[i] = null;
    for (const [id, r] of roster) {
      if (drivers.has(id)) continue;
      if (!r.bot && humansSeated() >= SEATS) continue; // phones 5+ spectate
      if (platformSeated() >= FIELD_MAX) break;
      const seat = seats.indexOf(null);
      if (seat < 0) break;
      seats[seat] = id;
      drivers.set(id, makeDriver(id, seat, false, r.bot, r.name, r.bot ? GREY : r.color, r.char));
    }
    if (platformSeated() === 0) return;
    const want = fieldSize();
    let n = 1;
    while (drivers.size < want) {
      const seat = seats.indexOf(null);
      const id = `ai:${n++}`;
      if (drivers.has(id)) continue;
      seats[seat] = id;
      drivers.set(id, makeDriver(id, seat, true, false, FILLER_NAMES[seat % FILLER_NAMES.length], GREY));
    }
  }

  function toPick() {
    phase = "pick";
    dnfLeft = null; results = [];
    fillSeats();
    ready = Object.fromEntries([...drivers.values()].filter((d) => !d.filler).flatMap((d) => (d.team && !d.bot ? [d.team.driver, d.team.co].filter((m) => m !== null) : [d.id])).map((id) => [id, false]));
    toGrid();
  }

  /** BRAKE in pick: Race -> Rally (bot co-driver) -> [a lone human only: Rally, I co-drive] -> Race. */
  function cycleMode() {
    const lone = [...roster.values()].filter((r) => !r.bot).length === 1;
    if (mode === "race") { mode = "rally"; soloRole = "drive"; }
    else if (soloRole === "drive" && lone) soloRole = "codrive";
    else { mode = "race"; soloRole = "drive"; }
    toPick();
  }

  function startCountdown() {
    phase = "countdown";
    countdown = COUNT;
    toGrid();
  }

  /** CAM in pick: next field size (6 → 8 → 4 → 6); fillers are rebuilt and everyone un-readies. */
  function cycleField() {
    field = FIELDS[(FIELDS.indexOf(field) + 1) % FIELDS.length];
    toPick();
  }

  /** @param {number} step */
  function cycleTrack(step) {
    trackIdx = (trackIdx + step + LIST.length) % LIST.length;
    track = bakeTrack(LIST[trackIdx]);
    for (const id of Object.keys(ready)) ready[id] = false;
    toGrid();
  }

  /** @param {Driver} d @param {{ t: string, [k: string]: unknown }[]} events */
  function handle(d, events) {
    for (const e of events) {
      if (e.t === "drift") { cue(d.haptic, "drift"); ctx.broadcastEvent({ t: "drift", id: d.id, tier: e.tier }); }
      else if (e.t === "boost") { cue(d.haptic, "boost"); ctx.broadcastEvent({ t: "boost", id: d.id, src: e.src }); }
      else if (e.t === "wall") { cue(d.haptic, "wall"); ctx.broadcastEvent({ t: "wall", id: d.id, x: e.x, y: e.y }); }
      else if (e.t === "land") ctx.broadcastEvent({ t: "land", id: d.id, v: e.v });
      else if (e.t === "trick") ctx.broadcastEvent({ t: "trick", id: d.id });
    }
  }

  /** Broadcast item events (ids are driver ids) and buzz the phone of a driver who was hit or boosted.
   * @param {{ t: string, id?: string, kind?: string, by?: string, src?: string, blocked?: boolean }[]} events */
  function emitItems(events) {
    for (const e of events) {
      const d = e.id ? drivers.get(e.id) : undefined;
      if (e.t === "hit") { if (d && !e.blocked) cue(d.haptic, "hit"); ctx.broadcastEvent({ t: "hit", id: e.id, kind: e.kind, by: e.by, ...(e.blocked ? { blocked: true } : {}) }); }
      else if (e.t === "boost") { if (d) cue(d.haptic, "boost"); ctx.broadcastEvent({ t: "boost", id: e.id, src: e.src }); }
      else if (e.t === "item" || e.t === "use") ctx.broadcastEvent({ t: e.t, id: e.id, kind: e.kind });
    }
  }

  /** What an AI driver sees: the next kart ahead and the closest one behind (m along the track + lateral gap), the nearest
   * kart overall, a Drone homing on it, and the box it would aim for. @param {Driver} d @param {Driver[]} all */
  function senseFor(d, all) {
    const k = d.kart, L = track.length;
    /** @type {{ dist: number, lat: number } | null} */ let ahead = null, behind = null;
    let near = Infinity;
    for (const o of all) {
      if (o === d || o.entry.finished) continue;
      near = Math.min(near, Math.hypot(o.kart.x - k.x, o.kart.y - k.y));
      const ds = wrapDelta(o.kart.s - k.s, L), lat = o.kart.lateral - k.lateral;
      if (ds > 0 && (!ahead || ds < ahead.dist)) ahead = { dist: ds, lat };
      else if (ds <= 0 && (!behind || -ds < behind.dist)) behind = { dist: -ds, lat };
    }
    return {
      items: itemsOn, t: raceTime, ahead, behind, near,
      droneIncoming: world.projectiles.some((p) => p.kind === "drone" && p.target === d.id),
      boxLat: itemsOn && !k.item ? boxLateralAhead(world, track, k.s, k.lateral, BOX_SEEK) : null,
    };
  }

  /** The ITEM button for one driver: a press uses the held item (Oil / Paint wait to tell a tap from a hold). Phones latch a
   * press in onAction (a tap can start and end inside one tick); an AI's press is the edge of its intent.
   * @param {Driver} d @param {number} h @param {import('./items.js').Racer[]} racers */
  function itemButton(d, h, racers) {
    const k = d.kart;
    if (aiDriven(d) || (d.team && d.team.co === null)) { d.pressQ = d.pressQ || (d.input.item && !d.itemPrev); d.itemPrev = d.input.item; }
    if (d.pressQ) {
      d.pressQ = false;
      if (k.item === "oil" || k.item === "paint") d.pend = 0;
      else if (k.item) emitItems(useItem(world, racers, d.id));
    }
    if (d.pend === null) return;
    if (!k.item) d.pend = null;
    else if (!d.input.item) { d.pend = null; emitItems(useItem(world, racers, d.id, { drop: false })); }
    else if ((d.pend += h) >= ITEM_HOLD) { d.pend = null; emitItems(useItem(world, racers, d.id, { drop: true })); }
  }

  /** One physics sub-step for every kart, ending at race time `tEnd`. @param {number} h @param {number} tEnd */
  function substep(h, tEnd) {
    const all = [...drivers.values()];
    const place = positions();
    const racers = all.map((d) => ({ id: d.id, kart: d.kart, pos: place.indexOf(d.id) + 1, out: d.entry.finished || d.entry.ghostT > 0 }));
    for (const d of all) {
      const { kart } = d;
      if (aiDriven(d)) {
        if (d.entry.finished) d.input = { dx: 0, gas: false, drift: false, brake: false, item: false }; // a finished AI kart rolls out
        else {
          let o = null, od = Infinity;
          for (const x of all) { if (x === d) continue; const dd = Math.hypot(x.kart.x - kart.x, x.kart.y - kart.y); if (dd < od) { o = x; od = dd; } }
          d.input = decide(d.brain, kart, track, o && od < 40 ? o.kart : null, h, senseFor(d, all));
        }
      }
      if (d.team) { // rally: ITEM belongs to the co-driver (a human's button, or the bot co-driver's rules); a driver's press never counts
        if (d.team.co !== null) d.input.item = d.team.itemHeld;
        else if (!aiDriven(d)) d.input.item = itemIntent(d.team.coBrain, kart, track, h, senseFor(d, all));
      }
      itemButton(d, h, racers);
      const sPrev = kart.s;
      // auto-gas (controller-research R-a): a phone's kart accelerates unless BRAKE is held; an AI decides its own gas
      const inp = aiDriven(d) ? d.input : { ...d.input, gas: !d.input.brake };
      handle(d, stepKart(kart, inp, { track }, h));
      if (!d.entry.finished) rumble(d.haptic, kart.surface !== "tarmac" && !kart.air, kart.v, h);
      d.hint = kart.hint;
      const ev = progress(d.entry, track, sPrev, kart.s, tEnd, h);
      if (ev) {
        if (ev.t === "lap") {
          ctx.broadcastEvent({ t: "lap", id: d.id, lap: ev.lap, time: ev.time }); cue(d.haptic, "lap");
          if (ev.lap === LAPS - 1) ctx.broadcastEvent({ t: "finallap", id: d.id });
        } else if (ev.t === "finish") { ctx.broadcastEvent({ t: "finish", id: d.id, lap: ev.lap, time: ev.time }); cue(d.haptic, "finish"); }
      }
      if (d.entry.finished) { d.wrongWay = false; continue; }
      // manual reset: BRAKE + DRIFT held below 3 m/s forward (so reversing counts, driving doesn't); watch() wants gas + brake
      const resetHold = d.input.brake && d.input.drift && kart.v < 3;
      const w = watch(d.entry, wrapDelta(kart.s - sPrev, track.length), kart.v, { gas: inp.gas || resetHold, brake: resetHold }, h);
      d.wrongWay = w === "wrongway";
      if (w === "respawn") {
        const at = respawnAt(track, d.entry, d.seat);
        placeKart(kart, track, at.x, at.y, at.h, at.i);
        clearFx(kart);
        d.hint = at.i; d.entry.s = at.s;
        if (aiDriven(d)) d.brain = newBrain(d);
        ctx.broadcastEvent({ t: "respawn", id: d.id });
      }
    }
    emitItems(stepItems(world, racers, h, ctx.rng));
    const live = all.filter((d) => d.entry.ghostT <= 0 && !d.entry.finished);
    const karts = live.map((d) => d.kart);
    for (const k of slipstream(karts, h)) {
      const d = live[karts.indexOf(k)];
      cue(d.haptic, "boost"); ctx.broadcastEvent({ t: "boost", id: d.id, src: "slip" });
    }
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const closing = collideKarts(live[i].kart, live[j].kart);
      if (closing > BUMP_MIN) ctx.broadcastEvent({ t: "bump", x: (live[i].kart.x + live[j].kart.x) / 2, y: (live[i].kart.y + live[j].kart.y) / 2 });
    }
  }

  /** @param {number} dt */
  function physics(dt) {
    const n = Math.max(1, Math.ceil(dt / SUBSTEP - 1e-9)), h = dt / n, t0 = raceTime - dt;
    for (let i = 0; i < n; i++) substep(h, t0 + (i + 1) * h);
  }

  function endRace() {
    const ranked = order([...drivers.values()].map((d) => [d.id, d.entry]), track.length);
    results = ranked.map((id, i) => {
      const d = /** @type {Driver} */ (drivers.get(id));
      return { id, name: d.name, color: d.color, driver: d.driver, human: isHumanKart(d), pos: i + 1, time: d.entry.time, bestLap: d.entry.bestLap };
    });
    const winner = drivers.get(ranked[0]);
    if (winner?.entry.finished && !winner.filler && !winner.takeover) tally[winner.id] = (tally[winner.id] || 0) + 1;
    phase = "results";
    resultsLeft = RESULTS;
  }

  /** Rally turrets, once per tick while racing: slew toward the co-driver's stick (or a bot co-driver's nearest rival), fire at the
   * rate limit, hitscan, apply the wobble. A bot only shoots after BOT_FIRE_GATE s. @param {number} dt */
  function turrets(dt) {
    const all = [...drivers.values()].filter((d) => d.team);
    const place = positions();
    const racers = all.map((d) => ({ id: d.id, kart: d.kart, pos: place.indexOf(d.id) + 1, out: d.entry.finished || d.entry.ghostT > 0 }));
    for (const d of all) {
      const t = /** @type {Team} */ (d.team), bot = t.co === null;
      t.cool = Math.max(0, t.cool - dt); t.immune = Math.max(0, t.immune - dt);
      let want = 0, trigger = false;
      if (bot) {
        const b = botAim(d.kart, all.filter((o) => o !== d && !o.entry.finished && o.entry.ghostT <= 0).map((o) => ({ id: o.id, x: o.kart.x, y: o.kart.y })));
        want = b ? b.aim : 0; trigger = !!b && raceTime >= BOT_FIRE_GATE && Math.abs(b.aim - t.aim) < 0.25;
      } else { want = stickAim(t.stick.dx, t.stick.dy); trigger = t.fire || t.firePend; }
      t.firePend = false;
      t.aim = slewAim(t.aim, want, dt);
      if (!trigger || t.cool > 0 || d.entry.finished || d.entry.ghostT > 0) continue;
      t.cool = bot ? BOT_FIRE_INTERVAL : FIRE_INTERVAL;
      const k = d.kart;
      const targets = all.filter((o) => o !== d && !o.entry.finished && o.entry.ghostT <= 0 && (/** @type {Team} */ (o.team)).immune <= 0).map((o) => ({ id: o.id, x: o.kart.x, y: o.kart.y, z: o.kart.z }));
      const hit = traceShot({ id: d.id, x: k.x, y: k.y, z: k.z, h: k.h }, t.aim, targets);
      ctx.broadcastEvent({ t: "shot", id: d.id, aim: t.aim, d: hit ? hit.d : TURRET_RANGE, hit: hit ? hit.id : null });
      const victim = hit && racers.find((r) => r.id === hit.id);
      if (victim) {
        const ev = turretHit(victim, d.id);
        if (!ev.some((e) => e.blocked)) (/** @type {Team} */ ((/** @type {Driver} */ (drivers.get(victim.id))).team)).immune = TURRET_IMMUNE;
        emitItems(ev);
      }
    }
  }

  /** CAM in a rally race: the team swaps seats when both humans press within the window (a bot partner agrees at once).
   * @param {Driver} d @param {string} pid */
  function rallyCam(d, pid) {
    const t = /** @type {Team} */ (d.team);
    if (!trySwap(t, pid, simT)) return;
    d.input = { dx: 0, gas: false, drift: false, brake: false, item: false };
    t.stick = { dx: 0, dy: 0 }; t.fire = false; t.firePend = false; t.itemHeld = false;
    d.pressQ = false; d.pend = null; d.itemPrev = false; d.brain = newBrain(d);
    cue(d.haptic, "boost");
    ctx.broadcastEvent({ t: "swap", id: d.id });
  }

  /** @param {Driver} d the rocket-start boost */
  function rocket(d) { d.rocketed = true; const e = rocketStart(d.kart); handle(d, [e]); }

  /** One tick of the phase machine; haptics flush after it (in tick). @param {number} dt */
  function step(dt) {
    pickCool = Math.max(0, pickCool - dt); simT += dt;
    if (phase === "pick") { botsReady(dt); return; }
    if (phase === "countdown") {
      countdown -= dt;
      for (const d of drivers.values()) {
        if (!aiDriven(d)) continue;
        const gas = countdown <= BOT_GAS_AT; // an AI presses GAS just before GO, inside the rocket window
        if (gas && !d.input.gas) d.gasT = Math.max(0, countdown);
        d.input = { dx: 0, gas, drift: false, brake: false, item: false };
      }
      if (countdown <= 1e-9) {
        phase = "race"; raceTime = 0; countdown = 0;
        for (const d of drivers.values()) {
          cue(d.haptic, "go");
          if (d.gasT !== null && d.gasT <= ROCKET_WINDOW / 2 + 1e-9) rocket(d);
        }
        ctx.broadcastEvent({ t: "go" });
      }
      return;
    }
    if (phase === "race") {
      raceTime += dt;
      physics(dt);
      if (mode === "rally") turrets(dt);
      const all = [...drivers.values()];
      if (all.some((d) => d.entry.finished)) {
        dnfLeft = dnfLeft === null ? DNF : dnfLeft - dt;
        if (all.every((d) => d.entry.finished) || dnfLeft <= 1e-9) endRace();
      }
      return;
    }
    if (phase === "results") {
      resultsLeft -= dt;
      if (resultsLeft <= 1e-9) { phase = "podium"; podiumLeft = PODIUM; }
      return;
    }
    podiumLeft -= dt;
    if (podiumLeft <= 1e-9) toPick();
  }

  /** Every platform-seated kart ready (at least one) → countdown. */
  function maybeStart() {
    const r = Object.values(ready);
    if (r.length >= 1 && r.every(Boolean)) startCountdown();
  }

  /** On the pick screen a lobby bot readies 1.5 s after every human driver is READY; a human un-readying, or a track
   * change, takes its READY back. @param {number} dt */
  function botsReady(dt) {
    const all = [...drivers.values()].filter((d) => !d.filler);
    const humansReady = all.every((o) => o.bot || (o.team ? [o.team.driver, o.team.co].every((m) => m === null || ready[m]) : ready[o.id]));
    for (const d of all) {
      if (!d.bot) continue;
      if (humansReady) {
        d.readyT += dt;
        if (d.readyT >= BOT_READY_AFTER && !ready[d.id]) ready[d.id] = true;
      } else { d.readyT = 0; ready[d.id] = false; }
    }
    maybeStart();
  }

  /** The kart and seat a phone sits in (rally). @param {string} pid @returns {{ d: Driver, team: Team, role: "driver" | "co" } | null} */
  function seatOf(pid) {
    const d = drivers.get(memberOf.get(pid) ?? ""), role = d?.team ? roleOf(d.team, pid) : null;
    return d && d.team && role ? { d, team: d.team, role } : null;
  }

  /** Up / down: the next / previous driver, remembered in the roster so a reseat (mode change) keeps it. @param {Driver} d @param {number} step */
  function swapDriver(d, step) {
    d.driver = DRIVERS[(DRIVERS.indexOf(d.driver) + step + DRIVERS.length) % DRIVERS.length];
    const r = roster.get(d.id);
    if (r) r.char = d.driver;
  }

  /** @param {string} pid @param {{ dx?: unknown, dy?: unknown }} input */
  function rallyInput(pid, input) {
    const m = seatOf(pid);
    if (!m || !Number.isFinite(input?.dx)) return;
    const { d, team, role } = m;
    const dx = Math.max(-1, Math.min(1, /** @type {number} */ (input.dx)));
    const dy = Number.isFinite(input.dy) ? Math.max(-1, Math.min(1, /** @type {number} */ (input.dy))) : 0;
    if (role === "driver") d.input.dx = dx; else team.stick = { dx, dy }; // the co-driver's stick aims the turret
    let pk = pickOf.get(pid);
    if (!pk) pickOf.set(pid, pk = { armX: true, armY: true, held: {} });
    if (Math.abs(dx) < PICK_REARM) pk.armX = true;
    if (Math.abs(dy) < PICK_REARM) pk.armY = true;
    if (phase !== "pick") return;
    if (pk.armX && Math.abs(dx) > PICK_STICK && pickCool <= 0) { cycleTrack(Math.sign(dx)); pickCool = PICK_REPEAT; pk.armX = false; }
    if (pk.armY && Math.abs(dy) > PICK_STICK) {
      pk.armY = false;
      if (d.id === pid) swapDriver(d, Math.sign(dy)); // the kart wears the lead's character
    }
  }

  /** @param {string} pid @param {string} action @param {unknown} data */
  function rallyAction(pid, action, data) {
    const m = seatOf(pid);
    if (!m) return;
    const { d, team, role } = m;
    if (action === "cam") {
      if (data !== undefined) return;
      if (phase === "pick") cycleField();
      else if (phase === "countdown" || phase === "race") rallyCam(d, pid);
      return;
    }
    if (!HOLD.has(action) || typeof data !== "boolean") return;
    let pk = pickOf.get(pid);
    if (!pk) pickOf.set(pid, pk = { armX: true, armY: true, held: {} });
    const fresh = data && !pk.held[action];
    pk.held[action] = data;
    if (phase === "pick") {
      if (!fresh || !RALLY_PICK_HOLD.has(action)) return;
      if (action === "item") { itemsOn = !itemsOn; for (const id of Object.keys(ready)) ready[id] = false; toGrid(); }
      else if (action === "brake") cycleMode();
      else { ready[pid] = !ready[pid]; maybeStart(); } // DRIFT (or the legacy gas) = READY, per phone: the team starts when both are
      return;
    }
    if (role === "co") {
      if (action === "drift" || action === "gas") { if (action === "drift") { team.fire = data; if (fresh) team.firePend = true; } }
      else if (action === "item") { team.itemHeld = data; if (fresh && phase === "race") d.pressQ = true; }
      return;
    }
    if (action === "item" || action === "gas") return; // a driver can't use items
    if (action === "drift") {
      if (fresh) { // rocket start, measured from GO
        if (phase === "countdown") d.gasT = countdown;
        else if (phase === "race" && raceTime <= ROCKET_WINDOW / 2 && !d.rocketed) rocket(d);
      }
      if (!data) d.gasT = null;
    }
    d.input[/** @type {"drift" | "brake"} */ (action)] = data;
  }

  /** A phone leaves a rally room. @param {string} pid */
  function rallyLeave(pid) {
    const m = seatOf(pid);
    roster.delete(pid); memberOf.delete(pid); pickOf.delete(pid);
    if (!m) return;
    if (phase === "pick") { toPick(); return; }
    const { d, team } = m;
    if (team.driver === pid) team.driver = null;
    if (team.co === pid) team.co = null;
    d.input = { dx: 0, gas: true, drift: false, brake: false, item: false };
    team.stick = { dx: 0, dy: 0 }; team.fire = false; team.firePend = false; team.itemHeld = false;
    d.pressQ = false; d.pend = null; d.itemPrev = false; d.brain = newBrain(d); d.cam = "chase";
    if (team.driver === null && team.co === null) d.takeover = true;
  }

  const positions = () => order([...drivers.values()].map((d) => [d.id, d.entry]), track.length);

  /** Rally: ready per kart (a team is ready when every human in it is). */
  function teamReady() {
    return Object.fromEntries([...drivers.values()].filter((d) => !d.filler).map((d) => [d.id, d.team && !d.bot ? [d.team.driver, d.team.co].every((m) => m === null || !!ready[m]) : !!ready[d.id]]));
  }

  /** The rally block of a kart's state: who sits where, the turret, and (bot co-driver, human driver) the notes for the TV to speak.
   * @param {Driver} d */
  function teamState(d) {
    const t = /** @type {Team} */ (d.team), nameOf = (/** @type {string | null} */ id) => (id === null ? "BOT" : roster.get(id)?.name ?? "");
    const calls = t.co === null && t.driver !== null
      ? upcoming(notesOf(), track.length, d.kart.s, 2, NOTE_LOOKAHEAD).map((e) => ({ id: e.note.id, d: Math.round(e.d), text: noteText(e.note), say: noteSay(e.note) }))
      : null;
    return { driver: nameOf(t.driver), co: nameOf(t.co), driverBot: t.driver === null, coBot: t.co === null, aim: t.aim, ...(calls ? { notes: calls } : {}) };
  }

  return {
    onPlayerJoin(p) {
      roster.set(p.id, { name: String(p.name ?? "").slice(0, NAME_MAX), color: p.color, bot: p.bot === true, char: DRIVERS.find((c) => c === p.char) });
      const mine = drivers.get(p.id);
      if (phase !== "pick") {
        if (mine?.takeover && mine.team) { // back in a rally team's driver seat
          mine.takeover = false; mine.team.driver = p.id; memberOf.set(p.id, mine.id); resetTeam(mine.team);
          mine.input = { dx: 0, gas: false, drift: false, brake: false, item: false };
          mine.pressQ = false; mine.pend = null; mine.itemPrev = false; mine.gasT = null; mine.brain = newBrain(mine);
        } else if (mine?.takeover) { // back in the seat: drop whatever the AI was holding down
          mine.takeover = false; mine.name = roster.get(p.id)?.name ?? mine.name; mine.color = p.color;
          mine.input = { dx: 0, gas: false, drift: false, brake: false, item: false };
          mine.pressQ = false; mine.pend = null; mine.itemPrev = false; mine.gasT = null;
        }
        return;
      }
      toPick();
    },

    onPlayerLeave(p) {
      roster.delete(p.id);
      if (mode === "rally") { rallyLeave(p.id); return; }
      const d = drivers.get(p.id);
      if (!d) return;
      if (phase === "pick") { toPick(); return; }
      d.takeover = true; d.input = { dx: 0, gas: true, drift: false, brake: false, item: false }; d.brain = newBrain(d); // the AI takes the kart on
      d.pressQ = false; d.pend = null; d.itemPrev = false;
      d.cam = "chase";
    },

    onInput(p, input) {
      if (mode === "rally") { rallyInput(p.id, input); return; }
      const d = drivers.get(p.id);
      if (!d || aiDriven(d) || !Number.isFinite(input?.dx)) return; // AIs never take input (docs/07 §Bots)
      const dx = Math.max(-1, Math.min(1, input.dx));
      const dy = Number.isFinite(input.dy) ? Math.max(-1, Math.min(1, input.dy)) : 0;
      d.input.dx = dx; // always kept: the phone sends a single release, which may land during pick
      // a flick picks: it fires once, then re-arms when the stick comes back near the middle — so a held stick or a
      // steady tilt (docs/20 §3) can't spin through the tracks / drivers
      if (Math.abs(dx) < PICK_REARM) d.armX = true;
      if (Math.abs(dy) < PICK_REARM) d.armY = true;
      if (phase !== "pick") return;
      if (d.armX && Math.abs(dx) > PICK_STICK && pickCool <= 0) { cycleTrack(Math.sign(dx)); pickCool = PICK_REPEAT; d.armX = false; }
      if (d.armY && Math.abs(dy) > PICK_STICK) {
        swapDriver(d, Math.sign(dy)); // ↓ next, ↑ previous
        d.armY = false;
      }
    },

    onAction(p, action, data) {
      if (mode === "rally") { rallyAction(p.id, action, data); return; }
      const d = drivers.get(p.id);
      if (!d || aiDriven(d)) return;
      if (action === "cam") {
        if (data !== undefined) return;
        if (phase === "pick") cycleField(); // no camera in pick: CAM sets the field size
        else d.cam = d.cam === "chase" ? "bumper" : "chase";
        return;
      }
      if (!HOLD.has(action) || typeof data !== "boolean") return;
      const key = /** @type {"gas" | "drift" | "brake" | "item"} */ (action);
      if (key !== "brake") {
        if (data && !d.input[key]) { // a fresh press: the rocket-start window is measured from GO
          if (phase === "countdown") d.gasT = countdown;
          else if (phase === "race" && raceTime <= ROCKET_WINDOW / 2 && !d.rocketed) rocket(d);
        }
        if (!data && LAUNCH.every((b) => b === key || !d.input[b])) d.gasT = null; // last launch button let go
      }
      if (key === "item" && data && !d.input.item) { // a fresh press
        if (phase === "pick") { itemsOn = !itemsOn; for (const id of Object.keys(ready)) ready[id] = false; toGrid(); } // items on / off (docs/29 §4)
        else if (phase === "race") d.pressQ = true;
      }
      if (key === "brake" && data && !d.input.brake && phase === "pick") { cycleMode(); return; } // BRAKE in pick = game mode (Race / Co-Driver Rally)
      d.input[key] = data;
      if ((key === "drift" || key === "gas") && data && phase === "pick") { // DRIFT (south, the thumb's rest) = READY
        ready[p.id] = !ready[p.id];
        maybeStart();
      }
    },

    tick(dt) {
      step(dt);
      for (const d of drivers.values()) { flush(d.haptic); if (!d.filler) hapticN.set(d.id, d.haptic.n); }
    },

    getState() {
      const racing = phase === "race" || phase === "results" || phase === "podium";
      const pos = racing ? positions() : [];
      const karts = [...drivers.values()].sort((a, b) => a.seat - b.seat).map((d) => {
        const k = d.kart, e = d.entry;
        return {
          id: d.id, name: d.name, color: d.color, seat: d.seat, human: isHumanKart(d), driver: d.driver,
          x: k.x, y: k.y, z: k.z, h: k.h, v: k.v, steer: k.steer, bank: k.bank, pitch: k.pitch,
          air: k.air, vz: k.vz, drift: k.drift, driftTier: k.driftTier, boost: k.boost, slip: k.slip,
          spin: k.spin, shield: k.shield, splat: k.splat, item: k.item, cam: d.cam,
          lap: e.lap, cp: e.next, pos: racing ? pos.indexOf(d.id) + 1 : 0,
          finished: e.finished, time: e.time, bestLap: e.bestLap, lapTimes: [...e.lapTimes],
          wrongWay: d.wrongWay, ghost: e.ghostT > 0, onGrass: k.surface !== "tarmac",
          ...(d.team ? { team: teamState(d) } : {}),
        };
      });
      const players = [...roster.entries()].map(([id, r]) => {
        const rs = mode === "rally" ? seatOf(id) : null, d = rs ? rs.d : drivers.get(id);
        const p = racing && d ? pos.indexOf(id) : -1;
        return {
          id, name: r.name, color: r.color, seat: d ? d.seat : null,
          lap: racing && d ? `${Math.min(LAPS, d.entry.lap + 1)}/${LAPS}` : "",
          pos: !d ? "spectating" : p >= 0 ? ORDINAL[p] : "",
          item: d ? (rs && rs.role !== "co" ? null : d.kart.item) : null,
          mode: rs ? modeLine(rs.role, rs.role === "co" ? upcoming(notesOf(), track.length, rs.d.kart.s, 2, NOTE_LOOKAHEAD) : [], phase !== "race" || raceTime < INTRO_T) : "RACE",
          // seated phones always see a count (from 0): the phone's first sight of `n` is its baseline
          haptic: d && !d.bot ? { n: d.haptic.n, ms: d.haptic.ms } : null, // nobody holds a bot's phone (a rally team shares its kart's buzz)
          bot: !!r.bot,
        };
      });
      return {
        ...(mode === "rally" ? { mode } : {}),
        phase, trackId: track.id, trackName: track.name, laps: LAPS,
        countdown: phase === "countdown" ? countdown : 0, raceTime, dnfLeft,
        resultsLeft: phase === "results" ? resultsLeft : 0, podiumLeft: phase === "podium" ? podiumLeft : 0,
        pick: {
          trackId: track.id, ready: mode === "rally" ? teamReady() : { ...ready }, field: fieldSize(), items: itemsOn,
          ...(mode === "rally" ? { mode, role: [...roster.values()].filter((r) => !r.bot).length === 1 ? soloRole : null } : {}),
          drivers: Object.fromEntries([...drivers.values()].map((d) => [d.id, d.driver])),
        },
        tally: { ...tally }, results, karts, players, items: snapshot(world),
      };
    },

    isOver() { return false; },
    end() { drivers.clear(); roster.clear(); },
  };
}
