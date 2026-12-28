import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCode, validCode, ALPHABET, RoomCore, restoreCore, GuessBucket, WindowCounter, EXPIRE_MS, BUDGET_REASON, HomeLedger, HOME_BUDGET, STALE_MS } from "../src/core.js";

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
  assert.deepEqual(host.map((f) => f.reason ?? f.t), ["relay", "relay", "spent"]); // spent: docs/39 §3
  assert.deepEqual(phones.p1.filter((f) => f.t === "error"), [{ t: "error", reason: BUDGET_REASON, left: 3600 }], "told once, not per frame");
  assert.match(BUDGET_REASON, /^This room has used its online relay allowance for today — join from the same Wi-Fi as the host$/);
  // signalling is not metered
  room.fromPhone("p1", { t: "sig", data: 1 });
  assert.equal(host.at(-1).t, "sig");
  clock.advance(2 * 3_600_000); // crosses UTC midnight
  room.fromPhone("p1", { t: "relay", frame: 6 });
  assert.deepEqual(host.at(-1), { t: "relay", from: "p1", frame: 6 });
});

test("relay-hello is free: it reaches a phone past the daily allowance, rebuilt; other frames stay dropped (docs/38)", () => {
  const { room, host, phones, openHost, addPhone } = setup({ budget: 1 });
  openHost(); addPhone("p1"); host.length = 0;
  room.fromPhone("p1", { t: "relay", frame: 1 }); // spends it all
  room.fromHost({ t: "relay", to: "p1", frame: { ev: "state" } });
  assert.deepEqual(phones.p1, [{ t: "error", reason: BUDGET_REASON, left: 85_400 }]);
  phones.p1.length = 0;
  room.fromHost({ t: "relay", to: "p1", frame: { ev: "relay-hello", data: "free ride", ack: 1 }, extra: 1 });
  room.fromHost({ t: "relay", to: "p1", frame: { ev: "state" } });
  room.fromHost({ t: "relay", to: "p1", frame: { ev: "relay-hello", data: "x".repeat(70_000) } }); // still size-checked
  room.fromHost({ t: "relay", to: "nobody", frame: { ev: "relay-hello" } });
  assert.deepEqual(phones.p1, [{ t: "relay", frame: { ev: "relay-hello" } }]);
  assert.equal(room.stats().relayMsgs, 1, "not counted");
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

// ---- rebuilding a sleeping room (docs/39 §1) ----

test("restored sockets are not greeted and keep their path and allowance notice", () => {
  const { room, clock } = setup({ budget: 0 });
  const host = [], phone = [];
  room.hostRestore((f) => host.push(f));
  room.phoneOpen("p1", "1.2.3.4", (f) => phone.push(f), { path: "direct", notifiedDay: Math.floor(clock.now() / 86_400_000) });
  assert.deepEqual(host, []);
  assert.deepEqual(room.stats(), { phones: 1, direct: 1, relayed: 0, relayMsgs: 0 });
  room.fromPhone("p1", { t: "relay", frame: 1 });
  assert.deepEqual(phone, [], "already told today");
});

test("the snapshot carries the day's allowance; records without it still restore", () => {
  const { room, clock, openHost, addPhone } = setup();
  openHost(); addPhone("p1");
  room.fromPhone("p1", { t: "relay", frame: 1 });
  const again = restoreCore(room.snapshot(), clock.now);
  assert.equal(again.used, 1);
  assert.equal(again.day, room.day);
  const old = restoreCore({ secret: "s", createdAt: 5, hostLeftAt: 6 }, clock.now);
  assert.equal(old.used, 0);
  assert.equal(old.day, Math.floor(clock.now() / 86_400_000));
});

test("a host opening tells 'host offline' to each phone that has not heard it", () => {
  const { room, phones, openHost, addPhone } = setup();
  addPhone("p1"); addPhone("p2");
  room.fromPhone("p1", { t: "sig", data: 1 }); // p1 hears it here
  openHost();
  const offline = { t: "error", reason: "host offline" };
  assert.deepEqual(phones.p1, [offline]);
  assert.deepEqual(phones.p2, [offline]);
});

// ---- limits per home (docs/39 §2, §3) ----

const DAY = 86_400_000;
function ledger(state, start = 20_000 * DAY + 3_600_000) {
  let t = start;
  return { l: new HomeLedger(state, () => t), at: () => t, advance: (ms) => { t += ms; } };
}

test("home: the sixth room is refused; the same code again is not; closing one frees its place", () => {
  const { l, at } = ledger();
  for (let i = 0; i < 5; i++) { assert.ok(l.mayOpen("R" + i)); l.open("R" + i, at()); }
  assert.ok(!l.mayOpen("R5"));
  assert.ok(!l.mayOpen(), "nor a new one, whose code is not known yet");
  assert.ok(l.mayOpen("R2"));
  l.open("R2", at());
  assert.ok(!l.mayOpen("R5"), "a reconnect never counts twice");
  l.close("R2", at());
  assert.ok(l.mayOpen("R5"));
});

test("home: a close older than the code's last open is ignored", () => {
  const { l, at, advance } = ledger();
  for (let i = 0; i < 5; i++) l.open("R" + i, at());
  const left = at();
  advance(10);
  l.open("R0", at());
  l.close("R0", left);
  assert.ok(!l.mayOpen("R5"));
});

test("home: a room that stops reporting for 12 min counts as closed; a report keeps it, a late one opens nothing", () => {
  const { l, at, advance } = ledger();
  for (let i = 0; i < 5; i++) l.open("R" + i, at());
  advance(STALE_MS - 1);
  l.beat("R0", 0);
  assert.ok(!l.mayOpen("R5"));
  advance(1);
  assert.ok(l.mayOpen("R5"));
  l.close("R0", at());
  l.beat("R0", 0);
  assert.ok(l.idle(), "a report that comes after the close");
});

test("home: 400,000 frames use up the day, which starts again at UTC midnight", () => {
  const { l, advance } = ledger();
  assert.deepEqual(l.beat("R0", HOME_BUDGET - 1), { ok: true });
  assert.deepEqual(l.beat("R0", 1), { ok: false });
  assert.ok(l.mayOpen("R0"), "a spent home still opens rooms, for signalling");
  assert.ok(!l.idle(), "today's count is worth keeping");
  advance(DAY);
  assert.ok(l.idle());
  assert.deepEqual(l.beat("R0", 5), { ok: true });
});

test("home: state() is plain JSON that a new ledger carries on from", () => {
  const { l, at } = ledger();
  for (let i = 0; i < 5; i++) l.open("R" + i, at());
  l.beat("R0", HOME_BUDGET);
  const { l: again } = ledger(JSON.parse(JSON.stringify(l.state())));
  assert.ok(!again.mayOpen("R5"));
  assert.deepEqual(again.beat("R0", 0), { ok: false });
});

// ---- floods (docs/39 §3) ----

const FLOOD = { t: "error", reason: "too many messages" };

test("floods: the 300th dropped frame cuts a phone off, after telling it why", () => {
  const { room, phones, openHost, addPhone } = setup();
  openHost(); addPhone("p1");
  for (let i = 0; i < 40 + 299; i++) assert.equal(room.fromPhone("p1", { t: "relay", frame: i }), undefined);
  assert.deepEqual(phones.p1, []);
  assert.deepEqual(room.fromPhone("p1", { t: "relay", frame: "one more" }), { flood: true });
  assert.deepEqual(phones.p1, [FLOOD]);
});

test("floods: frames dropped for a spent allowance count too, and strikes are forgiven at 1 a second", () => {
  const { room, clock, openHost, addPhone } = setup({ budget: 0 });
  openHost(); addPhone("p1");
  const say = () => { clock.advance(50); return room.fromPhone("p1", { t: "relay", frame: 1 }); }; // 20 a second
  let said = 0;
  while (!say()) said++;
  assert.ok(said > 300 && said < 320, `cut after ${said}`);
});

test("floods: a phone at the legal 20 a second is never cut off", () => {
  const { room, clock, openHost, addPhone } = setup();
  openHost(); addPhone("p1");
  for (let i = 0; i < 20 * 600; i++) { clock.advance(50); assert.equal(room.fromPhone("p1", { t: "relay", frame: i }), undefined); }
});

test("floods: a phone that re-joins its room on a spent day stays", () => {
  const { room, phones, openHost, addPhone } = setup();
  openHost(); room.spentDay = 0; addPhone("p1");
  for (const t of ["sig", "sig", "relay", "relay", "relay"]) assert.equal(room.fromPhone("p1", { t, frame: 1 }), undefined);
  assert.deepEqual(phones.p1.filter((f) => f.t === "error"), [{ t: "error", reason: BUDGET_REASON, left: 85_400 }]);
});

test("floods: a host past 1,000 frames at once is cut off; one at 160 a second for a minute is not", () => {
  const { room, clock, host, openHost, addPhone } = setup();
  openHost(); addPhone("p1");
  for (let i = 0; i < 160 * 60; i++) { if (i % 16 === 0) clock.advance(100); assert.equal(room.fromHost({ t: "relay", to: "p1", frame: i }), undefined); }
  clock.advance(10_000); host.length = 0;
  for (let i = 0; i < 1000; i++) assert.equal(room.fromHost(null), undefined);
  assert.deepEqual(room.fromHost({ t: "path", to: "p1" }), { flood: true });
  assert.deepEqual(host, [FLOOD]);
});

test("home spent: nothing is relayed until the UTC day changes, the phone hears it once, signalling passes", () => {
  const { room, clock, host, phones, openHost, addPhone } = setup({ start: 20_000 * DAY });
  openHost(); addPhone("p1"); host.length = 0;
  room.markSpent(20_000);
  assert.deepEqual(host.splice(0), [SPENT]);
  room.fromHost({ t: "relay", to: "p1", frame: 1 });
  room.fromPhone("p1", { t: "relay", frame: 2 });
  room.fromPhone("p1", { t: "sig", data: 3 });
  room.fromHost({ t: "sig", to: "p1", data: 4 });
  assert.deepEqual(phones.p1, [{ t: "error", reason: BUDGET_REASON, left: 86_400 }, { t: "sig", data: 4 }]);
  assert.deepEqual(host, [{ t: "sig", from: "p1", data: 3 }]);
  clock.advance(DAY);
  room.fromPhone("p1", { t: "relay", frame: 5 });
  assert.deepEqual(host.at(-1), { t: "relay", from: "p1", frame: 5 });
});

const SPENT = { t: "error", reason: "spent", left: 86_400 }; // whole days from the start of one

test("floods: connecting again does not refill a host's bucket", () => {
  const { room, openHost } = setup();
  openHost();
  for (let i = 0; i < 1000; i++) room.fromHost(null);
  assert.deepEqual(room.fromHost(null), { flood: true });
  for (const again of [openHost, () => room.hostRestore(() => {})]) {
    room.hostClose(); again();
    assert.deepEqual(room.fromHost(null), { flood: true });
  }
});

test("floods: unreadable, oversized and unknown frames are strikes too", () => {
  const { room, phones, openHost, addPhone } = setup();
  openHost(); addPhone("p1");
  const junk = [null, "x", { t: "kick" }, { t: "relay", frame: "x".repeat(70_000) }];
  for (let i = 0; i < 299; i++) assert.equal(room.fromPhone("p1", junk[i % 4]), undefined);
  assert.deepEqual(room.fromPhone("p1", null), { flood: true });
  assert.deepEqual(phones.p1, [FLOOD]);
});

test("spent: the host hears it once when its room's allowance runs out, again on reconnecting, and on a later day", () => {
  const { room, clock, host, phones, openHost, addPhone } = setup({ budget: 2, start: 30_000 * DAY });
  openHost(); addPhone("p1"); host.length = 0;
  room.fromPhone("p1", { t: "relay", frame: 1 });
  room.fromHost({ t: "relay", to: "p1", frame: 2 });
  assert.deepEqual(host.splice(0), [{ t: "relay", from: "p1", frame: 1 }, SPENT], "as soon as the last one has passed");
  room.fromHost({ t: "relay", to: "p1", frame: 3 });
  room.fromPhone("p1", { t: "relay", frame: 4 });
  assert.deepEqual(host, []);
  room.hostClose(); openHost();
  assert.deepEqual(host.splice(0), [{ t: "phone-open", id: "p1", ip: "1.2.3.4" }, SPENT]);
  clock.advance(DAY);
  room.hostClose(); openHost(); host.length = 0; phones.p1.length = 0;
  room.fromPhone("p1", { t: "relay", frame: 5 });
  assert.deepEqual(host.splice(0), [{ t: "relay", from: "p1", frame: 5 }]);
  room.fromPhone("p1", { t: "relay", frame: 6 });
  assert.deepEqual(host.splice(0), [{ t: "relay", from: "p1", frame: 6 }, SPENT]);
});

test("spent: a home's spent day is told once, another day's not at all", () => {
  const { room, host, openHost } = setup({ start: 30_000 * DAY });
  openHost();
  room.markSpent(29_999);
  assert.deepEqual(host, []);
  room.markSpent(30_000); room.markSpent(30_000);
  assert.deepEqual(host, [SPENT]);
});

test("spent and used up say the seconds left until the relay's own reset (docs/39 §3)", () => {
  const { room, clock, host, phones, openHost, addPhone } = setup({ budget: 1, start: 30_000 * DAY });
  openHost(); addPhone("p1"); host.length = 0;
  clock.advance(DAY - 1500);
  room.fromPhone("p1", { t: "relay", frame: 1 });
  room.fromPhone("p1", { t: "relay", frame: 2 });
  assert.equal(host.at(-1).left, 2, "a whole number, rounded up");
  assert.equal(phones.p1.at(-1).left, 2);
});
