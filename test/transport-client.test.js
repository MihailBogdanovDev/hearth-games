// The controller's client transport (docs/28 §Transport seam): LAN wraps Socket.IO, hosted speaks relay frames.
import test from "node:test";
import assert from "node:assert/strict";
import { createTransport, codeFromPath, isLanPage } from "../platform/client/controller/transport.js";

class FakeWS {
  static all = [];
  constructor(url) { this.url = url; this.sent = []; this.l = {}; this.closed = false; FakeWS.all.push(this); }
  addEventListener(ev, fn) { (this.l[ev] ||= []).push(fn); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.closed = true; }
  // test drivers
  open() { (this.l.open || []).forEach((f) => f({})); }
  msg(o) { (this.l.message || []).forEach((f) => f({ data: JSON.stringify(o) })); }
  drop() { (this.l.close || []).forEach((f) => f({})); }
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
  assert.equal(timers(c, 30000).length, 1);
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
