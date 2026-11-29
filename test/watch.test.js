// Docs/22: Play online toggle is host-only, /watch viewers are read-only and share the code-guess buckets,
// every join name goes through the filter, and a seated phone survives the re-code.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { Room } from "../platform/server/rooms.js";
import { hubFromIo } from "../platform/server/hub.js";
import { wire } from "../platform/server/net.js";

const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));

async function rig() {
  const httpServer = createServer(), io = new Server(httpServer), room = new Room(hubFromIo(io));
  const games = new Map([["fake", /** @type {any} */ ({ manifest: { id: "fake", name: "F", minPlayers: 1, maxPlayers: 8 }, controls: { stick: true, buttons: [] },
    createGame: () => ({ onPlayerJoin() {}, onPlayerLeave() {}, onInput() {}, onAction() {}, tick() {}, getState: () => ({}) }) })]]);
  room.graceMs = 50;
  const asked = [];
  const online = { set: async (/** @type {boolean} */ on) => { asked.push(on); } };
  wire({ hub: room.hub, room, games, roomInfo: async () => ({ code: room.code }), online });
  const port = await new Promise((res) => httpServer.listen(0, () => res(/** @type {any} */ (httpServer.address()).port)));
  const url = `http://localhost:${port}`, clients = [];
  /** @param {object} [headers] */
  const open = (headers) => { const c = connect(url, { forceNew: true, extraHeaders: headers }); clients.push(c); return c; };
  const remote = (n = 1) => open({ "x-forwarded-for": `203.0.113.${n}` });
  const next = (c, ev) => new Promise((r) => c.once(ev, r));
  const host = open(); host.emit("hello"); await next(host, "room");
  return { room, asked, open, remote, next, host, done() { room.endGame(); clients.forEach((c) => c.close()); io.close(); httpServer.close(); } };
}

test("only the host screen can switch Play online", async () => {
  const t = await rig();
  try {
    t.host.emit("online", { on: true });
    await tick();
    assert.deepEqual(t.asked, [true]);
    const phone = t.remote(); phone.emit("join", { code: t.room.code, name: "Ann", token: "a" }); await t.next(phone, "joined");
    phone.emit("online", { on: false });
    const viewer = t.remote(2); viewer.emit("hello", { watch: true, code: t.room.code }); await t.next(viewer, "room");
    viewer.emit("online", { on: false });
    await tick();
    assert.deepEqual(t.asked, [true], "a player and a viewer are ignored");
  } finally { t.done(); }
});

test("a remote viewer with the right code gets the room read-only; the wrong code is refused", async () => {
  const t = await rig();
  try {
    const bad = t.remote(3); bad.emit("hello", { watch: true, code: "NOPE" });
    assert.match((await t.next(bad, "join-err")).reason, /wrong room code/);
    const v = t.remote(4); v.emit("hello", { watch: true, code: t.room.code.toLowerCase() });
    const info = await t.next(v, "room");
    assert.equal(info.code, t.room.code);
    assert.equal(info.watch, true);
    assert.notEqual(t.room.hostSocketId, v.id, "never host");
    // read-only: can't start, kick or add a bot
    t.room.join("ann", "s1", "Ann");
    v.emit("start", { id: "fake" }); v.emit("kick", { playerId: t.room.roster()[0].id }); v.emit("add-bot");
    await tick();
    assert.equal(t.room.status, "lobby");
    assert.equal(t.room.players.size, 1);
    // but hears the room
    const got = t.next(v, "lobby"); t.room.broadcastLobby();
    assert.equal((await got).players.length, 1);
  } finally { t.done(); }
});

test("a watch hello never takes over the host, even from this computer", async () => {
  const t = await rig();
  try {
    const before = t.room.hostSocketId;
    const local = t.open(); local.emit("hello", { watch: true, code: t.room.code }); await t.next(local, "room");
    assert.equal(t.room.hostSocketId, before);
  } finally { t.done(); }
});

test("at most 8 viewers; a slot frees when one leaves", async () => {
  const t = await rig();
  try {
    const vs = [];
    for (let i = 0; i < 8; i++) { const v = t.remote(10 + i); v.emit("hello", { watch: true, code: t.room.code }); await t.next(v, "room"); vs.push(v); }
    const ninth = t.remote(30); ninth.emit("hello", { watch: true, code: t.room.code });
    assert.match((await t.next(ninth, "join-err")).reason, /too many/);
    vs[0].close(); await tick();
    ninth.emit("hello", { watch: true, code: t.room.code });
    assert.equal((await t.next(ninth, "room")).code, t.room.code);
  } finally { t.done(); }
});

test("wrong watch codes drain the same per-address guess bucket as phone joins", async () => {
  const t = await rig();
  try {
    const a = t.remote(40), reasons = [];
    a.on("join-err", (e) => reasons.push(e.reason));
    for (let i = 0; i < 9; i++) { a.emit("hello", { watch: true, code: "NOPE" + i }); await tick(30); }
    // join limiter is per socket (5 burst); use the guess bucket from fresh sockets of the same address
    const b = t.remote(40); b.on("join-err", (e) => reasons.push(e.reason));
    for (let i = 0; i < 5; i++) { b.emit("join", { code: "NOPE" + i, name: "X" }); await tick(30); }
    assert.ok(reasons.some((r) => /try again in a minute/.test(r)), reasons.join("|"));
    const c = t.remote(40); c.emit("hello", { watch: true, code: t.room.code });
    assert.match((await t.next(c, "join-err")).reason, /try again in a minute/, "even the right code waits");
  } finally { t.done(); }
});

test("join names go through the filter", async () => {
  const t = await rig();
  try {
    const p = t.open(); p.emit("join", { code: t.room.code, name: "sh1t", token: "t1" });
    assert.equal((await t.next(p, "join-err")).reason, "pick another name");
    assert.equal(t.room.players.size, 0);
    p.emit("join", { code: t.room.code, name: "Ann", token: "t1" });
    await t.next(p, "joined");
    assert.equal(t.room.players.size, 1);
  } finally { t.done(); }
});

test("a seated phone resumes with its old code after the room is re-coded; a stranger cannot", async () => {
  const t = await rig();
  try {
    const old = t.room.code;
    const p = t.open(); p.emit("join", { code: old, name: "Ann", token: "tok1" }); await t.next(p, "joined");
    t.room.recode(6);
    assert.equal(t.room.code.length, 6);
    const again = t.open(); again.emit("join", { code: old, name: "Ann", token: "tok1" });
    await t.next(again, "joined");
    const stranger = t.open(); stranger.emit("join", { code: old, name: "Bob", token: "tok2" });
    assert.match((await t.next(stranger, "join-err")).reason, /wrong room code/);
    assert.equal(t.room.players.size, 1);
  } finally { t.done(); }
});

test("recode only lengthens, never shortens", () => {
  const room = new Room(/** @type {any} */ ({}), { codeLength: 6 });
  const c = room.code; room.recode(6); room.recode(4);
  assert.equal(room.code, c);
});
