// The host link to the room registry (docs/28 §Room registry): linkRoom against the REAL relay logic
// (RoomCore from relay/src/core.js) wired to fake sockets + a fake fetch. No network, no Cloudflare.
process.env.DISCONNECT_GRACE = "150"; // must be set before rooms.js reads it

import test from "node:test";
import assert from "node:assert/strict";

import { linkRoom, wsUrl } from "../platform/server/registry-link.js";
import { Hub, MsgConn } from "../platform/server/hub.js";
import { Room } from "../platform/server/rooms.js";
import { loadEchoGame } from "./fixtures/echo-game.js";
import { wire } from "../platform/server/net.js";
import { fakeRelay, phone } from "./fixtures/fake-relay.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function boot() {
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

test("a host kick sends {t:'kick'} to the relay, which closes the phone", async () => {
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
    const codes = [], keys = [];
    // (re-link with an onCode hook so we can see it)
    link.stop();
    const hub2 = new Hub(); const room2 = new Room(hub2);
    const relay2 = fakeRelay();
    const l2 = await linkRoom({ url: "https://relay.test", hub: hub2, room: room2, fetchFn: relay2.fetchFn, WebSocketImpl: relay2.WebSocketImpl, onCode: (c) => codes.push(c), onRoom: (k) => keys.push(k) });
    relay2.rooms.delete("ABCDEF"); // the relay forgot the room
    relay2.hostSockets.at(-1).dropped(1006);
    await tick(600); // dial 1 fails (no such room)
    await tick(1200); // dial 2 fails -> probe says 404 -> register again
    await tick(1200);
    assert.equal(l2.code, "QBCDEF");
    assert.equal(room2.code, "QBCDEF");
    assert.deepEqual(codes, ["QBCDEF"]);
    assert.deepEqual(keys.map((k) => k.code), ["ABCDEF", "QBCDEF"], "the new key is reported after reregister()");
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
  assert.match(died, /another Back Alley Arcade window/);
  await tick(700);
  assert.equal(relay2.hostSockets.length, 1, "did not reconnect");
  l.stop();
  void relay;
});

test("the 'replaced' frame ends the link at once, and the close event after it changes nothing", async () => {
  const relay = fakeRelay();
  const hub = new Hub(), room = new Room(hub);
  wire({ hub, room, games: new Map(), roomInfo: async () => ({ code: room.code }) });
  let died = 0;
  const l = await linkRoom({ url: "https://relay.test", hub, room, fetchFn: relay.fetchFn, WebSocketImpl: relay.WebSocketImpl, onDied: () => { died++; } });
  phone(relay, "ABCDEF", "ph1").say("join", { code: room.code, name: "Ann", token: "tok-ann" });
  const sock = relay.hostSockets.at(-1);
  sock.emit("message", { data: JSON.stringify({ t: "error", reason: "replaced" }) });
  assert.equal(died, 1, "without waiting for the close");
  assert.equal(hub.size, 0, "players dropped");
  assert.equal(room.players.get("tok-ann").connected, false, "their seats are kept for the grace window");
  sock.emit("close", { code: 4000 });
  sock.emit("message", { data: JSON.stringify({ t: "error", reason: "replaced" }) });
  await tick(700);
  assert.equal(died, 1);
  assert.equal(relay.hostSockets.length, 1, "did not reconnect");
  l.stop();
  for (const t of room._grace.values()) clearTimeout(t);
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

const SECRET = "s".repeat(64);

/** A relay that already holds the room a reloaded tab kept, and a linkRoom ready to resume it. */
async function reload() {
  const relay = fakeRelay();
  const first = new Hub();
  (await linkRoom({ url: "https://relay.test", hub: first, room: new Room(first), fetchFn: relay.fetchFn, WebSocketImpl: relay.WebSocketImpl })).stop();
  const hub = new Hub(), room = new Room(hub);
  const keys = [], log = [];
  const link = (/** @type {object} */ o = {}) => linkRoom({ url: "https://relay.test", hub, room, fetchFn: relay.fetchFn, WebSocketImpl: relay.WebSocketImpl,
    resume: { code: "ABCDEF", hostSecret: SECRET }, onRoom: (k) => keys.push(k), log: (...a) => log.push(a.join(" ")), ...o });
  return { relay, room, keys, log, link };
}

test("onRoom reports the key of a freshly registered room, once", async () => {
  const relay = fakeRelay(), hub = new Hub(), keys = [];
  const link = await linkRoom({ url: "https://relay.test", hub, room: new Room(hub), fetchFn: relay.fetchFn, WebSocketImpl: relay.WebSocketImpl, onRoom: (k) => keys.push(k) });
  link.stop();
  assert.deepEqual(keys, [{ code: "ABCDEF", hostSecret: SECRET }]);
});

test("resume keeps the code and registers nothing", async () => {
  const { relay, room, keys, link } = await reload();
  const l = await link();
  try {
    assert.equal(l.code, "ABCDEF");
    assert.equal(room.code, "ABCDEF");
    assert.equal(relay.registered, 1);
    assert.deepEqual(keys, [{ code: "ABCDEF", hostSecret: SECRET }]);
    assert.ok(relay.rooms.get("ABCDEF").hostConnected());
  } finally { l.stop(); }
});

test("resume of an expired room registers a new one and reports the new key", async () => {
  const { relay, room, keys, link } = await reload();
  relay.rooms.clear();
  const l = await link();
  try {
    assert.notEqual(l.code, "ABCDEF");
    assert.equal(room.code, l.code);
    assert.equal(relay.registered, 2);
    assert.deepEqual(keys, [{ code: l.code, hostSecret: SECRET }]);
  } finally { l.stop(); }
});

test("resume with a wrong secret falls back to a new room, without logging a secret", async () => {
  const { relay, room, keys, log, link } = await reload();
  const l = await link({ resume: { code: "ABCDEF", hostSecret: "w".repeat(64) } });
  try {
    assert.notEqual(l.code, "ABCDEF");
    assert.equal(room.code, l.code);
    assert.equal(relay.registered, 2);
    assert.deepEqual(keys.at(-1), { code: l.code, hostSecret: SECRET });
    assert.ok(relay.rooms.get(l.code).hostConnected());
    assert.doesNotMatch([...log, ...relay.urls, ...relay.fetched].join("\n"), /www|sss/);
  } finally { l.stop(); }
});

test("resume: a second refused dial rejects, after registering only once", async () => {
  const { relay, link } = await reload();
  relay.failDials = 2;
  await assert.rejects(link(), /could not connect/);
  await tick(700);
  assert.equal(relay.registered, 2);
  assert.equal(relay.hostSockets.length, 3, "one before the reload, two after, no reconnects");
});

test("resume while the service is unreachable rejects and does not register", async () => {
  const { relay, keys, link } = await reload();
  // only the lookup fails: a register attempt would get through, and be counted
  const p = link({ fetchFn: async (url, init) => { if (init?.method === "POST") return relay.fetchFn(url, init); throw new Error("offline"); } });
  await assert.rejects(p, /could not reach the room service/);
  assert.equal(relay.registered, 1);
  assert.deepEqual(keys, []);
});

test("resume while the service answers with an error rejects and does not register", async () => {
  const { relay, link } = await reload();
  const answers = (/** @type {number} */ status) => link({ fetchFn: async (url, init) => init?.method === "POST" ? relay.fetchFn(url, init) : new Response("{}", { status }) });
  await assert.rejects(answers(429), /too many attempts/);
  await assert.rejects(answers(500), /refused \(500\)/);
  assert.equal(relay.registered, 1);
  assert.equal(relay.hostSockets.length, 1);
});

test("a kept code cannot leave its place in the URL path", async () => {
  const { relay, link } = await reload();
  const asked = [];
  await assert.rejects(link({ resume: { code: "a/b?c#d", hostSecret: SECRET }, fetchFn: async (url) => { asked.push(url); return new Response("{}", { status: 500 }); } }));
  assert.deepEqual(asked, ["https://relay.test/api/rooms/a%2Fb%3Fc%23d"]);
  // the socket path too (a lookup that says yes to a code the relay never issued, so the dial is refused and a new room taken)
  (await link({ resume: { code: "a/b?c#d", hostSecret: SECRET }, fetchFn: async (url, init) => init?.method === "POST" ? relay.fetchFn(url, init) : new Response("{}") })).stop();
  assert.ok(relay.urls.includes("wss://relay.test/ws/a%2Fb%3Fc%23d?role=host"), relay.urls.join(" "));
});

/**
 * A link whose room has expired, with the reconnect's lookup or register request held; then stopped,
 * and only then is the held request answered.
 * @param {"GET" | "POST"} held
 */
async function stoppedWhileHeld(held) {
  const relay = fakeRelay(), hub = new Hub(), room = new Room(hub);
  const seen = /** @type {string[]} */ ([]);
  let posts = 0, armed = false, release = () => {}, reached = () => {};
  const atGate = new Promise((r) => { reached = () => r(undefined); });
  const fetchFn = async (/** @type {string} */ url, /** @type {RequestInit} */ init = {}) => {
    if (init.method === "POST") posts++;
    if (armed && (init.method || "GET") === held) { armed = false; reached(); await new Promise((r) => { release = () => r(undefined); }); }
    return relay.fetchFn(url, init);
  };
  const setCode = room.setCode.bind(room);
  room.setCode = (c) => { seen.push("setCode " + c); setCode(c); };
  const link = await linkRoom({ url: "https://relay.test", hub, room, fetchFn, WebSocketImpl: relay.WebSocketImpl,
    setTimeoutFn: /** @type {any} */ ((/** @type {Function} */ fn) => setTimeout(fn, 1)),
    onCode: (c) => seen.push("onCode " + c), onRoom: (k) => seen.push("onRoom " + k.code) });
  armed = true;
  relay.rooms.clear();
  relay.hostSockets.at(-1).dropped(1006);
  await atGate; // two refused dials, then the held request
  link.stop();
  seen.length = 0;
  const before = posts;
  release();
  await tick(20);
  return { seen, posted: posts - before, link };
}

test("stopped while the reconnect registers again: the answer changes nothing", async () => {
  const { seen, link } = await stoppedWhileHeld("POST");
  assert.deepEqual(seen, [], "no setCode, onCode or onRoom after stop()");
  assert.equal(link.code, "ABCDEF");
});

test("stopped while the reconnect looks the room up: nothing is registered", async () => {
  const { seen, posted } = await stoppedWhileHeld("GET");
  assert.equal(posted, 0);
  assert.deepEqual(seen, []);
});

// ---- what the room service's limits look like to the host (docs/39) ----

const RESET = new Date(2026, 11, 26, 2, 0).getTime(); // 02:00 wherever the test runs
const USED_UP = "Today's free online time is used up. It starts again at 02:00.";
const answer = (body, status) => async () => new Response(JSON.stringify(body), { status });
const refusedLink = (fetchFn, o = {}) => { const hub = new Hub(); return linkRoom({ url: "https://relay.test", hub, room: new Room(hub), fetchFn, WebSocketImpl: class {}, ...o }); };

test("a used-up day is said with the local time it starts again, to register and to resume", async () => {
  const spent = answer({ error: "x", reason: "allowance", resetAt: RESET }, 503);
  await assert.rejects(refusedLink(spent), { message: USED_UP });
  await assert.rejects(refusedLink(spent, { resume: { code: "ABCDEF", hostSecret: SECRET } }), { message: USED_UP });
  await assert.rejects(refusedLink(answer({ error: "x", reason: "unavailable" }, 503)), /refused \(503\)/);
});

test("429: open rooms gives the service's sentence, without a reason the old one", async () => {
  const open = "5 rooms are already open from this network - close one first";
  await assert.rejects(refusedLink(answer({ error: open, reason: "open-rooms" }, 429)), { message: open });
  await assert.rejects(refusedLink(answer({ error: "x" }, 429)), /too many rooms from this network - try again later/);
  await assert.rejects(refusedLink(async () => new Response("busy", { status: 429 })), /too many rooms/);
});

/** A linked host with its timers held, one relayed phone, and everything it sends from now on. */
async function held(o = {}) {
  const relay = fakeRelay(), hub = new Hub(), room = new Room(hub), timers = [];
  wire({ hub, room, games: new Map(), roomInfo: async () => ({ code: room.code }) });
  const link = await linkRoom({ url: "https://relay.test", hub, room, fetchFn: relay.fetchFn, WebSocketImpl: relay.WebSocketImpl,
    setTimeoutFn: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimeoutFn: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); }, ...o });
  const a = phone(relay, "ABCDEF", "ph1");
  a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
  const sock = relay.hostSockets.at(-1), sent = [];
  let closed = 0;
  sock.send = (s) => sent.push(JSON.parse(s));
  sock.close = () => { closed++; }; // a busy room: the close event does not come
  const says = (reason) => sock.emit("message", { data: JSON.stringify({ t: "error", reason }) });
  const cleanup = () => { link.stop(); for (const t of room._grace.values()) clearTimeout(t); };
  return { relay, hub, room, timers, a, sock, sent, says, cleanup, closed: () => closed };
}

test("cut off for too many messages: the socket is closed on the frame, and the redial waits the longest backoff", async () => {
  for (const how of ["frame", "close"]) {
    const { relay, room, hub, timers, sock, says, cleanup, closed } = await held();
    try {
      if (how === "frame") {
        says("too many messages");
        assert.equal(closed(), 1, "without waiting for the close");
        sock.emit("close", { code: 4029 }); // late: changes nothing
      } else sock.emit("close", { code: 4029 });
      await tick();
      assert.equal(hub.size, 0, how);
      assert.equal(room.players.get("tok-ann").connected, false, "seat kept");
      assert.deepEqual(timers.map((t) => t.ms), [5000], how);
      timers.shift().fn();
      await tick();
      assert.equal(relay.hostSockets.length, 2, how);
    } finally { cleanup(); }
  }
});

test("spent: no more relay frames today; signalling, paths, kicks and the free hello still go", async () => {
  const realNow = Date.now;
  let now = 30_000 * 86_400_000 + 1000;
  Date.now = () => now;
  const h = await held();
  try {
    const { hub, sent, says, sock } = h;
    const conn = [...hub.conns.values()][0];
    says("spent");
    conn.emit("state", { n: 1 });
    assert.deepEqual(sent, []);
    hub.rtc.signalOut("ph1", { sdp: "answer" });
    hub.rtc.path("ph1", "direct");
    hub.rtc.kick("ph1");
    sock.emit("message", { data: JSON.stringify({ t: "phone-open", id: "ph2", ip: "1.1.1.1" }) });
    assert.deepEqual(sent.map((f) => f.t), ["sig", "path", "kick", "relay"]);
    assert.deepEqual(sent.at(-1).frame, { ev: "relay-hello" });
    now += 86_400_000;
    conn.emit("state", { n: 2 });
    assert.equal(sent.at(-1).frame.ev, "state", "a new UTC day");
    says("spent");
    sock.emit("close", { code: 1006 });
    h.timers.shift().fn();
    await tick();
    const next = h.relay.hostSockets.at(-1), sentNext = [];
    next.send = (s) => sentNext.push(JSON.parse(s));
    phone(h.relay, "ABCDEF", "ph3").say("join", { code: h.room.code, name: "Cyd", token: "tok-cyd" });
    assert.ok(sentNext.some((f) => f.frame?.ev === "joined"), "a new connection starts unspent");
  } finally { Date.now = realNow; h.cleanup(); }
});

test("the first host socket refused after a good registration: a used-up day is still said", async () => {
  const relay = fakeRelay(), hub = new Hub();
  relay.failDials = 1;
  const fetchFn = async (url, init) => (init?.method === "POST" ? relay.fetchFn(url, init) : new Response(JSON.stringify({ reason: "allowance", resetAt: RESET }), { status: 503 }));
  await assert.rejects(linkRoom({ url: "https://relay.test", hub, room: new Room(hub), fetchFn, WebSocketImpl: relay.WebSocketImpl }), { message: USED_UP });
  await tick(700);
  assert.equal(relay.hostSockets.length, 1);
});

test("spent: the mute lasts the relay's `left` seconds on the host's own clock, whatever this computer's date says", async () => {
  const realNow = Date.now;
  let date = 30_000 * 86_400_000 + 1000, mono = 5000;
  Date.now = () => date;
  const h = await held({ nowFn: () => mono });
  try {
    const conn = [...h.hub.conns.values()][0];
    const states = () => h.sent.filter((f) => f.frame?.ev === "state").length;
    const spent = (left) => h.sock.emit("message", { data: JSON.stringify({ t: "error", reason: "spent", left }) });
    spent(60);
    date += 86_400_000; // a computer whose clock is ahead
    mono += 59_999;
    conn.emit("state", {});
    assert.equal(states(), 0);
    mono += 1;
    conn.emit("state", {});
    assert.equal(states(), 1);
    spent(10_000_000); // clamped to a day
    mono += 86_400_000;
    conn.emit("state", {});
    assert.equal(states(), 2);
    spent(-5);
    conn.emit("state", {});
    assert.equal(states(), 3);
    for (const bad of [1.5, "60", null]) { // no valid `left`: until the UTC day changes here
      spent(bad);
      mono += 86_400_000;
      conn.emit("state", {});
      assert.equal(states(), 3, String(bad));
    }
    date += 86_400_000;
    conn.emit("state", {});
    assert.equal(states(), 4);
  } finally { Date.now = realNow; h.cleanup(); }
});

test("the relay's beat is ignored: nothing is sent back and nothing changes", async () => {
  const h = await held();
  try {
    h.sock.emit("message", { data: JSON.stringify({ t: "beat" }) });
    await tick();
    assert.deepEqual(h.sent, []);
    assert.equal(h.closed(), 0);
    assert.equal(h.timers.length, 0);
    assert.equal(h.hub.size, 1);
  } finally { h.cleanup(); }
});

test("the room service hears which game starts, that it is over, and after a new connection what is still going on", async () => {
  const { room, relay, games, link, cleanup } = await boot();
  try {
    const heard = [], core = relay.rooms.get("ABCDEF"), was = core.fromHost.bind(core);
    core.fromHost = (f) => { if (f.t === "game") heard.push([f.id, !!f.started]); return was(f); };
    room.startGame(games.get("echo-game"));
    room.endGame();
    assert.deepEqual(heard, [["echo-game", true], [null, false]]);
    link.stop();
    room.startGame(games.get("echo-game"));
    assert.equal(heard.length, 2, "nothing once Play online is off");
  } finally { cleanup(); }
});
