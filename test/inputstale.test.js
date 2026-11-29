// Stuck input (review I6): a lost release must not leave a player held forever. The server gives non-zero input a 600 ms
// life (2.5 x the 4 Hz keep-alive) and delivers ONE zero when it lapses, and on rebind / disconnect.
process.env.DISCONNECT_GRACE = "5000";

import test, { mock } from "node:test";
import assert from "node:assert/strict";

import { Hub, MsgConn } from "../platform/server/hub.js";
import { Room } from "../platform/server/rooms.js";
import { wire } from "../platform/server/net.js";
import { MSG } from "../shared/protocol.js";

const ZERO = { dx: 0, dy: 0, ax: 0, ay: 0 };

function boot() {
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const hub = new Hub();
  const room = new Room(hub);
  const got = [];
  const games = new Map([["g", /** @type {any} */ ({
    manifest: { id: "g", name: "G", minPlayers: 1, maxPlayers: 4 },
    controls: { stick: true, buttons: [] },
    createGame: () => ({ onPlayerJoin() {}, onPlayerLeave() {}, onInput: (_p, v) => got.push(v), onAction() {}, tick() {}, getState: () => ({}) }),
  })]]);
  wire({ hub, room, games, roomInfo: async () => ({ code: room.code }) });
  const mk = (id) => { const c = new MsgConn({ id, kind: "relay", via: { remote: true, ip: "1.1.1.1" }, send() {} }); hub.attach(c); return c; };
  const phone = mk("relay:a");
  phone.receive({ ev: MSG.JOIN, data: { code: room.code, name: "Ann", token: "tok-ann" } });
  room.startGame(games.get("g"));
  const cleanup = () => { if (room.status === "playing") room.endGame(); for (const t of room._grace.values()) clearTimeout(t); room._grace.clear(); mock.timers.reset(); };
  return { hub, room, got, phone, mk, cleanup };
}

test("I6: a non-zero input whose release is lost gets exactly one zero after 600 ms of silence", () => {
  const { got, phone, cleanup } = boot();
  try {
    phone.receive({ ev: MSG.INPUT, data: { dx: 1, dy: 0 } });
    assert.deepEqual(got, [{ dx: 1, dy: 0, ax: 0, ay: 0 }]);
    mock.timers.tick(500);
    assert.equal(got.length, 1, "still fresh at 500 ms");
    mock.timers.tick(200);
    assert.deepEqual(got.slice(1), [ZERO], "stale: one zero");
    mock.timers.tick(3000);
    assert.equal(got.length, 2, "only once");
  } finally { cleanup(); }
});

test("I6: 4 Hz keep-alives never go stale", () => {
  const { got, phone, cleanup } = boot();
  try {
    for (let i = 0; i < 20; i++) { phone.receive({ ev: MSG.INPUT, data: { dx: 1, dy: 0 } }); mock.timers.tick(250); }
    assert.ok(got.every((v) => v.dx === 1), "no zero injected while the keep-alive arrives");
    assert.equal(got.length, 20);
  } finally { cleanup(); }
});

test("I6: a real release is not followed by a second, synthetic zero", () => {
  const { got, phone, cleanup } = boot();
  try {
    phone.receive({ ev: MSG.INPUT, data: { dx: 1, dy: 0 } });
    phone.receive({ ev: MSG.INPUT, data: { dx: 0, dy: 0 } });
    mock.timers.tick(2000);
    assert.equal(got.length, 2);
  } finally { cleanup(); }
});

test("I6: a rebind (the token joins from a new conn) delivers a zero", () => {
  const { room, got, phone, mk, cleanup } = boot();
  try {
    phone.receive({ ev: MSG.INPUT, data: { dx: 1, dy: 0 } });
    const again = mk("rtc:a");
    again.receive({ ev: MSG.JOIN, data: { code: room.code, name: "Ann", token: "tok-ann" } });
    assert.deepEqual(got.at(-1), ZERO);
  } finally { cleanup(); }
});

test("I6: a disconnect delivers a zero", () => {
  const { got, phone, cleanup } = boot();
  try {
    phone.receive({ ev: MSG.INPUT, data: { dx: 1, dy: 0 } });
    phone.close();
    assert.deepEqual(got.at(-1), ZERO);
  } finally { cleanup(); }
});

test("I6: the controller re-sends its current input right after the re-JOIN on every connect", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../platform/client/controller/index.html", import.meta.url), "utf8");
  const m = html.match(/socket\.on\("connect", \(\) => \{[\s\S]*?\n {4}\}\);/);
  assert.ok(m, "connect handler found");
  const body = m[0];
  assert.ok(body.indexOf("MSG.JOIN") > -1 && body.indexOf("MSG.INPUT") > body.indexOf("MSG.JOIN"), "INPUT follows JOIN");
});
