// Pure room logic for the registry / signalling / relay service (docs/28). No Cloudflare APIs here:
// the Durable Object in worker.js only adapts sockets to this class, so it is all unit-testable.

export const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // as platform/server/rooms.js (no 0/O/1/I)
export const CODE_LEN = 6; // docs/28 §Safety: 6 characters when registered online
export const EXPIRE_MS = 30 * 60_000; // rooms live 30 min after the host leaves
export const MAX_FRAME = 64 * 1024; // serialized bytes
export const DEFAULT_BUDGET = 200_000; // relay messages per room per UTC day (docs/28 §Budget)
export const BUDGET_REASON =
  "This room has used its online relay allowance for today — join from the same Wi-Fi as the host";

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

const utcDay = (/** @type {number} */ t) => Math.floor(t / 86_400_000);

export const MAX_PHONES = 16; // sockets per room (docs/28 §Safety); a game night is ~8
export const TOMBSTONE_MS = 24 * 3_600_000; // an expired room answers 410 this long, then is forgotten
// Per-phone token buckets (burst, per second). Relay sits above the platform's ~15-20 msg/s per phone.
const RELAY_BUCKET = { cap: 40, perSec: 25 };
const SIG_BUCKET = { cap: 30, perSec: 5 };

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
  /** @param {{ code: string, secret: string, now?: () => number, budget?: number, hostLeftAt?: number, createdAt?: number }} o */
  constructor({ code, secret, now = Date.now, budget = DEFAULT_BUDGET, hostLeftAt, createdAt }) {
    this.code = code;
    this.secret = secret;
    this._now = now;
    this.budget = budget;
    /** @type {((f: object) => void) | null} */ this.host = null;
    /** @type {Map<string, { ip: string, send: (f: object) => void, path: string, relay: Tokens, sig: Tokens, notifiedDay: number }>} */ this.phones = new Map();
    this.createdAt = createdAt ?? now();
    this.hostLeftAt = hostLeftAt ?? this.createdAt; // "since creation if it never connected"
    this.day = utcDay(now());
    this.used = 0;
    this.direct = 0;
    this.relayed = 0;
    this.relayMsgs = 0; // lifetime, for docs/28 R10
  }

  /** @param {string} s */
  checkSecret(s) { return safeEqual(s, this.secret); }

  hostConnected() { return this.host !== null; }

  /** @param {(f: object) => void} send */
  hostOpen(send) {
    this.host = send;
    // A (re)connecting host learns who is already waiting.
    for (const [id, p] of this.phones) send({ t: "phone-open", id, ip: p.ip });
  }

  hostClose() {
    this.host = null;
    this.hostLeftAt = this._now();
    for (const p of this.phones.values()) p.send({ t: "error", reason: "host offline" });
  }

  /** What to persist so a rebuilt room keeps its expiry clock. */
  snapshot() { return { secret: this.secret, createdAt: this.createdAt, hostLeftAt: this.host ? this._now() : this.hostLeftAt }; }

  /** @param {string} id @param {string} ip @param {(f: object) => void} send @returns {boolean} false when the room is full */
  phoneOpen(id, ip, send) {
    if (this.phones.size >= MAX_PHONES) { send({ t: "error", reason: "room is full" }); return false; }
    const t = this._now();
    this.phones.set(id, {
      ip, send, path: "", notifiedDay: -1,
      relay: { tokens: RELAY_BUCKET.cap, last: t }, sig: { tokens: SIG_BUCKET.cap, last: t },
    });
    this.host?.({ t: "phone-open", id, ip });
    return true;
  }

  /** Tell a phone it is over today's allowance, once per UTC day; later frames are dropped silently. @param {{ send: (f: object) => void, notifiedDay: number }} p */
  _overBudget(p) {
    if (p.notifiedDay === this.day) return;
    p.notifiedDay = this.day;
    p.send({ t: "error", reason: BUDGET_REASON });
  }

  /** @param {string} id */
  phoneClose(id) {
    if (!this.phones.delete(id)) return;
    this._recount();
    this.host?.({ t: "phone-close", id });
  }

  /** Count one relayed message against today's cap. @returns {boolean} allowed */
  _spend() {
    const d = utcDay(this._now());
    if (d !== this.day) { this.day = d; this.used = 0; }
    if (this.used >= this.budget) return false;
    this.used++;
    this.relayMsgs++;
    return true;
  }

  /**
   * @param {any} frame
   * @returns {{ close?: string } | undefined} an instruction for the adapter
   */
  fromHost(frame) {
    if (!frame || typeof frame !== "object" || tooBig(frame)) return;
    const p = typeof frame.to === "string" ? this.phones.get(frame.to) : undefined;
    switch (frame.t) {
      case "sig": if (p) p.send({ t: "sig", data: frame.data }); return;
      case "relay":
        if (!p) return;
        if (!this._spend()) return void this._overBudget(p);
        p.send({ t: "relay", frame: frame.frame });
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
      default: return;
    }
  }

  _recount() {
    this.direct = 0; this.relayed = 0;
    for (const p of this.phones.values()) { if (p.path === "direct") this.direct++; else if (p.path === "relayed") this.relayed++; }
  }

  /** @param {string} id @param {any} frame */
  fromPhone(id, frame) {
    const p = this.phones.get(id);
    if (!p || !frame || typeof frame !== "object" || tooBig(frame)) return;
    if (frame.t !== "sig" && frame.t !== "relay") return;
    // Over-rate frames are dropped before they cost budget, a host message or a reply (docs/28 §Safety).
    if (!take(frame.t === "sig" ? p.sig : p.relay, frame.t === "sig" ? SIG_BUCKET : RELAY_BUCKET, this._now())) return;
    if (!this.host) return void p.send({ t: "error", reason: "host offline" });
    if (frame.t === "sig") return void this.host({ t: "sig", from: id, data: frame.data });
    if (!this._spend()) return void this._overBudget(p);
    this.host({ t: "relay", from: id, frame: frame.frame });
  }

  /** True once no host has been connected for EXPIRE_MS. */
  expired() { return this.host === null && this._now() - this.hostLeftAt >= EXPIRE_MS; }

  /** Anonymous counters only: no ids, names or IPs. */
  stats() {
    return { phones: this.phones.size, direct: this.direct, relayed: this.relayed, relayMsgs: this.relayMsgs };
  }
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
 * fall back to createdAt; a record with neither starts the clock now.
 * @param {{ secret: string, createdAt?: number, hostLeftAt?: number }} saved @param {() => number} [clock]
 */
export function restoreCore(saved, clock = Date.now) {
  const left = saved.hostLeftAt ?? saved.createdAt ?? clock();
  return new RoomCore({ code: "", secret: saved.secret, now: clock, hostLeftAt: left, createdAt: saved.createdAt ?? left });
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
