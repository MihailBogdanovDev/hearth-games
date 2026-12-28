// The host screen's WebRTC bookkeeping (docs/28 R7): the pure Peers helper, and conn.js driven by a fake RTCPeerConnection.
import test from "node:test";
import assert from "node:assert/strict";

import { Peers, validId, shouldSkip, MAX_PEERS, MAX_BUFFERED } from "../platform/client/screen/peers.js";
import { createHostRtc } from "../platform/client/screen/conn.js";
import { MSG } from "../shared/protocol.js";

const peer = () => ({ closed: 0, close() { this.closed++; } });

test("Peers: cap of 16, replace closes the old one, remove only forgets the peer you name", () => {
  assert.equal(MAX_PEERS, 16);
  const ps = new Peers(2);
  const a = peer(), b = peer(), c = peer(), a2 = peer();
  assert.ok(ps.add("a", a));
  assert.ok(ps.add("b", b));
  assert.equal(ps.add("c", c), false, "full: a new id is refused");
  assert.equal(ps.size, 2);
  assert.ok(ps.add("a", a2), "an existing id may be replaced even when full");
  assert.equal(a.closed, 1);
  assert.equal(ps.remove("a", a), false, "a late event from the replaced peer must not drop its successor");
  assert.equal(ps.get("a"), a2);
  assert.ok(ps.remove("a", a2));
  assert.equal(ps.has("a"), false);
  ps.clear();
  assert.equal(ps.size, 0);
  assert.equal(b.closed, 1);
});

test("validId matches the server's cid rule", () => {
  assert.ok(validId("abc-123"));
  for (const bad of ["", "a".repeat(65), "a b", "a/b", 1, null, undefined]) assert.equal(validId(bad), false);
});

test("shouldSkip: only a state frame over the 256 KiB cap is dropped", () => {
  assert.equal(MAX_BUFFERED, 256 * 1024);
  assert.equal(shouldSkip(MSG, { ev: MSG.STATE }, MAX_BUFFERED + 1), true);
  assert.equal(shouldSkip(MSG, { ev: MSG.STATE }, MAX_BUFFERED), false);
  assert.equal(shouldSkip(MSG, { ev: MSG.STATE }, undefined), false);
  assert.equal(shouldSkip(MSG, { ev: "lobby" }, 1e9), false);
  assert.equal(shouldSkip(MSG, null, 1e9), false);
});

class FakeChannel {
  constructor(label) { this.label = label; this.readyState = "connecting"; this.sent = []; }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.readyState = "closed"; }
  open() { this.readyState = "open"; this.onopen?.(); }
  msg(data) { this.onmessage?.({ data }); }
  drop() { this.readyState = "closed"; this.onclose?.(); }
}
class FakePC {
  static all = [];
  constructor(cfg) { this.cfg = cfg; this.cands = []; this.closed = false; this.connectionState = "new"; FakePC.all.push(this); }
  async setRemoteDescription(d) { this.remote = d; }
  async createAnswer() { return { type: "answer", sdp: "v=0 answer" }; }
  async setLocalDescription(d) { this.local = d; }
  async addIceCandidate(c) { this.cands.push(c); }
  close() { this.closed = true; }
  offerChannel() { const ch = new FakeChannel("hearth"); this.ondatachannel?.({ channel: ch }); return ch; }
}
const flush = () => new Promise((r) => setImmediate(r));

function screen() {
  FakePC.all = [];
  const handlers = {}, out = [];
  const socket = { on: (ev, fn) => { handlers[ev] = fn; }, emit: (ev, d) => out.push({ ev, d }) };
  const rtc = createHostRtc({ socket, MSG, RTCPeerConnectionImpl: FakePC });
  rtc.setActive(true);
  return { rtc, out, fire: (ev, d) => handlers[ev]?.(d), pc: () => FakePC.all.at(-1) };
}

test("conn: offer -> answer, ICE both ways, channel open/message/close map to rtc-up/msg/down; rtc-out is sent on the channel", async () => {
  const { rtc, out, fire, pc } = screen();
  fire(MSG.RTC_SIGNAL, { from: "ph1", data: { cand: { candidate: "early" } } }); // no peer yet: ignored
  fire(MSG.RTC_SIGNAL, { from: "ph1", data: { sdp: { type: "offer", sdp: "v=0 offer" } } });
  await flush(); await flush();
  assert.deepEqual(pc().cfg.iceServers, [{ urls: "stun:stun.cloudflare.com:3478" }]);
  assert.deepEqual(out.at(-1), { ev: MSG.RTC_SIGNAL_OUT, d: { to: "ph1", data: { sdp: { type: "answer", sdp: "v=0 answer" } } } });
  fire(MSG.RTC_SIGNAL, { from: "ph1", data: { cand: { candidate: "c1" } } });
  await flush();
  assert.deepEqual(pc().cands, [{ candidate: "c1" }]);
  pc().onicecandidate({ candidate: { candidate: "mine" } });
  assert.deepEqual(out.at(-1).d, { to: "ph1", data: { cand: { candidate: "mine" } } });

  const ch = pc().offerChannel();
  ch.open();
  assert.deepEqual(out.at(-1), { ev: MSG.RTC_UP, d: { cid: "ph1" } });
  ch.msg(JSON.stringify({ ev: "input", data: { dx: 1 } }));
  assert.deepEqual(out.at(-1), { ev: MSG.RTC_MSG, d: { cid: "ph1", frame: { ev: "input", data: { dx: 1 } } } });
  const n = out.length;
  ch.msg("{not json");
  ch.msg(42);
  assert.equal(out.length, n, "unparseable frames are dropped");
  fire(MSG.RTC_OUT, { cid: "ph1", frame: { ev: "state", data: 1 } });
  assert.deepEqual(ch.sent, [{ ev: "state", data: 1 }]);
  ch.bufferedAmount = MAX_BUFFERED + 1; // slow link: state frames are dropped, everything else still goes
  fire(MSG.RTC_OUT, { cid: "ph1", frame: { ev: MSG.STATE, data: 2 } });
  fire(MSG.RTC_OUT, { cid: "ph1", frame: { ev: "lobby", data: 3 } });
  assert.deepEqual(ch.sent.slice(1), [{ ev: "lobby", data: 3 }]);
  ch.bufferedAmount = 0;

  ch.drop();
  assert.deepEqual(out.at(-1), { ev: MSG.RTC_DOWN, d: { cid: "ph1" } });
  assert.equal(pc().closed, true);
  assert.equal(rtc.size(), 0, "forgotten after the channel closes");
  fire(MSG.RTC_OUT, { cid: "ph1", frame: { ev: "late" } }); // nothing to send on: no throw
});

test("conn: ICE failing forgets the peer; a 17th phone stays on the relay; inactive or bad input does nothing", async () => {
  const { rtc, out, fire, pc } = screen();
  fire(MSG.RTC_SIGNAL, { from: "ph1", data: { sdp: { type: "offer", sdp: "x" } } });
  await flush();
  pc().offerChannel().open();
  pc().connectionState = "failed";
  pc().onconnectionstatechange();
  assert.deepEqual(out.at(-1), { ev: MSG.RTC_DOWN, d: { cid: "ph1" } });
  assert.equal(rtc.size(), 0);

  for (let i = 0; i < 17; i++) fire(MSG.RTC_SIGNAL, { from: "p" + i, data: { sdp: { type: "offer", sdp: "x" } } });
  await flush();
  assert.equal(rtc.size(), 16);
  assert.equal(FakePC.all.at(-1).closed, true, "the refused peer is closed");

  fire(MSG.RTC_SIGNAL, { from: "bad id!", data: { sdp: { type: "offer", sdp: "x" } } });
  fire(MSG.RTC_SIGNAL, null);
  assert.equal(rtc.size(), 16);
  rtc.setActive(false);
  assert.equal(rtc.size(), 0);
  fire(MSG.RTC_SIGNAL, { from: "ph9", data: { sdp: { type: "offer", sdp: "x" } } });
  await flush();
  assert.equal(rtc.size(), 0, "inactive (viewer / no registry): never runs");
});

test("conn: a fresh offer from the same phone replaces its old peer and takes the old server conn down", async () => {
  const { rtc, out, fire } = screen();
  fire(MSG.RTC_SIGNAL, { from: "ph1", data: { sdp: { type: "offer", sdp: "1" } } });
  await flush();
  const first = FakePC.all[0];
  first.offerChannel().open();
  fire(MSG.RTC_SIGNAL, { from: "ph1", data: { sdp: { type: "offer", sdp: "2" } } });
  await flush();
  assert.equal(first.closed, true);
  assert.equal(rtc.size(), 1);
  assert.ok(out.some((o) => o.ev === MSG.RTC_DOWN));
});

test("I4: setActive(false) tells the server about every channel that was up (RTC_DOWN), not the ones that never opened", async () => {
  const { rtc, out, fire, pc } = screen();
  fire(MSG.RTC_SIGNAL, { from: "up1", data: { sdp: { type: "offer", sdp: "x" } } });
  await flush();
  pc().offerChannel().open();
  fire(MSG.RTC_SIGNAL, { from: "waiting1", data: { sdp: { type: "offer", sdp: "x" } } });
  await flush();
  const n = out.length;
  rtc.setActive(false);
  const downs = out.slice(n).filter((o) => o.ev === MSG.RTC_DOWN).map((o) => o.d.cid);
  assert.deepEqual(downs, ["up1"]);
  assert.equal(rtc.size(), 0);
});

test("I5: RTC_CLOSE from the server closes that peer quietly and forgets it", async () => {
  const { rtc, out, fire, pc } = screen();
  fire(MSG.RTC_SIGNAL, { from: "ph1", data: { sdp: { type: "offer", sdp: "x" } } });
  await flush();
  const p = pc();
  const ch = p.offerChannel();
  ch.open();
  const n = out.length;
  fire(MSG.RTC_CLOSE, { cid: "ph1" });
  assert.equal(p.closed, true);
  assert.equal(ch.readyState, "closed");
  assert.equal(rtc.size(), 0);
  assert.equal(out.length, n, "the server already knows: no RTC_DOWN echo");
  fire(MSG.RTC_CLOSE, { cid: "nobody" });
  fire(MSG.RTC_CLOSE, null);
});
