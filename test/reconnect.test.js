// FR-1.5: reconnect-resume grace window. Headless flow test against the real Socket.IO server
// (in-process, ephemeral port). A short DISCONNECT_GRACE keeps the test fast.
process.env.DISCONNECT_GRACE = "300"; // must be set before rooms.js reads it (Room constructor)

import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";

import { Room } from "../platform/server/rooms.js";
import { hubFromIo } from "../platform/server/hub.js";
import { loadEchoGame } from "./fixtures/echo-game.js";
import { wire } from "../platform/server/net.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Boot a real platform server on an ephemeral port. */
async function boot() {
  const games = new Map([["echo-game", await loadEchoGame()]]);
  const httpServer = createServer();
  const io = new Server(httpServer);
  const room = new Room(hubFromIo(io));
  const roomInfo = async () => ({ code: room.code, players: room.roster(), games: [], status: room.status });
  wire({ hub: room.hub, room, games, roomInfo });
  const port = await new Promise((res) => httpServer.listen(0, () => res(httpServer.address().port)));
  const close = () => {
    room.endGame(); // stops the tick interval
    for (const t of room._grace.values()) clearTimeout(t); // no timers outlive the test
    room._grace.clear();
    io.close();
    httpServer.close();
  };
  return { io, room, games, port, close };
}

/** Connect a controller and JOIN with the given token; resolve with its JOINED payload. */
function joinPhone(port, code, name, token) {
  const sock = connect(`http://localhost:${port}`, { forceNew: true });
  const joined = new Promise((res) => sock.on("joined", res));
  sock.on("connect", () => sock.emit("join", { code, name, token }));
  return { sock, joined };
}

test("a rejoin within the grace window resumes the same slot/color/name + game state", async () => {
  const { room, games, port, close } = await boot();
  try {
    const TOKEN = "tok-ann-123";

    // 1) join, then host starts a game so there's game state keyed by the player id
    const a = joinPhone(port, room.code, "Ann", TOKEN);
    const first = await a.joined;
    const ID = first.id; // the public id; the token stays secret (docs/20 §2)
    assert.ok(ID && ID !== TOKEN, "the public id is not the client token");
    room.startGame(games.get("echo-game")); // the fixture allows 1 player
    await wait(50);
    assert.ok(room.game.getState().players.some((p) => p.id === ID), "player is in game state");

    // 2) blip: drop the socket, wait LESS than the grace window
    a.sock.disconnect();
    await wait(120);
    const rec = room.players.get(TOKEN);
    assert.ok(rec && rec.connected === false, "slot kept, marked disconnected during grace");
    assert.ok(room.game.getState().players.some((p) => p.id === ID), "game state preserved during grace");

    // 3) rejoin with the SAME token → resume
    const b = joinPhone(port, room.code, "Ann", TOKEN);
    const again = await b.joined;
    assert.equal(again.id, first.id, "same id");
    assert.equal(again.slot, first.slot, "same slot");
    assert.equal(again.color, first.color, "same color");
    assert.equal(room.players.size, 1, "no duplicate player created");
    assert.ok(room.players.get(TOKEN).connected, "reconnected");
    b.sock.disconnect();
    await wait(50);
  } finally { close(); }
});

test("after the grace window the slot is freed", async () => {
  const { room, port, close } = await boot();
  try {
    const TOKEN = "tok-bob-456";
    const a = joinPhone(port, room.code, "Bob", TOKEN);
    await a.joined;
    assert.equal(room.players.size, 1);

    a.sock.disconnect();
    await wait(450); // > grace (300ms)
    assert.equal(room.players.size, 0, "slot freed after the window");
    assert.equal(room.freeSlots.length, 8, "slot returned to the pool");
  } finally { close(); }
});
