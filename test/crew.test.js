// Characters and reactions (docs/40 §5, §6): one list of six, picked in the lobby, never missing in a game.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { CREW, CREW_IDS, isCrew, freeCrew, REACTIONS, REACT_GAP_MS } from "../shared/crew.js";
import { MSG } from "../shared/protocol.js";
import { Room } from "../platform/server/rooms.js";
import { hubFromIo } from "../platform/server/hub.js";
import { wire } from "../platform/server/net.js";
import { LIMITS, makeLimiter } from "../platform/server/ratelimit.js";

const fakeIo = /** @type {any} */ ({ to: () => ({ emit() {} }) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeDef() {
  const seen = { joins: /** @type {any[]} */ ([]), ctx: /** @type {any} */ (null) };
  const def = /** @type {any} */ ({
    manifest: { id: "fake", name: "Fake", minPlayers: 1, maxPlayers: 8, bots: true },
    controls: { stick: true, buttons: [] },
    createGame: (ctx) => {
      seen.ctx = ctx;
      return { onPlayerJoin: (p) => seen.joins.push(p), onPlayerLeave() {}, onInput() {}, onAction() {}, tick() {}, getState: () => ({}) };
    },
  });
  return { def, seen };
}
const stop = (/** @type {Room} */ room) => { room.endGame(); for (const t of room._grace.values()) clearTimeout(t); };
const rec = (/** @type {Room} */ room, /** @type {string} */ token) => /** @type {any} */ (room.players.get(token));

test("the list: six characters and four reactions, in order", () => {
  assert.deepEqual(CREW_IDS, ["snaps", "dart", "riot", "ringo", "silk", "christy"]);
  assert.deepEqual(CREW.map((c) => c.name), ["Snaps", "Dart", "Riot", "Ringo", "Silk", "Christy"]);
  assert.deepEqual(REACTIONS, ["wave", "cheer", "dance", "taunt"]);
  assert.equal(REACT_GAP_MS, 1000);
});

test("isCrew: only the six strings", () => {
  for (const id of CREW_IDS) assert.equal(isCrew(id), true);
  for (const bad of ["nobody", "__proto__", "constructor", "Snaps", "", null, undefined, 0, {}, ["snaps"], { toString: () => "snaps" }]) assert.equal(isCrew(bad), false);
});

test("freeCrew: the first one nobody has, else the least used", () => {
  assert.equal(freeCrew([]), "snaps");
  assert.equal(freeCrew(["snaps", null]), "dart");
  assert.equal(freeCrew(CREW_IDS), "snaps");
  assert.equal(freeCrew([...CREW_IDS, "snaps"]), "dart");
});

test("setChar: known ids in the lobby only; twins allowed", () => {
  const room = new Room(fakeIo);
  room.join("ann", "s1", "Ann"); room.join("bob", "s2", "Bob");
  assert.deepEqual(room.roster().map((p) => p.char), [null, null]);
  assert.equal(room.setChar(rec(room, "ann"), "riot"), true);
  for (const bad of ["nobody", null, {}, "__proto__", ["dart"]]) assert.equal(room.setChar(rec(room, "ann"), bad), false);
  assert.equal(room.setChar(rec(room, "bob"), "riot"), true);
  assert.deepEqual(room.roster().map((p) => p.char), ["riot", "riot"]);
  room.startGame(fakeDef().def);
  try {
    assert.equal(room.setChar(rec(room, "ann"), "dart"), false);
    assert.equal(rec(room, "ann").char, "riot");
  } finally { stop(room); }
});

test("a bot has a free character at once", () => {
  const room = new Room(fakeIo);
  room.join("ann", "s1", "Ann");
  room.setChar(rec(room, "ann"), "snaps");
  room.addBot(); room.addBot();
  assert.deepEqual(room.roster().map((p) => p.char), ["snaps", "dart", "riot"]);
});

test("startGame: nobody is without one; remembered first, else free; games never see it missing", () => {
  const room = new Room(fakeIo), { def, seen } = fakeDef();
  room.join("ann", "s1", "Ann"); // an old page: sends none
  room.join("bob", "s2", "Bob", undefined, "snaps");
  room.join("cat", "s3", "Cat", undefined, "__proto__");
  assert.deepEqual(room.roster().map((p) => p.char), [null, null, null], "remembering is not picking");
  room.startGame(def);
  try {
    assert.deepEqual(room.roster().map((p) => p.char), ["dart", "snaps", "riot"]);
    assert.deepEqual(seen.joins.map((p) => p.char), ["dart", "snaps", "riot"]);
    assert.deepEqual(seen.ctx.players().map((p) => p.char), ["dart", "snaps", "riot"]);
  } finally { stop(room); }
});

test("a join mid-game gets one before onPlayerJoin", () => {
  const room = new Room(fakeIo), { def, seen } = fakeDef();
  room.join("ann", "s1", "Ann");
  room.startGame(def);
  try {
    room.join("bob", "s2", "Bob", undefined, "silk");
    room.join("cat", "s3", "Cat");
    assert.deepEqual(seen.joins.map((p) => p.char), ["snaps", "silk", "dart"]);
  } finally { stop(room); }
});

test("the character survives a disconnect and rejoin", () => {
  const room = new Room(fakeIo);
  room.graceMs = 1e9;
  room.join("ann", "s1", "Ann");
  room.setChar(rec(room, "ann"), "christy");
  room.markDisconnected("s1");
  room.join("ann", "s9", "Ann", undefined, "dart");
  assert.equal(rec(room, "ann").char, "christy");
  stop(room);
});

test("react: one a second, known ids, lobby only", () => {
  const room = new Room(fakeIo);
  room.join("ann", "s1", "Ann");
  const ann = rec(room, "ann");
  assert.equal(room.react(ann, "wave", 0), true);
  assert.equal(room.react(ann, "cheer", 999), false);
  assert.equal(room.react(ann, "cheer", 1000), true);
  for (const bad of ["jump", "__proto__", null, {}, ["wave"]]) assert.equal(room.react(ann, bad, 5000), false);
  room.startGame(fakeDef().def);
  try { assert.equal(room.react(ann, "wave", 9000), false); } finally { stop(room); }
});

async function boot() {
  const httpServer = createServer();
  const io = new Server(httpServer);
  const room = new Room(hubFromIo(io));
  room.graceMs = 10; // closing the sockets must not leave a 12 s timer behind
  wire({ hub: room.hub, room, games: new Map(), roomInfo: async () => ({ code: room.code }) });
  const port = await new Promise((res) => httpServer.listen(0, () => res(/** @type {any} */ (httpServer.address()).port)));
  const socks = /** @type {any[]} */ ([]);
  /** A socket that records what it hears. */
  const sock = () => {
    const s = /** @type {any} */ (connect(`http://localhost:${port}`, { forceNew: true }));
    s.got = []; s.onAny((ev, data) => s.got.push([ev, data])); socks.push(s);
    return s;
  };
  const heard = (s, ev) => s.got.filter(([e]) => e === ev).map(([, d]) => d);
  const host = sock();
  await new Promise((r) => { host.on(MSG.ROOM, r); host.emit(MSG.HELLO); });
  const joinAs = (s, token) => new Promise((r) => { s.on(MSG.JOINED, r); s.emit(MSG.JOIN, { code: room.code, name: token, token }); });
  const close = () => { stop(room); socks.forEach((s) => s.close()); io.close(); httpServer.close(); };
  return { room, host, sock, heard, joinAs, close };
}

test("sockets: a reaction reaches the screens only; a character changes only the sender", async () => {
  const b = await boot();
  try {
    const watcher = b.sock(), ann = b.sock(), bob = b.sock(), stranger = b.sock();
    watcher.emit(MSG.HELLO, { watch: true, code: b.room.code });
    await b.joinAs(ann, "ann"); await b.joinAs(bob, "bob");
    const annId = rec(b.room, "ann").id, bobId = rec(b.room, "bob").id;

    ann.emit(MSG.CHARACTER, { id: "riot", playerId: bobId, token: "bob" });
    stranger.emit(MSG.CHARACTER, { id: "dart" });
    await wait(80);
    assert.deepEqual([rec(b.room, "ann").char, rec(b.room, "bob").char], ["riot", null]);
    assert.deepEqual(b.heard(b.host, MSG.LOBBY).at(-1).players.map((p) => p.char), ["riot", null]);
    assert.deepEqual(b.heard(bob, MSG.LOBBY).at(-1).players.map((p) => p.char), ["riot", null]);

    ann.emit(MSG.REACT, { id: "taunt", playerId: bobId });
    ann.emit(MSG.REACT, { id: "wave" }); // too soon: silently dropped
    ann.emit(MSG.REACT, null);
    stranger.emit(MSG.REACT, { id: "wave" });
    await wait(80);
    for (const s of [b.host, watcher]) assert.deepEqual(b.heard(s, MSG.REACTED), [{ playerId: annId, id: "taunt" }]);
    for (const s of [ann, bob, stranger]) assert.deepEqual(b.heard(s, MSG.REACTED), []);
    assert.deepEqual(b.heard(ann, MSG.JOIN_ERR), []);
  } finally { b.close(); }
});

test("sockets: JOIN's char is remembered, not picked; spam is dropped silently", async () => {
  const b = await boot();
  try {
    const ann = b.sock();
    await new Promise((r) => { ann.on(MSG.JOINED, r); ann.emit(MSG.JOIN, { code: b.room.code, name: "Ann", token: "ann", char: "silk" }); });
    assert.deepEqual([rec(b.room, "ann").char, rec(b.room, "ann").remembered], [null, "silk"]);
    const before = b.heard(b.host, MSG.LOBBY).length;
    for (let i = 0; i < 40; i++) ann.emit(MSG.CHARACTER, { id: i % 2 ? "riot" : "dart" });
    await wait(150);
    const n = b.heard(b.host, MSG.LOBBY).length - before;
    assert.ok(n >= LIMITS.lobby.capacity && n <= LIMITS.lobby.capacity + 2, `${n} broadcasts`);
    assert.deepEqual(b.heard(ann, MSG.JOIN_ERR), []);
  } finally { b.close(); }
});

test("startGame tells everyone the characters it filled in, after GAME_START", () => {
  const sent = /** @type {[string, any][]} */ ([]);
  const room = new Room(/** @type {any} */ ({ to: () => ({ emit: (ev, data) => sent.push([ev, data]) }) }));
  room.join("ann", "s1", "Ann");
  room.startGame(fakeDef().def);
  try {
    const evs = sent.map(([ev]) => ev).filter((ev) => ev === MSG.GAME_START || ev === MSG.LOBBY);
    assert.deepEqual(evs, [MSG.GAME_START, MSG.LOBBY]);
    const lobby = sent.find(([ev]) => ev === MSG.LOBBY)?.[1];
    assert.deepEqual([lobby.status, lobby.players[0].char], ["playing", "snaps"]);
  } finally { stop(room); }
});

test("sockets: the character they already have is no news", async () => {
  const b = await boot();
  try {
    const ann = b.sock();
    await b.joinAs(ann, "ann");
    ann.emit(MSG.CHARACTER, { id: "riot" });
    await wait(80);
    const before = b.heard(b.host, MSG.LOBBY).length;
    ann.emit(MSG.CHARACTER, { id: "riot" });
    await wait(80);
    assert.equal(b.heard(b.host, MSG.LOBBY).length, before);
    assert.equal(b.room.setChar(rec(b.room, "ann"), "riot"), true);
  } finally { b.close(); }
});

test("sockets: REACT and CHARACTER share one limit", async () => {
  const b = await boot();
  try {
    const ann = b.sock();
    await b.joinAs(ann, "ann");
    for (let i = 0; i < LIMITS.lobby.capacity; i++) ann.emit(MSG.REACT, { id: "junk" });
    ann.emit(MSG.CHARACTER, { id: "riot" });
    await wait(80);
    assert.equal(rec(b.room, "ann").char, null);
  } finally { b.close(); }
});

test("picks refill slower than the rest: the burst, then one every two seconds", () => {
  let now = 0;
  const limit = makeLimiter(() => now);
  for (let i = 0; i < LIMITS.pick.capacity; i++) assert.equal(limit.allow("pick"), true);
  assert.equal(LIMITS.pick.capacity, LIMITS.lobby.capacity); // the burst for playing around stays
  now = 1000; assert.equal(limit.allow("pick"), false);
  now = 2000; assert.equal(limit.allow("pick"), true);
});

test("sockets: a refused pick is told to that phone, and to nobody else", async () => {
  const b = await boot();
  try {
    const ann = b.sock();
    await b.joinAs(ann, "ann");
    for (let i = 0; i < LIMITS.pick.capacity + 3; i++) ann.emit(MSG.CHARACTER, { id: i % 2 ? "riot" : "dart" });
    await wait(150);
    assert.equal(b.heard(ann, MSG.CHARACTER_NO).length, 3);
    assert.deepEqual(b.heard(b.host, MSG.CHARACTER_NO), []);
  } finally { b.close(); }
});
