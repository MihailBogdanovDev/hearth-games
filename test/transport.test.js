// The transport seam (docs/28 §Components "Transport seam"): phones that are not Socket.IO sockets
// (WebRTC data channel, relay) join and play through the same wire() + Room as a LAN phone. No sockets here.
process.env.DISCONNECT_GRACE = "5000"; // must be set before rooms.js reads it

import test from "node:test";
import assert from "node:assert/strict";

import { Hub, MsgConn } from "../platform/server/hub.js";
import { Room } from "../platform/server/rooms.js";
import { loadEchoGame } from "./fixtures/echo-game.js";
import { wire } from "../platform/server/net.js";

/** A frame-transport conn that records everything the server sent it. */
function phone(id, kind = "relay", via = { remote: true, ip: "1.2.3.4" }) {
  /** @type {any[]} */ const sent = [];
  const conn = new MsgConn({ id, kind, via, send: (f) => sent.push(f) });
  const got = (/** @type {string} */ ev) => sent.filter((f) => f.ev === ev);
  return { conn, sent, got, say: (/** @type {string} */ ev, /** @type {any} */ data, /** @type {number} */ ack) => conn.receive({ ev, data, ack }) };
}

async function boot() {
  const echo = /** @type {any} */ (await loadEchoGame());
  /** @type {any[]} */ const inputs = [], actions = [];
  // the fixture game, with its hooks spied on so we can see what survives the platform's clamping
  const def = { ...echo, createGame: (/** @type {any} */ ctx) => {
    const g = echo.createGame(ctx);
    const { onInput, onAction } = g;
    g.onInput = (/** @type {any} */ p, /** @type {any} */ i) => { inputs.push(i); return onInput.call(g, p, i); };
    g.onAction = (/** @type {any} */ p, /** @type {any} */ id, /** @type {any} */ d) => { actions.push({ id, d }); return onAction.call(g, p, id, d); };
    return g;
  } };
  const hub = new Hub();
  const room = new Room(hub);
  wire({ hub, room, games: new Map([["echo-game", def]]), roomInfo: async () => ({ code: room.code }) });
  const close = () => { room.endGame(); for (const t of room._grace.values()) clearTimeout(t); room._grace.clear(); };
  return { hub, room, def, inputs, actions, close };
}

test("a relay phone joins, plays (clamped input, actions) and gets acks", () => {
  return boot().then(({ hub, room, def, inputs, actions, close }) => {
    try {
      const a = phone("r1");
      hub.attach(a.conn);
      assert.equal(hub.size, 1);
      a.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
      const joined = a.got("joined");
      assert.equal(joined.length, 1, "joined");
      assert.equal(joined[0].data.slot, 0);
      assert.ok(a.conn.rooms.has("members"), "joined phones hear the room");
      const b = phone("r2");
      hub.attach(b.conn);
      b.say("join", { code: room.code, name: "Bob", token: "tok-bob" });

      room.startGame(def);
      clearInterval(/** @type {any} */ (room._timer));
      assert.ok(a.got("game-start").length >= 1, "game-start reaches the phone");
      inputs.length = 0;
      a.say("input", { dx: 99, dy: -99 });
      assert.deepEqual(inputs.at(-1), { dx: 1, dy: -1, ax: 0, ay: 0 }, "clamped before it reaches the game");
      a.say("action", { id: "tap" });
      assert.equal(actions.at(-1)?.id, "tap");
      a.say("ping-rt", undefined, 7);
      assert.deepEqual(a.sent.at(-1), { ev: "ack", id: 7 });
      a.say("ping-rt"); // no ack requested: nothing sent
      assert.deepEqual(a.sent.at(-1), { ev: "ack", id: 7 });
    } finally { close(); }
  });
});

test("MsgConn ignores malformed frames and closes once", () => {
  const { conn } = phone("x");
  let n = 0;
  conn.on("hi", () => n++);
  for (const f of [null, 5, "hi", {}, { ev: 3 }, { data: 1 }]) conn.receive(f);
  assert.equal(n, 0);
  conn.receive({ ev: "hi", ack: "nope" });
  assert.equal(n, 1);
  let closed = 0;
  conn.onClose(() => closed++);
  conn.close(); conn.close();
  assert.equal(closed, 1);
});

test("a token resumes across conn kinds", async () => {
  const { hub, room, close } = await boot();
  try {
    const lan = phone("l1", "lan", { remote: false, ip: null });
    hub.attach(lan.conn);
    lan.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
    const first = lan.got("joined")[0].data;
    lan.conn.close(); // a blip: grace window
    assert.equal(room.byId(first.id)?.connected, false);
    assert.equal(hub.get("l1"), undefined, "a closed conn leaves the hub");

    const relay = phone("r1");
    hub.attach(relay.conn);
    relay.say("join", { code: room.code, name: "Ann", token: "tok-ann" });
    const again = relay.got("joined")[0].data;
    assert.equal(again.id, first.id);
    assert.equal(again.slot, first.slot);
    assert.equal(room.byId(first.id)?.connected, true);
    assert.equal(room.byId(first.id)?.socketId, "r1");
    assert.equal(room.byId(first.id)?.remote, true, "now counted as a remote phone");
  } finally { close(); }
});

test("only a loopback socket.io conn can host: rtc and relay hello is refused", async () => {
  const { hub, room, close } = await boot();
  try {
    for (const kind of /** @type {const} */ (["rtc", "relay"])) {
      const p = phone("h-" + kind, kind, { remote: false, ip: null });
      hub.attach(p.conn);
      p.say("hello", {});
      assert.equal(p.got("join-err").length, 1, kind + " refused");
      assert.equal(room.hostSocketId, null);
      assert.equal(p.got("room").length, 0);
      p.say("hello", { watch: true, code: room.code });
      if (kind === "relay") assert.equal(p.got("join-err")[1].data.reason, "watching needs a direct connection");
      else await new Promise((r) => setImmediate(r)), assert.equal(p.got("room")[0]?.data.watch, true, "rtc may watch, never host");
      assert.equal(room.hostSocketId, null);
    }
  } finally { close(); }
});

test("a block closes the target conn, a moment after telling it, and keeps its token out", async () => {
  const { hub, room, close } = await boot();
  try {
    const victim = phone("r1");
    hub.attach(victim.conn);
    victim.say("join", { code: room.code, name: "Vic", token: "tok-vic" });
    const id = victim.got("joined")[0].data.id;

    // the host: a lan conn the loopback check would pass (what socketConn gives a local browser)
    const host = phone("host", "lan", { remote: false, ip: null });
    Object.assign(host.conn.handshake, { address: "127.0.0.1", headers: { host: "localhost:5252" } });
    hub.attach(host.conn);
    host.say("hello", {});
    assert.equal(room.hostSocketId, "host");

    let closed = false;
    victim.conn.onClose(() => { closed = true; });
    host.say("kick", { playerId: id, block: true });
    await new Promise((r) => setTimeout(r, 700));
    assert.ok(closed, "the kicked conn is closed");
    assert.equal(room.byId(id), undefined);
    assert.ok(room.banned.has("tok-vic"));

    const back = phone("r2");
    hub.attach(back.conn);
    back.say("join", { code: room.code, name: "Vic", token: "tok-vic" });
    assert.match(back.got("join-err")[0].data.reason, /come back/);
  } finally { close(); }
});

test("a panel goes only to the owning conn", async () => {
  const { hub, room, close } = await boot();
  try {
    const a = phone("r1"), b = phone("r2");
    hub.attach(a.conn); hub.attach(b.conn);
    a.say("join", { code: room.code, name: "Ann", token: "ta" });
    b.say("join", { code: room.code, name: "Bob", token: "tb" });
    const pa = room.players.get("ta");
    assert.ok(pa);
    const game = /** @type {any} */ ({ getPanel: () => ({ key: "k", title: "secret" }) });
    room.game = game; room.status = "playing";
    room.def = /** @type {any} */ ({ manifest: { id: "t" }, controls: { panel: true } });
    room._sendPanel(pa, true);
    assert.equal(a.got("panel").length, 1);
    assert.equal(b.got("panel").length, 0);
    room.game = null; room.def = null; room.status = "lobby";
  } finally { close(); }
});

test("a relay conn asking to watch is refused and never gets state", async () => {
  const { hub, room, def, close } = await boot();
  try {
    const r = phone("r1");
    hub.attach(r.conn);
    r.say("hello", { watch: true, code: room.code });
    await new Promise((res) => setImmediate(res));
    assert.equal(r.got("join-err")[0]?.data.reason, "watching needs a direct connection");
    assert.ok(!r.conn.rooms.has("screens"));
    room.startGame(def);
    clearInterval(room._timer);
    room._tick();
    assert.equal(r.got("state").length, 0);
  } finally { close(); }
});
