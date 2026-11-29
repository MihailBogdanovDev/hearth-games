// @ts-check
// Phone panels (docs/22 §3): sanitizePanel, per-socket delivery, change-only, resend on rejoin, null on end.
import test from "node:test";
import assert from "node:assert/strict";
import { Room } from "../platform/server/rooms.js";
import { hubFromIo } from "../platform/server/hub.js";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { wire } from "../platform/server/net.js";
import { MSG, sanitizePanel, cleanActionData } from "../shared/protocol.js";

test("sanitizePanel: non-objects are no panel", () => {
  for (const v of [null, undefined, 3, "x", true]) assert.equal(sanitizePanel(v), null);
});

test("sanitizePanel: coerces and caps everything", () => {
  const p = sanitizePanel({
    key: 7, title: "t".repeat(90), body: "b".repeat(400), big: "g".repeat(99), note: "n".repeat(500),
    lines: Array.from({ length: 20 }, () => "l".repeat(200)), timer: 12.5,
    choices: [...Array.from({ length: 20 }, (_, i) => ({ id: i, label: "c".repeat(99), on: 1 })), null, 5],
    input: { max: 9999, placeholder: "p".repeat(99), submit: "s".repeat(99) },
  });
  assert.ok(p);
  assert.equal(p.key, "7");
  assert.equal(p.title?.length, 60); assert.equal(p.body?.length, 300); assert.equal(p.big?.length, 40);
  assert.equal(p.lines?.length, 12); assert.equal(p.lines?.[0].length, 120);
  assert.equal(p.choices?.length, 12); assert.equal(p.choices?.[0].label.length, 60); assert.equal(p.choices?.[0].id, "0");
  assert.equal(p.choices?.[0].on, true); assert.equal(p.choices?.[0].off, undefined);
  assert.equal(p.input?.max, 200); assert.equal(p.timer, 12.5);
});

test("sanitizePanel: bad timer/input.max, control chars, unknown fields", () => {
  const p = sanitizePanel({ key: "k", title: "a\u0000b\nc", timer: -1, input: { max: NaN }, evil: "x", __proto__: { z: 1 } });
  assert.ok(p);
  assert.equal(p.title, "a b c"); assert.equal(p.timer, undefined); assert.equal(p.input?.max, 200);
  assert.ok(!("evil" in p));
  assert.equal(sanitizePanel({ key: "k", timer: Infinity })?.timer, undefined);
  assert.equal(sanitizePanel({ key: "k", input: { max: -5 } })?.input?.max, 1);
});

test("cleanActionData: strings stripped + capped, others untouched", () => {
  assert.equal(cleanActionData("hi\u0007\nthere"), "hithere");
  assert.equal(String(cleanActionData("x".repeat(500))).length, 200);
  assert.equal(cleanActionData(true), true);
  assert.equal(cleanActionData(undefined), undefined);
});

// ---- room delivery against a fake io ----
function fakeIo() {
  /** @type {{ to: string, ev: string, data: any }[]} */
  const log = [];
  return {
    log,
    to: (/** @type {string} */ to) => ({ emit: (/** @type {string} */ ev, /** @type {any} */ data) => { log.push({ to, ev, data }); } }),
    emit: () => { throw new Error("panels must never io.emit"); },
  };
}

function setup() {
  const io = fakeIo();
  const room = new Room(/** @type {any} */ (io));
  /** @type {Record<string, any>} */ const panels = { a: { key: "k1", title: "secret A" }, b: { key: "k1", title: "secret B" } };
  const def = /** @type {any} */ ({
    manifest: { id: "t", name: "T", minPlayers: 1, maxPlayers: 8, bots: false },
    controls: { panel: true },
    createGame: () => ({
      onPlayerJoin() {}, onPlayerLeave() {}, onInput() {}, onAction() {}, tick() {}, getState: () => ({}), isOver: () => false, end() {},
      getPanel: (/** @type {{ name: string }} */ p) => panels[p.name === "Ann" ? "a" : "b"],
    }),
  });
  room.join("a", "sockA", "Ann"); room.join("b", "sockB", "Bob");
  room.startGame(def);
  clearInterval(/** @type {any} */ (room._timer)); // drive ticks by hand
  io.log.length = 0;
  const tick = () => { room._panelAt = 0; room._tick(); };
  const panelsTo = (/** @type {string} */ to) => io.log.filter((m) => m.ev === MSG.PANEL && m.to === to);
  return { io, room, panels, tick, panelsTo };
}

test("panels go only to the owning socket", () => {
  const { room, tick, panelsTo } = setup();
  tick();
  assert.deepEqual(panelsTo("sockA").map((m) => m.data.title), ["secret A"]);
  assert.deepEqual(panelsTo("sockB").map((m) => m.data.title), ["secret B"]);
  room.endGame();
});

test("panels are sent only when they change, per player", () => {
  const { room, tick, panels, panelsTo } = setup();
  tick(); tick(); tick();
  assert.equal(panelsTo("sockA").length, 1);
  panels.a = { key: "k1", title: "secret A", timer: 3 };
  tick();
  assert.equal(panelsTo("sockA").length, 2);
  assert.equal(panelsTo("sockB").length, 1, "B unchanged, B not resent");
  room.endGame();
});

test("throttled to ~10 Hz", () => {
  const { room, panels, panelsTo } = setup();
  room._panelAt = 0; room._tick();
  panels.a = { key: "k2" };
  room._tick(); // immediately again: inside the 90 ms window
  assert.equal(panelsTo("sockA").length, 1);
  room.endGame();
});

test("resent on rejoin (new socket), even if unchanged", () => {
  const { room, tick, panelsTo } = setup();
  tick();
  const p = room.join("a", "sockA2", "Ann").player;
  room.resendPanel(/** @type {any} */ (p));
  assert.equal(panelsTo("sockA2").length, 1);
  assert.equal(panelsTo("sockA2")[0].data.title, "secret A");
  room.endGame();
});

test("disconnected and bot players get nothing; null panel is sent once on change", () => {
  const { room, tick, panels, panelsTo } = setup();
  room.markDisconnected("sockB");
  tick();
  assert.equal(panelsTo("sockB").length, 0);
  tick(); panels.a = null; tick(); tick();
  assert.deepEqual(panelsTo("sockA").map((m) => m.data && m.data.title), ["secret A", null]);
  for (const t of room._grace.values()) clearTimeout(t);
  room.endGame();
});

test("null to the room on game end, and the cache is cleared", () => {
  const { io, room, tick } = setup();
  tick();
  io.log.length = 0;
  room.endGame();
  assert.ok(io.log.some((m) => m.ev === MSG.PANEL && m.to === "members" && m.data === null));
  assert.equal(room._panelSent.size, 0);
});

test("a game without panel:true is never polled", () => {
  const { io, room, tick } = setup();
  room.def && (room.def.controls = { stick: true });
  io.log.length = 0; tick();
  assert.equal(io.log.filter((m) => m.ev === MSG.PANEL).length, 0);
  room.endGame();
});

test("a throwing getPanel does not crash the tick", () => {
  const { room, tick } = setup();
  const g = /** @type {any} */ (room.game);
  g.getPanel = () => { throw new Error("boom"); };
  assert.doesNotThrow(tick);
  assert.equal(room.status, "playing");
  room.endGame();
});

// ---- real sockets: private delivery, rejoin resend, ACTION sanitising (net.js) ----
test("over real sockets: only the owner hears it, a rejoin gets it again, action text is cleaned", async () => {
  const httpServer = createServer();
  const io = new Server(httpServer);
  const room = new Room(hubFromIo(io));
  /** @type {unknown[]} */ const got = [];
  const def = /** @type {any} */ ({
    manifest: { id: "t", name: "T", minPlayers: 1, maxPlayers: 8 }, controls: { panel: true },
    createGame: () => ({
      onPlayerJoin() {}, onPlayerLeave() {}, onInput() {}, onAction: (/** @type {any} */ _p, /** @type {string} */ id, /** @type {unknown} */ d) => { got.push([id, d]); },
      tick() {}, getState: () => ({}), isOver: () => false, end() {},
      getPanel: (/** @type {{ name: string }} */ p) => ({ key: "k", title: "for " + p.name }),
    }),
  });
  wire({ hub: room.hub, room, games: new Map([["t", def]]), roomInfo: async () => ({}) });
  const port = await new Promise((res) => httpServer.listen(0, () => res(/** @type {any} */ (httpServer.address()).port)));
  const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
  const phone = (/** @type {string} */ name, /** @type {string} */ token) => {
    const s = connect(`http://localhost:${port}`, { forceNew: true });
    /** @type {any[]} */ const panels = [];
    s.on(MSG.PANEL, (p) => panels.push(p));
    s.on("connect", () => s.emit(MSG.JOIN, { code: room.code, name, token }));
    return { s, panels };
  };
  try {
    const a = phone("Ann", "tokA"), b = phone("Bob", "tokB");
    await wait(150);
    room.startGame(def);
    await wait(400);
    assert.equal(a.panels.at(-1).title, "for Ann");
    assert.equal(b.panels.at(-1).title, "for Bob");
    assert.equal(a.panels.length, 1, "unchanged panel is not re-sent every tick");
    a.s.emit(MSG.ACTION, { id: "text", data: "hi\u0007 " + "x".repeat(500) });
    a.s.emit(MSG.ACTION, { id: "choose", data: "opt1" });
    await wait(100);
    assert.deepEqual(got[1], ["choose", "opt1"]);
    assert.equal(/** @type {any} */ (got[0])[1].length, 200);
    assert.ok(!/** @type {any} */ (got[0])[1].includes("\u0007"));
    a.s.disconnect();
    await wait(50);
    const a2 = phone("Ann", "tokA");
    await wait(300);
    assert.equal(a2.panels.length >= 1 && a2.panels[0].title, "for Ann", "rejoin gets the current panel");
    b.s.disconnect(); a2.s.disconnect();
  } finally {
    room.endGame();
    for (const t of room._grace.values()) clearTimeout(t);
    room._grace.clear();
    io.close(); httpServer.close();
  }
});

test("schemeProblems: panel-only scheme is fine; panel must be boolean", async () => {
  const { schemeProblems } = await import("./scheme.js");
  assert.deepEqual(schemeProblems({ panel: true }), []);
  assert.deepEqual(schemeProblems({ panel: true, stick: false }), []);
  assert.ok(schemeProblems(/** @type {any} */ ({ panel: "yes", stick: true })).length > 0);
  assert.ok(schemeProblems({}).length > 0);
});
