// Pure room logic for the registry / signalling / relay service (docs/28). No Cloudflare APIs here:
// the Durable Object in worker.js only adapts sockets to this class, so it is all unit-testable.

export const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // as platform/server/rooms.js (no 0/O/1/I)
export const CODE_LEN = 6; // docs/28 §Safety: 6 characters when registered online
export const EXPIRE_MS = 30 * 60_000; // rooms live 30 min after the host leaves
export const MAX_FRAME = 64 * 1024; // serialized bytes
export const DEFAULT_BUDGET = 200_000; // relay messages per room per UTC day (docs/28 §Budget)
export const BUDGET_REASON =
  "This room has used its online relay allowance for today — join from the same Wi-Fi as the host";
// limits per home (docs/39 §2, §3); a home is the ipKey of its host's address
export const MAX_OPEN_ROOMS = 5;
export const STALE_MS = 12 * 60_000; // a room that stops reporting counts as closed
export const HOME_BUDGET = 400_000; // frames a home's rooms may receive per UTC day
export const REPORT_FRAMES = 5000;
export const FLOOD_CODE = 4029; // the close code of a sender that does not stop
export const FLOOD_REASON = "too many messages";
export const SPENT_REASON = "spent"; // to the host: the room has stopped relaying, send no more relay frames today

/** @param {() => number} [rng] */
export function makeCode(rng = Math.random) {
  let s = "";
  for (let i = 0; i < CODE_LEN; i++) s += ALPHABET[Math.floor(rng() * ALPHABET.length) % ALPHABET.length];
  return s;
}

/** @param {unknown} c */
export function validCode(c) {
  return typeof c === "string" && c.length === CODE_LEN && [...c].every((ch) => ALPHABET.includes(ch));
}

/** Constant-time string compare (length leak only). @param {string} a @param {string} b */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const n = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** @param {unknown} frame */
function tooBig(frame) {
  try {
    const s = JSON.stringify(frame);
    return s === undefined || s.length > MAX_FRAME;
  } catch { return true; }
}

export const utcDay = (/** @type {number} */ t) => Math.floor(t / 86_400_000);
/** Whole seconds until the day's counts reset. Sent along, so that nobody's own date decides how long to stay quiet. */
const secondsLeft = (/** @type {number} */ t) => Math.ceil(((utcDay(t) + 1) * 86_400_000 - t) / 1000);

export const MAX_PHONES = 16; // sockets per room (docs/28 §Safety); a game night is ~8
export const TOMBSTONE_MS = 24 * 3_600_000; // an expired room answers 410 this long, then is forgotten
// Per-phone token buckets (burst, per second). Relay sits above the platform's ~15-20 msg/s per phone.
const RELAY_BUCKET = { cap: 40, perSec: 25 };
const SIG_BUCKET = { cap: 30, perSec: 5 };
const STRIKES = { cap: 300, perSec: 1 }; // a phone's dropped frames: they are billed all the same (docs/39 §3)
const GAME_BUCKET = { cap: 10, perSec: 1 / 20 }; // what the room plays, told to the guard
const HOST_BUCKET = { cap: 1000, perSec: 250 }; // 16 relayed phones need 160 a second

/** @typedef {{ tokens: number, last: number }} Tokens */
/** Take one token; false (and no change) when empty. @param {Tokens} b @param {{ cap: number, perSec: number }} cfg @param {number} t */
function take(b, cfg, t) {
  b.tokens = Math.min(cfg.cap, b.tokens + ((t - b.last) / 1000) * cfg.perSec);
  b.last = t;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

export class RoomCore {
  /** @param {{ code: string, secret: string, now?: () => number, budget?: number, hostLeftAt?: number, createdAt?: number, day?: number, used?: number }} o */
  constructor({ code, secret, now = Date.now, budget = DEFAULT_BUDGET, hostLeftAt, createdAt, day, used }) {
    this.code = code;
    this.secret = secret;
    this._now = now;
    this.budget = budget;
    /** @type {((f: object) => void) | null} */ this.host = null;
    /** @type {Map<string, { ip: string, send: (f: object) => void, path: string, relay: Tokens, sig: Tokens, strikes: Tokens, notifiedDay: number, down: boolean }>} */ this.phones = new Map();
    this.createdAt = createdAt ?? now();
    this.hostLeftAt = hostLeftAt ?? this.createdAt; // "since creation if it never connected"
    this.day = day ?? utcDay(now());
    this.used = used ?? 0;
    /** @type {number | undefined} the UTC day the host's home ran out */ this.spentDay = undefined;
    this.gameTokens = this._full(GAME_BUCKET);
    this.hostTokens = this._full(HOST_BUCKET); // full only here: connecting again must not refill it (docs/39 §3)
    /** @type {number | undefined} the UTC day this host connection was told "spent" */ this.told = undefined;
    this.direct = 0;
    this.relayed = 0;
    this.relayMsgs = 0; // since this object last woke (docs/28 R10): not kept through a sleep, a loss we accept
  }

  /** @param {{ cap: number }} cfg */
  _full(cfg) { return { tokens: cfg.cap, last: this._now() }; }

  /** @param {string} s */
  checkSecret(s) { return safeEqual(s, this.secret); }

  hostConnected() { return this.host !== null; }

  /** @param {(f: object) => void} send */
  hostOpen(send) {
    this.hostRestore(send);
    this.told = undefined; // a new connection has heard nothing
    // Every phone hears "host offline" exactly once before a new host's relay-hello, even when the old one's close was never seen.
    for (const p of this.phones.values()) { if (!p.down) this._offline(p); p.down = false; }
    // A (re)connecting host learns who is already waiting.
    for (const [id, p] of this.phones) send({ t: "phone-open", id, ip: p.ip });
    this._tellSpent();
  }

  /** @param {{ send: (f: object) => void, down: boolean }} p */
  _offline(p) {
    p.down = true;
    p.send({ t: "error", reason: "host offline" });
  }

  /** The host of a room rebuilt after sleep: it already knows its phones. @param {(f: object) => void} send */
  hostRestore(send) { this.host = send; }

  hostClose() {
    this.host = null;
    this.hostLeftAt = this._now();
    for (const p of this.phones.values()) this._offline(p);
  }

  /** What to persist so a rebuilt room keeps its expiry clock and the day's allowance. */
  snapshot() { return { secret: this.secret, createdAt: this.createdAt, hostLeftAt: this.host ? this._now() : this.hostLeftAt, day: this.day, used: this.used }; }

  /**
   * @param {string} id @param {string} ip @param {(f: object) => void} send
   * @param {{ path: string, notifiedDay: number, down: boolean }} [restore] a phone of a room rebuilt after sleep: the host is not told again
   * @returns {boolean} false when the room is full
   */
  phoneOpen(id, ip, send, restore) {
    if (!restore && this.phones.size >= MAX_PHONES) { send({ t: "error", reason: "room is full" }); return false; }
    this.phones.set(id, {
      ip, send, path: restore?.path ?? "", notifiedDay: restore?.notifiedDay ?? -1, down: restore?.down ?? false,
      relay: this._full(RELAY_BUCKET), sig: this._full(SIG_BUCKET), strikes: this._full(STRIKES), // full: they refill while a room sleeps
    });
    if (restore) this._recount();
    else this.host?.({ t: "phone-open", id, ip });
    return true;
  }

  /** Tell a phone it is over today's allowance, once per UTC day; later frames are dropped silently. @param {{ send: (f: object) => void, notifiedDay: number }} p */
  _overBudget(p) {
    if (p.notifiedDay === this.day) return;
    p.notifiedDay = this.day;
    p.send({ t: "error", reason: BUDGET_REASON, left: secondsLeft(this._now()) });
  }

  /** @param {string} id */
  phoneClose(id) {
    if (!this.phones.delete(id)) return;
    this._recount();
    this.host?.({ t: "phone-close", id });
  }

  /** The host's home is over its share for `day`. @param {number} day */
  markSpent(day) { this.spentDay = day; this._tellSpent(); }

  /** Tell the host, once per connection and day, that the room has stopped relaying. */
  _tellSpent() {
    const d = utcDay(this._now());
    if (!this.host || this.told === d || !(this.spentDay === d || (this.day === d && this.used >= this.budget))) return;
    this.told = d;
    this.host({ t: "error", reason: SPENT_REASON, left: secondsLeft(this._now()) });
  }

  /** Count one relayed message against today's cap. @returns {boolean} allowed */
  _spend() {
    const d = utcDay(this._now());
    if (d !== this.day) { this.day = d; this.used = 0; }
    if (this.used >= this.budget || this.spentDay === d) return false;
    this.used++;
    this.relayMsgs++;
    return true;
  }

  /** Count one dropped frame against a phone. @param {{ send: (f: object) => void, strikes: Tokens }} p @returns {{ flood: true } | undefined} */
  _strike(p) {
    take(p.strikes, STRIKES, this._now());
    if (p.strikes.tokens >= 1) return;
    p.send({ t: "error", reason: FLOOD_REASON }); // ahead of the close, which can come seconds late
    return { flood: true };
  }

  /**
   * @param {any} frame every one the host sends, unreadable ones as null
   * @returns {{ close?: string, flood?: true, game?: { id: string | null, started: boolean } } | undefined} an instruction for the adapter
   */
  fromHost(frame) {
    if (!take(this.hostTokens, HOST_BUCKET, this._now())) {
      this.host?.({ t: "error", reason: FLOOD_REASON });
      return { flood: true };
    }
    if (!frame || typeof frame !== "object" || tooBig(frame)) return;
    const p = typeof frame.to === "string" ? this.phones.get(frame.to) : undefined;
    switch (frame.t) {
      case "sig": if (p) p.send({ t: "sig", data: frame.data }); return;
      case "relay":
        if (!p) return;
        // free, and rebuilt so nothing rides along: without it a reloaded host can't get phones back to the direct path (docs/38)
        if (frame.frame?.ev === "relay-hello") return void p.send({ t: "relay", frame: { ev: "relay-hello" } });
        if (this._spend()) p.send({ t: "relay", frame: frame.frame });
        else this._overBudget(p);
        this._tellSpent();
        return;
      case "kick":
        if (!p) return;
        p.send({ t: "error", reason: "removed" });
        return { close: frame.to };
      case "path":
        if (!p) return;
        if (frame.kind === "direct" || frame.kind === "relayed") p.path = frame.kind;
        this._recount();
        return;
      case "game": { // which game the room plays, for the owner's numbers (docs/44): each one is a call to the guard, so few are let through
        const id = gameId(frame.id);
        if (id === undefined || !take(this.gameTokens, GAME_BUCKET, this._now())) return;
        return { game: { id, started: !!id && frame.started === true } };
      }
      default: return;
    }
  }

  _recount() {
    this.direct = 0; this.relayed = 0;
    for (const p of this.phones.values()) { if (p.path === "direct") this.direct++; else if (p.path === "relayed") this.relayed++; }
  }

  /** @param {string} id @param {any} frame @returns {{ flood: true } | undefined} cut this phone off */
  fromPhone(id, frame) {
    const p = this.phones.get(id);
    if (!p) return;
    // unreadable, too big or of an unknown kind: billed all the same, so it counts against the phone
    if (!frame || typeof frame !== "object" || tooBig(frame) || (frame.t !== "sig" && frame.t !== "relay")) return this._strike(p);
    // Over-rate frames are dropped before they cost budget, a host message or a reply (docs/28 §Safety).
    if (!take(frame.t === "sig" ? p.sig : p.relay, frame.t === "sig" ? SIG_BUCKET : RELAY_BUCKET, this._now())) return this._strike(p);
    if (!this.host) return void this._offline(p);
    if (frame.t === "sig") return void this.host({ t: "sig", from: id, data: frame.data });
    const ok = this._spend();
    if (ok) this.host({ t: "relay", from: id, frame: frame.frame });
    else this._overBudget(p);
    this._tellSpent();
    if (!ok) return this._strike(p);
  }

  /** True once no host has been connected for EXPIRE_MS. */
  expired() { return this.host === null && this._now() - this.hostLeftAt >= EXPIRE_MS; }

  /** Anonymous counters only: no ids, names or IPs. */
  stats() {
    return { phones: this.phones.size, direct: this.direct, relayed: this.relayed, relayMsgs: this.relayMsgs };
  }
}

/**
 * One home's saved state: its open rooms and its frames today. A room is open from `open` until `close`, or until it
 * has not reported for STALE_MS.
 */
export class HomeLedger {
  /** @param {{ rooms?: Record<string, { open: number, seen: number, game?: string }>, day?: number, used?: number }} [state] @param {() => number} [now] */
  constructor(state = {}, now = Date.now) {
    this._now = now;
    this.rooms = { ...state.rooms };
    this.day = state.day ?? utcDay(now());
    this.used = state.used ?? 0;
  }

  /** Forget what time has ended: the day's count, and rooms that stopped reporting. */
  _expire() {
    const t = this._now();
    if (utcDay(t) !== this.day) { this.day = utcDay(t); this.used = 0; }
    for (const [code, r] of Object.entries(this.rooms)) if (t - r.seen >= STALE_MS) delete this.rooms[code];
  }

  /** @param {string} [code] none for a room not made yet */
  mayOpen(code) {
    this._expire();
    return (!!code && code in this.rooms) || Object.keys(this.rooms).length < MAX_OPEN_ROOMS;
  }

  /** A report that arrives after its own room's close holds a place for up to STALE_MS; rare enough to accept.
   * @param {string} code @param {number} at */
  open(code, at) { this.rooms[code] = { open: Math.max(at, this.rooms[code]?.open ?? at), seen: this._now() }; }

  /** @param {string} code @param {number} at when its host left: older than the last `open`, it changes nothing */
  close(code, at) { if (this.rooms[code] && at >= this.rooms[code].open) delete this.rooms[code]; }

  /** Count a room's frames and note that it is still there. It never opens one: a report may arrive after the close.
   * @param {string} code @param {number} frames @returns {{ ok: boolean }} false once the home is over its day */
  beat(code, frames) {
    this._expire();
    this.used += frames;
    if (this.rooms[code]) this.rooms[code].seen = this._now();
    return { ok: this.used < HOME_BUDGET };
  }

  /** What to save. */
  state() { this._expire(); return { rooms: this.rooms, day: this.day, used: this.used }; }

  /** What the room plays now, for the owner's numbers (docs/44). @param {string} code @param {string | null} id null in the lobby */
  play(code, id) {
    const r = this.rooms[code];
    if (!r) return;
    if (id) r.game = id; else delete r.game;
  }

  /** Nothing worth saving. */
  idle() { this._expire(); return !this.used && !Object.keys(this.rooms).length; }
}

const MAX_KEYS = 2000; // memory cap per map

/**
 * Wrong-code limiter: 8 wrong per address (IPv4, or IPv6 /64) then 8/min. `room` is only for the wrong SECRET of an
 * existing room (host): 60 then 1/s per room. There is deliberately no service-wide bucket: one would let a handful
 * of addresses lock every legitimate player out. A code that doesn't exist only counts against the address.
 */
export class GuessBucket {
  /** @param {() => number} [now] */
  constructor(now = Date.now) {
    this._now = now;
    /** @type {Map<string, Tokens>} */ this.ips = new Map();
    /** @type {Map<string, Tokens>} */ this.rooms = new Map();
  }

  /** @param {Map<string, Tokens>} m @param {string} k @param {number} cap @param {number} perSec */
  _bucket(m, k, cap, perSec) {
    const t = this._now();
    let b = m.get(k);
    if (b) m.delete(k); // re-insert: Map order is least-recently-used first
    else b = { tokens: cap, last: t };
    m.set(k, b);
    evictOldest(m, MAX_KEYS); // never clear(): that would let a flood of fresh addresses wipe every offender's debt
    b.tokens = Math.min(cap, b.tokens + ((t - b.last) / 1000) * perSec);
    b.last = t;
    return b;
  }

  /** May this address (and room, for host secrets) guess right now, without counting? @param {string} ip @param {string} [room] */
  allowed(ip, room) {
    if (this._bucket(this.ips, ipKey(ip), 8, 8 / 60).tokens < 1) return false;
    return room === undefined || this._bucket(this.rooms, room, 60, 1).tokens >= 1;
  }

  /** Record a wrong code (or, with `room`, a wrong host secret). @param {string} ip @param {string} [room] */
  fail(ip, room) {
    this._bucket(this.ips, ipKey(ip), 8, 8 / 60).tokens -= 1;
    if (room !== undefined) this._bucket(this.rooms, room, 60, 1).tokens -= 1;
  }
}

/**
 * Rebuild a room after Durable Object eviction. hostLeftAt is persisted (docs/28 §Safety): without it a rebuilt
 * room would restart its 30 min clock every time and never expire. Records written before hostLeftAt existed
 * fall back to createdAt; a record with neither starts the clock now. Without day/used the allowance starts unused.
 * @param {{ secret: string, createdAt?: number, hostLeftAt?: number, day?: number, used?: number }} saved @param {() => number} [clock]
 */
export function restoreCore(saved, clock = Date.now) {
  const left = saved.hostLeftAt ?? saved.createdAt ?? clock();
  return new RoomCore({ code: "", secret: saved.secret, now: clock, hostLeftAt: left, createdAt: saved.createdAt ?? left, day: saved.day, used: saved.used });
}

/**
 * What the DO alarm should do. Expired rooms leave a { expiredAt } tombstone for 24 h so the Worker can answer 410
 * (not a counted 404) to phones that keep retrying; the tombstone is then purged with no further alarm.
 * @param {RoomCore | null} core @param {{ expiredAt: number } | null} tomb @param {number} now
 * @returns {{ do: "expire" } | { do: "rearm" } | { do: "wait", at: number } | { do: "purge" }}
 */
export function alarmAction(core, tomb, now) {
  if (core) return core.expired() ? { do: "expire" } : { do: "rearm" };
  if (tomb && now - tomb.expiredAt < TOMBSTONE_MS) return { do: "wait", at: tomb.expiredAt + TOMBSTONE_MS };
  return { do: "purge" };
}

/**
 * Rate-limit key for an address: IPv4 as is, IPv6 collapsed to its /64 (one household / one rotating attacker),
 * IPv4-mapped IPv6 to the IPv4 address. @param {string} ip
 */
export function ipKey(ip) {
  const s = String(ip).toLowerCase();
  const mapped = s.match(/^(?:0*:)*:ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  if (!s.includes(":")) return s;
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : [];
  const t = tail === undefined ? [] : tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return groups.slice(0, 4).map((g) => (g.replace(/^0+(?=.)/, "") || "0")).join(":");
}

/** Drop the oldest entries (Map insertion order) until at most `max` remain. @param {Map<any, any>} m @param {number} max */
function evictOldest(m, max) {
  for (const k of m.keys()) { if (m.size <= max) break; m.delete(k); }
}

/** Plain rolling-window counter for room creation (e.g. 20/hour per address). */
export class WindowCounter {
  /** @param {number} max @param {number} windowMs @param {() => number} [now] */
  constructor(max, windowMs, now = Date.now) {
    this.max = max; this.windowMs = windowMs; this._now = now;
    /** @type {Map<string, number[]>} */ this.hits = new Map();
  }

  /** Count one event; false if over the limit. @param {string} key */
  take(key) {
    const t = this._now();
    const arr = (this.hits.get(key) || []).filter((x) => t - x < this.windowMs);
    this.hits.delete(key); // re-insert so the oldest keys are evicted first
    const ok = arr.length < this.max;
    if (ok) arr.push(t);
    this.hits.set(key, arr);
    evictOldest(this.hits, MAX_KEYS);
    return ok;
  }
}

/** A game's id from a host: null for "back in the lobby", undefined for nonsense. @param {unknown} v */
export function gameId(v) {
  if (v === null) return null;
  return typeof v === "string" && /^[a-z0-9_-]{1,24}$/.test(v) ? v : undefined;
}

export const FEEDBACK_PER_HOUR = 3; // messages from one address
export const FEEDBACK_PER_DAY = 40; // from everybody: the owner's inbox
export const FEEDBACK_MAX = 2000, REPLY_MAX = 120; // characters
export const KEEP_DAYS = 60; // of totals
const MAX_GAMES = 20; // different ids counted on one day: a host makes them up freely

/**
 * One UTC day's totals, for the owner (docs/44). Only numbers: no codes, names or addresses.
 * @typedef {{ rooms?: number, games?: Record<string, number>, feedback?: number }} DayTotals
 * @param {DayTotals} d @param {string} id
 */
export function countGame(d, id) {
  const games = d.games ??= {}, key = Object.hasOwn(games, id) || Object.keys(games).length < MAX_GAMES ? id : "other";
  games[key] = (Object.hasOwn(games, key) ? games[key] : 0) + 1;
}

/**
 * What a visitor wrote, checked and cut to size, or null when there is nothing to send. Plain text only.
 * @param {any} body @returns {{ text: string, reply: string } | null}
 */
export function readFeedback(body) {
  if (!body || typeof body.text !== "string") return null;
  // control characters out (not the new lines): the text goes into a mail
  const text = body.text.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n]|[\u202a-\u202e\u2066-\u2069]/gu, " ").trim().slice(0, FEEDBACK_MAX);
  if (text.length < 3) return null;
  const mail = typeof body.reply === "string" ? body.reply.trim() : "";
  return { text, reply: mail.length <= REPLY_MAX && /^[^\s@<>",;:()[\]\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(mail) ? mail : "" };
}
