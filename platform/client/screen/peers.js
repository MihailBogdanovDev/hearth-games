// @ts-check
// Peer bookkeeping for the host screen's WebRTC direct path (docs/28 R7): which phone ids have a peer, the cap, and
// "forget a peer only if it is still the one you meant". Pure, so node tests cover it without RTCPeerConnection.

export const MAX_PEERS = 16;
const ID_RE = /^[A-Za-z0-9-]{1,64}$/;

/** A phone id the relay handed us; same rule the server's bridge applies. @param {unknown} v @returns {v is string} */
export const validId = (v) => typeof v === "string" && ID_RE.test(v);

export const MAX_BUFFERED = 256 * 1024;

/** Backpressure for a slow channel: only a state frame (the next one supersedes it) is ever dropped.
 * @param {Record<string, string>} MSG @param {{ ev?: unknown } | null | undefined} frame @param {unknown} buffered the channel's bufferedAmount @returns {boolean} */
export const shouldSkip = (MSG, frame, buffered) => !!frame && frame.ev === MSG.STATE && typeof buffered === "number" && buffered > MAX_BUFFERED;

/** @template {{ close: () => void }} P */
export class Peers {
  /** @param {number} [max] */
  constructor(max = MAX_PEERS) {
    this.max = max;
    /** @type {Map<string, P>} */ this.map = new Map();
  }
  get size() { return this.map.size; }
  /** @param {string} id */ get(id) { return this.map.get(id); }
  /** @param {string} id */ has(id) { return this.map.has(id); }
  /** Add (or replace: a phone retrying makes a fresh peer). False when full and the id is new.
   * @param {string} id @param {P} peer */
  add(id, peer) {
    const old = this.map.get(id);
    if (!old && this.map.size >= this.max) return false;
    this.map.set(id, peer);
    if (old && old !== peer) old.close();
    return true;
  }
  /** Forget a peer, but only that very one: a late event from a replaced peer must not remove its successor.
   * @param {string} id @param {P} [peer] */
  remove(id, peer) {
    if (peer && this.map.get(id) !== peer) return false;
    return this.map.delete(id);
  }
  /** Close and forget every peer. `onEach(id, peer)` runs first, so the caller can say goodbye (RTC_DOWN) for channels that were up.
   * @param {(id: string, peer: P) => void} [onEach] */
  clear(onEach) { const all = [...this.map]; this.map.clear(); for (const [id, p] of all) { onEach?.(id, p); p.close(); } }
}
