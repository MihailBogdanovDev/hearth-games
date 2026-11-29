// Aim stick in the gamepad layout (docs/17 §T0, #126): the second stick's axes, slots, routing.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { AIM_SLOTS, assignSlots, readInput, hasAimStick } from "../shared/protocol.js";
import { Room } from "../platform/server/rooms.js";
import { hubFromIo } from "../platform/server/hub.js";
import { wire } from "../platform/server/net.js";
import { schemeProblems } from "./scheme.js";

test("readInput clamps all four axes for an aim scheme", () => {
  assert.deepEqual(readInput({ dx: 2, dy: -3, ax: 0.5, ay: -9 }, true), { dx: 1, dy: -1, ax: 0.5, ay: -1 });
  assert.deepEqual(readInput({ dx: "x", ax: NaN, ay: "0.25" }, true), { dx: 0, dy: 0, ax: 0, ay: 0.25 });
});

test("readInput zeroes ax/ay without an aim stick, and survives junk", () => {
  assert.deepEqual(readInput({ dx: 0.3, dy: 0.4, ax: 1, ay: 1 }, false), { dx: 0.3, dy: 0.4, ax: 0, ay: 0 });
  assert.deepEqual(readInput(null, true), { dx: 0, dy: 0, ax: 0, ay: 0 });
  assert.deepEqual(readInput("boom", true), { dx: 0, dy: 0, ax: 0, ay: 0 });
});

test("assignSlots with AIM_SLOTS only places shoulders", () => {
  assert.deepEqual(AIM_SLOTS, ["l1", "r1"]);
  const got = assignSlots([{ id: "a" }, { id: "b", slot: "south" }, { id: "c" }], AIM_SLOTS);
  assert.deepEqual(got.map((x) => [x.button.id, x.slot]), [["a", "l1"], ["b", "r1"]]);
});

test("schemeProblems: a valid aim scheme passes", () => {
  const ok = { stick: true, layout: "gamepad", aimStick: true,
    buttons: [{ id: "use", mode: "hold", slot: "l1" }, { id: "reload", slot: "r1" }] };
  assert.deepEqual(schemeProblems(/** @type {any} */ (ok)), []);
});

test("schemeProblems: aimStick rules", () => {
  const base = { stick: true, layout: "gamepad", aimStick: true };
  const bad = (/** @type {any} */ c, re) => assert.ok(schemeProblems(c).some((p) => re.test(p)), JSON.stringify(c));
  bad({ ...base, aimStick: "yes" }, /aimStick is boolean/);
  bad({ stick: true, aimStick: true }, /aimStick needs layout "gamepad"/);
  bad({ ...base, buttons: [{ id: "x", slot: "south" }] }, /aim stick leaves only l1\|r1/);
  bad({ ...base, buttons: [{ id: "a" }, { id: "b" }, { id: "c" }] }, /aim stick fits 2 buttons max/);
  bad({ ...base, stick: false }, /aimStick needs stick: true/);
});

test("schemeProblems: existing gamepad rules still hold", () => {
  assert.deepEqual(schemeProblems({ stick: true, layout: "gamepad", buttons: [{ id: "a", slot: "south" }] }), []);
  assert.ok(schemeProblems({ stick: true, buttons: [{ id: "a", slot: "south" }, { id: "b", slot: "south" }] }).length > 0);
});

test("hasAimStick needs gamepad + aimStick: true (server and phone agree)", () => {
  assert.equal(hasAimStick({ layout: "gamepad", aimStick: true }), true);
  assert.equal(hasAimStick({ aimStick: true }), false);
  assert.equal(hasAimStick(/** @type {any} */ ({ layout: "gamepad", aimStick: "yes" })), false);
  assert.equal(hasAimStick(undefined), false);
});

// ---- routing over a real socket server ----
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function bootWith(controls) {
  const httpServer = createServer();
  const io = new Server(httpServer);
  const room = new Room(hubFromIo(io));
  const games = new Map();
  const got = [];
  games.set("g", /** @type {any} */ ({
    manifest: { id: "g", name: "G", minPlayers: 1, maxPlayers: 4 },
    controls,
    createGame: () => ({ onPlayerJoin() {}, onPlayerLeave() {}, onInput: (_p, v) => got.push(v), onAction() {}, tick() {}, getState: () => ({}) }),
  }));
  wire({ hub: room.hub, room, games, roomInfo: async () => ({ code: room.code, players: room.roster(), games: [], status: room.status }) });
  const port = await new Promise((res) => httpServer.listen(0, () => res(httpServer.address().port)));
  const socks = [];
  const sock = () => { const s = connect(`http://localhost:${port}`, { forceNew: true }); socks.push(s); return s; };
  const host = sock();
  await new Promise((r) => { host.on("room", r); host.emit("hello"); });
  const phone = sock();
  await new Promise((r) => { phone.on("joined", r); phone.emit("join", { code: room.code, name: "Ann", token: "ann" }); });
  host.emit("start", { id: "g" });
  await wait(60);
  const close = () => { room.endGame(); for (const t of room._grace.values()) clearTimeout(t); room._grace.clear(); socks.forEach((s) => s.close()); io.close(); httpServer.close(); };
  return { phone, got, close };
}

test("net: an aim-stick game gets clamped ax/ay", async () => {
  const b = await bootWith({ stick: true, layout: "gamepad", aimStick: true, buttons: [] });
  try {
    b.phone.emit("input", { dx: 0.5, dy: 0, ax: 7, ay: -0.5 });
    await wait(60);
    assert.deepEqual(b.got.at(-1), { dx: 0.5, dy: 0, ax: 1, ay: -0.5 });
  } finally { b.close(); }
});

test("net: aimStick without the gamepad layout gets no aim axes", async () => {
  const b = await bootWith({ stick: true, aimStick: true, buttons: [] });
  try {
    b.phone.emit("input", { dx: 0, dy: 0, ax: 1, ay: 1 });
    await wait(60);
    assert.deepEqual(b.got.at(-1), { dx: 0, dy: 0, ax: 0, ay: 0 });
  } finally { b.close(); }
});

test("net: a game without an aim stick sees ax = ay = 0", async () => {
  const b = await bootWith({ stick: true, buttons: [] });
  try {
    b.phone.emit("input", { dx: -2, dy: 0.25, ax: 1, ay: 1 });
    await wait(60);
    assert.deepEqual(b.got.at(-1), { dx: -1, dy: 0.25, ax: 0, ay: 0 });
  } finally { b.close(); }
});
