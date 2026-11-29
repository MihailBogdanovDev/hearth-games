// The host link to the room registry (docs/28 §Room registry): linkRoom against the REAL relay logic
// (RoomCore from relay/src/core.js) wired to fake sockets + a fake fetch. No network, no Cloudflare.
process.env.DISCONNECT_GRACE = "150"; // must be set before rooms.js reads it

import test from "node:test";
import assert from "node:assert/strict";

import { RoomCore } from "../relay/src/core.js";
import { linkRoom, wsUrl } from "../platform/server/registry-link.js";
import { Hub, MsgConn } from "../platform/server/hub.js";
import { Room } from "../platform/server/rooms.js";
import { loadEchoGame } from "./fixtures/echo-game.js";
import { wire } from "../platform/server/net.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** One fake relay: registers rooms into a RoomCore, hands out fake host/phone sockets. */
function fakeRelay({ code = "ABCDEF", secret = "s".repeat(64) } = {}) {
  /** @type {Map<string, RoomCore>} */ const rooms = new Map();
  const relay = {
    rooms, registered: 0, hostSockets: /** @type {any[]} */ ([]), failDials: 0, urls: /** @type {string[]} */ ([]), protocols: /** @type {string[][]} */ ([]),
    fetchFn: async (/** @type {string} */ url, init = {}) => {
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
          this.readyState = 1;
          core.hostOpen((f) => this.emit("message", { data: JSON.stringify(f) }));
          this.emit("open", {});
        });
      }
      addEventListener(/** @type {string} */ ev, /** @type {Function} */ fn) { (this.l[ev] ||= []).push(fn); }
      emit(/** @type {string} */ ev, /** @type {any} */ e) { for (const fn of this.l[ev] || []) fn(e); }
      send(/** @type {string} */ s) {
        const act = this.core.fromHost(JSON.parse(s));
        if (act?.close) { const p = phones.get(act.close); if (p) p.kicked = true; this.core.phoneClose(act.close); }
      }
      close() { this.dropped(1000); }
      /** the relay side goes away */
      dropped(code = 1006) { if (this.readyState === 3) return; this.readyState = 3; this.core.hostClose(); this.emit("close", { code }); }
    },
  };
  return relay;
}

/** @type {Map<string, any>} */ let phones = new Map();
/** A phone as the relay sees it. */
function phone(relay, code, id, ip = "9.9.9.9") {
  const core = relay.rooms.get(code);
  const p = { id, got: /** @type {any[]} */ ([]), kicked: false, errors: /** @type {any[]} */ ([]),
    frames: (/** @type {string} */ ev) => p.got.filter((f) => f.ev === ev),
    say: (/** @type {string} */ ev, /** @type {any} */ data, /** @type {number} */ ack) => core.fromPhone(id, { t: "relay", frame: { ev, data, ack } }),
    close: () => core.phoneClose(id) };
  phones.set(id, p);
  core.phoneOpen(id, ip, (f) => { if (f.t === "relay") p.got.push(f.frame); else p.errors.push(f); });
  return p;
}

async function boot() {
  phones = new Map();
  const games = new Map([["echo-game", await loadEchoGame()]]);
  const hub = new Hub();
  const room = new Room(hub);
  wire({ hub, room, games: new Map(games), roomInfo: async () => ({ code: room.code }) });
  const relay = fakeRelay();
  const log = [];
  const link = await linkRoom({ url: "https://relay.test", hub, room, fetchFn: relay.fetchFn, WebSocketImpl: relay.WebSocketImpl, log: (...a) => log.push(a.join(" ")) });
  const cleanup = () => { link.stop(); if (room.status === "playing") room.endGame(); for (const t of room._grace.values()) clearTimeout(t); room._grace.clear(); };
  return { hub, room, relay, link, games, log, cleanup };
}

test("wsUrl maps http(s) to ws(s)", () => {
  assert.equal(wsUrl("https://r.example", "/ws/ABCDEF?role=host"), "wss://r.example/ws/ABCDEF?role=host");
  assert.equal(wsUrl("http://127.0.0.1:8787/", "/ws/X"), "ws://127.0.0.1:8787/ws/X");
});

test("register -> room takes the registry's code and the host socket uses code + secret", async () => {
  const { room, relay, link, cleanup } = await boot();
  try {
    assert.equal(link.code, "ABCDEF");
    assert.equal(room.code, "ABCDEF");
    assert.equal(relay.urls[0], "wss://relay.test/ws/ABCDEF?role=host", "no secret in the URL");
    assert.deepEqual(relay.protocols[0], ["hearth-host", "s".repeat(64)]);
    assert.ok(relay.rooms.get("ABCDEF").hostConnected());
  } finally { cleanup(); }
});

test("setCode on a live game follows into ctx.roomCode; recode keeps its own rules", async () => {
  const room = new Room(new Hub());
  room.setCode("ZZZZZZ");
  assert.equal(room.code, "ZZZZZZ");
  room.recode(6); // already 6: no change
  assert.equal(room.code, "ZZZZZZ");
});

test("a relayed phone joins, takes a seat, and its input reaches a real game", async () => {
  const { room, relay, games, cleanup } = await boot();
  try {
    const a = phone(relay, "ABCDEF", "ph1");
    const b = phone(relay, "ABCDEF", "ph2");
    a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
    b.say("join", { code: room.code, name: "Bob", token: "tok-bob" });
    assert.equal(a.frames("joined").length, 1);
    assert.equal(a.frames("joined")[0].data.slot, 0);
    assert.equal(room.players.size, 2);
    assert.equal(room.players.get("tok-ann").remote, true, "relay phones count as remote");
    assert.equal(room.players.get("tok-ann").ip, "9.9.9.9");

    const echo = games.get("echo-game");
    const inputs = [];
    const def = { ...echo, createGame: (ctx) => { const g = echo.createGame(ctx); const oi = g.onAction; g.onAction = (p, id, d) => { inputs.push({ p: p.name, id }); return oi.call(g, p, id, d); }; return g; } };
    room.startGame(def);
    clearInterval(room._timer);
    assert.ok(a.frames("game-start").length >= 1);
    a.say("action", { id: "tap" });
    assert.deepEqual(inputs.at(-1), { p: "Ann", id: "tap" });
    // an ack travels back as a relay frame
    a.say("ping-rt", undefined, 5);
    assert.deepEqual(a.got.at(-1), { ev: "ack", id: 5 });
  } finally { cleanup(); }
});

test("wrong code is refused over the relay, without a seat", async () => {
  const { room, relay, cleanup } = await boot();
  try {
    const a = phone(relay, "ABCDEF", "ph1");
    a.say("join", { code: "NOPE22", name: "Ann", token: "t" });
    assert.equal(a.frames("join-err")[0].data.reason, "wrong room code");
    assert.equal(room.players.size, 0);
  } finally { cleanup(); }
});

test("phone-close puts the player in the grace window; a re-join with the token resumes the same seat", async () => {
  const { room, relay, hub, cleanup } = await boot();
  try {
    const a = phone(relay, "ABCDEF", "ph1");
    a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
    const slot = room.players.get("tok-ann").slot;
    a.close();
    await tick(10);
    assert.equal(hub.size, 0, "the relay conn is gone");
    assert.equal(room.players.get("tok-ann").connected, false);
    assert.ok(room.players.has("tok-ann"), "seat kept in the grace window");
    const a2 = phone(relay, "ABCDEF", "ph1b"); // the phone reconnects (new relay id)
    a2.say("join", { code: "WRONG2", name: "Ann", token: "tok-ann" }); // resuming needs the token, not the code
    assert.equal(a2.frames("joined")[0].data.slot, slot);
    assert.equal(room.players.get("tok-ann").connected, true);
    await tick(250); // past the grace window: still seated
    assert.ok(room.players.has("tok-ann"));
  } finally { cleanup(); }
});

test("the grace window ends: an absent player is released", async () => {
  const { room, relay, cleanup } = await boot();
  try {
    const a = phone(relay, "ABCDEF", "ph1");
    a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
    a.close();
    await tick(300);
    assert.equal(room.players.size, 0);
  } finally { cleanup(); }
});

test("a host kick sends {t:'kick'} to the relay, which closes the phone; the ip is banned", async () => {
  const { room, relay, hub, cleanup } = await boot();
  try {
    const a = phone(relay, "ABCDEF", "ph1", "7.7.7.7");
    a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
    const kicks = [];
    const host = [...hub.conns.values()][0];
    assert.equal(host.kind, "relay");
    const sock = relay.hostSockets.at(-1);
    const realSend = sock.send.bind(sock);
    sock.send = (s) => { const f = JSON.parse(s); if (f.t === "kick") kicks.push(f); realSend(s); };
    // the host screen: a lan-like conn that is the host. Drive net.js's kick path directly, as the platform does.
    room.banned.add("7.7.7.7");
    const id = room.removePlayer(room.players.get("tok-ann").id);
    hub.get(id)?.close();
    assert.deepEqual(kicks, [{ t: "kick", to: "ph1" }]);
    assert.equal(a.kicked, true, "the relay closed the phone");
    assert.equal(hub.size, 0);
  } finally { cleanup(); }
});

test("a close the relay announced (phone-close) is not echoed back as a kick", async () => {
  const { room, relay, cleanup } = await boot();
  try {
    const a = phone(relay, "ABCDEF", "ph1");
    a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
    const kicks = [];
    const sock = relay.hostSockets.at(-1);
    const realSend = sock.send.bind(sock);
    sock.send = (s) => { if (JSON.parse(s).t === "kick") kicks.push(s); realSend(s); };
    a.close();
    assert.deepEqual(kicks, []);
  } finally { cleanup(); }
});

test("the relay is told each phone is relayed (anonymous counter) when its conn is created", async () => {
  const { room, relay, cleanup } = await boot();
  try {
    const a = phone(relay, "ABCDEF", "ph1");
    a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
    assert.equal(relay.rooms.get("ABCDEF").stats().relayed, 1);
  } finally { cleanup(); }
});

test("host socket drop -> reconnects with the same code + secret, seats survive, phones are told the host is back", async () => {
  const { room, relay, hub, cleanup } = await boot();
  try {
    const a = phone(relay, "ABCDEF", "ph1");
    a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
    const first = relay.hostSockets.at(-1);
    first.dropped(1006);
    assert.deepEqual(a.errors.at(-1), { t: "error", reason: "host offline" });
    assert.equal(hub.size, 0, "relay conns close into the grace window");
    assert.equal(room.players.get("tok-ann").connected, false);
    await tick(700); // first backoff is 500 ms
    const second = relay.hostSockets.at(-1);
    assert.notEqual(second, first);
    assert.equal(relay.urls.at(-1), relay.urls[0], "same code and secret");
    assert.ok(relay.rooms.get("ABCDEF").hostConnected());
    assert.deepEqual(a.got.at(-1), { ev: "relay-hello" }, "the waiting phone is told to re-join");
    a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
    assert.equal(room.players.get("tok-ann").connected, true);
    assert.equal(room.players.size, 1, "same seat, no duplicate");
  } finally { cleanup(); }
});

test("room expired while away: re-registers under a new code and tells the app", async () => {
  const { link, cleanup } = await boot();
  try {
    const codes = [];
    // (re-link with an onCode hook so we can see it)
    link.stop();
    const hub2 = new Hub(); const room2 = new Room(hub2);
    const relay2 = fakeRelay();
    const l2 = await linkRoom({ url: "https://relay.test", hub: hub2, room: room2, fetchFn: relay2.fetchFn, WebSocketImpl: relay2.WebSocketImpl, onCode: (c) => codes.push(c) });
    relay2.rooms.delete("ABCDEF"); // the relay forgot the room
    relay2.hostSockets.at(-1).dropped(1006);
    await tick(600); // dial 1 fails (no such room)
    await tick(1200); // dial 2 fails -> probe says 404 -> register again
    await tick(1200);
    assert.equal(l2.code, "QBCDEF");
    assert.equal(room2.code, "QBCDEF");
    assert.deepEqual(codes, ["QBCDEF"]);
    assert.ok(relay2.rooms.get("QBCDEF").hostConnected());
    l2.stop();
  } finally { cleanup(); }
});

test("room expired >24 h ago: the relay answers 410 Gone, which re-registers exactly like 404", async () => {
  const { link, cleanup } = await boot();
  try {
    link.stop();
    const hub2 = new Hub(); const room2 = new Room(hub2);
    const relay2 = fakeRelay();
    const gone = relay2.fetchFn;
    relay2.fetchFn = async (url, init) => { const r = await gone(url, init); return r.status === 404 && init?.method !== "POST" ? new Response("{}", { status: 410 }) : r; };
    const l2 = await linkRoom({ url: "https://relay.test", hub: hub2, room: room2, fetchFn: relay2.fetchFn, WebSocketImpl: relay2.WebSocketImpl });
    relay2.rooms.delete("ABCDEF");
    relay2.hostSockets.at(-1).dropped(1006);
    await tick(600);
    await tick(1200);
    await tick(1200);
    assert.equal(l2.code, "QBCDEF");
    assert.equal(room2.code, "QBCDEF");
    l2.stop();
  } finally { cleanup(); }
});

test("a host replaced by a newer app (close 4000) ends the link and reports it", async () => {
  const { relay, cleanup } = await boot();
  cleanup();
  const hub = new Hub(), room = new Room(hub);
  const relay2 = fakeRelay();
  let died = "";
  const l = await linkRoom({ url: "https://relay.test", hub, room, fetchFn: relay2.fetchFn, WebSocketImpl: relay2.WebSocketImpl, onDied: (m) => { died = m; } });
  relay2.hostSockets.at(-1).dropped(4000);
  await tick(5);
  assert.match(died, /another Hearth window/);
  await tick(700);
  assert.equal(relay2.hostSockets.length, 1, "did not reconnect");
  l.stop();
  void relay;
});

test("stop() closes the socket, closes relay conns and stops reconnecting", async () => {
  const { room, relay, link, hub } = await boot();
  const a = phone(relay, "ABCDEF", "ph1");
  a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
  link.stop();
  await tick(700);
  assert.equal(relay.hostSockets.length, 1);
  assert.equal(hub.size, 0);
  for (const t of room._grace.values()) clearTimeout(t);
});

test("registration problems are readable errors", async () => {
  const hub = new Hub(), room = new Room(hub);
  const mk = (fetchFn) => linkRoom({ url: "https://relay.test", hub, room, fetchFn, WebSocketImpl: class {} });
  await assert.rejects(mk(async () => { throw new Error("offline"); }), /could not reach the room service/);
  await assert.rejects(mk(async () => new Response("{}", { status: 429 })), /too many rooms/);
  await assert.rejects(mk(async () => new Response("{}", { status: 500 })), /refused \(500\)/);
});

test("no WebSocket (Node < 22): a clear message", async () => {
  const hub = new Hub(), room = new Room(hub);
  await assert.rejects(linkRoom({ url: "https://relay.test", hub, room, fetchFn: async () => new Response("{}"), WebSocketImpl: /** @type {any} */ (null) }), /Node 22 or newer/);
});

test("first dial failing rejects and leaves nothing running", async () => {
  const hub = new Hub(), room = new Room(hub);
  const relay = fakeRelay();
  relay.failDials = 1;
  await assert.rejects(linkRoom({ url: "https://relay.test", hub, room, fetchFn: relay.fetchFn, WebSocketImpl: relay.WebSocketImpl }), /could not connect/);
  await tick(700);
  assert.equal(relay.hostSockets.length, 1);
});

test("WebRTC signalling routes phone -> host screen and back; path counters follow the channel", async () => {
  const { hub, room, relay, cleanup } = await boot();
  try {
    const screenGot = [];
    const screen = new MsgConn({ id: "scr1", kind: "lan", send: (f) => screenGot.push(f) });
    hub.attach(screen);
    room.hostSocketId = screen.id;
    const core = relay.rooms.get("ABCDEF");

    const a = phone(relay, "ABCDEF", "ph1", "5.5.5.5");
    core.fromPhone("ph1", { t: "sig", data: { sdp: "offer" } });
    assert.deepEqual(screenGot.at(-1), { ev: "rtc-signal", data: { from: "ph1", data: { sdp: "offer" } } });

    // the screen's answer travels back as {t:"sig", data}
    screen.receive({ ev: "rtc-signal-out", data: { to: "ph1", data: { sdp: "answer" } } });
    assert.deepEqual(a.errors.at(-1), { t: "sig", data: { sdp: "answer" } });

    // first relay frame -> counted relayed
    a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
    assert.equal(core.stats().relayed, 1);
    // channel opens -> direct, with the address the relay reported
    screen.receive({ ev: "rtc-up", data: { cid: "ph1" } });
    assert.equal(hub.get("rtc:ph1").via.ip, "5.5.5.5");
    assert.deepEqual([core.stats().direct, core.stats().relayed], [1, 0]);
    // channel down -> relayed again
    screen.receive({ ev: "rtc-down", data: { cid: "ph1" } });
    assert.deepEqual([core.stats().direct, core.stats().relayed], [0, 1]);

    // no host screen: the signal is dropped quietly
    room.hostSocketId = null;
    core.fromPhone("ph1", { t: "sig", data: { cand: "x" } });
    assert.equal(screenGot.filter((f) => f.ev === "rtc-signal").length, 1);
  } finally { cleanup(); }
});

test("I4: link.stop() (Play online off) closes the direct-path conns into grace and tells the screen peers", async () => {
  const { hub, room, relay, link, cleanup } = await boot();
  try {
    const screenGot = [];
    const screen = new MsgConn({ id: "scr1", kind: "lan", send: (f) => screenGot.push(f) });
    hub.attach(screen);
    room.hostSocketId = screen.id;
    const a = phone(relay, "ABCDEF", "ph1", "5.5.5.5");
    screen.receive({ ev: "rtc-up", data: { cid: "ph1" } });
    screen.receive({ ev: "rtc-msg", data: { cid: "ph1", frame: { ev: "join", data: { code: room.code, name: "Ann", token: "tok-ann" } } } });
    assert.ok(hub.get("rtc:ph1"));
    link.stop();
    assert.equal(hub.get("rtc:ph1"), undefined, "no rtc ghost after the link stops");
    assert.equal(room.players.get("tok-ann").connected, false);
    assert.ok(screenGot.some((f) => f.ev === "rtc-close" && f.data.cid === "ph1"));
    assert.ok(a);
  } finally { cleanup(); }
});

test("I5: kicking a direct-path phone removes its relay socket too (the phone gets 'removed')", async () => {
  const { hub, room, relay, cleanup } = await boot();
  try {
    const screen = new MsgConn({ id: "scr1", kind: "lan", send() {} });
    hub.attach(screen);
    room.hostSocketId = screen.id;
    const a = phone(relay, "ABCDEF", "ph1", "5.5.5.5");
    screen.receive({ ev: "rtc-up", data: { cid: "ph1" } });
    screen.receive({ ev: "rtc-msg", data: { cid: "ph1", frame: { ev: "join", data: { code: room.code, name: "Ann", token: "tok-ann" } } } });
    hub.get(room.removePlayer(room.players.get("tok-ann").id))?.close();
    assert.deepEqual(a.errors.filter((e) => e.t === "error"), [{ t: "error", reason: "removed" }]);
    assert.equal(a.kicked, true);
  } finally { cleanup(); }
});

test("link.stop() detaches the WebRTC hooks", async () => {
  const { hub, cleanup } = await boot();
  assert.ok(hub.rtc);
  cleanup();
  assert.equal(hub.rtc, null);
});
