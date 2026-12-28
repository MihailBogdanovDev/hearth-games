// Admin phone (docs/20 §2, #172): the earliest-joined human may run the lobby from their phone.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { Room } from "../platform/server/rooms.js";
import { hubFromIo } from "../platform/server/hub.js";
import { wire } from "../platform/server/net.js";

const fakeIo = /** @type {any} */ ({ to: () => ({ emit() {} }) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("adminId: the earliest-joined human; bots never; null when empty", () => {
  const room = new Room(fakeIo);
  assert.equal(room.adminId(), null);
  room.addBot();
  assert.equal(room.adminId(), null, "a bot is never admin");
  room.join("ann", "s1", "Ann"); room.join("bob", "s2", "Bob");
  assert.equal(room.adminId(), room.players.get("ann")?.id); // a public id, never the token
});

test("adminId: kept through the grace window, handed to the next human when released", () => {
  const room = new Room(fakeIo);
  room.graceMs = 1e9;
  room.join("ann", "s1", "Ann"); room.join("bob", "s2", "Bob");
  const ann = room.players.get("ann")?.id, bob = room.players.get("bob")?.id;
  room.markDisconnected("s1");
  assert.equal(room.adminId(), ann, "a blip keeps the role");
  room._expire("ann");
  assert.equal(room.adminId(), bob);
  for (const t of room._grace.values()) clearTimeout(t);
});

function fakeDef(id = "fake", minPlayers = 2) {
  return /** @type {any} */ ({
    manifest: { id, name: "Fake", minPlayers, maxPlayers: 8, bots: true },
    controls: { stick: true, buttons: [] },
    createGame: () => ({ onPlayerJoin() {}, onPlayerLeave() {}, onInput() {}, onAction() {}, tick() {}, getState: () => ({}) }),
  });
}

async function boot() {
  const httpServer = createServer();
  const io = new Server(httpServer);
  const room = new Room(hubFromIo(io));
  const games = new Map([["fake", fakeDef()]]);
  wire({ hub: room.hub, room, games, roomInfo: async () => ({ code: room.code }) });
  const port = await new Promise((res) => httpServer.listen(0, () => res(/** @type {any} */ (httpServer.address()).port)));
  const socks = [];
  const sockWith = (/** @type {any} */ opts) => { const s = connect(`http://localhost:${port}`, { forceNew: true, ...opts }); socks.push(s); return s; };
  const sock = () => sockWith({});
  const host = sock();
  await new Promise((r) => { host.on("room", r); host.emit("hello"); });
  const close = () => { room.endGame(); for (const t of room._grace.values()) clearTimeout(t); room._grace.clear(); socks.forEach((s) => s.close()); io.close(); httpServer.close(); };
  return { room, host, sock, sockWith, close };
}
/** @param {any} s @param {string} code @param {string} token */
const joinAs = (s, code, token) => new Promise((r) => { s.on("joined", r); s.emit("join", { code, name: token, token }); });

test("lobby broadcasts carry the admin id and the game shelf", async () => {
  const b = await boot();
  try {
    const ann = b.sock(), seen = [];
    ann.on("lobby", (m) => seen.push(m));
    await joinAs(ann, b.room.code, "ann");
    await wait(60);
    const last = seen.at(-1);
    assert.equal(last.admin, b.room.players.get("ann")?.id);
    assert.deepEqual(last.games.map((g) => g.id), ["fake"]);
  } finally { b.close(); }
});

test("the admin phone can add a bot, start a game and end it", async () => {
  const b = await boot();
  try {
    const ann = b.sock();
    await joinAs(ann, b.room.code, "ann");
    ann.emit("add-bot", {}); await wait(60);
    assert.ok(b.room.players.has("bot:1"));
    ann.emit("start", { id: "fake" }); await wait(60);
    assert.equal(b.room.status, "playing");
    ann.emit("end"); await wait(60);
    assert.equal(b.room.status, "lobby");
  } finally { b.close(); }
});

test("a non-admin phone can't start, end or add bots; its requests change nothing", async () => {
  const b = await boot();
  try {
    const ann = b.sock(), bob = b.sock();
    await joinAs(ann, b.room.code, "ann");
    await joinAs(bob, b.room.code, "bob");
    bob.emit("start", { id: "fake" }); bob.emit("add-bot", {}); await wait(60);
    assert.equal(b.room.status, "lobby");
    assert.equal(b.room.players.size, 2);
    b.host.emit("start", { id: "fake" }); await wait(60);
    bob.emit("end"); await wait(60);
    assert.equal(b.room.status, "playing", "only the host or admin ends a game");
  } finally { b.close(); }
});

test("the admin may remove bots but never kick a human", async () => {
  const b = await boot();
  try {
    const ann = b.sock(), bob = b.sock();
    await joinAs(ann, b.room.code, "ann");
    await joinAs(bob, b.room.code, "bob");
    ann.emit("add-bot", {}); await wait(60);
    ann.emit("kick", { playerId: b.room.players.get("bob")?.id }); await wait(60);
    assert.ok(b.room.players.has("bob"));
    ann.emit("kick", { playerId: "bot:1" }); await wait(60);
    assert.ok(!b.room.players.has("bot:1"));
  } finally { b.close(); }
});

test("an admin's start error goes back to the admin phone", async () => {
  const b = await boot();
  try {
    const ann = b.sock(), errs = [];
    ann.on("join-err", (e) => errs.push(e.reason));
    await joinAs(ann, b.room.code, "ann");
    ann.emit("start", { id: "fake" }); await wait(60); // needs 2 players, has 1
    assert.equal(b.room.status, "lobby");
    assert.equal(errs.length, 1);
  } finally { b.close(); }
});

test("starting a removed game id gets an error, not a crash; the room stays in the lobby", async () => {
  const b = await boot();
  try {
    const ann = b.sock(), errs = [];
    ann.on("join-err", (e) => errs.push(e.reason));
    await joinAs(ann, b.room.code, "ann");
    ann.emit("start", { id: "tug" }); await wait(60);
    assert.equal(b.room.status, "lobby");
    assert.deepEqual(errs, ['no game "tug"']);
  } finally { b.close(); }
});

test("the lobby never reveals rejoin tokens: copying the admin's public id can't hijack the admin (review C1)", async () => {
  const b = await boot();
  try {
    const ann = b.sock(), mal = b.sock(), seen = [];
    ann.on("lobby", (m) => seen.push(m));
    const j = /** @type {any} */ (await joinAs(ann, b.room.code, "ann-secret-token"));
    await wait(60);
    const pub = seen.at(-1).admin;
    assert.ok(pub && pub !== "ann-secret-token", "admin is a public id, not the token");
    assert.equal(j.id, pub, "the phone learns its own public id");
    assert.ok(seen.at(-1).players.every((p) => p.id !== "ann-secret-token"), "no token in the roster");
    await joinAs(mal, b.room.code, pub); // Mallory replays the public id as a token
    mal.emit("start", { id: "fake" }); mal.emit("add-bot", {}); await wait(80);
    assert.equal(b.room.status, "lobby");
    assert.equal(b.room.adminId(), pub, "ann is still admin");
    assert.equal(b.room.player(ann.id)?.token, "ann-secret-token", "ann still owns her player");
  } finally { b.close(); }
});

// ---- sharing online (npm run share): tunnel players (they arrive with X-Forwarded-For) ----
const sockVia = (b, ip) => b.sockWith({ extraHeaders: { "x-forwarded-for": ip } });

test("the first joiner is admin even when online (remote); a second remote phone is not (docs/23 §8)", async () => {
  const b = await boot();
  try {
    const first = sockVia(b, "203.0.113.9"), second = sockVia(b, "203.0.113.10"), errs = [];
    first.on("join-err", (e) => errs.push(e.reason));
    await joinAs(first, b.room.code, "first-token");
    await joinAs(second, b.room.code, "second-token");
    assert.equal(b.room.adminId(), b.room.players.get("first-token")?.id);
    second.emit("start", { id: "fake" }); second.emit("add-bot", {}); await wait(60);
    assert.equal(b.room.status, "lobby", "the second remote phone can't start");
    assert.equal(b.room.players.size, 2, "nor add a bot");
    first.emit("start", { id: "fake" }); await wait(60);
    assert.equal(b.room.status, "playing", "the remote first joiner can start");
    first.emit("kick", { playerId: b.room.players.get("second-token")?.id }); await wait(60);
    assert.ok(b.room.players.has("second-token"), "a remote admin still can't kick a human");
    first.emit("end"); await wait(60);
    assert.equal(b.room.status, "lobby");
  } finally { b.close(); }
});

test("admin passes to the next earliest human (a local phone) when the remote admin releases", async () => {
  const b = await boot();
  try {
    const r = sockVia(b, "203.0.113.9"), ann = b.sock();
    await joinAs(r, b.room.code, "r-token"); await joinAs(ann, b.room.code, "ann");
    b.room.graceMs = 40; r.close(); await wait(150); // the grace window runs out: the remote admin is released
    assert.equal(b.room.adminId(), b.room.players.get("ann")?.id);
  } finally { b.close(); }
});

/** Resolves with "joined" or the refusal, whenever the answer comes. @param {any} s @param {string} code @param {string} token @returns {Promise<string>} */
const tryJoin = (s, code, token) => new Promise((r) => {
  s.on("joined", () => r("joined")); s.on("join-err", (/** @type {any} */ e) => r(e.reason));
  s.emit("join", { code, name: token, token });
});
/** The big screen blocks a seated phone; resolves once that phone is cut off. @param {any} b @param {any} s @param {string} token */
const kick = (b, s, token, block = true) => new Promise((r) => { s.on("disconnect", r); b.host.emit("kick", { playerId: b.room.players.get(token)?.id, block }); });
const until = async (/** @type {() => boolean} */ ok) => { while (!ok()) await wait(5); };

test("a blocked tunnel phone can't come straight back, from any address", async () => {
  const b = await boot();
  try {
    const s1 = sockVia(b, "203.0.113.9");
    await joinAs(s1, b.room.code, "tok-1");
    await kick(b, s1, "tok-1");
    assert.match(await tryJoin(sockVia(b, "203.0.113.9"), b.room.code, "tok-1"), /come back/);
    assert.match(await tryJoin(sockVia(b, "198.51.100.7"), b.room.code, "tok-1"), /come back/, "nor over mobile data");
    assert.equal(b.room.players.size, 0);
  } finally { b.close(); }
});

test("two phones behind one address: blocking one leaves the other seated, and a third can still join", async () => {
  const b = await boot();
  try {
    const home = "203.0.113.9", ann = sockVia(b, home), bob = sockVia(b, home);
    await joinAs(ann, b.room.code, "ann"); await joinAs(bob, b.room.code, "bob");
    await kick(b, ann, "ann");
    assert.ok(b.room.players.get("bob")?.connected, "the neighbour keeps playing");
    assert.equal(await tryJoin(sockVia(b, home), b.room.code, "bob"), "joined", "and may reconnect");
    assert.equal(await tryJoin(sockVia(b, home), b.room.code, "cat"), "joined", "a new phone on the same Wi-Fi is welcome");
    assert.match(await tryJoin(sockVia(b, home), b.room.code, "ann"), /come back/);
  } finally { b.close(); }
});

test("removing a phone that already lost its connection only frees the seat: it may come back", async () => {
  const b = await boot();
  try {
    const home = "203.0.113.9", ann = sockVia(b, home);
    await joinAs(ann, b.room.code, "ann");
    ann.close();
    await until(() => b.room.players.get("ann")?.connected === false);
    b.host.emit("kick", { playerId: b.room.players.get("ann")?.id });
    await until(() => !b.room.players.has("ann"));
    assert.equal(await tryJoin(sockVia(b, home), b.room.code, "bob"), "joined");
    assert.equal(await tryJoin(sockVia(b, home), b.room.code, "ann"), "joined");
  } finally { b.close(); }
});

test("online: guessing room codes is throttled per internet address (review #4)", async () => {
  const b = await boot();
  try {
    const errs = []; // an attacker spreads guesses over fresh sockets to dodge the per-socket limit
    for (let k = 0; k < 3; k++) {
      const guesser = sockVia(b, "203.0.113.50");
      guesser.on("join-err", (e) => errs.push(e.reason));
      for (let i = 0; i < 4; i++) guesser.emit("join", { code: "ZZZZ", name: "g", token: `g${k}-${i}` });
    }
    await wait(200);
    assert.ok(errs.some((e) => /too many/.test(e)), JSON.stringify(errs.slice(-3)));
    const fresh = sockVia(b, "203.0.113.50"), errs2 = [];
    fresh.on("join-err", (e) => errs2.push(e.reason));
    fresh.emit("join", { code: b.room.code, name: "g", token: "g-right" }); await wait(80);
    assert.ok(!b.room.players.has("g-right"), "a new socket from the same address is still throttled");
    const someoneElse = sockVia(b, "198.51.100.7");
    await joinAs(someoneElse, b.room.code, "ok-1");
    assert.ok(b.room.players.has("ok-1"));
  } finally { b.close(); }
});

test("room codes are 6 characters when sharing online", () => {
  assert.equal(new Room(fakeIo, { codeLength: 6 }).code.length, 6);
  assert.equal(new Room(fakeIo).code.length, 4);
});
