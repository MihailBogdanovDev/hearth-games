// @ts-check
// The transport seam (docs/28 §Components "Transport seam"): net.js and rooms.js talk to a Hub of Conns, never to
// Socket.IO. A phone may arrive over Socket.IO (lan), a WebRTC data channel (rtc) or a relay (relay); all behave alike.
import { proxiedFrom } from "./hostlock.js";

/**
 * @typedef {object} Conn one connected client, whatever carried it
 * @property {string} id
 * @property {"lan" | "rtc" | "relay"} kind
 * @property {{ remote: boolean, ip: string | null }} via came through a tunnel/relay (and from which address)?
 * @property {{ address: string, headers: Record<string, unknown> }} handshake what hostlock.js judges the host by
 * @property {Set<string>} rooms
 * @property {(ev: string, fn: (data: any, ack?: Function) => void) => void} on
 * @property {(ev: string, data?: unknown) => void} emit
 * @property {(room: string) => void} join
 * @property {() => void} close
 * @property {(fn: () => void) => void} onClose
 */

export class Hub {
  constructor() {
    /** @type {Map<string, Conn>} */ this.conns = new Map();
    /** @type {Array<(conn: Conn) => void>} */ this.handlers = [];
    /** The room registry link's hooks for the WebRTC bridge (rtcbridge.js); null when not online through a registry.
     * @type {{ ipFor: (id: string) => string | null, signalOut: (to: string, data: unknown) => void, path: (id: string, kind: "direct" | "relayed") => void, kick: (id: string) => void } | null} */
    this.rtc = null;
    /** Per host-screen conn id: how to close the rtc conns it bridged (set by rtcbridge.js). @type {Map<string, () => void>} */
    this.rtcDrops = new Map();
  }

  get size() { return this.conns.size; }

  /** Close the rtc conns bridged by one host-screen conn (it stopped being host), or by all of them (the registry link stopped).
   * They go into the grace window and their screen peers are told; the phones fall back to the relay and re-JOIN. @param {string} [screenId] */
  dropRtc(screenId) {
    if (screenId) { this.rtcDrops.get(screenId)?.(); return; }
    for (const drop of [...this.rtcDrops.values()]) drop();
  }

  /** @param {(conn: Conn) => void} fn */
  onConnection(fn) { this.handlers.push(fn); }

  /** @param {Conn} conn */
  attach(conn) {
    this.conns.set(conn.id, conn);
    conn.onClose(() => { if (this.conns.get(conn.id) === conn) this.conns.delete(conn.id); conn.rooms.clear(); });
    for (const fn of this.handlers) fn(conn);
  }

  /** @param {string} id @returns {Conn | undefined} */
  get(id) { return this.conns.get(id); }

  /** A conn id reaches that conn only; anything else is a room name. @param {string} target */
  to(target) {
    return {
      emit: (/** @type {string} */ ev, /** @type {unknown} */ data) => {
        const one = this.conns.get(target);
        if (one) return one.emit(ev, data);
        for (const c of this.conns.values()) if (c.rooms.has(target)) c.emit(ev, data);
      },
    };
  }
}

/** Socket.IO adapter: kind "lan" (the host screen and same-network or tunnelled browsers). @param {import('socket.io').Socket} socket @returns {Conn} */
export function socketConn(socket) {
  /** @type {Set<string>} */ const rooms = new Set();
  return {
    id: socket.id,
    kind: "lan",
    via: proxiedFrom(socket.handshake.headers),
    handshake: socket.handshake,
    rooms,
    on: (ev, fn) => { socket.on(ev, fn); },
    emit: (ev, data) => { socket.emit(ev, data); },
    join: (room) => { rooms.add(room); socket.join(room); },
    close: () => { socket.disconnect(true); },
    onClose: (fn) => { socket.on("disconnect", fn); },
  };
}

/** A Conn over any frame transport (data channel, relay): `send(frame)` ships a JSON-able frame, `receive(frame)` feeds one in. */
export class MsgConn {
  /** @param {{ id: string, kind: "rtc" | "relay" | "lan", via?: { remote: boolean, ip: string | null }, send: (frame: unknown) => void }} o */
  constructor({ id, kind, via = { remote: false, ip: null }, send }) {
    this.id = id;
    this.kind = kind;
    this.via = via;
    this.handshake = { address: "", headers: {} }; // never a loopback address: only socket.io conns can host
    /** @type {Set<string>} */ this.rooms = new Set();
    /** @type {Map<string, Array<(data: any, ack?: Function) => void>>} */ this._on = new Map();
    /** @type {Array<() => void>} */ this._closers = [];
    this._closed = false;
    this._send = send;
  }

  /** @param {string} ev @param {(data: any, ack?: Function) => void} fn */
  on(ev, fn) {
    const l = this._on.get(ev);
    if (l) l.push(fn); else this._on.set(ev, [fn]);
  }

  /** @param {string} ev @param {unknown} [data] */
  emit(ev, data) { if (!this._closed) this._send({ ev, data }); }

  /** @param {string} room */
  join(room) { this.rooms.add(room); }

  /** Feed one inbound frame; anything not `{ ev: string, data?, ack?: number }` is ignored. @param {unknown} frame */
  receive(frame) {
    if (this._closed || !frame || typeof frame !== "object") return;
    const { ev, data, ack } = /** @type {{ ev?: unknown, data?: unknown, ack?: unknown }} */ (frame);
    if (typeof ev !== "string") return;
    const cb = typeof ack === "number" && Number.isFinite(ack) ? () => this._send({ ev: "ack", id: ack }) : undefined;
    for (const fn of this._on.get(ev) || []) fn(data, cb);
  }

  close() {
    if (this._closed) return;
    this._closed = true;
    for (const fn of this._closers) fn();
  }

  /** @param {() => void} fn */
  onClose(fn) { this._closers.push(fn); }
}

/** @param {import('socket.io').Server} io */
export function hubFromIo(io) {
  const hub = new Hub();
  io.on("connection", (s) => hub.attach(socketConn(s)));
  return hub;
}
