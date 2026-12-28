// The website page's Socket.IO-like object over the worker, and the kept room key (docs/38 §3, §6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { tabSocket, shouldWarnLeave, deployed } from "../platform/web/socket.js";
import { HOST } from "../platform/web/events.js";

const KEY = { code: "ABCDEF", hostSecret: "s3cret" };

function rig(saved) {
  const data = new Map(saved === undefined ? [] : [["hearth_room", saved]]);
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  /** @type {any[]} */ const workers = [];
  const makeWorker = () => {
    const w = { sent: [], dead: false, onmessage: null, onerror: null, postMessage: (m) => w.sent.push(m), terminate: () => { w.dead = true; }, say: (ev, d) => w.onmessage({ data: { ev, data: d } }) };
    workers.push(w);
    return w;
  };
  return { data, storage, workers, makeWorker };
}
/** @returns {[string, any][]} */
function record(socket, ...evs) {
  const got = [];
  for (const ev of evs) socket.on(ev, (d) => got.push([ev, d]));
  return got;
}

test("a kept key means a room, and start() sends it; nothing is sent before", () => {
  const r = rig(JSON.stringify(KEY));
  const s = tabSocket(r);
  assert.equal(s.hasRoom, true);
  assert.equal(s.id, "tab");
  assert.equal(r.workers.length, 1, "the worker is made at once, so games load early");
  assert.deepEqual(r.workers[0].sent, []);
  const got = record(s, HOST.STATE);
  s.start();
  assert.deepEqual(r.workers[0].sent, [{ ev: HOST.START, data: { resume: KEY } }]);
  assert.deepEqual(got, [[HOST.STATE, { state: "opening" }]], "the page hears at once that it is opening");
});

test("rubbish or blocked storage is no key", () => {
  for (const saved of [undefined, "{", "null", "[]", '{"code":1}', '{"code":"ABCDEF","hostSecret":2}']) {
    const r = rig(saved);
    const s = tabSocket(r);
    assert.equal(s.hasRoom, false, String(saved));
    s.start();
    assert.deepEqual(r.workers[0].sent[0].data, { resume: null }, String(saved));
  }
  const r = rig();
  const blocked = () => { throw new Error("SecurityError"); };
  const s = tabSocket({ makeWorker: r.makeWorker, storage: { getItem: blocked, setItem: blocked } });
  assert.equal(s.hasRoom, false);
  s.start();
  assert.deepEqual(r.workers[0].sent[0].data, { resume: null });
  assert.doesNotThrow(() => r.workers[0].say(HOST.KEY, KEY));
});

test("every new key is kept", () => {
  const r = rig();
  const s = tabSocket(r);
  r.workers[0].say(HOST.KEY, KEY);
  r.workers[0].say(HOST.KEY, { code: "GHJKLM", hostSecret: "two" });
  assert.deepEqual(JSON.parse(r.data.get("hearth_room")), { code: "GHJKLM", hostSecret: "two" });
  s.start();
  assert.equal(r.workers[0].sent[0].data.resume.code, "GHJKLM");
});

test("connect and worker events reach every listener; emit goes to the worker", () => {
  const r = rig();
  const s = tabSocket(r);
  const got = record(s, "connect", "room");
  let second = 0;
  s.on("room", () => second++);
  assert.equal(s.connected, false);
  r.workers[0].say("connect");
  assert.equal(s.connected, true);
  r.workers[0].say("room", { code: "ABCDEF" });
  assert.deepEqual(got, [["connect", undefined], ["room", { code: "ABCDEF" }]]);
  assert.equal(second, 1);
  s.emit("hello");
  s.emit("kick", { playerId: "p" });
  assert.deepEqual(r.workers[0].sent, [{ ev: "hello", data: undefined }, { ev: "kick", data: { playerId: "p" } }]);
});

test("asleep, taken and error disconnect once; host-state fires every time", () => {
  for (const state of ["asleep", "taken", "error"]) {
    const r = rig();
    const s = tabSocket(r);
    const got = record(s, "disconnect", HOST.STATE);
    r.workers[0].say("connect");
    r.workers[0].say(HOST.STATE, { state });
    r.workers[0].say(HOST.STATE, { state });
    assert.equal(s.connected, false);
    assert.deepEqual(got.map(([ev]) => ev), ["disconnect", HOST.STATE, HOST.STATE], state);
  }
});

test("a worker that cannot start is an error, and start() makes a new one", () => {
  const r = rig();
  const s = tabSocket(r);
  const got = record(s, HOST.STATE);
  r.workers[0].onerror({ message: "404" });
  assert.equal(got[0][1].state, "error");
  assert.ok(got[0][1].message);
  assert.equal(r.workers[0].dead, true);
  s.emit("hello"); // nowhere to go, and no throw
  s.start();
  assert.equal(r.workers.length, 2);
  assert.equal(r.workers[1].sent[0].ev, HOST.START);
  r.workers[1].say("connect");
  assert.equal(s.connected, true);
});

test("a fatal error from the worker replaces it; a stray error in a running one does not", () => {
  const r = rig();
  const s = tabSocket(r);
  const got = record(s, "disconnect", HOST.STATE);
  r.workers[0].say("connect");
  r.workers[0].onerror({ message: "a game threw" });
  assert.equal(r.workers[0].dead, false);
  assert.equal(s.connected, true);
  assert.deepEqual(got, []);
  r.workers[0].say(HOST.STATE, { state: "error", message: "could not load the games", fatal: true });
  assert.equal(r.workers[0].dead, true);
  s.start();
  assert.equal(r.workers.length, 2);
});

test("a browser that refuses to make a worker is an error on start, not a throw", () => {
  const s = tabSocket({ makeWorker: () => { throw new Error("SecurityError"); }, storage: rig().storage });
  const got = record(s, HOST.STATE);
  s.start();
  assert.deepEqual(got.map(([, d]) => d.state), ["opening", "error"]);
});

test("leaving asks only while a person is connected", () => {
  assert.equal(shouldWarnLeave([]), false);
  assert.equal(shouldWarnLeave([{ connected: true, bot: true }, { connected: false, bot: false }]), false);
  assert.equal(shouldWarnLeave([{ connected: true, bot: true }, { connected: true, bot: false }]), true);
});

test("a worker that was replaced is no longer heard", () => {
  const r = rig();
  const s = tabSocket(r);
  r.workers[0].onerror({ message: "404" });
  s.start();
  const got = record(s, HOST.STATE, "connect", "room", "disconnect");
  r.workers[0].say("connect");
  r.workers[0].say("room", { code: "OLDOLD" });
  r.workers[0].say(HOST.KEY, KEY);
  r.workers[0].say(HOST.STATE, { state: "error", fatal: true });
  r.workers[0].onerror({ message: "late" });
  assert.deepEqual(got, []);
  assert.equal(s.connected, false);
  assert.equal(r.data.size, 0);
  assert.equal(r.workers[1].dead, false);
});

test("deployed: a changed site hash; no answer in time or no hash is a no", async () => {
  const now = (v) => () => Promise.resolve(v);
  assert.equal(await deployed(Promise.resolve("a"), now("b"), 1000), true);
  assert.equal(await deployed(Promise.resolve("a"), now("a"), 1000), false);
  assert.equal(await deployed(Promise.resolve("a"), now(null), 1000), false);
  assert.equal(await deployed(Promise.resolve(null), now("b"), 1000), false);
  assert.equal(await deployed(Promise.resolve("a"), () => new Promise(() => {}), 10), false);
});
