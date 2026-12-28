// The tab host (docs/38 §3): the room server as a browser worker runs it, here in Node against a fake relay.
import test from "node:test";
import assert from "node:assert/strict";

import { createTabHost, qrImage } from "../platform/web/host.js";
import { HOST } from "../platform/web/events.js";
import { loadEchoGame } from "./fixtures/echo-game.js";
import { fakeRelay, phone } from "./fixtures/fake-relay.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const games = new Map([["echo-game", await loadEchoGame()]]);

/** A tab: the host plus everything it sent its page. Like the page, it says hello on every "connect". */
function tab(t, relay = fakeRelay(), opts = {}) {
  /** @type {{ ev: string, data: any }[]} */ const got = [];
  const host = createTabHost({
    origin: "https://h.test", games, qr: qrImage, fetchFn: relay.fetchFn, WebSocketImpl: relay.WebSocketImpl, ...opts,
    emit: (ev, data) => { got.push({ ev, data }); if (ev === "connect") queueMicrotask(() => host.receive("hello")); },
  });
  t.after(() => host.stop());
  const all = (/** @type {string} */ ev) => got.filter((f) => f.ev === ev).map((f) => f.data);
  const start = async (resume = null) => { host.receive(HOST.START, { resume }); await tick(20); };
  return { host, relay, got, all, start, states: () => all(HOST.STATE).map((s) => s.state) };
}

const join = (relay, code, id = "ph1") => {
  const p = phone(relay, code, id);
  p.say("join", { code, name: "Ann", token: "tok-" + id });
  return p;
};

test("nothing is registered before START", async (t) => {
  const { host, relay, got } = tab(t);
  host.receive("hello");
  await tick(20);
  assert.equal(relay.registered, 0);
  assert.deepEqual(relay.fetched, []);
  assert.ok(got.every((f) => f.ev !== "connect"));
});

test("START opens a room and the page gets ROOM with a join link", async (t) => {
  const { all, start, states, got } = tab(t);
  await start();
  assert.deepEqual(states(), ["opening", "open"]);
  assert.deepEqual(all(HOST.KEY), [{ code: "ABCDEF", hostSecret: "s".repeat(64) }]);
  assert.deepEqual(got.map((f) => f.ev), [HOST.STATE, HOST.KEY, HOST.STATE, "connect", "room"]);
  const [info] = all("room");
  assert.equal(info.code, "ABCDEF");
  assert.equal(info.url, "https://h.test/ABCDEF");
  assert.equal(info.qr, qrImage(info.url));
  assert.deepEqual(info.online, { status: "on", url: "https://h.test", registry: true });
  assert.equal(info.games[0].id, "echo-game");
});

test("qrImage is an SVG data URL that is safe inside HTML", () => {
  const url = qrImage("https://h.test/ABCDEF");
  assert.ok(url.startsWith("data:image/svg+xml"));
  assert.doesNotMatch(url, /["<>]/);
  assert.match(decodeURIComponent(url), /<svg[^>]* width="320"[\s\S]*<path /);
});

test("a second START while opening or open is ignored", async (t) => {
  const { host, relay, states, start } = tab(t);
  host.receive(HOST.START, { resume: null });
  await start();
  await start();
  assert.deepEqual(states(), ["opening", "open"]);
  assert.equal(relay.registered, 1);
  assert.equal(relay.hostSockets.length, 1);
});

test("a phone joins over the relay, the page starts the game, state reaches the page", async (t) => {
  const { host, relay, all, start } = tab(t);
  await start();
  join(relay, "ABCDEF");
  assert.equal(all("lobby").at(-1).players[0].name, "Ann");
  host.receive("start", { id: "echo-game" });
  await tick(1000);
  assert.ok(all("state").length >= 25, `${all("state").length} states`);
  assert.equal(all("state")[0].state.players[0].name, "Ann");
});

test("a refused registration gives state error with its message, and START works again", async (t) => {
  const relay = fakeRelay(), real = relay.fetchFn;
  let busy = 1;
  relay.fetchFn = async (url, init) => busy-- > 0 ? new Response("{}", { status: 429 }) : real(url, init);
  const { all, start, states } = tab(t, relay);
  await start();
  assert.deepEqual(all(HOST.STATE).at(-1), { state: "error", message: "too many rooms from this network - try again later" });
  await start();
  assert.deepEqual(states(), ["opening", "error", "opening", "open"]);
});

test("a second host with the same key: the first says taken and does not dial again", async (t) => {
  const first = tab(t);
  await first.start();
  join(first.relay, "ABCDEF");
  first.host.receive("start", { id: "echo-game" });
  const second = tab(t, first.relay);
  await second.start(first.all(HOST.KEY)[0]);
  assert.deepEqual(first.states(), ["opening", "open", "taken"]);
  assert.match(first.all(HOST.STATE).at(-1).message, /another Back Alley Arcade window/);
  assert.equal(first.all("game-over").length, 1, "the match nobody can reach ends");
  assert.deepEqual(second.states(), ["opening", "open"]);
  await tick(700); // past the first backoff
  assert.equal(first.relay.hostSockets.length, 2);
  assert.equal(first.relay.registered, 1);
});

test("taken at the very first dial: never open, no connect", async (t) => {
  const relay = fakeRelay();
  relay.replaceNext = true;
  const { got, start, states } = tab(t, relay);
  await start();
  assert.deepEqual(states(), ["opening", "taken"]);
  assert.ok(got.every((f) => f.ev !== "connect"));
  await tick(700);
  assert.equal(relay.hostSockets.length, 1);
});

test("no phones for sleepMs: the match ends, the link closes, START reopens the same code", async (t) => {
  const { host, relay, all, start, states } = tab(t, fakeRelay(), { sleepMs: 60, checkMs: 10 });
  await start();
  const a = join(relay, "ABCDEF");
  host.receive("start", { id: "echo-game" });
  a.close();
  await tick(150);
  assert.deepEqual(states(), ["opening", "open", "asleep"]);
  assert.equal(all("game-over").length, 1);
  assert.equal(relay.rooms.get("ABCDEF").hostConnected(), false);
  await start(); // the page sends no key: the worker still has it
  assert.deepEqual(states().slice(-2), ["opening", "open"]);
  assert.equal(all("room").at(-1).code, "ABCDEF");
  assert.equal(relay.registered, 1);
  join(relay, "ABCDEF", "ph2"); // and the new link carries phones
  assert.equal(all("lobby").at(-1).players.at(-1).connected, true);
});

test("waking with a key from the page uses that one", async (t) => {
  const relay = fakeRelay();
  const other = tab(t, relay);
  await other.start(); // registers ABCDEF
  other.host.stop();
  const { all, start } = tab(t, relay, { sleepMs: 30, checkMs: 10 });
  await start(); // QBCDEF
  await tick(80);
  await start(other.all(HOST.KEY)[0]);
  assert.equal(all("room").at(-1).code, "ABCDEF");
});

test("a room registered again while opening reaches the page as a fresh ROOM", async (t) => {
  const { relay, all, start, got } = tab(t, fakeRelay(), { sleepMs: 30, checkMs: 10 });
  await start();
  await tick(80);
  relay.failDials = 1; // the kept room is there but refuses the socket
  const from = got.length;
  await start();
  const after = got.slice(from).map((f) => f.ev);
  assert.ok(after.indexOf("room") < after.indexOf("connect"), "pushed by the new code, not only by hello");
  assert.equal(all("room").at(-1).code, "QBCDEF");
  assert.equal(all(HOST.KEY).at(-1).code, "QBCDEF");
});

test("a connected phone keeps the room awake", async (t) => {
  const { relay, start, states } = tab(t, fakeRelay(), { sleepMs: 60, checkMs: 10 });
  await start();
  join(relay, "ABCDEF");
  await tick(150);
  assert.deepEqual(states(), ["opening", "open"]);
});

test("stop() while the link is still opening leaves no live link", async (t) => {
  const { host, relay, got } = tab(t);
  host.receive(HOST.START, { resume: null });
  host.stop();
  await tick(700);
  assert.ok(got.every((f) => f.ev !== "connect"));
  assert.deepEqual(relay.hostSockets.map((s) => s.readyState), [3]);
  assert.equal(relay.rooms.get("ABCDEF").hostConnected(), false);
  host.receive(HOST.START, { resume: null });
  await tick(20);
  assert.equal(relay.registered, 1, "a stopped host stays stopped");
});

test("a paused computer does not put a busy room to sleep: only time awake counts", async (t) => {
  const { host, relay, all, start, states } = tab(t, fakeRelay(), { sleepMs: 200, checkMs: 20 });
  await start();
  join(relay, "ABCDEF");
  host.receive("start", { id: "echo-game" });
  await tick(30);
  const real = Date.now;
  t.mock.method(Date, "now", () => real() + 3 * 3_600_000); // the lid was closed for three hours...
  relay.hostSockets.at(-1).dropped(1006); // ...and the socket did not survive it
  await tick(100); // several checks, before any phone is back
  assert.deepEqual(states(), ["opening", "open"]);
  assert.equal(all("game-over").length, 0, "the match is still running");
});

test("asleep or taken, the page's lobby events do not reach the room", async (t) => {
  const relay = fakeRelay();
  const { host, all, start, states } = tab(t, relay, { sleepMs: 30, checkMs: 10 });
  const poke = () => { const n = all("lobby").length; host.receive("add-bot"); host.receive("start", { id: "echo-game" }); return all("lobby").length - n; };
  await start();
  await tick(80);
  assert.equal(states().at(-1), "asleep");
  assert.equal(poke(), 0);
  await start();
  relay.hostSockets.at(-1).dropped(4000);
  assert.equal(states().at(-1), "taken");
  assert.equal(poke(), 0);
  assert.equal(all("game-start").length, 0);
});

for (const how of /** @type {const} */ (["asleep", "taken"])) {
  test(`after ${how} and START: a phone resumes its seat, and a blocked phone stays out`, async (t) => {
    const relay = fakeRelay();
    const { host, all, start, states } = tab(t, relay, { sleepMs: 40, checkMs: 10 });
    await start();
    const kicked = phone(relay, "ABCDEF", "bad", "6.6.6.6");
    kicked.say("join", { code: "ABCDEF", name: "Kim", token: "tok-kim" });
    const ann = join(relay, "ABCDEF");
    const seat = ann.frames("joined")[0].data;
    host.receive("kick", { playerId: all("lobby").at(-1).players[0].id, block: true });
    kicked.close(); // as the phone's page does on hearing it
    if (how === "asleep") { ann.close(); await tick(120); } else relay.hostSockets.at(-1).dropped(4000);
    assert.equal(states().at(-1), how);
    await start();
    assert.equal(states().at(-1), "open");
    const back = phone(relay, "ABCDEF", "ph1b");
    back.say("join", { code: "ABCDEF", name: "Ann", token: "tok-ph1" });
    assert.deepEqual(back.frames("joined")[0].data, seat);
    const again = phone(relay, "ABCDEF", "bad2", "6.6.6.6");
    again.say("join", { code: "ABCDEF", name: "Kim", token: "tok-kim" });
    assert.deepEqual(again.frames("join-err").map((f) => f.data.reason), ["you can't come back to this room"]);
  });
}
