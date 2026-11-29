// Lobby bots (docs/16 §1, #114): bot player records, opt-in per game, the add-bot route.
import test from "node:test";
import assert from "node:assert/strict";
import { Room } from "../platform/server/rooms.js";
import { hubFromIo } from "../platform/server/hub.js";
import { publicPlayer, makePlayer, MAX_SLOTS } from "../platform/server/players.js";

const fakeIo = /** @type {any} */ ({ to: () => ({ emit() {} }) });
const newRoom = () => new Room(fakeIo);

test("addBot adds Bot 1 with the next slot and colour, connected, bot flag in roster", () => {
  const room = newRoom();
  room.join("ann", "s1", "Ann");
  const r = /** @type {any} */ (room.addBot());
  assert.ok(r.player);
  assert.equal(r.player.id, "bot:1");
  assert.equal(r.player.name, "Bot 1");
  assert.equal(r.player.slot, 1);
  assert.equal(r.player.connected, true);
  assert.equal(r.player.socketId, "");
  const roster = room.roster();
  const ann = room.players.get("ann")?.id; // the public id (the token "ann" is never shown)
  assert.deepEqual(roster.map((p) => [p.id, p.bot]), [[ann, false], ["bot:1", true]]);
});

test("numbers and slots are reused lowest-first after a kick", () => {
  const room = newRoom();
  room.addBot(); room.addBot(); room.addBot();
  assert.deepEqual([...room.players.keys()], ["bot:1", "bot:2", "bot:3"]);
  assert.equal(room.removePlayer("bot:2"), "");
  const r = /** @type {any} */ (room.addBot());
  assert.equal(r.player.id, "bot:2");
  assert.equal(r.player.slot, 1);
});

test("humans and bots share the 8 slots; a phone can't join a room full of bots", () => {
  const room = newRoom();
  for (let i = 0; i < MAX_SLOTS; i++) assert.ok(/** @type {any} */ (room.addBot()).player);
  assert.deepEqual(room.addBot(), { error: "room full" });
  assert.deepEqual(room.join("zed", "s9", "Zed"), { error: "room full" });
});

test("addBot refused while playing", () => {
  const room = newRoom();
  room.status = "playing";
  assert.ok(/** @type {any} */ (room.addBot()).error);
  assert.equal(room.players.size, 0);
});

test("bots never disconnect: markDisconnected(\"\") is a no-op and no grace timer is created", () => {
  const room = newRoom();
  room.addBot();
  assert.equal(room.markDisconnected(""), false);
  assert.equal(room._grace.size, 0);
  assert.equal(room.players.get("bot:1")?.connected, true);
});

test("publicPlayer adds bot:true only for bots", () => {
  const ann = makePlayer("ann", "s1", "Ann", 0);
  assert.notEqual(ann.id, "ann", "a human's public id is not their token");
  assert.deepEqual(publicPlayer(ann), { id: ann.id, name: "Ann", slot: 0, color: "#e8663a" });
  assert.deepEqual(publicPlayer(makePlayer("bot:1", "", "Bot 1", 1, true)), { id: "bot:1", name: "Bot 1", slot: 1, color: "#7fa25c", bot: true });
});

// ---- bots in the game lifecycle (opt-in per game) ----
import { validateManifest } from "../platform/server/registry.js";

/** A synthetic game def that records what the platform hands it. */
function fakeDef(bots, minPlayers = 2) {
  const seen = { joins: [], leaves: [], ctx: /** @type {any} */ (null) };
  const def = /** @type {any} */ ({
    manifest: { id: "fake", name: "Fake", minPlayers, maxPlayers: 8, ...(bots === undefined ? {} : { bots }) },
    controls: { stick: true, buttons: [] },
    createGame: (ctx) => {
      seen.ctx = ctx;
      return { onPlayerJoin: (p) => seen.joins.push(p), onPlayerLeave: (p) => seen.leaves.push(p), onInput() {}, onAction() {}, tick() {}, getState: () => ({}) };
    },
  });
  return { def, seen };
}

test("bot-capable game sees bots via onPlayerJoin and ctx.players with bot:true", () => {
  const room = newRoom(), { def, seen } = fakeDef(true);
  room.join("ann", "s1", "Ann"); room.addBot();
  const ann = room.players.get("ann")?.id;
  room.startGame(def);
  try {
    assert.deepEqual(seen.joins.map((p) => [p.id, p.bot]), [[ann, undefined], ["bot:1", true]]);
    assert.deepEqual(seen.ctx.players().map((p) => [p.id, p.bot]), [[ann, undefined], ["bot:1", true]]);
  } finally { room.endGame(); }
});

test("non-bot game never sees bots (start, ctx.players, kick during play)", () => {
  for (const bots of [undefined, false]) {
    const room = newRoom(), { def, seen } = fakeDef(bots, 1);
    room.join("ann", "s1", "Ann"); room.addBot(); room.addBot();
    const ann = room.players.get("ann")?.id;
    room.startGame(def);
    try {
      assert.deepEqual(seen.joins.map((p) => p.id), [ann]);
      assert.deepEqual(seen.ctx.players().map((p) => p.id), [ann]);
      room.removePlayer("bot:1");
      assert.deepEqual(seen.leaves, [], "kicking a bot tells a non-bot game nothing");
      room.removePlayer(ann); // kick is by public id
      assert.deepEqual(seen.leaves.map((p) => p.id), [ann]);
    } finally { room.endGame(); }
  }
});

test("canStart: 1 human + 1 bot is enough for a bot-capable 2-player game, not for a non-bot one", () => {
  const room = newRoom();
  room.join("ann", "s1", "Ann"); room.addBot();
  assert.equal(room.canStart(fakeDef(true).def), null);
  assert.match(String(room.canStart(fakeDef(undefined).def)), /need at least 2/);
  // and bots don't push a non-bot game over its max
  const tight = fakeDef(undefined, 1).def; tight.manifest.maxPlayers = 1;
  assert.equal(room.canStart(tight), null);
});

test("validateManifest: bots must be true/false when present", () => {
  const base = { id: "x", name: "X", minPlayers: 1, maxPlayers: 2 };
  assert.doesNotThrow(() => validateManifest({ ...base }, "x"));
  assert.doesNotThrow(() => validateManifest({ ...base, bots: true }, "x"));
  assert.throws(() => validateManifest({ ...base, bots: "yes" }, "x"), /"bots" must be true\/false/);
});

// ---- the add-bot route, over a real socket server ----
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { wire } from "../platform/server/net.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot() {
  const httpServer = createServer();
  const io = new Server(httpServer);
  const room = new Room(hubFromIo(io));
  const games = new Map();
  wire({ hub: room.hub, room, games, roomInfo: async () => ({ code: room.code, players: room.roster(), games: [], status: room.status }) });
  const port = await new Promise((res) => httpServer.listen(0, () => res(httpServer.address().port)));
  const socks = [];
  const sock = () => { const s = connect(`http://localhost:${port}`, { forceNew: true }); socks.push(s); return s; };
  const host = sock();
  await new Promise((r) => { host.on("room", r); host.emit("hello"); });
  const lobby = [];
  host.on("lobby", (m) => lobby.push(m));
  const errs = [];
  host.on("join-err", (e) => errs.push(e.reason));
  const close = () => { room.endGame(); for (const t of room._grace.values()) clearTimeout(t); room._grace.clear(); socks.forEach((s) => s.close()); io.close(); httpServer.close(); };
  return { room, games, host, sock, lobby, errs, close };
}
/** @param {any} s @param {string} code @param {string} token */
const joinAs = (s, code, token, name = token) => new Promise((r) => { s.on("joined", r); s.emit("join", { code, name, token }); });

test("host add-bot → lobby broadcast lists Bot 1 with bot:true", async () => {
  const b = await boot();
  try {
    b.host.emit("add-bot", {});
    await wait(80);
    const last = b.lobby.at(-1);
    assert.deepEqual(last.players.map((p) => [p.id, p.name, p.bot]), [["bot:1", "Bot 1", true]]);
  } finally { b.close(); }
});

test("a non-admin phone's add-bot is ignored (the first phone is admin, docs/20 §2)", async () => {
  const b = await boot();
  try {
    const ann = b.sock(), bob = b.sock();
    await joinAs(ann, b.room.code, "ann");
    await joinAs(bob, b.room.code, "bob");
    bob.emit("add-bot", {});
    await wait(80);
    assert.deepEqual([...b.room.players.keys()], ["ann", "bob"]);
  } finally { b.close(); }
});

test("add-bot while playing → join-err reason", async () => {
  const b = await boot();
  try {
    const { def } = fakeDef(true, 1);
    b.room.join("ann", "x", "Ann");
    b.room.startGame(def);
    b.host.emit("add-bot", {});
    await wait(80);
    assert.deepEqual(b.errs, ["bots can only be added in the lobby"]);
    assert.equal([...b.room.players.values()].filter((p) => p.bot).length, 0);
  } finally { b.close(); }
});

test("kick removes a bot and frees its slot", async () => {
  const b = await boot();
  try {
    b.host.emit("add-bot", {}); await wait(60);
    b.host.emit("kick", { playerId: "bot:1" }); await wait(60);
    assert.equal(b.room.players.size, 0);
    assert.equal(b.room.freeSlots[0], 0);
    assert.deepEqual(b.lobby.at(-1).players, []);
  } finally { b.close(); }
});

test("a phone joining with token \"bot:1\" cannot take over a bot", async () => {
  const b = await boot();
  try {
    b.host.emit("add-bot", {}); await wait(60);
    const phone = b.sock();
    const j = await joinAs(phone, b.room.code, "bot:1", "Mallory");
    assert.notEqual(j.id, "bot:1");
    const bot = b.room.players.get("bot:1");
    assert.equal(bot?.socketId, ""); assert.equal(bot?.name, "Bot 1"); assert.equal(bot?.bot, true);
  } finally { b.close(); }
});

test("input/action from a phone never reaches a bot id", async () => {
  const b = await boot();
  try {
    const ids = [];
    const { def } = fakeDef(true, 1);
    const make = def.createGame;
    def.createGame = (ctx) => ({ ...make(ctx), onInput: (p) => ids.push(p.id), onAction: (p) => ids.push(p.id) });
    b.games.set("fake", def);
    b.host.emit("add-bot", {}); await wait(40);
    const phone = b.sock();
    await joinAs(phone, b.room.code, "ann");
    b.host.emit("start", { id: "fake" }); await wait(60);
    phone.emit("input", { dx: 1, dy: 0 }); phone.emit("action", { id: "gas", data: true });
    await wait(80);
    assert.ok(ids.length >= 2);
    const ann = b.room.players.get("ann")?.id;
    assert.ok(ids.every((id) => id === ann), JSON.stringify(ids));
  } finally { b.close(); }
});

test("the bot channel allows a room-full burst, then throttles", async () => {
  const { makeLimiter } = await import("../platform/server/ratelimit.js");
  let t = 0;
  const lim = makeLimiter(() => t);
  for (let i = 0; i < 8; i++) assert.equal(lim.allow("bot"), true, `burst ${i}`);
  assert.equal(lim.allow("bot"), false);
  t += 500;
  assert.equal(lim.allow("bot"), true, "refills at 2/s");
});
