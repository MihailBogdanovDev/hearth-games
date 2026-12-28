// @ts-nocheck (test fake: loosely typed, as it was inside registry-link.test.js)
// The room service as linkRoom sees it: the REAL relay logic (RoomCore) wired to fake sockets + a fake fetch.

import { RoomCore } from "../../relay/src/core.js";

/** One fake relay: registers rooms into a RoomCore, hands out fake host/phone sockets. A second host socket on the
 * same room takes it over, as the real Worker does (close 4000). `relay.replaceNext` closes the next one that way. */
export function fakeRelay({ code = "ABCDEF", secret = "s".repeat(64) } = {}) {
  /** @type {Map<string, RoomCore>} */ const rooms = new Map();
  /** @type {Map<RoomCore, any>} the host socket each room has now */ const hosts = new Map();
  const relay = {
    rooms, phones: /** @type {Map<string, any>} */ (new Map()), replaceNext: false, registered: 0, hostSockets: /** @type {any[]} */ ([]), failDials: 0, urls: /** @type {string[]} */ ([]), fetched: /** @type {string[]} */ ([]), protocols: /** @type {string[][]} */ ([]),
    fetchFn: async (/** @type {string} */ url, init = {}) => {
      relay.fetched.push(url);
      const path = new URL(url).pathname;
      if (init.method === "POST" && path === "/api/rooms") {
        const c = relay.registered++ === 0 ? code : "Q" + code.slice(1);
        rooms.set(c, new RoomCore({ code: c, secret }));
        return new Response(JSON.stringify({ code: c, hostSecret: secret }), { status: 200 });
      }
      const m = path.match(/^\/api\/rooms\/(\w+)$/);
      if (m) return rooms.has(m[1]) ? new Response("{}", { status: 200 }) : new Response("{}", { status: 404 });
      return new Response("{}", { status: 404 });
    },
    WebSocketImpl: class {
      constructor(/** @type {string} */ url, /** @type {string[]} */ protocols = []) {
        relay.urls.push(url);
        relay.protocols.push(protocols);
        const u = new URL(url);
        this.readyState = 0; this.l = {}; this.sent = [];
        const [, , c] = u.pathname.split("/");
        const core = rooms.get(c);
        this.core = core;
        relay.hostSockets.push(this);
        queueMicrotask(() => {
          if (relay.failDials > 0 || !core || !core.checkSecret(protocols[0] === "hearth-host" ? protocols[1] || "" : "")) {
            if (relay.failDials > 0) relay.failDials--;
            this.readyState = 3; return this.emit("close", { code: 1006 });
          }
          if (relay.replaceNext) { relay.replaceNext = false; this.readyState = 3; return this.emit("close", { code: 4000 }); }
          const old = hosts.get(core);
          if (old?.readyState === 1) {
            old.readyState = 3;
            old.emit("message", { data: JSON.stringify({ t: "error", reason: "replaced" }) });
            old.emit("close", { code: 4000 });
          }
          hosts.set(core, this);
          this.readyState = 1;
          core.hostOpen((f) => this.emit("message", { data: JSON.stringify(f) }));
          this.emit("open", {});
        });
      }
      addEventListener(/** @type {string} */ ev, /** @type {Function} */ fn) { (this.l[ev] ||= []).push(fn); }
      emit(/** @type {string} */ ev, /** @type {any} */ e) { for (const fn of this.l[ev] || []) fn(e); }
      send(/** @type {string} */ s) {
        const act = this.core.fromHost(JSON.parse(s));
        if (act?.close) { const p = relay.phones.get(act.close); if (p) p.kicked = true; this.core.phoneClose(act.close); }
      }
      close() { this.dropped(1000); }
      /** the relay side goes away */
      dropped(code = 1006) { if (this.readyState === 3) return; this.readyState = 3; this.core.hostClose(); this.emit("close", { code }); }
    },
  };
  return relay;
}

/** A phone as the relay sees it. */
export function phone(relay, code, id, ip = "9.9.9.9") {
  const core = relay.rooms.get(code);
  const p = { id, got: /** @type {any[]} */ ([]), kicked: false, errors: /** @type {any[]} */ ([]),
    frames: (/** @type {string} */ ev) => p.got.filter((f) => f.ev === ev),
    say: (/** @type {string} */ ev, /** @type {any} */ data, /** @type {number} */ ack) => core.fromPhone(id, { t: "relay", frame: { ev, data, ack } }),
    close: () => core.phoneClose(id) };
  relay.phones.set(id, p);
  core.phoneOpen(id, ip, (f) => { if (f.t === "relay") p.got.push(f.frame); else p.errors.push(f); });
  return p;
}
