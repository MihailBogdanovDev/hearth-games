// The WebRTC bridge (docs/28 §Joining, R7): the host screen page owns the data channels; rtcbridge.js turns each into
// a hub conn. No sockets: the "screen" is a MsgConn of kind lan, the "phones" are rtc frames.
process.env.DISCONNECT_GRACE = "150";

import test from "node:test";
import assert from "node:assert/strict";

import { Hub, MsgConn } from "../platform/server/hub.js";
import { Room } from "../platform/server/rooms.js";
import { loadEchoGame } from "./fixtures/echo-game.js";
import { wire } from "../platform/server/net.js";
import { MSG } from "../shared/protocol.js";

async function boot() {
  const games = new Map([["echo-game", await loadEchoGame()]]);
  const hub = new Hub();
  const room = new Room(hub);
  wire({ hub, room, games: new Map(games), roomInfo: async () => ({ code: room.code }) });
  const calls = { sig: [], path: [], kick: [] };
  hub.rtc = { ipFor: (id) => (id === "p1" ? "7.7.7.7" : null), signalOut: (to, data) => calls.sig.push({ to, data }), path: (id, kind) => calls.path.push({ id, kind }), kick: (id) => calls.kick.push(id) };
  const screenGot = [];
  const screen = new MsgConn({ id: "scr1", kind: "lan", send: (f) => screenGot.push(f) });
  hub.attach(screen);
  room.hostSocketId = screen.id;
  const say = (c, ev, data) => c.receive({ ev, data });
  const cleanup = () => { if (room.status === "playing") room.endGame(); for (const t of room._grace.values()) clearTimeout(t); room._grace.clear(); };
  return { hub, room, games, calls, screen, screenGot, say, cleanup };
}

test("rtc-up attaches an rtc conn; frames flow both ways; rtc-down closes it into grace", async () => {
  const { hub, room, calls, screen, screenGot, say, cleanup } = await boot();
  try {
    say(screen, MSG.RTC_UP, { cid: "p1" });
    const c = hub.get("rtc:p1");
    assert.ok(c);
    assert.equal(c.kind, "rtc");
    assert.deepEqual(c.via, { remote: true, ip: "7.7.7.7" });
    assert.deepEqual(calls.path, [{ id: "p1", kind: "direct" }]);

    say(screen, MSG.RTC_MSG, { cid: "p1", frame: { ev: "join", data: { code: room.code, name: "Ann", token: "tok-ann" } } });
    const joined = screenGot.find((f) => f.ev === MSG.RTC_OUT && f.data.frame.ev === "joined");
    assert.ok(joined, "the joined reply goes back out through the screen");
    assert.equal(joined.data.cid, "p1");
    assert.equal(room.players.get("tok-ann").ip, "7.7.7.7");
    assert.equal(room.players.get("tok-ann").remote, true);

    say(screen, MSG.RTC_MSG, { cid: "p1", frame: { ev: "ping-rt", ack: 3 } });
    assert.deepEqual(screenGot.at(-1).data, { cid: "p1", frame: { ev: "ack", id: 3 } });

    say(screen, MSG.RTC_DOWN, { cid: "p1" });
    assert.equal(hub.get("rtc:p1"), undefined);
    assert.equal(room.players.get("tok-ann").connected, false, "grace window, not released");
    assert.deepEqual(calls.path.at(-1), { id: "p1", kind: "relayed" });
  } finally { cleanup(); }
});

test("rtc frames reach the running game", async () => {
  const { hub, room, games, screen, say, cleanup } = await boot();
  try {
    say(screen, MSG.RTC_UP, { cid: "p1" });
    say(screen, MSG.RTC_MSG, { cid: "p1", frame: { ev: "join", data: { code: room.code, name: "Ann", token: "tok-ann" } } });
    const echo = games.get("echo-game");
    const seen = [];
    room.startGame({ ...echo, createGame: (ctx) => { const g = echo.createGame(ctx); const oa = g.onAction; g.onAction = (p, id, d) => { seen.push(p.name + ":" + id); return oa.call(g, p, id, d); }; return g; } });
    clearInterval(room._timer);
    say(screen, MSG.RTC_MSG, { cid: "p1", frame: { ev: "action", data: { id: "tap" } } });
    assert.deepEqual(seen, ["Ann:tap"]);
    assert.ok(hub.get("rtc:p1"));
  } finally { cleanup(); }
});

test("only the current host screen conn drives the bridge", async () => {
  const { hub, calls, room, say, cleanup } = await boot();
  try {
    const other = new MsgConn({ id: "scr2", kind: "lan", send() {} });
    hub.attach(other); // a second lan conn that is not the host
    const phoneConn = new MsgConn({ id: "relay:x", kind: "relay", send() {} });
    hub.attach(phoneConn);
    for (const c of [other, phoneConn]) {
      say(c, MSG.RTC_UP, { cid: "evil" });
      say(c, MSG.RTC_SIGNAL_OUT, { to: "p1", data: { sdp: "x" } });
    }
    assert.equal(hub.get("rtc:evil"), undefined);
    assert.deepEqual(calls.sig, []);
    assert.deepEqual(calls.path, []);
    room.hostSocketId = "scr2"; // a reload: the new screen is the host, the old one no longer is
    say(other, MSG.RTC_SIGNAL_OUT, { to: "p1", data: { cand: "c" } });
    assert.deepEqual(calls.sig, [{ to: "p1", data: { cand: "c" } }]);
  } finally { cleanup(); }
});

test("signalling out passes through; bad ids and oversized frames are ignored", async () => {
  const { hub, calls, screen, say, cleanup } = await boot();
  try {
    say(screen, MSG.RTC_SIGNAL_OUT, { to: "p1", data: { sdp: "answer" } });
    assert.equal(calls.sig.length, 1);
    for (const bad of ["", "a".repeat(65), "has space", "x/../y", 5, null, undefined, { a: 1 }]) {
      say(screen, MSG.RTC_UP, { cid: bad });
      say(screen, MSG.RTC_SIGNAL_OUT, { to: bad, data: {} });
    }
    assert.equal(hub.size, 1, "only the screen is attached");
    assert.equal(calls.sig.length, 1);
    say(screen, MSG.RTC_UP, { cid: "p1" });
    const before = calls.sig.length;
    say(screen, MSG.RTC_SIGNAL_OUT, { to: "p1", data: { sdp: "x".repeat(70000) } });
    assert.equal(calls.sig.length, before);
    say(screen, MSG.RTC_MSG, { cid: "p1", frame: { ev: "join", data: { name: "x".repeat(70000) } } }); // dropped, no throw
    say(screen, MSG.RTC_MSG, { cid: "nobody", frame: { ev: "x" } });
    say(screen, MSG.RTC_UP, undefined);
  } finally { cleanup(); }
});

test("screen reconnect closes bridged conns into grace, not release", async () => {
  const { hub, room, screen, say, cleanup } = await boot();
  try {
    say(screen, MSG.RTC_UP, { cid: "p1" });
    say(screen, MSG.RTC_MSG, { cid: "p1", frame: { ev: "join", data: { code: room.code, name: "Ann", token: "tok-ann" } } });
    const slot = room.players.get("tok-ann").slot;
    screen.close(); // the host page reloaded
    assert.equal(hub.get("rtc:p1"), undefined);
    const p = room.players.get("tok-ann");
    assert.ok(p, "seat kept");
    assert.equal(p.connected, false);
    // the phone falls back to the relay and re-joins with its token: same seat
    const relay = new MsgConn({ id: "relay:p1", kind: "relay", via: { remote: true, ip: "7.7.7.7" }, send() {} });
    hub.attach(relay);
    relay.receive({ ev: "join", data: { code: room.code, name: "Ann", token: "tok-ann" } });
    const again = room.players.get("tok-ann");
    assert.equal(again.slot, slot);
    assert.equal(again.connected, true);
    assert.equal(room.players.size, 1);
  } finally { cleanup(); }
});

// ---- review fixes (platform B) ----
const local = (id, send = () => {}) => {
  const c = new MsgConn({ id, kind: "lan", send });
  c.handshake = { address: "127.0.0.1", headers: { host: "localhost:5252" } }; // a screen on the host computer
  return c;
};
const joinOver = (say, screen, cid, token, room) => {
  say(screen, MSG.RTC_UP, { cid });
  say(screen, MSG.RTC_MSG, { cid, frame: { ev: "join", data: { code: room.code, name: "Ann", token } } });
};
const settle = () => new Promise((r) => setImmediate(r));
const onHost = (screen) => { screen.handshake = { address: "127.0.0.1", headers: { host: "localhost:5252" } }; };

test("I3: a newer big screen taking over closes the old screen's rtc conns into grace; the relay re-JOIN resumes the seat", async () => {
  const { hub, room, screen, screenGot, say, cleanup } = await boot();
  try {
    onHost(screen);
    joinOver(say, screen, "p1", "tok-ann", room);
    const slot = room.players.get("tok-ann").slot;
    assert.ok(hub.get("rtc:p1"));
    const b = local("scr2");
    hub.attach(b);
    say(b, MSG.HELLO, {}); // a second tab / reload says hello: it is the host now
    await settle();
    assert.equal(room.hostSocketId, "scr2");
    assert.equal(hub.get("rtc:p1"), undefined, "the stranded direct conn is closed");
    assert.equal(room.players.get("tok-ann").connected, false, "grace, not release");
    assert.ok(screenGot.some((f) => f.ev === MSG.RTC_CLOSE && f.data.cid === "p1"), "the old screen is told to close that peer");
    const relay = new MsgConn({ id: "relay:p1", kind: "relay", via: { remote: true, ip: "7.7.7.7" }, send() {} });
    hub.attach(relay);
    relay.receive({ ev: "join", data: { code: room.code, name: "Ann", token: "tok-ann" } });
    assert.equal(room.players.get("tok-ann").slot, slot);
    assert.equal(room.players.get("tok-ann").connected, true);
  } finally { cleanup(); }
});

test("I3: the same screen saying hello again does not drop its own channels", async () => {
  const { hub, room, screen, say, cleanup } = await boot();
  try {
    onHost(screen);
    joinOver(say, screen, "p1", "tok-ann", room);
    say(screen, MSG.HELLO, {});
    await settle();
    assert.ok(hub.get("rtc:p1"));
  } finally { cleanup(); }
});

test("I4: hub.dropRtc() (the registry link stopping) closes every bridged conn into grace", async () => {
  const { hub, room, screen, screenGot, say, cleanup } = await boot();
  try {
    joinOver(say, screen, "p1", "tok-ann", room);
    hub.rtc = null; // what link.stop() does first
    hub.dropRtc();
    assert.equal(hub.get("rtc:p1"), undefined);
    assert.equal(room.players.get("tok-ann").connected, false);
    assert.ok(screenGot.some((f) => f.ev === MSG.RTC_CLOSE && f.data.cid === "p1"));
  } finally { cleanup(); }
});

test("I5: kicking a direct-path phone tells the screen peer to close AND the phone's relay socket (kick)", async () => {
  const { hub, room, calls, screen, screenGot, say, cleanup } = await boot();
  try {
    joinOver(say, screen, "p1", "tok-ann", room);
    const id = room.removePlayer(room.players.get("tok-ann").id);
    hub.get(id)?.close();
    assert.ok(screenGot.some((f) => f.ev === MSG.RTC_CLOSE && f.data.cid === "p1"));
    assert.deepEqual(calls.kick, ["p1"]);
  } finally { cleanup(); }
});

test("I5 invariant: every server-side path that closes an rtc conn reaches the screen peer; removals also reach the phone; screen-side closes echo nothing", async () => {
  const paths = {
    kick: { act: ({ hub, room }) => { hub.get(room.removePlayer(room.players.get("tok-ann").id))?.close(); }, screenTold: true, phoneKicked: true },
    "new host screen": { act: async ({ hub, say }) => { const b = local("scrB"); hub.attach(b); say(b, MSG.HELLO, {}); await settle(); }, screenTold: true, phoneKicked: false },
    "link stopped": { act: ({ hub }) => { hub.rtc = null; hub.dropRtc(); }, screenTold: true, phoneKicked: false },
    "screen says rtc-down": { act: ({ say, screen }) => say(screen, MSG.RTC_DOWN, { cid: "p1" }), screenTold: false, phoneKicked: false },
    "screen conn closes": { act: ({ screen }) => screen.close(), screenTold: false, phoneKicked: false },
  };
  for (const [name, p] of Object.entries(paths)) {
    const ctx = await boot();
    try {
      onHost(ctx.screen);
      joinOver(ctx.say, ctx.screen, "p1", "tok-ann", ctx.room);
      assert.ok(ctx.hub.get("rtc:p1"), name);
      await p.act(ctx);
      assert.equal(ctx.hub.get("rtc:p1"), undefined, name + ": conn closed");
      assert.equal(ctx.screenGot.some((f) => f.ev === MSG.RTC_CLOSE && f.data.cid === "p1"), p.screenTold, name + ": screen peer told");
      assert.deepEqual(ctx.calls.kick, p.phoneKicked ? ["p1"] : [], name + ": phone kick");
    } finally { ctx.cleanup(); }
  }
});

// ---- remote watchers over rtc (docs/35 §3) ----
const viewerFrames = (screenGot, cid) => screenGot.filter((f) => f.ev === MSG.RTC_OUT && f.data.cid === cid).map((f) => f.data.frame);

test("an rtc conn can watch: ROOM with watch:true, GAME_START when a game is running, STATE every tick, no host powers", async () => {
  const { room, games, screen, screenGot, say, cleanup } = await boot();
  try {
    say(screen, MSG.RTC_UP, { cid: "p1" });
    say(screen, MSG.RTC_MSG, { cid: "p1", frame: { ev: "join", data: { code: room.code, name: "Ann", token: "tok-ann" } } });
    room.startGame(games.get("echo-game"));
    clearInterval(room._timer);
    const def = room.def;
    say(screen, MSG.RTC_UP, { cid: "v1" });
    say(screen, MSG.RTC_MSG, { cid: "v1", frame: { ev: "hello", data: { watch: true, code: room.code } } });
    await new Promise((r) => setImmediate(r));
    const got = viewerFrames(screenGot, "v1");
    assert.equal(got.find((f) => f.ev === "room")?.data.watch, true);
    assert.ok(got.find((f) => f.ev === "game-start"), "a running game starts for the viewer");
    assert.ok(!got.some((f) => f.ev === "state"));
    room._tick();
    assert.ok(viewerFrames(screenGot, "v1").some((f) => f.ev === "state"), "state every tick");
    const status = room.status;
    say(screen, MSG.RTC_MSG, { cid: "v1", frame: { ev: "start", data: { id: "echo-game" } } });
    say(screen, MSG.RTC_MSG, { cid: "v1", frame: { ev: "end" } });
    assert.equal(room.status, status);
    assert.equal(room.def, def);
  } finally { cleanup(); }
});

test("an rtc viewer with the wrong code gets JOIN_ERR 'wrong room code'", async () => {
  const { screen, screenGot, say, cleanup } = await boot();
  try {
    say(screen, MSG.RTC_UP, { cid: "v1" });
    say(screen, MSG.RTC_MSG, { cid: "v1", frame: { ev: "hello", data: { watch: true, code: "NOPE" } } });
    await new Promise((r) => setImmediate(r));
    const err = viewerFrames(screenGot, "v1").find((f) => f.ev === MSG.JOIN_ERR);
    assert.equal(err?.data.reason, "wrong room code");
  } finally { cleanup(); }
});

test("lan and rtc viewers share MAX_VIEWERS = 8; the 9th is refused; rtc-down frees a slot", async () => {
  const { hub, room, screen, screenGot, say, cleanup } = await boot();
  try {
    const watchHello = { ev: "hello", data: { watch: true, code: room.code } };
    for (let i = 0; i < 4; i++) {
      const c = new MsgConn({ id: "lanv" + i, kind: "lan", send() {} });
      hub.attach(c);
      c.receive(watchHello);
    }
    for (let i = 0; i < 4; i++) {
      say(screen, MSG.RTC_UP, { cid: "v" + i });
      say(screen, MSG.RTC_MSG, { cid: "v" + i, frame: watchHello });
    }
    say(screen, MSG.RTC_UP, { cid: "v9" });
    say(screen, MSG.RTC_MSG, { cid: "v9", frame: watchHello });
    await new Promise((r) => setImmediate(r));
    assert.equal(viewerFrames(screenGot, "v9").find((f) => f.ev === MSG.JOIN_ERR)?.data.reason, "too many people are watching");
    assert.ok(viewerFrames(screenGot, "v3").some((f) => f.ev === "room"), "the 8th was accepted");
    say(screen, MSG.RTC_DOWN, { cid: "v0" });
    say(screen, MSG.RTC_MSG, { cid: "v9", frame: watchHello });
    await new Promise((r) => setImmediate(r));
    assert.ok(viewerFrames(screenGot, "v9").some((f) => f.ev === "room"), "a freed slot admits the next viewer");
  } finally { cleanup(); }
});
