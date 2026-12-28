// @ts-check
// Tiny per-socket rate limiting (FR-7.3). This is a living room, not the public internet —
// the goal is only that one phone can't wedge a room by spamming join/input/action. A token
// bucket per channel: `capacity` burst, refilling `refillPerSec` over time. take() is O(1).

export class Bucket {
  /** @param {number} capacity @param {number} refillPerSec @param {() => number} [now] */
  constructor(capacity, refillPerSec, now = Date.now) {
    this.capacity = capacity;
    this.refillPerSec = refillPerSec;
    this._now = now;
    this.tokens = capacity;
    this.last = now();
  }

  /** Is a token available right now (without spending it)? */
  ready() {
    const t = this._now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.refillPerSec);
    this.last = t;
    return this.tokens >= 1;
  }

  /** Try to spend one token. @returns {boolean} true if allowed, false if throttled. */
  take() {
    const t = this._now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.refillPerSec);
    this.last = t;
    if (this.tokens >= 1) { this.tokens -= 1; return true; }
    return false;
  }
}

// Default thresholds. Input runs ~30Hz from a controller, so its bucket is generous; join and
// action are rarer, so they're tighter. Tune here, not at each call site.
export const LIMITS = {
  join: { capacity: 5, refillPerSec: 0.5 },   // ~5 quick tries, then 1 per 2s
  input: { capacity: 90, refillPerSec: 60 },  // comfortably above 30Hz + burst
  bot: { capacity: 8, refillPerSec: 2 },      // host adding lobby bots: a room-full burst, then calm
  admin: { capacity: 10, refillPerSec: 2 },   // the admin phone's start/end/kick (docs/20 §2)
  action: { capacity: 30, refillPerSec: 15 }, // button mashing is fine; scripted floods are not
  lobby: { capacity: 10, refillPerSec: 3 },   // picking a character and reacting (docs/40)
  pick: { capacity: 10, refillPerSec: 0.5 },  // on top of lobby: every new character goes to the whole room
};

/**
 * A fresh set of buckets for one socket. `allow(channel)` returns false when that channel is
 * over its limit (caller should then drop the message).
 * @param {() => number} [now]
 */
export function makeLimiter(now = Date.now) {
  const buckets = {
    join: new Bucket(LIMITS.join.capacity, LIMITS.join.refillPerSec, now),
    input: new Bucket(LIMITS.input.capacity, LIMITS.input.refillPerSec, now),
    action: new Bucket(LIMITS.action.capacity, LIMITS.action.refillPerSec, now),
    bot: new Bucket(LIMITS.bot.capacity, LIMITS.bot.refillPerSec, now),
    admin: new Bucket(LIMITS.admin.capacity, LIMITS.admin.refillPerSec, now),
    lobby: new Bucket(LIMITS.lobby.capacity, LIMITS.lobby.refillPerSec, now),
    pick: new Bucket(LIMITS.pick.capacity, LIMITS.pick.refillPerSec, now),
  };
  return {
    /** @param {"join" | "input" | "action" | "bot" | "admin" | "lobby" | "pick"} channel */
    allow(channel) { return buckets[channel].take(); },
  };
}
