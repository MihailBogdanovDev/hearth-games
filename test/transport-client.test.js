// The controller's client transport (docs/28 §Transport seam): LAN wraps Socket.IO, hosted speaks relay frames.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RoomCore, BUDGET_REASON } from "../relay/src/core.js";
import { createTransport, codeFromPath, isLanPage, WATCH_RETRY, WATCH_TRIES, WATCH_GAVE_UP, WATCH_RETRYING } from "../platform/client/controller/transport.js";

class FakeWS {
  static all = [];
  constructor(url) { this.url = url; this.sent = []; this.l = {}; this.closed = false; FakeWS.all.push(this); }
  addEventListener(ev, fn) { (this.l[ev] ||= []).push(fn); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.closed = true; }
  // test drivers
  open() { (this.l.open || []).forEach((f) => f({})); }
  msg(o) { (this.l.message || []).forEach((f) => f({ data: JSON.stringify(o) })); }
  drop(code) { (this.l.close || []).forEach((f) => f({ code })); }
}

/** a manual clock so backoff is observable */
function clock() {
  const q = [];
  return {
    setTimeoutFn: (fn, ms) => { const t = { fn, ms }; q.push(t); return t; },
    clearTimeoutFn: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); },
    q,
    fireNext() { const t = q.shift(); t.fn(); return t.ms; },
  };
}
const loc = (pathname, protocol = "https:") => ({ protocol, host: "relay.example", pathname });
function hosted(pathname = "/abcd", c = clock()) {
  FakeWS.all = [];
  const t = createTransport({ location: loc(pathname), WebSocketImpl: FakeWS, ...c });
  return { t, c, ws: () => FakeWS.all.at(-1) };
}

test("the code comes from the path, uppercased; LAN pages are told apart", () => {
  assert.equal(codeFromPath("/abcd"), "ABCD");
  assert.equal(codeFromPath("/AB23CD"), "AB23CD");
  assert.equal(codeFromPath("/"), null);
  assert.equal(codeFromPath("/index.html"), null);
  assert.equal(codeFromPath("/ABCDEFG"), null);
  assert.equal(codeFromPath("/ABO1"), null, "0/O/1/I are not in the alphabet");
  assert.ok(isLanPage({ pathname: "/controller/" }));
  assert.ok(isLanPage({ pathname: "/controller" }));
  assert.ok(!isLanPage({ pathname: "/controllerX" }));
  assert.ok(!isLanPage({ pathname: "/ABCD" }));
});

test("hosted: dials wss://origin/ws/CODE?role=phone, emits connect when it opens, kind is relayed", () => {
  const { t, ws } = hosted("/abcd");
  assert.equal(ws().url, "wss://relay.example/ws/ABCD?role=phone");
  assert.equal(t.kind, "relayed");
  assert.equal(t.connected, false);
  const seen = [];
  t.on("connect", () => seen.push("connect"));
  ws().open();
  assert.deepEqual(seen, ["connect"]);
  assert.equal(t.connected, true);
});

test("hosted over plain http (local wrangler dev) uses ws://", () => {
  FakeWS.all = [];
  createTransport({ location: loc("/ABCD", "http:"), WebSocketImpl: FakeWS, ...clock() });
  assert.equal(FakeWS.all[0].url, "ws://relay.example/ws/ABCD?role=phone");
});

test("hosted: emit sends a relay frame; host frames reach on() handlers", () => {
  const { t, ws } = hosted();
  ws().open();
  t.emit("join", { code: "ABCD", name: "Ann", token: "t" });
  assert.deepEqual(ws().sent[0], { t: "relay", frame: { ev: "join", data: { code: "ABCD", name: "Ann", token: "t" } } });
  const got = [];
  t.on("joined", (d) => got.push(d));
  ws().msg({ t: "relay", frame: { ev: "joined", data: { id: "p1", slot: 0 } } });
  assert.deepEqual(got, [{ id: "p1", slot: 0 }]);
  ws().msg({ t: "relay", frame: { ev: "nobody-listens" } }); // no handler: ignored
  ws().msg({ t: "garbage" });
});

test("hosted: emits while the socket is down are dropped, not queued", () => {
  const { t, ws } = hosted();
  t.emit("input", { x: 1 });
  ws().open();
  assert.equal(ws().sent.length, 0);
});

test("timeout(ms).emit: ack ids, callback on the matching ack, dropped after the timeout", () => {
  const { t, ws, c } = hosted();
  ws().open();
  let a = 0, b = 0;
  t.timeout(1000).emit("ping-rt", undefined, () => a++);
  t.timeout(1000).emit("ping-rt", () => b++); // socket.io style: callback in the data slot
  assert.deepEqual(ws().sent.map((s) => s.frame.ack), [1, 2]);
  ws().msg({ t: "relay", frame: { ev: "ack", id: 1 } });
  ws().msg({ t: "relay", frame: { ev: "ack", id: 1 } }); // a repeat does nothing
  assert.equal(a, 1);
  assert.equal(b, 0);
  assert.equal(c.fireNext(), 1000); // both timers expire
  c.fireNext();
  ws().msg({ t: "relay", frame: { ev: "ack", id: 2 } });
  assert.equal(b, 0, "a late ack is ignored");
});

test("hosted: drop -> disconnect, reconnect with backoff 0.5 -> 5 s, connect again on reopen", () => {
  const { t, ws, c } = hosted();
  const seen = [];
  t.on("connect", () => seen.push("connect"));
  t.on("disconnect", () => seen.push("disconnect"));
  ws().open();
  const first = ws();
  first.drop();
  assert.deepEqual(seen, ["connect", "disconnect"]);
  assert.equal(t.connected, false);
  assert.equal(c.fireNext(), 500);
  assert.notEqual(ws(), first, "a fresh socket");
  ws().drop(); // never opened: no second disconnect, longer wait
  assert.equal(seen.length, 2);
  const waits = [];
  for (let i = 0; i < 6; i++) { waits.push(c.fireNext()); ws().drop(); }
  assert.deepEqual(waits, [1000, 2000, 4000, 5000, 5000, 5000]);
  c.fireNext();
  ws().open();
  assert.deepEqual(seen, ["connect", "disconnect", "connect"]);
  ws().drop();
  assert.equal(c.fireNext(), 500, "a good connection resets the backoff");
});

test("hosted: relay error frames become join-err; a kick stops reconnecting", () => {
  const { t, ws, c } = hosted();
  const errs = [];
  t.on("join-err", (e) => errs.push(e));
  ws().open();
  ws().msg({ t: "error", reason: "host offline" });
  assert.deepEqual(errs, [{ reason: "host offline" }]);
  ws().msg({ t: "error", reason: "removed" });
  ws().drop();
  assert.equal(c.q.length, 0, "removed: no reconnect");
});

test("hosted: after 'host offline', the host's relay-hello makes the page re-JOIN (synthetic connect)", () => {
  const { t, ws } = hosted();
  const seen = [];
  t.on("connect", () => seen.push("connect"));
  ws().open();
  ws().msg({ t: "relay", frame: { ev: "relay-hello" } }); // host was never away: nothing
  assert.deepEqual(seen, ["connect"]);
  ws().msg({ t: "error", reason: "host offline" });
  ws().msg({ t: "relay", frame: { ev: "relay-hello" } });
  assert.deepEqual(seen, ["connect", "connect"]);
  ws().msg({ t: "relay", frame: { ev: "relay-hello" } });
  assert.equal(seen.length, 2);
});

test("hosted: a code the relay refuses (closes before opening) is reported once, not retried", () => {
  const { t, ws, c } = hosted("/ZZZZ");
  const errs = [];
  t.on("join-err", (e) => errs.push(e.reason));
  ws().drop();
  assert.equal(errs.length, 1);
  assert.match(errs[0], /No room with that code/);
  assert.equal(c.q.length, 0);
});

test("hosted: a refused first dial for a room that ended (410 Gone) says so, once, and stops retrying", async () => {
  FakeWS.all = [];
  const c = clock();
  const t = createTransport({ location: loc("/ZZZZ"), WebSocketImpl: FakeWS, fetchFn: async () => ({ status: 410 }), ...c });
  const errs = [];
  t.on("join-err", (e) => errs.push(e.reason));
  FakeWS.all.at(-1).drop();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(errs.length, 1);
  assert.match(errs[0], /room has ended/);
  assert.equal(c.q.length, 0);
});

test("hosted: a seated phone whose room has ended hears it (410 on the redial) and stops", async () => {
  FakeWS.all = [];
  const c = clock();
  let status = 200;
  const t = createTransport({ location: loc("/abcd"), WebSocketImpl: FakeWS, fetchFn: async () => ({ status }), ...c });
  const errs = [];
  t.on("join-err", (e) => errs.push(e));
  FakeWS.all[0].open();
  FakeWS.all[0].drop();
  c.fireNext(); // the backoff: redial
  FakeWS.all[1].drop(); // refused, the room is still there: a plain blip
  await new Promise((r) => setImmediate(r));
  assert.equal(errs.length, 0);
  status = 410;
  for (let i = 0; i < 6; i++) { c.fireNext(); FakeWS.all.at(-1).drop(); await new Promise((r) => setImmediate(r)); if (errs.some((e) => e.ended)) break; }
  // it had first said it cannot reach the room; then it learns why
  assert.deepEqual(errs.at(-1), { reason: "This room has ended. Scan the new code on the big screen.", ended: true });
  assert.equal(c.q.length, 0, "no more redials");
});

test("hosted: an ended room is heard on the first refused redial", async () => {
  FakeWS.all = [];
  const c = clock();
  const t = createTransport({ location: loc("/abcd"), WebSocketImpl: FakeWS, fetchFn: async () => ({ status: 410 }), ...c });
  const errs = [];
  t.on("join-err", (e) => errs.push(e));
  FakeWS.all[0].open();
  FakeWS.all[0].drop();
  c.fireNext();
  FakeWS.all[1].drop();
  await new Promise((r) => setImmediate(r));
  assert.equal(errs.length, 1);
  assert.equal(errs[0].ended, true);
});

/** A seated phone on /abcd whose redials are refused, the room lookup answering `status()`. */
function refused(status, opts = {}) {
  FakeWS.all = [];
  const c = clock(), errs = [];
  const t = createTransport({ location: loc("/abcd"), WebSocketImpl: FakeWS, fetchFn: async () => { const s = status(); if (!s) throw new Error("offline"); return { status: s }; }, ...c, ...opts });
  t.on("join-err", (e) => errs.push(e));
  FakeWS.all[0].open();
  FakeWS.all[0].drop();
  /** the next backoff, and that dial refused */
  const redial = async () => { c.fireNext(); FakeWS.all.at(-1).drop(); await new Promise((r) => setImmediate(r)); };
  return { t, c, errs, redial };
}

test("hosted: a room past its tombstone (404 after we were in it) has ended too", async () => {
  const { c, errs, redial } = refused(() => 404);
  await redial();
  assert.deepEqual(errs, [{ reason: "This room has ended. Scan the new code on the big screen.", ended: true }]);
  assert.equal(c.q.length, 0, "no more redials, no more wrong-code counts");
});

test("hosted: a 429, a 500 or no network keeps trying", async () => {
  for (const status of [429, 500, 0]) {
    const { c, errs, redial } = refused(() => status);
    for (let i = 0; i < 12; i++) await redial();
    assert.ok(!errs.some((e) => e.ended), String(status));
    assert.equal(c.q.length, 1, `${status}: a redial is waiting`);
  }
});

test("hosted: after a room ended, the same code dials again and gets an answer", async () => {
  const { t, errs, redial } = refused(() => 410);
  await redial();
  const dials = FakeWS.all.length;
  assert.equal(t.setCode("ABCD"), true);
  assert.equal(FakeWS.all.length, dials + 1);
  FakeWS.all.at(-1).drop();
  await new Promise((r) => setImmediate(r));
  assert.match(errs.at(-1).reason, /room has ended/);
  assert.equal(errs.length, 2);
});

test("hosted without a path code: nothing dials until setCode", () => {
  const { t, ws } = hosted("/");
  assert.equal(FakeWS.all.length, 0);
  assert.equal(t.setCode("no"), false);
  assert.equal(t.setCode(" wxyz "), true);
  assert.equal(ws().url, "wss://relay.example/ws/WXYZ?role=phone");
  assert.equal(t.code, "WXYZ");
});

test("LAN pages wrap socket.io: same io() call, passthrough on/emit/timeout, kind lan", () => {
  const calls = [];
  const sock = {
    id: "s1", connected: true,
    on: (...a) => calls.push(["on", ...a]),
    emit: (...a) => calls.push(["emit", ...a]),
    timeout: (ms) => ({ emit: (...a) => calls.push(["timeout", ms, ...a]) }),
  };
  let opts;
  const t = createTransport({ location: loc("/controller/", "http:"), io: (o) => { opts = o; return sock; } });
  assert.deepEqual(opts, { extraHeaders: { "ngrok-skip-browser-warning": "1" } });
  assert.equal(t.kind, "lan");
  assert.equal(t.id, "s1");
  assert.equal(t.connected, true);
  const fn = () => {};
  t.on("x", fn); t.emit("y", 1); t.timeout(1000).emit("ping-rt", fn);
  assert.deepEqual(calls, [["on", "x", fn], ["emit", "y", 1], ["timeout", 1000, "ping-rt", fn]]);
});

// ---- the direct path (docs/28 R7): fake RTCPeerConnection / data channel ----
class FakeChannel {
  constructor(label, opts) { this.label = label; this.opts = opts; this.sent = []; this.readyState = "connecting"; this.closed = false; }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.closed = true; }
  // drivers
  open() { this.readyState = "open"; this.onopen?.({}); }
  msg(o) { this.onmessage?.({ data: JSON.stringify(o) }); }
  drop() { this.readyState = "closed"; this.onclose?.({}); }
}
class FakeRTC {
  static all = [];
  constructor(cfg) { this.cfg = cfg; this.cands = []; this.closed = false; this.connectionState = "new"; FakeRTC.all.push(this); }
  createDataChannel(label, opts) { this.channel = new FakeChannel(label, opts); return this.channel; }
  async createOffer() { return { type: "offer", sdp: "v=0 offer" }; }
  async setLocalDescription(d) { this.local = d; }
  async setRemoteDescription(d) { this.remote = d; }
  async addIceCandidate(c) { this.cands.push(c); }
  close() { this.closed = true; }
  emitCandidate(c) { this.onicecandidate?.({ candidate: c }); }
  setState(s) { this.connectionState = s; this.onconnectionstatechange?.({}); }
}
const flush = () => new Promise((r) => setImmediate(r));
function directPhone() {
  FakeWS.all = []; FakeRTC.all = [];
  const c = clock();
  const t = createTransport({ location: loc("/abcd"), WebSocketImpl: FakeWS, RTCPeerConnectionImpl: FakeRTC, ...c });
  const events = [];
  for (const ev of ["connect", "disconnect", "state"]) t.on(ev, (d) => events.push(ev + (d === undefined ? "" : ":" + JSON.stringify(d))));
  const ws = () => FakeWS.all.at(-1);
  ws().open();
  return { t, c, ws, events, pc: () => FakeRTC.all.at(-1) };
}
const timers = (c, ms) => c.q.filter((x) => x.ms === ms);
const failTry = (c) => c.q.splice(c.q.indexOf(timers(c, 5000)[0]), 1)[0].fn(); // 5 s pass with no channel

test("direct: after JOIN an offer goes out over {t:sig} and the channel is named hearth, ordered, STUN configured", async () => {
  const { t, ws, pc } = directPhone();
  assert.equal(FakeRTC.all.length, 0, "nothing before the page has joined");
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  await flush();
  assert.equal(pc().channel.label, "hearth");
  assert.equal(pc().channel.opts.ordered, true);
  assert.deepEqual(pc().cfg.iceServers, [{ urls: "stun:stun.cloudflare.com:3478" }]);
  assert.deepEqual(ws().sent.at(-1), { t: "sig", data: { sdp: { type: "offer", sdp: "v=0 offer" } } });
  pc().emitCandidate({ candidate: "cand1" });
  assert.deepEqual(ws().sent.at(-1), { t: "sig", data: { cand: { candidate: "cand1" } } });
  // the host's answer and candidates are applied (candidates before the answer wait for it)
  ws().msg({ t: "sig", data: { cand: { candidate: "early" } } });
  ws().msg({ t: "sig", data: { sdp: { type: "answer", sdp: "v=0 answer" } } });
  await flush(); await flush();
  assert.deepEqual(pc().remote, { type: "answer", sdp: "v=0 answer" });
  assert.deepEqual(pc().cands, [{ candidate: "early" }]);
  ws().msg({ t: "sig", data: { cand: { candidate: "late" } } });
  await flush();
  assert.equal(pc().cands.length, 2);
});

test("direct: channel opens within 5 s -> kind direct, connect fires, frames go over the channel, host frames come back", async () => {
  const { t, ws, events, pc } = directPhone();
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  await flush();
  events.length = 0;
  const relaySent = ws().sent.length;
  pc().channel.open();
  assert.equal(t.kind, "direct");
  assert.deepEqual(events, ["connect"], "the page re-JOINs from this");
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  t.emit("input", { dx: 1, dy: 0 });
  assert.deepEqual(pc().channel.sent.map((f) => f.ev), ["join", "input"]);
  assert.deepEqual(pc().channel.sent[1], { ev: "input", data: { dx: 1, dy: 0 } });
  assert.equal(ws().sent.length, relaySent, "nothing more over the relay");
  // acks and events arrive over the channel
  let acked = 0;
  t.timeout(1000).emit("ping-rt", undefined, () => acked++);
  assert.equal(pc().channel.sent.at(-1).ack, 1);
  pc().channel.msg({ ev: "ack", id: 1 });
  assert.equal(acked, 1);
  pc().channel.msg({ ev: "state", data: { n: 1 } });
  assert.ok(events.includes('state:{"n":1}'));
  // the relay socket dropping does not disturb a working direct path
  ws().drop();
  assert.ok(!events.includes("disconnect"));
  assert.equal(t.connected, true);
});

test("direct: no channel in 5 s -> stays relayed, retries at 30 s, gives up after 5 tries", async () => {
  const { t, c, events, pc, ws } = directPhone();
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  await flush();
  assert.equal(timers(c, 5000).length, 1);
  events.length = 0;
  c.q.splice(c.q.indexOf(timers(c, 5000)[0]), 1)[0].fn(); // 5 s pass
  assert.equal(t.kind, "relayed");
  assert.equal(pc().closed, true);
  assert.deepEqual(events, [], "never was direct: no connect churn");
  assert.equal(timers(c, 30000).length, 1);
  for (let i = 2; i <= 5; i++) {
    c.q.splice(c.q.indexOf(timers(c, 30000)[0]), 1)[0].fn(); // 30 s: next try
    await flush();
    assert.equal(FakeRTC.all.length, i);
    c.q.splice(c.q.indexOf(timers(c, 5000)[0]), 1)[0].fn();
  }
  assert.equal(timers(c, 30000).length, 0, "5 tries per page load, then stop");
  // relay frames still work
  t.emit("input", { dx: 0, dy: 1 });
  assert.equal(ws().sent.at(-1).frame.ev, "input");
});

test("direct: a retry that succeeds switches over late", async () => {
  const { t, c, pc } = directPhone();
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  await flush();
  c.q.splice(c.q.indexOf(timers(c, 5000)[0]), 1)[0].fn();
  c.q.splice(c.q.indexOf(timers(c, 30000)[0]), 1)[0].fn();
  await flush();
  pc().channel.open();
  assert.equal(t.kind, "direct");
});

test("direct: channel closes -> back on the relay at once, connect fires, then it retries", async () => {
  const { t, c, ws, events, pc } = directPhone();
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  await flush();
  pc().channel.open();
  events.length = 0;
  pc().channel.drop();
  assert.equal(t.kind, "relayed");
  assert.deepEqual(events, ["connect"]);
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  assert.equal(ws().sent.at(-1).frame.ev, "join", "the re-JOIN goes over the relay");
  await flush();
  assert.equal(FakeRTC.all.length, 2, "the next try starts at once");
  assert.equal(timers(c, 30000).length, 0);
});

test("direct: ICE failing after the channel opened also falls back", async () => {
  const { t, events, pc } = directPhone();
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  await flush();
  pc().channel.open();
  events.length = 0;
  pc().setState("failed");
  assert.equal(t.kind, "relayed");
  assert.deepEqual(events, ["connect"]);
});

test("direct: LAN pages and browsers without WebRTC never try", async () => {
  FakeWS.all = []; FakeRTC.all = [];
  const t = createTransport({ location: loc("/abcd"), WebSocketImpl: FakeWS, ...clock() }); // no RTC implementation
  FakeWS.all[0].open();
  t.emit("join", { code: "ABCD", name: "Ann" });
  await flush();
  assert.equal(FakeRTC.all.length, 0);
  assert.equal(t.kind, "relayed");
});

// ---- phone mode after a host page reload (docs/38): the clock never advances for a new offer ----
/** a phone whose page re-JOINs on every "connect", like the real one */
async function joinedPhone() {
  const p = directPhone();
  const join = () => p.t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  p.t.on("connect", join);
  join();
  await flush();
  return p;
}
const offers = (ws) => ws().sent.filter((m) => m.t === "sig" && m.data.sdp).length;
const sentSince = (ws, n) => ws().sent.slice(n).map((m) => m.frame?.ev || m.t);
const hostOffline = (ws) => ws().msg({ t: "error", reason: "host offline" });
const relayHello = (ws) => ws().msg({ t: "relay", frame: { ev: "relay-hello" } });

test("phone: relay-hello after host offline starts a direct try at once, even after 5 failed tries", async () => {
  const { c, ws } = await joinedPhone();
  failTry(c);
  for (let i = 2; i <= 5; i++) {
    c.q.splice(c.q.indexOf(timers(c, 30000)[0]), 1)[0].fn();
    await flush();
    failTry(c);
  }
  assert.equal(offers(ws), 5);
  hostOffline(ws);
  const n = ws().sent.length;
  relayHello(ws);
  await flush();
  assert.equal(offers(ws), 6, "exactly one new offer");
  assert.deepEqual(sentSince(ws, n), ["join", "sig"], "the re-JOIN goes out first");
});

test("phone: relay-hello drops a half-open peer and the waiting retry, with a page that doesn't re-JOIN", async () => {
  const { t, c, ws, pc } = directPhone();
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  await flush();
  const half = pc();
  hostOffline(ws);
  relayHello(ws);
  await flush();
  assert.equal(half.closed, true);
  assert.equal(offers(ws), 2);
  assert.equal(timers(c, 5000).length, 1);
  failTry(c);
  assert.equal(timers(c, 30000).length, 1);
  hostOffline(ws);
  relayHello(ws);
  await flush();
  assert.equal(offers(ws), 3);
  assert.equal(timers(c, 30000).length, 0);
});

test("phone: channel closes before relay-hello: nothing while the host is offline, then one try", async () => {
  const { c, ws, pc } = await joinedPhone();
  pc().channel.open();
  hostOffline(ws);
  pc().channel.drop();
  await flush();
  assert.equal(offers(ws), 1);
  assert.equal(timers(c, 30000).length, 0);
  relayHello(ws);
  await flush();
  assert.equal(offers(ws), 2);
});

test("phone: a retry timer that fires while the host is offline starts nothing", async () => {
  const { c, ws } = await joinedPhone();
  failTry(c);
  hostOffline(ws);
  c.q.splice(c.q.indexOf(timers(c, 30000)[0]), 1)[0].fn();
  await flush();
  assert.equal(offers(ws), 1);
});

test("phone: channel closes after relay-hello: a direct try starts at once", async () => {
  const { t, ws, pc } = await joinedPhone();
  pc().channel.open();
  hostOffline(ws);
  relayHello(ws);
  await flush();
  const n = ws().sent.length;
  pc().channel.drop();
  await flush();
  assert.equal(t.kind, "relayed");
  assert.equal(offers(ws), 2);
  assert.deepEqual(sentSince(ws, n), ["join", "sig"]);
});

test("phone: an open channel is left alone on relay-hello", async () => {
  const { t, ws, pc } = await joinedPhone();
  pc().channel.open();
  const first = pc();
  hostOffline(ws);
  relayHello(ws);
  await flush();
  assert.equal(first.closed, false);
  assert.equal(t.kind, "direct");
  assert.equal(FakeRTC.all.length, 1);
});

test("phone: a channel that keeps dropping stops after 5 tries", async () => {
  const { c, ws, pc } = await joinedPhone();
  for (let i = 1; i <= 5; i++) {
    assert.equal(offers(ws), i);
    pc().channel.open();
    pc().channel.drop();
    await flush();
  }
  assert.equal(offers(ws), 5);
  assert.equal(timers(c, 30000).length, 0);
});

test("phone: past the daily allowance, a host reload still ends in a new offer (real RoomCore)", async () => {
  const { t, ws, pc } = directPhone();
  const room = new RoomCore({ code: "ABCD", secret: "s", budget: 1 });
  const got = [], heard = [];
  const host = (f) => heard.push(f);
  room.hostOpen(host);
  room.phoneOpen("p1", "1.2.3.4", (f) => { got.push(f); ws().msg(f); });
  ws().send = (s) => { const m = JSON.parse(s); ws().sent.push(m); room.fromPhone("p1", m); };
  const join = () => t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  t.on("connect", join);
  join(); // spends the whole allowance
  await flush();
  pc().channel.open(); // the re-JOIN rides the channel
  t.emit("input", { dx: 1, dy: 0 });
  room.hostClose();
  room.hostOpen(host);
  pc().channel.drop(); // the old page's channel dies; its re-JOIN over the relay is refused
  await flush();
  assert.ok(got.some((f) => f.reason === BUDGET_REASON));
  const n = heard.filter((f) => f.t === "sig").length;
  room.fromHost({ t: "relay", to: "p1", frame: { ev: "relay-hello" } }); // what the reloaded host sends
  await flush();
  assert.equal(heard.filter((f) => f.t === "sig").length, n + 1);
});

test("phone: another error between host offline and relay-hello does not cancel the hello", async () => {
  const { c, ws } = await joinedPhone();
  failTry(c);
  hostOffline(ws);
  ws().msg({ t: "error", reason: BUDGET_REASON });
  relayHello(ws);
  await flush();
  assert.equal(offers(ws), 2);
});

test("phone: relay-hello before any join sends no offer; the later join does", async () => {
  const { t, ws } = directPhone();
  hostOffline(ws);
  relayHello(ws);
  await flush();
  assert.equal(offers(ws), 0);
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  await flush();
  assert.equal(offers(ws), 1);
});

// ---- watch mode (docs/35 §2): a remote viewer; the socket only signals, every frame rides the data channel ----
function watcher(code = "abcdef") {
  FakeWS.all = []; FakeRTC.all = [];
  const c = clock();
  const t = createTransport({ location: loc("/watch"), watch: true, code, WebSocketImpl: FakeWS, RTCPeerConnectionImpl: FakeRTC, ...c });
  const events = [];
  for (const ev of ["connect", "disconnect", "direct-wait", "join-err"]) t.on(ev, (d) => events.push(ev + (d === undefined ? "" : ":" + JSON.stringify(d))));
  const ws = () => FakeWS.all.at(-1);
  return { t, c, ws, events, pc: () => FakeRTC.all.at(-1) };
}

test("watch: dials the given code, not the /watch path; no code means no dial until setCode", () => {
  const { ws } = watcher("abcdef");
  assert.match(ws().url, /\/ws\/ABCDEF\?role=phone$/);
  const w = watcher(null);
  assert.equal(FakeWS.all.length, 0);
  assert.equal(w.t.setCode("ABCDEF"), true);
  assert.equal(FakeWS.all.length, 1);
  assert.match(w.ws().url, /\/ws\/ABCDEF\?role=phone$/);
});

test("watch: offers as soon as the socket opens, no connect until the channel opens", async () => {
  const { t, ws, events, pc } = watcher();
  ws().open();
  await flush();
  assert.deepEqual(ws().sent, [{ t: "sig", data: { sdp: { type: "offer", sdp: "v=0 offer" } } }]);
  assert.deepEqual(events, []);
  assert.equal(t.connected, false);
  pc().channel.open();
  assert.deepEqual(events, ["connect"]);
  assert.equal(t.kind, "direct");
  assert.equal(t.connected, true);
});

test("watch: never sends a relay frame", async () => {
  const { t, ws, pc } = watcher();
  ws().open();
  await flush();
  t.emit("hello", { watch: true, code: "ABCDEF" });
  assert.ok(!ws().sent.some((m) => m.t === "relay"));
  assert.equal(pc().channel.sent.length, 0);
  pc().channel.open();
  t.emit("hello", { watch: true, code: "ABCDEF" });
  assert.deepEqual(pc().channel.sent, [{ ev: "hello", data: { watch: true, code: "ABCDEF" } }]);
  assert.ok(!ws().sent.some((m) => m.t === "relay"));
});

test("watch: a try with no channel in 5 s fires direct-wait and retries after 3 s; 20 failures give join-err WATCH_GAVE_UP and stop", async () => {
  const { c, ws, events } = watcher();
  assert.equal(WATCH_RETRY, 3000); assert.equal(WATCH_TRIES, 20);
  assert.match(WATCH_RETRYING, /Retrying…$/);
  ws().open();
  await flush();
  for (let i = 1; i <= WATCH_TRIES; i++) {
    assert.equal(FakeRTC.all.length, i);
    failTry(c);
    if (i < WATCH_TRIES) {
      assert.equal(timers(c, 3000).length, 1);
      c.q.splice(c.q.indexOf(timers(c, 3000)[0]), 1)[0].fn();
      await flush();
    }
  }
  assert.equal(events.filter((e) => e === "direct-wait").length, WATCH_TRIES);
  assert.deepEqual(events.filter((e) => e.startsWith("join-err")), ["join-err:" + JSON.stringify({ reason: WATCH_GAVE_UP })]);
  assert.equal(timers(c, 3000).length, 0);
  assert.equal(FakeRTC.all.length, WATCH_TRIES, "no further offers");
  assert.ok(!events.includes("connect"));
  // given up = stopped: socket closed, no redial, later relay errors say nothing
  const sock = ws();
  assert.equal(sock.closed, true);
  assert.equal(c.q.length, 0, "no timers left");
  sock.drop();
  assert.equal(c.q.length, 0, "no redial");
  sock.msg({ t: "error", reason: "host offline" });
  assert.equal(events.filter((e) => e.startsWith("join-err")).length, 1);
});

test("watch: an open channel that drops fires disconnect + direct-wait, then reconnects after 3 s; the try count resets after a success", async () => {
  const { t, c, ws, events, pc } = watcher();
  ws().open();
  await flush();
  for (let i = 0; i < WATCH_TRIES - 1; i++) { // 19 failures in a row
    failTry(c);
    c.q.splice(c.q.indexOf(timers(c, 3000)[0]), 1)[0].fn();
    await flush();
  }
  pc().channel.open();
  events.length = 0;
  pc().channel.drop();
  assert.deepEqual(events, ["disconnect", "direct-wait"]);
  assert.equal(t.connected, false);
  assert.equal(timers(c, 3000).length, 1);
  c.q.splice(c.q.indexOf(timers(c, 3000)[0]), 1)[0].fn();
  await flush();
  assert.equal(FakeRTC.all.length, WATCH_TRIES + 1);
  failTry(c); // would be the 21st failure without the reset
  assert.ok(!events.some((e) => e.startsWith("join-err")));
  assert.equal(timers(c, 3000).length, 1);
});

test("watch: the drop of an open channel is not a failed try; 20 failed tries after it give up", async () => {
  const { c, ws, events, pc } = watcher();
  ws().open();
  await flush();
  pc().channel.open();
  pc().channel.drop();
  for (let i = 1; i <= WATCH_TRIES; i++) {
    if (i > 1 || timers(c, 3000).length) { c.q.splice(c.q.indexOf(timers(c, 3000)[0]), 1)[0].fn(); await flush(); }
    assert.ok(!events.some((e) => e.startsWith("join-err")), "no give-up before try " + i + " fails");
    failTry(c);
  }
  assert.equal(events.filter((e) => e.startsWith("join-err")).length, 1);
});

test("watch: host offline counts no tries and starts no offers; relay-hello restarts at once", async () => {
  const { c, ws, events } = watcher();
  ws().open();
  await flush();
  ws().msg({ t: "error", reason: "host offline" });
  const n = FakeRTC.all.length;
  for (let i = 0; i < WATCH_TRIES + 2; i++) { // what would have been 20+ cycles
    while (c.q.length) c.q.shift().fn();
    await flush();
  }
  assert.equal(FakeRTC.all.length, n, "no offers while the host is down");
  assert.deepEqual(events, ['join-err:{"reason":"host offline"}'], "no direct-wait spam, no give-up");
  ws().msg({ t: "relay", frame: { ev: "relay-hello" } });
  await flush();
  assert.equal(FakeRTC.all.length, n + 1);
});

test("watch: a code with spaces or lower case is trimmed and uppercased", () => {
  const { ws } = watcher(" abcdef ");
  assert.match(ws().url, /\/ws\/ABCDEF\?role=phone$/);
});

test("watch: relay-hello after host offline starts a fresh offer at once", async () => {
  const { ws, events } = watcher();
  ws().open();
  await flush();
  ws().msg({ t: "error", reason: "host offline" });
  assert.deepEqual(events, ['join-err:{"reason":"host offline"}']);
  const n = FakeRTC.all.length;
  ws().msg({ t: "relay", frame: { ev: "relay-hello" } });
  await flush();
  assert.equal(FakeRTC.all.length, n + 1);
  assert.equal(ws().sent.at(-1).data.sdp.type, "offer");
  assert.ok(!events.includes("connect"));
});

test("watch: an open channel survives 'host offline' (frames keep flowing); relay-hello then leaves it alone", async () => {
  const { t, ws, events, pc } = watcher();
  ws().open();
  await flush();
  pc().channel.open();
  const got = [];
  t.on("state", (d) => got.push(d));
  events.length = 0;
  ws().msg({ t: "error", reason: "host offline" });
  assert.ok(!events.includes("disconnect"), "no disconnect");
  assert.equal(t.connected, true);
  assert.equal(t.kind, "direct");
  pc().channel.msg({ ev: "state", data: 1 });
  t.emit("hello", { watch: true, code: "ABCDEF" });
  assert.deepEqual(got, [1]);
  assert.equal(pc().channel.sent.at(-1).ev, "hello");
  const n = FakeRTC.all.length;
  ws().msg({ t: "relay", frame: { ev: "relay-hello" } });
  await flush();
  assert.equal(FakeRTC.all.length, n, "no new offer: the open channel stays");
  assert.equal(t.connected, true);
  assert.ok(!events.includes("disconnect"));
});

test("watch: 'host offline' then the open channel closing on its own pauses tries until relay-hello", async () => {
  const { c, ws, pc } = watcher();
  ws().open();
  await flush();
  pc().channel.open();
  ws().msg({ t: "error", reason: "host offline" });
  pc().channel.drop();
  const n = FakeRTC.all.length;
  while (c.q.length) c.q.shift().fn();
  await flush();
  assert.equal(FakeRTC.all.length, n, "no tries while the host is down");
  ws().msg({ t: "relay", frame: { ev: "relay-hello" } });
  await flush();
  assert.equal(FakeRTC.all.length, n + 1);
});

test("direct: a live channel with the relay down is not told the room cannot be reached; once it drops, it is", async () => {
  const { t, ws, c, pc } = directPhone();
  const errs = [];
  t.on("join-err", (e) => errs.push(e.reason));
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  await flush();
  const ch = pc().channel;
  ch.open();
  ws().drop();
  const redial = () => { const i = c.q.findIndex((x) => x.ms <= 5000); c.q.splice(i, 1)[0].fn(); ws().drop(); };
  for (let i = 0; i < 10; i++) redial();
  assert.deepEqual(errs, [], "the game is running");
  ch.drop();
  redial();
  assert.deepEqual(errs, ["Can't reach the room - is the host still online?"]);
});

// ---- the room service's limits, on the phone (docs/39) ----
const RESET = new Date(2026, 11, 26, 2, 0).getTime(); // 02:00 wherever the test runs
const USED_UP = "Today's free online time is used up. It starts again at 02:00.";
const FLOODED = "Too many messages from this phone - check your connection, then join again";
const answered = (status, body) => async () => ({ status, json: async () => body });
const settle = () => new Promise((r) => setImmediate(r));

test("limits: a first join refused while the day is used up says so, not 'no room'", async () => {
  for (const [body, expected] of [[{ reason: "allowance", resetAt: RESET }, USED_UP], [{ reason: "unavailable" }, "Can't reach the room - is the host still online?"]]) {
    FakeWS.all = [];
    const c = clock(), errs = [];
    const t = createTransport({ location: loc("/abcd"), WebSocketImpl: FakeWS, fetchFn: answered(503, body), ...c });
    t.on("join-err", (e) => errs.push(e.reason));
    FakeWS.all[0].drop();
    await settle();
    assert.deepEqual(errs, [expected]);
    assert.equal(c.q.length, 0);
  }
});

test("limits: a seated phone keeps its direct channel and keeps redialling through a used-up day", async () => {
  FakeWS.all = []; FakeRTC.all = [];
  const c = clock(), errs = [];
  const t = createTransport({ location: loc("/abcd"), WebSocketImpl: FakeWS, RTCPeerConnectionImpl: FakeRTC, fetchFn: answered(503, { reason: "allowance", resetAt: RESET }), ...c });
  t.on("join-err", (e) => errs.push(e.reason));
  FakeWS.all[0].open();
  t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  await flush();
  FakeRTC.all[0].channel.open();
  FakeWS.all[0].drop();
  for (let i = 0; i < 8; i++) { c.fireNext(); FakeWS.all.at(-1).drop(); await settle(); }
  assert.equal(t.kind, "direct");
  assert.equal(FakeRTC.all[0].closed, false);
  assert.deepEqual(errs, []);
  assert.equal(c.q.length, 1, "still redialling");
  FakeRTC.all[0].channel.drop(); // now it has only the room service
  c.fireNext(); for (let i = 0; i < 6; i++) { FakeWS.all.at(-1).drop(); await settle(); c.fireNext(); }
  assert.equal(errs.at(-1), USED_UP);
});

/** A seated phone, `direct` or relayed, with what the page hears. */
async function seated(direct) {
  const p = directPhone(), errs = [];
  p.t.on("join-err", (e) => errs.push(e));
  p.t.emit("join", { code: "ABCD", name: "Ann", token: "tok" });
  await flush();
  if (direct) p.pc().channel.open();
  p.c.q.length = 0;
  p.events.length = 0;
  return { ...p, errs };
}
const flood = (ws, how) => (how === "frame" ? ws.msg({ t: "error", reason: "too many messages" }) : ws.drop(4029));

test("limits: cut off once: own socket closed at once, one dial after 5 s, nothing shown", async () => {
  for (const how of ["frame", "close"]) {
    const { c, ws, events, errs } = await seated(false);
    const first = ws();
    flood(first, how);
    if (how === "frame") { assert.equal(first.closed, true, "without waiting for the close"); first.drop(4029); }
    assert.deepEqual(events, ["disconnect"], how);
    assert.deepEqual(errs, []);
    assert.deepEqual(c.q.map((x) => x.ms), [5000], how);
    c.fireNext();
    assert.notEqual(ws(), first);
    ws().open();
    assert.deepEqual(events, ["disconnect", "connect"]);
  }
});

test("limits: cut off twice within 10 minutes: the reason stays and it stops, until joining by hand", async () => {
  for (const how of ["frame", "close"]) {
    const { t, c, ws, errs } = await seated(false);
    flood(ws(), how);
    c.fireNext();
    ws().open();
    flood(ws(), how);
    assert.deepEqual(errs, [{ reason: FLOODED, again: true }], how);
    assert.equal(c.q.filter((x) => x.ms !== 30000).length, 0, "no redial");
    const dials = FakeWS.all.length;
    assert.equal(t.setCode("ABCD"), true);
    assert.equal(FakeWS.all.length, dials + 1);
    ws().open();
    flood(ws(), how);
    assert.equal(errs.length, 1, "a fresh start: the first time again");
    assert.ok(c.q.some((x) => x.ms === 5000));
  }
});

test("limits: a direct channel stays open through both, and its later drop says why", async () => {
  const { t, c, ws, events, errs, pc } = await seated(true);
  flood(ws(), "frame");
  c.fireNext();
  ws().open();
  flood(ws(), "close");
  assert.equal(t.kind, "direct");
  assert.equal(pc().closed, false);
  assert.deepEqual(events, [], "the game never noticed");
  assert.deepEqual(errs, [{ reason: FLOODED, again: false }]);
  assert.equal(c.q.length, 0);
  pc().channel.drop();
  assert.deepEqual(events, ["disconnect"]);
  assert.deepEqual(errs.at(-1), { reason: FLOODED, again: true });
  assert.equal(c.q.length, 0, "no redial, no offer");
});

test("limits: a second cut-off after 10 minutes is a first one again", async () => {
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const { c, ws, errs } = await seated(false);
    flood(ws(), "frame");
    c.fireNext();
    ws().open();
    now += 600_000;
    flood(ws(), "frame");
    assert.deepEqual(errs, []);
    assert.deepEqual(c.q.map((x) => x.ms), [5000]);
  } finally { Date.now = realNow; }
});

test("limits: told the allowance is used up, the phone sends only signalling until it reconnects or the day changes", async () => {
  const realNow = Date.now;
  let now = 30_000 * 86_400_000 + 1000;
  Date.now = () => now;
  try {
    const { t, ws, c } = await seated(false);
    ws().msg({ t: "error", reason: BUDGET_REASON });
    const n = ws().sent.length;
    t.emit("input", { dx: 1, dy: 0 });
    t.timeout(1000).emit("ping-rt", () => {});
    assert.equal(ws().sent.length, n);
    c.q.length = 0;
    t.emit("join", { code: "ABCD" });
    hostOffline(ws);
    relayHello(ws); // signalling goes on
    await flush();
    assert.deepEqual(sentSince(ws, n), ["sig"]);
    now += 86_400_000;
    t.emit("input", { dx: 1, dy: 0 });
    assert.equal(ws().sent.at(-1).frame.ev, "input", "a new UTC day");
    ws().msg({ t: "error", reason: BUDGET_REASON });
    ws().drop();
    c.q.find((x) => x.ms === 500).fn();
    ws().open();
    t.emit("input", { dx: 1, dy: 0 });
    assert.equal(ws().sent.at(-1).frame.ev, "input", "a new connection");
  } finally { Date.now = realNow; }
});

test("limits: the used-up reason comes back after a 'connect' that cannot re-join", async () => {
  const { ws, errs, events, pc } = await seated(true);
  ws().msg({ t: "error", reason: BUDGET_REASON });
  errs.length = 0;
  pc().channel.drop();
  assert.deepEqual(events, ["connect"]);
  assert.deepEqual(errs, [{ reason: BUDGET_REASON }]);
  hostOffline(ws);
  errs.length = 0;
  relayHello(ws);
  assert.deepEqual(errs, [{ reason: BUDGET_REASON }]);
});

test("limits: used up wins over 'too many messages'", async () => {
  const { c, ws, errs } = await seated(false);
  for (let i = 0; i < 2; i++) {
    ws().msg({ t: "error", reason: BUDGET_REASON });
    flood(ws(), "frame");
    if (i === 0) { c.fireNext(); ws().open(); }
  }
  assert.deepEqual(errs.at(-1), { reason: BUDGET_REASON, again: true });
  assert.ok(!errs.some((e) => e.reason === FLOODED));
});

test("limits: a viewer cut off twice keeps its stream, and hears why when that stream ends", async () => {
  const { t, c, ws } = watcher();
  const errs = [], events = [];
  t.on("join-err", (e) => errs.push(e));
  t.on("disconnect", () => events.push("disconnect"));
  ws().open();
  await flush();
  FakeRTC.all.at(-1).channel.open();
  flood(ws(), "frame");
  c.q.find((x) => x.ms === 5000).fn();
  ws().open();
  flood(ws(), "frame");
  assert.deepEqual(errs, [{ reason: FLOODED, again: false }]);
  assert.deepEqual(events, []);
  FakeRTC.all.at(-1).channel.drop();
  assert.deepEqual(events, ["disconnect"]);
  assert.deepEqual(errs.at(-1), { reason: FLOODED, again: true });
});

test("limits: the big-screen page shows a viewer the code gate only when nothing carries the stream", () => {
  const html = readFileSync(new URL("../platform/client/screen/index.html", import.meta.url), "utf8");
  const body = html.match(/socket\.on\(MSG\.JOIN_ERR, (\([\s\S]*?\n {4}\})\);/)[1];
  const run = (arg) => {
    const gated = [], el = {}, said = [];
    const $ = (id) => (el[id] ||= { focus() {} });
    new Function("hosted", "viewer", "socket", "$", "gate", "viewerMsg", "picture", "draw", "watchCode", `return (${body})`)(
      false, true, { connected: true }, $, (on) => gated.push(on), (s) => said.push(s), { standDown() {} }, () => {}, "ABCD")(arg);
    return { gated, said };
  };
  assert.deepEqual(run({ reason: FLOODED, again: false }), { gated: [], said: [FLOODED] });
  assert.deepEqual(run({ reason: FLOODED, again: true }).gated, [true]);
  assert.deepEqual(run({ reason: "no such room" }).gated, [true]);
});

/** A relayed phone with its monotonic clock held, told "used up" with `left` seconds to go. */
async function usedUp(left, { open = false } = {}) {
  FakeWS.all = []; FakeRTC.all = [];
  const c = clock(), time = { mono: 5000 };
  const t = createTransport({ location: loc("/ABCD"), WebSocketImpl: FakeWS, RTCPeerConnectionImpl: FakeRTC, nowFn: () => time.mono, ...c });
  const ws = () => FakeWS.all.at(-1), events = [];
  t.on("connect", () => { events.push("connect"); t.emit("join", { code: "ABCD" }); });
  ws().open();
  await flush();
  if (open) FakeRTC.all.at(-1).channel.open();
  events.length = 0;
  c.q.length = 0;
  ws().msg({ t: "error", reason: BUDGET_REASON, ...(left !== undefined && { left }) });
  return { t, c, ws, events, time };
}

test("limits: used up mutes for the relay's `left` seconds, then 'connect' fires once so the page joins again", async () => {
  const realNow = Date.now;
  let date = 30_000 * 86_400_000 + 1000;
  Date.now = () => date;
  try {
    const { t, c, ws, events, time } = await usedUp(60);
    const n = ws().sent.length;
    date += 86_400_000; // a phone whose date says tomorrow already
    time.mono += 59_999;
    t.emit("input", {});
    assert.equal(ws().sent.length, n);
    assert.equal(c.q.length, 1);
    time.mono += 2001;
    assert.ok(c.q[0].ms >= 60_000 && c.q[0].ms <= 65_000, `${c.q[0].ms}`);
    c.fireNext();
    assert.deepEqual(events, ["connect"]);
    assert.deepEqual(sentSince(ws, n), ["join"]);
    assert.equal(c.q.length, 0);
  } finally { Date.now = realNow; }
});

test("limits: the end of the mute fires no 'connect' over an open channel, on a later socket or for an old relay", async () => {
  const direct = await usedUp(60, { open: true });
  direct.c.fireNext();
  assert.deepEqual(direct.events, []);
  const dropped = await usedUp(60);
  dropped.ws().drop();
  dropped.c.q.find((x) => x.ms > 5000).fn();
  assert.deepEqual(dropped.events, []);
  const old = await usedUp(undefined);
  assert.equal(old.c.q.length, 0, "until the day changes, as before");
  const closed = await usedUp(60);
  closed.t.close();
  assert.equal(closed.c.q.length, 0, "nothing left pending");
});

test("phone: while the host is gone only signalling and join go over the relay; the first frames after it is back do too", async () => {
  const { t, ws } = hosted();
  ws().open();
  hostOffline(ws);
  const n = ws().sent.length;
  t.emit("input", { dx: 1, dy: 0 });
  t.emit("action", { id: "a" });
  t.timeout(1000).emit("ping-rt", () => {});
  assert.equal(ws().sent.length, n);
  t.emit("join", { code: "ABCD" });
  assert.deepEqual(sentSince(ws, n), ["join"]);
  t.on("connect", () => t.emit("input", { dx: 0, dy: 0 }));
  relayHello(ws);
  assert.deepEqual(sentSince(ws, n), ["join", "input"]);
});

// Remove and Block (2026-12-26): the page closes the line itself on hearing it, and only a press on JOIN AGAIN opens a new one.
test("close then rejoin: nothing dials and nothing is said; rejoin: a fresh socket, 'connect' again, the direct try anew", () => {
  const { t, ws, c } = hosted();
  const seen = /** @type {string[]} */ ([]);
  for (const ev of ["connect", "disconnect", "join-err"]) t.on(ev, () => seen.push(ev));
  ws().open();
  const first = ws();
  t.close();
  assert.equal(first.closed, true);
  assert.equal(t.connected, false);
  first.msg({ t: "error", reason: "removed" }); first.drop(4001); // what still comes in on the old socket
  assert.deepEqual([seen, c.q.length, FakeWS.all.length], [["connect"], 0, 1]);
  t.rejoin();
  assert.equal(FakeWS.all.length, 2);
  ws().open();
  assert.deepEqual(seen, ["connect", "connect"]);
  assert.equal(t.connected, true);
});

test("rejoin after the relay itself said 'removed' (the message was lost): dials again", () => {
  const { t, ws } = hosted();
  ws().open();
  ws().msg({ t: "error", reason: "removed" }); // the old socket has not closed yet
  t.rejoin();
  assert.equal(FakeWS.all.length, 2);
  ws().open();
  assert.equal(t.connected, true);
});

test("LAN: close disconnects, rejoin connects again (socket.io never does after the server closed it)", () => {
  const did = /** @type {string[]} */ ([]);
  const s = { connected: true, on() {}, emit() {}, disconnect() { did.push("disconnect"); this.connected = false; }, connect() { did.push("connect"); this.connected = true; } };
  const t = createTransport({ location: loc("/controller/", "http:"), io: () => s });
  t.close(); t.rejoin();
  assert.deepEqual(did, ["disconnect", "connect"]);
});
