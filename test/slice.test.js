// @ts-check
import test from "node:test";
import assert from "node:assert/strict";
import { phoneSlice, MSG } from "../shared/protocol.js";
import { Room } from "../platform/server/rooms.js";

test("phoneSlice keeps only the caller's entry", () => {
  const s = { t: 1, players: [{ id: "a", hp: 1 }, { id: "b", hp: 2 }] };
  assert.deepEqual(phoneSlice(s, "b"), { players: [{ id: "b", hp: 2 }] });
});
test("phoneSlice is empty when absent or malformed, never throws", () => {
  assert.deepEqual(phoneSlice({ players: [{ id: "a" }] }, "z"), { players: [] });
  for (const bad of [null, undefined, 5, "x", {}, { players: 3 }, { players: [null] }]) assert.deepEqual(phoneSlice(bad, "a"), { players: [] });
});

function fakeHub() {
  /** @type {{ to: string, ev: string, data: any }[]} */ const out = [];
  return { out, get: (/** @type {string} */ _id) => undefined, to: (/** @type {string} */ to) => ({ emit: (/** @type {string} */ ev, /** @type {any} */ data) => { out.push({ to, ev, data }); } }) };
}
function setup() {
  const hub = fakeHub();
  const room = new Room(/** @type {any} */ (hub));
  let hp = 10;
  /** @type {() => string[]} */ let ids = () => [];
  const def = /** @type {any} */ ({ manifest: { id: "g", name: "G", minPlayers: 1, maxPlayers: 8, bots: false }, controls: { stick: true },
    createGame: () => ({ onPlayerJoin() {}, onPlayerLeave() {}, onInput() {}, onAction() {}, tick() {},
      getState: () => ({ players: ids().map((id) => ({ id, hp: id === ids()[0] ? hp : 5 })) }) }) });
  room.join("tokA", "sockA", "Ann");
  room.join("tokB", "sockB", "Bob");
  room.addBot();
  ids = () => [...room.players.values()].map((p) => p.id);
  room.startGame(def);
  clearInterval(/** @type {any} */ (room._timer)); room._timer = null; // drive ticks by hand
  hub.out.length = 0;
  return { hub, room, setHp: (/** @type {number} */ v) => { hp = v; } };
}
const states = (/** @type {any} */ hub, /** @type {string} */ to) => hub.out.filter((/** @type {any} */ m) => m.ev === MSG.STATE && m.to === to);

test("screens get the full state every tick; phones only their slice, only on change", () => {
  const { hub, room, setHp } = setup();
  const idA = /** @type {any} */ (room.players.get("tokA")).id;
  room._tick(); room._tick(); room._tick();
  assert.equal(states(hub, "screens").length, 3);
  assert.equal(states(hub, "screens")[0].data.state.players.length, 3);
  assert.equal(states(hub, "members").length, 0, "no full state to members");
  assert.equal(states(hub, "sockA").length, 1);
  assert.deepEqual(states(hub, "sockA")[0].data, { state: { players: [{ id: idA, hp: 10 }] }, events: [] });
  assert.equal(states(hub, "sockB").length, 1);
  const others = hub.out.filter((m) => m.ev === MSG.STATE && !["screens", "sockA", "sockB"].includes(m.to));
  assert.equal(others.length, 0, "bots get nothing");
  setHp(7);
  room._tick();
  assert.equal(states(hub, "sockA").length, 2);
  assert.equal(states(hub, "sockB").length, 1, "B's slice unchanged");
});

test("a phone gets a resend at least every second", () => {
  const { hub, room } = setup();
  room._tick();
  const realNow = Date.now;
  try {
    const t0 = realNow();
    Date.now = () => t0 + 1100;
    room._tick();
  } finally { Date.now = realNow; }
  assert.equal(states(hub, "sockA").length, 2);
});

test("a rejoin resets the cache; endGame clears it", () => {
  const { room, hub } = setup();
  room._tick();
  assert.ok(room._stateSent.size > 0);
  room.join("tokA", "sockA2", "Ann");
  room._tick();
  assert.equal(states(hub, "sockA2").length, 1, "rejoined phone starts blank, gets state at once");
  room.endGame();
  assert.equal(room._stateSent.size, 0);
});


// ---- review I8: the relay budget (docs/28 §Per-phone slices) ----
test("I8: a relayed phone gets state at most every 100 ms (changed, or the 1 s resend); lan and rtc phones get every tick", async () => {
  const { mock } = await import("node:test");
  const { Hub, MsgConn } = await import("../platform/server/hub.js");
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const hub = new Hub();
  const room = new Room(hub);
  let n = 0;
  const def = /** @type {any} */ ({
    manifest: { id: "g", name: "G", minPlayers: 1, maxPlayers: 4, tickRate: 30 },
    controls: { stick: true, buttons: [] },
    createGame: () => ({ onPlayerJoin() {}, onPlayerLeave() {}, onInput() {}, onAction() {}, tick() { n++; },
      getState: () => ({ players: [...room.players.values()].map((p) => ({ id: p.id, n })) }) }),
  });
  /** @type {Record<string, number>} */ const frames = { relay: 0, lan: 0, rtc: 0 };
  const mk = (/** @type {"relay" | "lan" | "rtc"} */ kind, /** @type {string} */ id, /** @type {string} */ token) => {
    const c = new MsgConn({ id, kind, send: (/** @type {any} */ f) => { if (f.ev === MSG.STATE) frames[kind]++; } });
    hub.attach(c);
    room.join(token, c.id, token, { remote: kind !== "lan", ip: null });
  };
  mk("relay", "relay:r", "tok-r"); mk("lan", "lan:l", "tok-l"); mk("rtc", "rtc:d", "tok-d");
  try {
    room.startGame(def);
    for (let i = 0; i < 30; i++) mock.timers.tick(34); // mocked Date only moves between ticks
    assert.ok(frames.lan >= 28, "lan unchanged: " + frames.lan);
    assert.ok(frames.rtc >= 28, "rtc unchanged: " + frames.rtc);
    assert.ok(frames.relay <= 11 && frames.relay >= 8, "relay capped near 10 Hz: " + frames.relay);
  } finally { room.endGame(); for (const t of room._grace.values()) clearTimeout(t); mock.timers.reset(); }
});
