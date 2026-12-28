// Online-safety pass over the relay + WebRTC paths (docs/28 §Safety, docs/03 "Online mode", docs/22 §6, #189/#278):
// everything a hostile phone could try over a non-LAN conn. Phones are MsgConns of kind "relay" or "rtc"; the host is a
// loopback "lan" conn. The relay's own limits (64 KB, guess buckets, spoof-proof ids) are in relay/test/.
process.env.DISCONNECT_GRACE = "5000"; // before rooms.js reads it

import test from "node:test";
import assert from "node:assert/strict";

import { Hub, MsgConn } from "../platform/server/hub.js";
import { Room } from "../platform/server/rooms.js";
import { loadEchoGame } from "./fixtures/echo-game.js";
import { wire } from "../platform/server/net.js";
import { MSG } from "../shared/protocol.js";

/** A remote phone as a MsgConn; `kind` relay or rtc, `ip` the address the relay saw (phone-open). */
function phone(hub, id, kind = "relay", ip = "203.0.113.5") {
  /** @type {any[]} */ const sent = [];
  const conn = new MsgConn({ id, kind, via: { remote: true, ip }, send: (f) => sent.push(f) });
  hub.attach(conn);
  const errs = () => sent.filter((f) => f.ev === "join-err").map((f) => f.data.reason);
  return { conn, sent, errs, got: (/** @type {string} */ ev) => sent.filter((f) => f.ev === ev), say: (/** @type {string} */ ev, /** @type {any} */ data) => conn.receive({ ev, data }) };
}

async function boot() {
  const echo = /** @type {any} */ (await loadEchoGame());
  /** @type {any[]} */ const inputs = [], actions = [];
  const def = { ...echo, createGame: (/** @type {any} */ ctx) => {
    const g = echo.createGame(ctx);
    const { onInput, onAction } = g;
    g.onInput = (/** @type {any} */ p, /** @type {any} */ i) => { inputs.push(i); return onInput.call(g, p, i); };
    g.onAction = (/** @type {any} */ p, /** @type {any} */ id, /** @type {any} */ d) => { actions.push({ id, d }); return onAction.call(g, p, id, d); };
    return g;
  } };
  const hub = new Hub();
  const room = new Room(hub);
  /** @type {any[]} */ const online = [], wifi = [], rtcCalls = [];
  wire({
    hub, room, games: new Map([["echo-game", def]]), roomInfo: async () => ({ code: room.code }),
    online: { set: async (on) => { online.push(on); } }, wifi: { handle: async (p) => { wifi.push(p); return null; } },
  });
  hub.rtc = { ipFor: (id) => ({ "c-ann": "203.0.113.5", "c-bob": "203.0.113.6" })[id] || (id.startsWith("c-g") ? "203.0.113.77" : null), signalOut: (to, data) => rtcCalls.push({ to, data }), path: () => {} };
  const host = new MsgConn({ id: "host", kind: "lan", send() {} });
  Object.assign(host.handshake, { address: "127.0.0.1", headers: { host: "localhost:5252" } });
  hub.attach(host);
  host.receive({ ev: "hello", data: {} });
  assert.equal(room.hostSocketId, "host");
  const close = () => { room.endGame(); for (const t of room._grace.values()) clearTimeout(t); room._grace.clear(); };
  const join = (/** @type {ReturnType<typeof phone>} */ p, /** @type {string} */ name, /** @type {string} */ token) => p.say("join", { code: room.code, name, token });
  /** an rtc phone the way the screen page bridges it: rtc-up from the host conn, frames via rtc-msg */
  const rtcPhone = (/** @type {string} */ cid) => {
    host.receive({ ev: MSG.RTC_UP, data: { cid } });
    const conn = hub.get("rtc:" + cid);
    assert.ok(conn, "bridged");
    return { conn: /** @type {MsgConn} */ (conn), say: (/** @type {string} */ ev, /** @type {any} */ data) => host.receive({ ev: MSG.RTC_MSG, data: { cid, frame: { ev, data } } }) };
  };
  return { hub, room, host, def, inputs, actions, online, wifi, rtcCalls, close, join, rtcPhone };
}

test("the name filter applies to joins over relay and rtc, not only lan", async () => {
  const b = await boot();
  try {
    const r = phone(b.hub, "relay:x");
    r.say("join", { code: b.room.code, name: "f.u.c.k", token: "t-r" });
    assert.deepEqual(r.errs(), ["pick another name"]);
    const t = b.rtcPhone("c-ann");
    t.say("join", { code: b.room.code, name: "xxSh1txx", token: "t-t" });
    assert.equal(b.room.players.size, 0, "neither was seated");
    b.join(r, "Ann", "t-r2");
    assert.equal(b.room.players.size, 1, "a clean name still joins");
  } finally { b.close(); }
});

test("a remote first joiner is admin; a remote admin can't kick a human but may remove a bot", async () => {
  const b = await boot();
  try {
    const ann = phone(b.hub, "relay:a", "relay", "203.0.113.5"), bob = phone(b.hub, "relay:b", "relay", "203.0.113.6");
    b.join(ann, "Ann", "t-ann"); b.join(bob, "Bob", "t-bob");
    assert.equal(b.room.adminId(), b.room.players.get("t-ann")?.id);
    ann.say("kick", { playerId: b.room.players.get("t-bob")?.id });
    assert.ok(b.room.players.has("t-bob"), "admin can't kick a human");
    assert.equal(b.room.banned.size, 0);
    bob.say("kick", { playerId: b.room.players.get("t-ann")?.id });
    assert.ok(b.room.players.has("t-ann"), "nor can a plain player");
    ann.say("add-bot", {});
    const bot = [...b.room.players.values()].find((p) => p.bot);
    assert.ok(bot, "admin adds a bot");
    ann.say("kick", { playerId: bot.id });
    assert.ok(![...b.room.players.values()].some((p) => p.bot), "and removes it");
  } finally { b.close(); }
});

test("the big screen blocks a relay or rtc player: that phone stays out on every path, its neighbours don't", async () => {
  const b = await boot();
  try {
    const ann = phone(b.hub, "relay:a", "relay", "203.0.113.5");
    b.join(ann, "Ann", "t-ann");
    const bob = b.rtcPhone("c-bob"); // rtc ip comes from phone-open via hub.rtc.ipFor
    bob.say("join", { code: b.room.code, name: "Bob", token: "t-bob" });
    assert.equal(b.room.players.get("t-bob")?.ip, "203.0.113.6", "rtc via.ip is the phone-open address");
    let annClosed = false, bobClosed = false;
    ann.conn.onClose(() => { annClosed = true; }); bob.conn.onClose(() => { bobClosed = true; });
    b.host.receive({ ev: "kick", data: { playerId: b.room.players.get("t-ann")?.id, block: true } });
    b.host.receive({ ev: "kick", data: { playerId: b.room.players.get("t-bob")?.id, block: true } });
    await new Promise((r) => setTimeout(r, 700)); // told first, cut off a moment later
    assert.ok(annClosed && bobClosed, "both conns closed");
    assert.deepEqual([...b.room.banned].sort(), ["t-ann", "t-bob"]);
    // straight back with the same token: relay-kicked over rtc, rtc-kicked over relay, and over the same kind
    const back1 = b.rtcPhone("c-ann"); // ann's address again, but now arriving over rtc
    back1.say("join", { code: b.room.code, name: "Ann", token: "t-ann" });
    const back2 = phone(b.hub, "relay:b2", "relay", "203.0.113.6");
    b.join(back2, "Bob", "t-bob");
    const back3 = phone(b.hub, "relay:a2", "relay", "203.0.113.5");
    b.join(back3, "Ann", "t-ann");
    assert.match(back2.errs()[0], /come back/);
    assert.match(back3.errs()[0], /come back/);
    assert.equal(b.room.players.size, 0, "nobody got back in");
    const other = phone(b.hub, "relay:o", "relay", "203.0.113.5");
    b.join(other, "Oli", "t-oli");
    assert.equal(b.room.players.size, 1, "another phone behind Ann's address still joins");
  } finally { b.close(); }
});

test("wrong codes from a relay or rtc conn are counted per address (via.remote) and then block even the right code", async () => {
  const b = await boot();
  try {
    // a malicious phone can send any JOIN frame; new conns (fresh per-conn limiter) don't reset the address bucket
    for (let k = 0; k < 4; k++) {
      const p = k % 2 ? phone(b.hub, "relay:g" + k, "relay", "203.0.113.77") : b.rtcPhone("c-g" + k);
      for (let i = 0; i < 4; i++) p.conn.receive({ ev: "join", data: { code: "ZZZZZZ", name: "g", token: `g${k}-${i}` } });
    }
    const spent = phone(b.hub, "relay:final", "relay", "203.0.113.77");
    b.join(spent, "Gus", "t-gus");
    assert.match(spent.errs().at(-1) || "", /too many attempts/, "the right code from the same address is throttled");
    assert.ok(!b.room.players.has("t-gus"));
    const fine = phone(b.hub, "relay:fine", "relay", "198.51.100.2");
    b.join(fine, "Fay", "t-fay");
    assert.ok(b.room.players.has("t-fay"), "another address is fine");
  } finally { b.close(); }
});

test("an input flood over a relay conn is dropped after the bucket; action strings are capped at 200", async () => {
  const b = await boot();
  try {
    const ann = phone(b.hub, "relay:a", "relay"), bob = phone(b.hub, "relay:b", "relay", "203.0.113.6");
    b.join(ann, "Ann", "t-ann"); b.join(bob, "Bob", "t-bob");
    b.room.startGame(b.def);
    clearInterval(/** @type {any} */ (b.room._timer));
    b.inputs.length = 0;
    for (let i = 0; i < 1000; i++) ann.say("input", { dx: 1, dy: 0 });
    assert.ok(b.inputs.length >= 80 && b.inputs.length <= 100, `burst only: ${b.inputs.length}`);
    // the flood on ann doesn't starve bob (per-conn buckets)
    const before = b.inputs.length;
    bob.say("input", { dx: 1, dy: 0 });
    assert.equal(b.inputs.length, before + 1);
    b.actions.length = 0;
    ann.say("action", { id: "tap", data: "x".repeat(5000) });
    assert.equal(b.actions.at(-1)?.d.length, 200, "relay");
    const r = b.rtcPhone("c-ann");
    r.say("join", { code: b.room.code, name: "Rae", token: "t-rae" });
    r.say("action", { id: "tap", data: "y".repeat(5000) });
    assert.equal(b.actions.at(-1)?.d.length, 200, "rtc");
    for (let i = 0; i < 500; i++) ann.say("action", { id: "tap" });
    assert.ok(b.actions.length < 50, `action flood limited: ${b.actions.length}`);
  } finally { b.close(); }
});

test("a phone over relay or rtc can't send host-only messages (rtc-*, wifi, online, hello)", async () => {
  const b = await boot();
  try {
    const sneaky = phone(b.hub, "relay:s");
    b.join(sneaky, "Sam", "t-sam");
    const rt = b.rtcPhone("c-ann");
    rt.say("join", { code: b.room.code, name: "Rae", token: "t-rae" });
    for (const [ev, data] of /** @type {[string, any][]} */ ([
      [MSG.RTC_UP, { cid: "evil" }], [MSG.RTC_MSG, { cid: "c-ann", frame: { ev: "join", data: { code: b.room.code, name: "Zed", token: "t-zed" } } }],
      [MSG.RTC_SIGNAL_OUT, { to: "c-ann", data: { sdp: "x" } }], [MSG.RTC_DOWN, { cid: "c-ann" }],
      [MSG.WIFI, { ssid: "home", password: "hunter2", enabled: true }], [MSG.ONLINE, { on: true }], [MSG.ONLINE, { on: false }],
    ])) { sneaky.say(ev, data); rt.say(ev, data); }
    for (const p of [sneaky, rt]) p.conn.receive({ ev: "hello", data: {} });
    assert.deepEqual(b.online, [], "online is host-only");
    assert.deepEqual(b.wifi, [], "wifi is host-only (and so the password never leaves the host)");
    assert.deepEqual(b.rtcCalls, [], "no signalling from a phone");
    assert.equal(b.hub.get("rtc:evil"), undefined);
    assert.equal(b.room.hostSocketId, "host");
    assert.ok(b.hub.get("rtc:c-ann"), "its own channel is still up");
    assert.ok(!b.room.players.has("t-zed"));
    // while the real host conn can
    b.host.receive({ ev: MSG.ONLINE, data: { on: true } });
    assert.deepEqual(b.online, [true]);
  } finally { b.close(); }
});

test("the host never logs player names or addresses (console during join, play and kick over relay + rtc)", async () => {
  const b = await boot();
  const seen = [];
  const orig = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const k of /** @type {const} */ (["log", "info", "warn", "error"])) console[k] = (...a) => { seen.push(a.map(String).join(" ")); };
  try {
    const ann = phone(b.hub, "relay:a", "relay", "203.0.113.55");
    b.join(ann, "Zorbaxia", "t-ann");
    const r = b.rtcPhone("c-bob");
    r.say("join", { code: b.room.code, name: "Quillon", token: "t-bob" });
    ann.say("join", { code: "WRONG1", name: "Mallory", token: "x" });
    b.room.startGame(b.def);
    clearInterval(/** @type {any} */ (b.room._timer));
    b.host.receive({ ev: "kick", data: { playerId: b.room.players.get("t-ann")?.id } });
  } finally { Object.assign(console, orig); b.close(); }
  const all = seen.join("\n");
  assert.ok(!/Zorbaxia|Quillon|Mallory|203\.0\.113/.test(all), all);
});
