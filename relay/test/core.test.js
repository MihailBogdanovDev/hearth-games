import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCode, validCode, ALPHABET, RoomCore, GuessBucket, WindowCounter, EXPIRE_MS, BUDGET_REASON } from "../src/core.js";

function setup(opts = {}) {
  let t = opts.start ?? 1_000_000;
  const clock = { now: () => t, advance: (ms) => { t += ms; } };
  const room = new RoomCore({ code: "ABC234", secret: "s3cret", now: clock.now, budget: opts.budget });
  const host = [];
  const phones = {};
  const addPhone = (id, ip = "1.2.3.4") => { phones[id] = []; room.phoneOpen(id, ip, (f) => phones[id].push(f)); };
  return { room, clock, host, phones, addPhone, openHost: () => room.hostOpen((f) => host.push(f)) };
}

test("makeCode uses the shared alphabet and length 6", () => {
  for (let i = 0; i < 200; i++) { const c = makeCode(); assert.equal(c.length, 6); assert.ok(validCode(c)); }
  assert.equal(makeCode(() => 0), "AAAAAA");
  assert.equal(makeCode(() => 0.999999), ALPHABET[ALPHABET.length - 1].repeat(6));
  assert.ok(!validCode("ABC0O1")); assert.ok(!validCode("abc234")); assert.ok(!validCode(12));
});

test("checkSecret accepts only the exact secret", () => {
  const { room } = setup();
  assert.ok(room.checkSecret("s3cret"));
  assert.ok(!room.checkSecret("s3cre")); assert.ok(!room.checkSecret("S3cret")); assert.ok(!room.checkSecret(undefined));
});

test("host is told when phones open and close", () => {
  const { room, host, openHost, addPhone } = setup();
  openHost(); addPhone("p1", "9.9.9.9");
  assert.deepEqual(host, [{ t: "phone-open", id: "p1", ip: "9.9.9.9" }]);
  room.phoneClose("p1"); room.phoneClose("p1");
  assert.deepEqual(host.slice(1), [{ t: "phone-close", id: "p1" }]);
});

test("a host that connects late hears about waiting phones", () => {
  const { host, openHost, addPhone } = setup();
  addPhone("p1"); openHost();
  assert.deepEqual(host, [{ t: "phone-open", id: "p1", ip: "1.2.3.4" }]);
});

test("sig and relay flow both ways", () => {
  const { room, host, phones, openHost, addPhone } = setup();
  openHost(); addPhone("p1"); addPhone("p2"); host.length = 0;
  room.fromPhone("p1", { t: "sig", data: { sdp: "offer" } });
  room.fromPhone("p1", { t: "relay", frame: { t: "input", x: 1 } });
  assert.deepEqual(host, [{ t: "sig", from: "p1", data: { sdp: "offer" } }, { t: "relay", from: "p1", frame: { t: "input", x: 1 } }]);
  room.fromHost({ t: "sig", to: "p1", data: "answer" });
  room.fromHost({ t: "relay", to: "p1", frame: { t: "state" } });
  assert.deepEqual(phones.p1, [{ t: "sig", data: "answer" }, { t: "relay", frame: { t: "state" } }]);
  assert.deepEqual(phones.p2, []);
  assert.equal(room.stats().relayMsgs, 2);
});

test("unknown, oversized and malformed frames are ignored", () => {
  const { room, host, phones, openHost, addPhone } = setup();
  openHost(); addPhone("p1"); host.length = 0;
  room.fromHost(null); room.fromHost("x"); room.fromHost({ t: "weird", to: "p1" }); room.fromHost({ t: "sig", to: "nobody", data: 1 });
  room.fromHost({ t: "relay", to: "p1", frame: "x".repeat(70_000) });
  room.fromPhone("p1", { t: "kick", to: "x" }); room.fromPhone("p1", { t: "relay", frame: "x".repeat(70_000) });
  room.fromPhone("nobody", { t: "sig", data: 1 }); room.fromPhone("p1", 5);
  assert.deepEqual(host, []); assert.deepEqual(phones.p1, []);
});

test("kick tells the phone and asks the adapter to close it", () => {
  const { room, phones, openHost, addPhone } = setup();
  openHost(); addPhone("p1");
  const r = room.fromHost({ t: "kick", to: "p1" });
  assert.deepEqual(phones.p1, [{ t: "error", reason: "removed" }]);
  assert.deepEqual(r, { close: "p1" });
});

test("a phone with no host gets 'host offline'; phones are told when the host leaves", () => {
  const { room, phones, openHost, addPhone } = setup();
  addPhone("p1");
  room.fromPhone("p1", { t: "sig", data: 1 });
  assert.deepEqual(phones.p1, [{ t: "error", reason: "host offline" }]);
  phones.p1.length = 0;
  openHost(); room.hostClose();
  assert.deepEqual(phones.p1, [{ t: "error", reason: "host offline" }]);
});

test("relay budget caps both directions and resets on the UTC day", () => {
  const dayMs = 86_400_000;
  const { room, clock, host, phones, openHost, addPhone } = setup({ budget: 3, start: 5 * dayMs + 23 * 3_600_000 });
  openHost(); addPhone("p1"); host.length = 0;
  room.fromPhone("p1", { t: "relay", frame: 1 });
  room.fromHost({ t: "relay", to: "p1", frame: 2 });
  room.fromPhone("p1", { t: "relay", frame: 3 });
  room.fromPhone("p1", { t: "relay", frame: 4 }); // over
  room.fromHost({ t: "relay", to: "p1", frame: 5 }); // over
  assert.equal(host.length, 2);
  assert.deepEqual(phones.p1.filter((f) => f.t === "error"), [{ t: "error", reason: BUDGET_REASON }], "told once, not per frame");
  assert.match(BUDGET_REASON, /^This room has used its online relay allowance for today — join from the same Wi-Fi as the host$/);
  // signalling is not metered
  room.fromPhone("p1", { t: "sig", data: 1 });
  assert.equal(host.at(-1).t, "sig");
  clock.advance(2 * 3_600_000); // crosses UTC midnight
  room.fromPhone("p1", { t: "relay", frame: 6 });
  assert.deepEqual(host.at(-1), { t: "relay", from: "p1", frame: 6 });
});

test("expires 30 min after the host leaves, or after creation if it never came", () => {
  const a = setup();
  assert.ok(!a.room.expired());
  a.clock.advance(EXPIRE_MS - 1); assert.ok(!a.room.expired());
  a.clock.advance(1); assert.ok(a.room.expired());

  const b = setup();
  b.openHost(); b.clock.advance(EXPIRE_MS * 3); assert.ok(!b.room.expired()); // live host never expires
  b.room.hostClose(); assert.ok(!b.room.expired());
  b.clock.advance(EXPIRE_MS); assert.ok(b.room.expired());
});

test("stats count direct/relayed paths and carry no ids or addresses", () => {
  const { room, openHost, addPhone } = setup();
  openHost(); addPhone("p1", "5.6.7.8"); addPhone("p2", "5.6.7.9"); addPhone("p3");
  room.fromHost({ t: "path", to: "p1", kind: "direct" });
  room.fromHost({ t: "path", to: "p2", kind: "relayed" });
  room.fromHost({ t: "path", to: "p3", kind: "bogus" });
  const s = room.stats();
  assert.deepEqual(s, { phones: 3, direct: 1, relayed: 1, relayMsgs: 0 });
  const json = JSON.stringify(s);
  assert.ok(!/p1|5\.6\.7/.test(json));
  room.fromHost({ t: "path", to: "p1", kind: "relayed" }); // a phone moves direct -> relayed
  assert.deepEqual(room.stats(), { phones: 3, direct: 0, relayed: 2, relayMsgs: 0 });
  room.phoneClose("p2");
  assert.equal(room.stats().relayed, 1);
  assert.equal(room.stats().phones, 2);
});

test("GuessBucket: 8 wrong per IP then 8 a minute", () => {
  let t = 0;
  const g = new GuessBucket(() => t);
  for (let i = 0; i < 8; i++) { assert.ok(g.allowed("1.1.1.1")); g.fail("1.1.1.1"); }
  assert.ok(!g.allowed("1.1.1.1"));
  assert.ok(g.allowed("2.2.2.2")); // other addresses unaffected
  t += 7_500; // one token (60s / 8)
  assert.ok(g.allowed("1.1.1.1")); g.fail("1.1.1.1");
  assert.ok(!g.allowed("1.1.1.1"));
});

test("WindowCounter: N per window", () => {
  let t = 0;
  const w = new WindowCounter(2, 1000, () => t);
  assert.ok(w.take("a")); assert.ok(w.take("a")); assert.ok(!w.take("a")); assert.ok(w.take("b"));
  t += 1000; assert.ok(w.take("a"));
});

// ---- online safety pass (docs/28 §Safety, docs/03 "Online mode") ----

test("a phone can't spoof another phone or send host-only frames: the DO stamps `from`", () => {
  const { room, host, phones, openHost, addPhone } = setup();
  openHost(); addPhone("p1"); addPhone("p2"); host.length = 0;
  room.fromPhone("p1", { t: "relay", from: "p2", id: "p2", frame: { ev: "input" } });
  room.fromPhone("p1", { t: "sig", from: "p2", data: "x" });
  assert.deepEqual(host, [{ t: "relay", from: "p1", frame: { ev: "input" } }, { t: "sig", from: "p1", data: "x" }]);
  // host-only verbs from a phone are dropped, not forwarded and not obeyed
  host.length = 0;
  for (const t of ["kick", "path", "phone-open", "phone-close", "error"]) room.fromPhone("p1", { t, to: "p2", id: "p2", kind: "direct" });
  assert.deepEqual(host, []); assert.deepEqual(phones.p2, []);
  assert.equal(room.stats().direct, 0);
  assert.equal(room.phones.size, 2);
});

test("a phone frame at the limit passes, one byte over is dropped (64 KB)", () => {
  const { room, host, openHost, addPhone } = setup();
  openHost(); addPhone("p1"); host.length = 0;
  const frameOf = (n) => ({ t: "relay", frame: "x".repeat(n) });
  const overhead = JSON.stringify(frameOf(0)).length;
  room.fromPhone("p1", frameOf(64 * 1024 - overhead));
  assert.equal(host.length, 1, "exactly 64 KB is allowed");
  room.fromPhone("p1", frameOf(64 * 1024 - overhead + 1));
  assert.equal(host.length, 1, "over 64 KB is dropped");
});
