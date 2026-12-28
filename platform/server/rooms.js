// @ts-check
// A Room: the players, the lobby/playing lifecycle, and the authoritative tick loop that
// drives the active game module and broadcasts its state. See docs/07 + docs/05 (data model).
//
// MVP is single-room-per-server (the process = the party). io.emit broadcasts to everyone.
// Multi-room (io.to(code)) is a documented LATER.

import { makePlayer, publicPlayer, MAX_SLOTS } from "./players.js";
import { MSG, TICK_HZ, sanitizePanel, phoneSlice } from "../../shared/protocol.js";
import { isCrew, freeCrew, REACTIONS, REACT_GAP_MS } from "../../shared/crew.js";

/** @typedef {import('./players.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./registry.js').GameDef} GameDef */
/** @typedef {import('../../shared/contract.js').GameInstance} GameInstance */
/** @typedef {import('../../shared/contract.js').GameContext} GameContext */
/** @typedef {GameContext & { _flush: () => unknown[] }} RoomCtx */

const MAX_REMOVED = 64; // phones; a room takes 16
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous chars (0/O, 1/I)
function makeCode(n = 4) {
  let s = "";
  for (let i = 0; i < n; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return s;
}

/** The hub room holding the host screen and joined phones. */
export const MEMBERS = "members";
/** The hub room holding big screens and /watch viewers: the only ones that get the full state (docs/28 §Per-phone slices). */
export const SCREENS = "screens";
/** A phone is resent its slice at least this often, so one that missed a frame recovers. */
const STATE_RESEND_MS = 1000;
/** ...and a phone on the relay (billed per message) gets state at most this often. */
const RELAY_STATE_MIN_MS = 100;
/** A held stick is re-sent at 4 Hz (docs/28 §Input diet); a non-zero input older than 2.5 keep-alives lost its release. */
const INPUT_STALE_MS = 600;
const ZERO_INPUT = Object.freeze({ dx: 0, dy: 0, ax: 0, ay: 0 });

export class Room {
  /** @param {import("./hub.js").Hub} hub @param {{ codeLength?: number }} [opts] 6 when sharing online (docs/21 §Safety), else 4 */
  constructor(hub, opts = {}) {
    this.hub = hub;
    this.code = makeCode(opts.codeLength || 4);
    /** @type {string | null} */
    this.hostSocketId = null;
    /** The game shelf, for the admin phone's picker (set by net.js wire()). @type {unknown[]} */
    this.shelf = [];
    /** Tokens of the phones the big screen blocked: out for as long as the room (memory only). @type {Set<string>} */
    this.banned = new Set();
    /** Tokens of the phones it removed, not blocked, until they are back: one may still hold the code from before a re-code. @type {Set<string>} */
    this.removed = new Set();
    /** @type {Map<string, PlayerRecord>} player id (client token) -> internal player record */
    this.players = new Map();
    /** @type {Map<string, ReturnType<typeof setTimeout>>} id -> pending disconnect-grace timer */
    this._grace = new Map();
    // FR-1.5: a disconnected phone keeps its slot for this long, so a sleep/blip resumes the
    // same player instead of duplicating. After the window the slot is freed.
    this.graceMs = Number(process.env.DISCONNECT_GRACE) || 12000;
    this.freeSlots = Array.from({ length: MAX_SLOTS }, (_, i) => i);

    /** @type {"lobby" | "playing"} */
    this.status = "lobby";
    /** @type {GameDef | null} active game definition */
    this.def = null;
    /** @type {GameInstance | null} active game instance */
    this.game = null;
    /** @type {RoomCtx | null} */
    this.ctx = null;
    /** @type {ReturnType<typeof setInterval> | null} */
    this._timer = null;
    this._last = 0;
    /** Told which game starts, and null when it is over (the room service counts them: registry-link.js). @type {((id: string | null) => void) | null} */
    this.onGame = null;
    /** @type {Map<string, string>} player token -> JSON of the last panel sent to that phone (docs/22 §3) */
    this._panelSent = new Map();
    this._panelAt = 0;
    /** @type {Map<string, { json: string, at: number }>} player token -> last state slice sent to that phone */
    this._stateSent = new Map();
    /** @type {Map<string, number>} player token -> when its last NON-zero input arrived (absent = nothing held) */
    this._inputAt = new Map();
  }

  /** A new code of `len` characters (going online makes it 6). Players keep their seats: identity is the token. @param {number} len */
  recode(len) {
    if (this.code.length >= len) return;
    this.code = makeCode(len);
    if (this.ctx) this.ctx.roomCode = this.code;
  }

  /** The room registry hands out the code (docs/28 §Room registry): use exactly that one. @param {string} code */
  setCode(code) {
    this.code = code;
    if (this.ctx) this.ctx.roomCode = code;
  }

  /** The big screen took this seated phone out. @param {string} token @param {boolean} blocked */
  noteRemoved(token, blocked) {
    this.removed.delete(token);
    if (blocked) { this.banned.add(token); return; }
    this.removed.add(token);
    if (this.removed.size > MAX_REMOVED) this.removed.delete(/** @type {string} */ (this.removed.values().next().value));
  }

  // ---- players ----
  roster() {
    return [...this.players.values()].map((p) => ({
      id: p.id, name: p.name, slot: p.slot, color: p.color, connected: p.connected, bot: p.bot, char: p.char,
    }));
  }

  // A lobby bot (docs/16): a player with no socket that never disconnects. Lowest free number and
  // the next free slot; only while in the lobby. Games see it only if they opt in (visible()).
  /** @returns {{ player: PlayerRecord, error?: undefined } | { error: string, player?: undefined }} */
  addBot() {
    if (this.status !== "lobby") return { error: "bots can only be added in the lobby" };
    if (this.freeSlots.length === 0) return { error: "room full" };
    let n = 1;
    while (this.players.has(`bot:${n}`)) n++;
    const slot = /** @type {number} */ (this.freeSlots.shift());
    const p = makePlayer(`bot:${n}`, "", `Bot ${n}`, slot, true);
    this.players.set(p.token, p);
    this._fillChar(p);
    return { player: p };
  }

  // Join by identity token. A known token whose player is in the grace window RESUMES (same
  // slot/color/name + game state); a known connected token rebinds to the new socket; an unknown
  // token is a fresh player (needs a free slot). Returns { player, resumed } or { error }.
  /** @param {string} id @param {string} socketId @param {unknown} name
   * @param {{ remote: boolean, ip: string | null }} [via] how this phone reached us (sharing online or not)
   * @param {unknown} [char] the character this phone remembers: a fallback, not a pick */
  join(id, socketId, name, via = { remote: false, ip: null }, char) {
    const existing = this.players.get(id);
    if (existing) {
      const resumed = !existing.connected; // was in the grace window
      if (existing.connected && existing.socketId !== socketId) this._zeroInput(existing); // rebound to a new conn: the old one's release may never come
      this._clearGrace(id);
      existing.socketId = socketId;
      existing.remote = via.remote; existing.ip = via.ip;
      existing.connected = true;
      if (isCrew(char)) existing.remembered = /** @type {string} */ (char);
      this._stateSent.delete(id); // a (re)joined phone starts blank: send its slice at once
      existing.lastSeenAt = Date.now();
      return { player: existing, resumed };
    }
    if (this.freeSlots.length === 0) return { error: "room full" };
    const slot = /** @type {number} */ (this.freeSlots.shift());
    const p = makePlayer(id, socketId, name, slot);
    p.remote = via.remote; p.ip = via.ip;
    if (isCrew(char)) p.remembered = /** @type {string} */ (char);
    this.players.set(id, p);
    const game = this.game;
    if (game && this.status === "playing") {
      this._fillChar(p);
      this._safe(() => game.onPlayerJoin(publicPlayer(p)));
    }
    return { player: p, resumed: false };
  }

  // ---- characters (docs/40) ----
  /** @param {PlayerRecord} p @param {unknown} id @returns {boolean} true if it is theirs now */
  setChar(p, id) {
    if (this.status !== "lobby" || !isCrew(id)) return false;
    p.char = /** @type {string} */ (id);
    return true;
  }

  /** @param {PlayerRecord} p @param {unknown} id @returns {boolean} true if the screens should show it */
  react(p, id, now = Date.now()) {
    if (this.status !== "lobby" || !REACTIONS.includes(/** @type {string} */ (id)) || now - p.reactAt < REACT_GAP_MS) return false;
    p.reactAt = now;
    return true;
  }

  /** No game ever sees a player without one. @param {PlayerRecord} p */
  _fillChar(p) {
    p.char ||= p.remembered || freeCrew([...this.players.values()].map((o) => o.char));
  }

  // A socket dropped. Mark its player disconnected and start the grace timer — DON'T free the
  // slot or tell the game yet, so a quick rejoin resumes seamlessly.
  /** @param {string} socketId @returns {boolean} true if a player was affected */
  markDisconnected(socketId) {
    if (!socketId) return false; // bots have no socket and never disconnect
    const p = this.player(socketId);
    if (!p) return false;
    p.connected = false;
    this._zeroInput(p); // a held stick must not outlive the connection
    p.lastSeenAt = Date.now();
    this._clearGrace(p.token);
    this._grace.set(p.token, setTimeout(() => this._expire(p.token), this.graceMs));
    this.broadcastLobby();
    return true;
  }

  // Grace window elapsed without a rejoin — now actually free the slot and leave the game.
  /** @param {string} id */
  _expire(id) {
    this._clearGrace(id);
    const p = this.players.get(id);
    if (!p || p.connected) return; // resumed in the meantime
    this._release(p);
    this.broadcastLobby();
  }

  /** The record behind a public id (roster, remove), or undefined. @param {unknown} id */
  byId(id) {
    for (const p of this.players.values()) if (p.id === id) return p;
    return undefined;
  }

  // Host removed a player (immediate, no grace), by public id. Returns the socketId to disconnect, or null.
  /** @param {unknown} id @returns {string | null} */
  removePlayer(id) {
    const p = this.byId(id);
    if (!p) return null;
    this._clearGrace(p.token);
    this._release(p);
    return p.socketId;
  }

  /** Hand one controller input to the game, remembering when a non-zero one arrived (for _sweepInput). @param {PlayerRecord} p @param {{ dx: number, dy: number, ax: number, ay: number }} input */
  deliverInput(p, input) {
    const game = this.game;
    if (!game || this.status !== "playing") return;
    if (input.dx || input.dy || input.ax || input.ay) this._inputAt.set(p.token, Date.now()); else this._inputAt.delete(p.token);
    this._safe(() => game.onInput(publicPlayer(p), input));
  }

  /** One zero input for a player the game may think is still holding the stick (nothing to do if nothing is held). @param {PlayerRecord} p */
  _zeroInput(p) {
    const game = this.game;
    if (!this._inputAt.delete(p.token) || !game || this.status !== "playing" || !this.visible(p)) return;
    this._safe(() => game.onInput(publicPlayer(p), { ...ZERO_INPUT }));
  }

  /** Server-side input staleness: a lost release (dropped frame, phone asleep mid-hold) must not leave a player stuck. @param {number} now */
  _sweepInput(now) {
    for (const [token, at] of [...this._inputAt]) {
      if (now - at <= INPUT_STALE_MS) continue;
      const p = this.players.get(token);
      if (p) this._zeroInput(p); else this._inputAt.delete(token);
    }
  }

  /** @param {PlayerRecord} p */
  _release(p) {
    this._inputAt.delete(p.token);
    const game = this.game;
    if (game && this.status === "playing" && this.visible(p)) this._safe(() => game.onPlayerLeave(publicPlayer(p)));
    this.players.delete(p.token);
    this.freeSlots.push(p.slot);
    this.freeSlots.sort((a, b) => a - b);
  }

  /** @param {string} id */
  _clearGrace(id) {
    const t = this._grace.get(id);
    if (t) { clearTimeout(t); this._grace.delete(id); }
  }

  // Find the connected player currently on this socket (identity is keyed by token, not socket).
  /** @param {string} socketId */
  player(socketId) {
    if (!socketId) return undefined; // "" is a bot's (non-)socket: no phone can ever claim it
    for (const p of this.players.values()) if (p.socketId === socketId) return p;
    return undefined;
  }

  // ---- game lifecycle ----
  // Does the active game (or `def`) see this player? Humans always; bots only in games whose
  // manifest opts in with `bots: true` (docs/16). Every hand-off to a game goes through this.
  /** @param {PlayerRecord} p @param {GameDef | null} [def] */
  visible(p, def = this.def) {
    return !p.bot || def?.manifest.bots === true;
  }

  /** @param {GameDef} def */
  canStart(def) {
    const n = [...this.players.values()].filter((p) => this.visible(p, def)).length;
    if (n < def.manifest.minPlayers) return `need at least ${def.manifest.minPlayers} player(s)`;
    if (n > def.manifest.maxPlayers) return `too many players (max ${def.manifest.maxPlayers})`;
    return null;
  }

  /** @param {GameDef} def */
  startGame(def) {
    if (this.status === "playing") this.endGame({ aborted: true });
    this.def = def;
    // those a phone remembers first, so nobody's fallback takes theirs
    for (const p of [...this.players.values()].sort((a, b) => Number(!!b.remembered) - Number(!!a.remembered))) this._fillChar(p);
    this.ctx = this._makeCtx();
    const game = this.game = def.createGame(this.ctx);
    this.status = "playing";
    for (const p of this.players.values()) if (this.visible(p)) this._safe(() => game.onPlayerJoin(publicPlayer(p)));
    this._emit(MSG.GAME_START, { id: def.manifest.id, controls: def.controls });
    this.onGame?.(def.manifest.id);
    this.broadcastLobby(); // who is who now: characters may just have been filled in

    const hz = def.manifest.tickRate || TICK_HZ;
    this._last = Date.now();
    this._timer = setInterval(() => this._tick(), 1000 / hz);
  }

  /** @param {Record<string, unknown>} [result] */
  endGame(result = {}) {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    this._safe(() => this.game && this.game.end && this.game.end());
    const hadPanels = this._panelSent.size > 0 || !!this.def?.controls?.panel;
    this.game = null; this.def = null; this.ctx = null;
    this._panelSent.clear();
    this._stateSent.clear();
    this._inputAt.clear();
    if (hadPanels) this._emit(MSG.PANEL, null); // clear every phone's panel
    this.status = "lobby";
    this._emit(MSG.GAME_OVER, { result });
    this.onGame?.(null);
    this.broadcastLobby();
  }

  _tick() {
    if (!this.game || !this.ctx) return;
    const now = Date.now();
    const dt = Math.min((now - this._last) / 1000, 0.1);
    this._last = now;
    try {
      this._sweepInput(now);
      this.game.tick(dt);
      const state = this.game.getState();
      this.hub.to(SCREENS).emit(MSG.STATE, { state, events: this.ctx._flush() });
      this._phoneStates(state, now);
      if (now - this._panelAt >= 90) { this._panelAt = now; this._panels(); } // ~10 Hz
      if (this.game.isOver && this.game.isOver()) this.endGame({ finished: true });
    } catch (err) {
      // NFR-4: one game's crash must not take down the platform — abort to lobby.
      console.error("[game error]", err);
      this.endGame({ error: err instanceof Error ? err.message : String(err) });
    }
  }

  // Each connected human phone gets only its own players[] entry, and only when it changed (or 1 s passed):
  // online, every message is relayed and billed (docs/28 §Per-phone slices). Bots have no phone.
  /** @param {unknown} state @param {number} now */
  _phoneStates(state, now) {
    for (const p of this.players.values()) {
      if (p.bot || !p.connected || !p.socketId) continue;
      const json = JSON.stringify(phoneSlice(state, p.id));
      const last = this._stateSent.get(p.token);
      if (last && last.json === json && now - last.at < STATE_RESEND_MS) continue;
      // a relayed phone is billed per message: at most 10 Hz (docs/28 R10); lan and direct conns are free
      if (last && now - last.at < RELAY_STATE_MIN_MS && this.hub.get(p.socketId)?.kind === "relay") continue;
      this._stateSent.set(p.token, { json, at: now });
      this.hub.to(p.socketId).emit(MSG.STATE, { state: JSON.parse(json), events: [] });
    }
  }

  // Phone panels (docs/22 §3): each connected human gets its own, over its own socket, only when the
  // JSON changed. Never broadcast — a panel may hold that player's secret.
  /** @param {PlayerRecord} p @param {boolean} [force] resend even if unchanged */
  _sendPanel(p, force = false) {
    const game = this.game;
    if (!game || !game.getPanel || !this.def?.controls?.panel || p.bot || !p.connected || !p.socketId) return;
    /** @type {ReturnType<typeof sanitizePanel>} */
    let panel = null;
    this._safe(() => { panel = sanitizePanel(game.getPanel?.(publicPlayer(p))); });
    const json = JSON.stringify(panel);
    if (!force && this._panelSent.get(p.token) === json) return;
    this._panelSent.set(p.token, json);
    this.hub.to(p.socketId).emit(MSG.PANEL, panel); // one conn only — never a room broadcast
  }

  _panels() { for (const p of this.players.values()) this._sendPanel(p); }

  /** A phone (re)joined mid-game: it starts blank, so send its current panel regardless of the cache. @param {PlayerRecord} p */
  resendPanel(p) { this._sendPanel(p, true); }

  // The ONLY surface a game touches the outside world through. See docs/07.
  /** @returns {RoomCtx} */
  _makeCtx() {
    /** @type {unknown[]} */
    let events = [];
    const room = this;
    return {
      roomCode: this.code,
      players: () => [...room.players.values()].filter((p) => room.visible(p)).map(publicPlayer),
      broadcastEvent: (/** @type {unknown} */ e) => { if (e) events.push(e); },
      rng: Math.random,
      now: () => Date.now(),
      _flush: () => { const e = events; events = []; return e; },
    };
  }

  // Admin phone (docs/20 §2, docs/23 §8): the earliest-joined human still in the room, online (remote) phones
  // included (Map order = join order; a phone in its grace window keeps it). Bots never. In memory only.
  /** @returns {string | null} */
  adminId() {
    for (const p of this.players.values()) if (!p.bot) return p.id;
    return null;
  }

  broadcastLobby() {
    this._emit(MSG.LOBBY, { players: this.roster(), status: this.status, admin: this.adminId(), games: this.shelf });
  }

  // Room traffic goes only to sockets in the room (the host screen and joined phones), never to every
  // socket that happens to connect — over a tunnel, anyone with the URL could otherwise watch the game
  // and read names without the code.
  /** @param {string} ev @param {unknown} data */
  _emit(ev, data) {
    this.hub.to(MEMBERS).emit(ev, data);
  }

  /** @param {() => void} fn */
  _safe(fn) {
    try { fn(); } catch (err) { console.error("[game hook error]", err); }
  }
}
