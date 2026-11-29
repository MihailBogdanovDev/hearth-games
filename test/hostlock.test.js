// The host (big screen) role is only for a screen on the host computer itself (#119, docs/21 prep): a
// phone, a LAN device, or anyone coming through a tunnel (ngrok sets X-Forwarded-For) can't claim it.
import test from "node:test";
import assert from "node:assert/strict";
import { screenAllowed } from "../platform/server/hostlock.js";

test("a screen on this computer (loopback, not proxied) may be host", () => {
  for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) assert.equal(screenAllowed({ address, headers: { host: "localhost:5252" } }), true, address);
});

test("anything through a tunnel or proxy is refused, even though it arrives on loopback", () => {
  assert.equal(screenAllowed({ address: "127.0.0.1", headers: { "x-forwarded-for": "203.0.113.9" } }), false);
  assert.equal(screenAllowed({ address: "::1", headers: { forwarded: "for=203.0.113.9" } }), false);
  assert.equal(screenAllowed({ address: "127.0.0.1", headers: { "x-forwarded-host": "abc.ngrok-free.app" } }), false);
});

test("LAN devices are refused unless the owner opts in (HEARTH_LAN_SCREEN=1); tunnels never", () => {
  const lan = { host: "192.168.1.5:5252", origin: "http://192.168.1.5:5252" };
  assert.equal(screenAllowed({ address: "192.168.1.20", headers: lan }), false);
  assert.equal(screenAllowed({ address: "192.168.1.20", headers: lan, allowLan: true }), true);
  assert.equal(screenAllowed({ address: "fd12:3456::9", headers: lan, allowLan: true }), true, "IPv6 local addresses count as LAN");
  assert.equal(screenAllowed({ address: "192.168.1.20", headers: { ...lan, origin: "https://evil.example" }, allowLan: true }), false);
  assert.equal(screenAllowed({ address: "127.0.0.1", headers: { "x-forwarded-for": "1.2.3.4" }, allowLan: true }), false);
  assert.equal(screenAllowed({ address: undefined, headers: undefined }), false);
});

// ---- over a real socket server ----
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { Room } from "../platform/server/rooms.js";
import { hubFromIo } from "../platform/server/hub.js";
import { wire } from "../platform/server/net.js";

test("a tunnel visitor's hello is refused and can't start games; the local screen stays host", async () => {
  const httpServer = createServer(), io = new Server(httpServer), room = new Room(hubFromIo(io));
  const games = new Map([["fake", /** @type {any} */ ({ manifest: { id: "fake", name: "F", minPlayers: 1, maxPlayers: 8 }, controls: { stick: true, buttons: [] },
    createGame: () => ({ onPlayerJoin() {}, onPlayerLeave() {}, onInput() {}, onAction() {}, tick() {}, getState: () => ({}) }) })]]);
  wire({ hub: room.hub, room, games, roomInfo: async () => ({ code: room.code }) });
  const port = await new Promise((res) => httpServer.listen(0, () => res(/** @type {any} */ (httpServer.address()).port)));
  const local = connect(`http://localhost:${port}`, { forceNew: true });
  const remote = connect(`http://localhost:${port}`, { forceNew: true, extraHeaders: { "x-forwarded-for": "203.0.113.9" } });
  try {
    await new Promise((r) => { local.on("room", r); local.emit("hello"); });
    const host = room.hostSocketId;
    const err = await new Promise((r) => { remote.on("join-err", (e) => r(e.reason)); remote.emit("hello"); });
    assert.match(String(err), /host computer/);
    assert.equal(room.hostSocketId, host, "the local screen is still host");
    room.join("ann", "x", "Ann");
    remote.emit("start", { id: "fake" });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(room.status, "lobby");
  } finally {
    room.endGame(); local.close(); remote.close(); io.close(); httpServer.close();
  }
});

test("a web page's socket is refused unless the page itself is local (review #1: Origin/Host)", () => {
  const local = { address: "127.0.0.1" };
  assert.equal(screenAllowed({ ...local, headers: { origin: "http://localhost:5252", host: "localhost:5252" } }), true);
  assert.equal(screenAllowed({ ...local, headers: { origin: "http://127.0.0.1:5252", host: "127.0.0.1:5252" } }), true);
  assert.equal(screenAllowed({ ...local, headers: { origin: "http://[::1]:5252", host: "[::1]:5252" } }), true);
  assert.equal(screenAllowed({ ...local, headers: { origin: "https://evil.example", host: "localhost:5252" } }), false, "a hostile page on the Mac");
  assert.equal(screenAllowed({ ...local, headers: { origin: "null", host: "localhost:5252" } }), false, "sandboxed/file pages");
  assert.equal(screenAllowed({ ...local, headers: { host: "abc.ngrok-free.app" } }), false, "a tunnel that keeps the public Host");
  assert.equal(screenAllowed({ ...local, headers: { host: "localhost:5252" } }), true, "no Origin: a local non-browser process");
});

test("a socket that never joined hears nothing: no lobby names, no game state (review #3)", async () => {
  const httpServer = createServer(), io = new Server(httpServer), room = new Room(hubFromIo(io));
  const games = new Map([["fake", /** @type {any} */ ({ manifest: { id: "fake", name: "F", minPlayers: 1, maxPlayers: 8 }, controls: { stick: true, buttons: [] },
    createGame: () => ({ onPlayerJoin() {}, onPlayerLeave() {}, onInput() {}, onAction() {}, tick() {}, getState: () => ({ secret: 1 }) }) })]]);
  wire({ hub: room.hub, room, games, roomInfo: async () => ({ code: room.code }) });
  const port = await new Promise((res) => httpServer.listen(0, () => res(/** @type {any} */ (httpServer.address()).port)));
  const host = connect(`http://localhost:${port}`, { forceNew: true });
  const lurker = connect(`http://localhost:${port}`, { forceNew: true, extraHeaders: { "x-forwarded-for": "203.0.113.9" } });
  const phone = connect(`http://localhost:${port}`, { forceNew: true });
  const heard = { lurker: 0, phone: 0, host: 0 };
  for (const ev of ["lobby", "state", "game-start", "game-over"]) {
    lurker.on(ev, () => heard.lurker++); phone.on(ev, () => heard.phone++); host.on(ev, () => heard.host++);
  }
  try {
    await new Promise((r) => { host.on("room", r); host.emit("hello"); });
    await new Promise((r) => (lurker.connected ? r(undefined) : lurker.on("connect", r)));
    await new Promise((r) => { phone.on("joined", r); phone.emit("join", { code: room.code, name: "Ann", token: "ann" }); });
    host.emit("start", { id: "fake" });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(heard.lurker, 0, "the lurker heard nothing");
    assert.ok(heard.phone >= 3 && heard.host > 3, // phone: lobby + game-start + one state slice (change-only), host: every tick
       JSON.stringify(heard));
  } finally {
    room.endGame(); host.close(); lurker.close(); phone.close(); io.close(); httpServer.close();
  }
});
