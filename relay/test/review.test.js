// Review fixes for the relay (fix/relay-review): expiry after eviction, per-address guess limits, per-room caps.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RoomCore, GuessBucket, WindowCounter, BUDGET_REASON,
  restoreCore, alarmAction, ipKey, MAX_PHONES, TOMBSTONE_MS,
} from "../src/core.js";

function setup(opts = {}) {
  let t = opts.start ?? 1_000_000;
  const clock = { now: () => t, advance: (ms) => { t += ms; } };
  const room = new RoomCore({ code: "ABC234", secret: "s3cret", now: clock.now, budget: opts.budget });
  const host = [];
  const phones = {};
  const addPhone = (id, ip = "1.2.3.4") => { phones[id] = []; room.phoneOpen(id, ip, (f) => phones[id].push(f)); };
  return { room, clock, host, phones, addPhone, openHost: () => room.hostOpen((f) => host.push(f)) };
}

test("review 1: a room restored after eviction expires from its persisted hostLeftAt, not from 'now'", () => {
  const now = 10_000_000;
  const saved = { secret: "s".repeat(32), createdAt: now - 3 * 3_600_000, hostLeftAt: now - 31 * 60_000 };
  const core = restoreCore(saved, () => now);
  assert.ok(core.expired(), "31 min after the host left it is expired on restore");
  assert.equal(alarmAction(core, null, now).do, "expire");
  const fresh = restoreCore({ ...saved, hostLeftAt: now - 60_000 }, () => now);
  assert.ok(!fresh.expired());
  assert.equal(alarmAction(fresh, null, now).do, "rearm");
  // never had a host: expires 30 min after createdAt (old records have no hostLeftAt)
  assert.ok(restoreCore({ secret: saved.secret, createdAt: now - 31 * 60_000 }, () => now).expired());
  assert.ok(!restoreCore({ secret: saved.secret, createdAt: now - 29 * 60_000 }, () => now).expired());
});

test("review 1: alarmAction keeps a 24 h tombstone, then purges it with no further alarm", () => {
  const now = 50_000_000;
  assert.deepEqual(alarmAction(null, { expiredAt: now - 1000 }, now), { do: "wait", at: now - 1000 + TOMBSTONE_MS });
  assert.deepEqual(alarmAction(null, { expiredAt: now - TOMBSTONE_MS }, now), { do: "purge" });
  assert.equal(alarmAction(null, null, now).do, "purge", "nothing stored: nothing to keep");
});

test("review 2: ipKey keeps IPv4 as is and collapses an IPv6 address to its /64", () => {
  assert.equal(ipKey("203.0.113.9"), "203.0.113.9");
  assert.equal(ipKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), ipKey("2001:DB8:1:2::1"));
  assert.notEqual(ipKey("2001:db8:1:2::1"), ipKey("2001:db8:1:3::1"));
  assert.equal(ipKey("::ffff:203.0.113.9"), "203.0.113.9", "IPv4-mapped is the IPv4 address");
  assert.equal(ipKey("unknown"), "unknown");
  assert.equal(ipKey("::1"), "0:0:0:0");
});

test("review 2: wrong guesses from many addresses never block a different address (no service-wide bucket)", () => {
  const g = new GuessBucket(() => 0);
  for (let i = 0; i < 200; i++) { const ip = `198.51.100.${i}`; for (let k = 0; k < 8; k++) g.fail(ip); }
  assert.ok(g.allowed("203.0.113.77"), "a legitimate address still joins");
  assert.ok(!g.allowed("198.51.100.5"), "the guessers themselves are limited");
});

test("review 2: IPv6 addresses in one /64 share a bucket; another /64 does not", () => {
  const g = new GuessBucket(() => 0);
  for (let i = 0; i < 8; i++) g.fail(`2001:db8:1:2::${i + 1}`);
  assert.ok(!g.allowed("2001:db8:1:2:ffff::9"));
  assert.ok(g.allowed("2001:db8:1:3::1"));
});

test("review 2: a wrong host secret counts against that room's bucket (60 then 1/s), other rooms are unaffected", () => {
  let t = 0;
  const g = new GuessBucket(() => t);
  for (let i = 0; i < 60; i++) { const ip = `10.0.0.${i}`; assert.ok(g.allowed(ip, "R")); g.fail(ip, "R"); }
  assert.ok(!g.allowed("10.9.9.9", "R"));
  assert.ok(g.allowed("10.9.9.9", "other"));
  assert.ok(g.allowed("10.9.9.9"), "no room given: only the per-address bucket applies");
  t += 1000;
  assert.ok(g.allowed("10.9.9.9", "R"));
});

test("review 2: flooding fresh addresses evicts the oldest entries, it does not wipe everyone's debt", () => {
  const g = new GuessBucket(() => 0);
  for (let i = 0; i < 5000; i++) g.fail(`10.${i >> 8}.${i & 255}.1`);
  for (let i = 0; i < 8; i++) g.fail("203.0.113.1"); // a real offender, recorded after the flood began
  for (let i = 0; i < 1500; i++) g.fail(`172.16.${i >> 8}.${i & 255}`); // more flooding: the map overflows again
  assert.ok(g.ips.size <= 2000);
  assert.ok(!g.allowed("203.0.113.1"), "the offender's debt survives the flood (clear() would have wiped it)");
  const w = new WindowCounter(1, 1000, () => 0);
  for (let i = 0; i < 3000; i++) w.take("k" + i);
  assert.ok(w.hits.size <= 2000);
  assert.ok(!w.take("k2999"), "recent entries survive");
});

test("review 3: the 17th phone is refused with 'room is full' and the host is not told", () => {
  const { room, host, phones, openHost, addPhone } = setup();
  openHost();
  for (let i = 0; i < MAX_PHONES; i++) addPhone("p" + i);
  host.length = 0;
  phones.late = [];
  const ok = room.phoneOpen("late", "1.2.3.4", (f) => phones.late.push(f));
  assert.equal(ok, false);
  assert.deepEqual(phones.late, [{ t: "error", reason: "room is full" }]);
  assert.equal(room.phones.size, MAX_PHONES);
  assert.deepEqual(host, []);
  room.phoneClose("p0");
  assert.equal(room.phoneOpen("again", "1.2.3.4", () => {}), true, "a slot frees up when a phone leaves");
});

test("review 3: phone relay frames are token-bucketed (40 burst, 25/s); dropped frames are not budgeted", () => {
  const { room, clock, host, openHost, addPhone } = setup({ budget: 1000 });
  openHost(); addPhone("p1"); host.length = 0;
  for (let i = 0; i < 100; i++) room.fromPhone("p1", { t: "relay", frame: i });
  assert.equal(host.length, 40);
  assert.equal(room.stats().relayMsgs, 40, "dropped frames cost no budget");
  clock.advance(1000);
  for (let i = 0; i < 100; i++) room.fromPhone("p1", { t: "relay", frame: i });
  assert.equal(host.length, 40 + 25);
});

test("review 3: phone sig frames are token-bucketed (30 burst, 5/s) independently of relay", () => {
  const { room, clock, host, openHost, addPhone } = setup();
  openHost(); addPhone("p1"); addPhone("p2"); host.length = 0;
  for (let i = 0; i < 100; i++) room.fromPhone("p1", { t: "sig", data: i });
  assert.equal(host.filter((f) => f.t === "sig").length, 30);
  room.fromPhone("p2", { t: "sig", data: "other phone" });
  assert.equal(host.filter((f) => f.t === "sig").length, 31, "another phone has its own bucket");
  room.fromPhone("p1", { t: "relay", frame: 1 });
  assert.equal(host.at(-1).t, "relay", "relay bucket untouched by a sig flood");
  clock.advance(1000);
  for (let i = 0; i < 100; i++) room.fromPhone("p1", { t: "sig", data: i });
  assert.equal(host.filter((f) => f.from === "p1" && f.t === "sig").length, 35);
});

test("review 4: the budget error is sent once per phone per UTC day, then dropped silently", () => {
  const dayMs = 86_400_000;
  const { room, clock, phones, openHost, addPhone } = setup({ budget: 1, start: 5 * dayMs + 23 * 3_600_000 });
  openHost(); addPhone("p1"); addPhone("p2");
  room.fromHost({ t: "relay", to: "p1", frame: 0 }); // spends the only message
  for (let i = 0; i < 20; i++) room.fromHost({ t: "relay", to: "p1", frame: i });
  for (let i = 0; i < 5; i++) { clock.advance(100); room.fromPhone("p1", { t: "relay", frame: i }); }
  assert.equal(phones.p1.filter((f) => f.t === "error" && f.reason === BUDGET_REASON).length, 1);
  room.fromHost({ t: "relay", to: "p2", frame: 1 });
  assert.equal(phones.p2.filter((f) => f.t === "error").length, 1, "each phone hears it once");
  clock.advance(2 * 3_600_000); // next UTC day: budget resets
  room.fromHost({ t: "relay", to: "p1", frame: "ok" });
  room.fromHost({ t: "relay", to: "p1", frame: "over again" });
  room.fromHost({ t: "relay", to: "p1", frame: "and again" });
  assert.equal(phones.p1.filter((f) => f.t === "error").length, 2, "told again on the next day");
});
