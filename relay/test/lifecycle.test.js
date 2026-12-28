// Adapter-level tests that run in plain Node: RoomDO over a fake ctx (eviction = a new instance over the same
// storage) and the Worker's routing with fake namespaces. The real sockets are covered in worker.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { RoomDO, GuardDO } from "../src/worker.js";
import { EXPIRE_MS, TOMBSTONE_MS, HOME_BUDGET, BUDGET_REASON } from "../src/core.js";

function fakeCtx(store = new Map()) {
  let alarm = null;
  const sockets = [];
  const pending = [];
  return {
    store,
    // a socket we closed stays listed, as a CLOSING one may; drop() is for one the runtime no longer lists
    acceptWebSocket: (ws) => { sockets.push(ws); },
    getWebSockets: () => [...sockets].reverse(), // the real listing promises no order
    drop: (ws) => { sockets.splice(sockets.indexOf(ws), 1); },
    get alarm() { return alarm; },
    blockConcurrencyWhile: (fn) => fn(),
    waitUntil: (p) => { pending.push(p); },
    /** wait for what was left running in the background */
    settled: () => Promise.all(pending.splice(0)),
    storage: {
      get: async (k) => store.get(k),
      put: async (k, v) => { store.set(k, structuredClone(v)); },
      delete: async (k) => store.delete(k),
      deleteAll: async () => { store.clear(); }, // like the real one, the alarm is NOT cleared
      deleteAlarm: async () => { alarm = null; },
      setAlarm: async (t) => { alarm = t; },
      getAlarm: async () => alarm,
      list: async ({ prefix }) => new Map([...store].filter(([k]) => k.startsWith(prefix))),
    },
  };
}
const req = (path, init) => new Request("https://do" + path, init);
const SECRET = "a".repeat(64);
const init = () => req("/init", { method: "POST", body: JSON.stringify({ secret: SECRET }) });

async function withClock(startMs, fn) {
  const realNow = Date.now;
  let t = startMs;
  Date.now = () => t;
  try { await fn({ advance: (ms) => { t += ms; } }); } finally { Date.now = realNow; }
}

test("review 1: an abandoned room is deleted after Durable Object eviction, and nothing re-arms", async () => {
  await withClock(1_000_000_000, async (clock) => {
    const ctx = fakeCtx();
    const a = new RoomDO(ctx, {});
    assert.equal((await a.fetch(init())).status, 200);
    assert.ok(ctx.alarm);
    clock.advance(1000);
    a.core.hostOpen(() => {});
    a.core.hostClose();
    await a.persist(); // what the adapter does on every host close
    clock.advance(EXPIRE_MS + 60_000);
    let b = new RoomDO(ctx, {}); // evicted and rebuilt
    await b.alarm();
    assert.equal(ctx.store.has("room"), false, "room storage deleted");
    assert.deepEqual([...ctx.store.keys()], ["tombstone"], "only the tombstone is left");
    assert.equal(ctx.alarm, Date.now() + TOMBSTONE_MS, "next alarm purges the tombstone, not the room");
    clock.advance(TOMBSTONE_MS);
    b = new RoomDO(ctx, {});
    await b.alarm();
    assert.equal(ctx.store.size, 0);
    assert.equal(ctx.alarm, null, "no alarm left");
  });
});

test("review 1: rebuilding every 5 minutes no longer resets the clock for a room nobody joined", async () => {
  await withClock(2_000_000_000, async (clock) => {
    const ctx = fakeCtx();
    await new RoomDO(ctx, {}).fetch(init());
    for (let i = 0; i < 8; i++) { clock.advance(5 * 60_000); await new RoomDO(ctx, {}).alarm(); }
    assert.equal(ctx.store.has("room"), false);
  });
});

test("review 1/2: an expired room answers 410 for 24 h; a code that never existed answers 404; re-registering clears it", async () => {
  await withClock(3_000_000_000, async (clock) => {
    const ctx = fakeCtx();
    await new RoomDO(ctx, {}).fetch(init());
    clock.advance(EXPIRE_MS + 1);
    const early = new RoomDO(ctx, {}); // expired, alarm not fired yet
    assert.equal((await early.fetch(req("/check"))).status, 410);
    await early.alarm();
    const after = new RoomDO(ctx, {});
    assert.equal((await after.fetch(req("/check"))).status, 410);
    assert.equal((await after.fetch(req("/ws"))).status, 410);
    assert.equal((await new RoomDO(fakeCtx(), {}).fetch(req("/check"))).status, 404);
    assert.equal((await after.fetch(init())).status, 200);
    assert.equal((await after.fetch(req("/check"))).status, 200);
    assert.equal(ctx.store.has("tombstone"), false);
  });
});

test("review 1: a live host is heartbeated into storage, so a restart does not expire its room", async () => {
  await withClock(4_000_000_000, async (clock) => {
    const ctx = fakeCtx();
    const a = new RoomDO(ctx, {});
    await a.fetch(init());
    a.core.hostOpen(() => {});
    clock.advance(2 * 3_600_000); // host connected for 2 h
    await a.alarm();
    const b = new RoomDO(ctx, {}); // deploy / eviction: sockets gone, hostClose never ran
    assert.equal((await b.fetch(req("/check"))).status, 200, "restored with hostLeftAt = last heartbeat, not creation");
  });
});

// ---- sleeping rooms (docs/39 §1): "sleep" is a new RoomDO over the same ctx, sockets and storage ----

function fakeSocket() {
  let attachment = null;
  const ws = {
    /** @type {any[]} */ sent: [],
    /** @type {number | null} */ code: null,
    send: (s) => { if (ws.code !== null) throw new Error("closed"); ws.sent.push(JSON.parse(s)); },
    close: (code) => { ws.code ??= code; },
    serializeAttachment: (a) => { attachment = structuredClone(a); },
    deserializeAttachment: () => structuredClone(attachment),
    /** frames since the last call */
    take: () => ws.sent.splice(0),
  };
  return ws;
}

async function sleepyRoom(env = {}) {
  const ctx = fakeCtx();
  let o = new RoomDO(ctx, env);
  await o.fetch(init());
  const room = {
    ctx,
    get o() { return o; },
    async sleep() { o = new RoomDO(ctx, env); await o.loaded; },
    host(home = HOME, code = "ABCDEF") { const ws = fakeSocket(); o.attachHost(ws, o.core, home, code); return ws; },
    phone(ip = "198.51.100.7") { const ws = fakeSocket(); o.attachPhone(ws, o.core, ip); return ws; },
    say: (ws, f) => o.webSocketMessage(ws, JSON.stringify(f)),
    close: (ws) => o.webSocketClose(ws),
  };
  return room;
}
const OFFLINE = { t: "error", reason: "host offline" };
const HOME = "203.0.113.50";

/** A room with a host and two phones, everything read. */
async function party(env) {
  const room = await sleepyRoom(env);
  const host = room.host();
  const a = room.phone(), b = room.phone("198.51.100.8");
  const [idA, idB] = host.take().map((f) => f.id);
  return { room, host, a, b, idA, idB };
}

test("sleep: sig and relay still reach the right socket, and the host is not told of the phones again", async () => {
  const { room, host, a, b, idA, idB } = await party();
  await room.sleep();
  await room.say(a, { t: "sig", data: 1 });
  assert.deepEqual(host.take(), [{ t: "sig", from: idA, data: 1 }]);
  await room.sleep();
  await room.say(host, { t: "relay", to: idB, frame: { ev: "x" } });
  assert.deepEqual(b.take(), [{ t: "relay", frame: { ev: "x" } }]);
  assert.deepEqual(a.take(), []);
  assert.deepEqual(host.take(), []);
});

test("sleep: the host closing tells every phone 'host offline' once and saves hostLeftAt", async () => {
  await withClock(5_000_000_000, async (clock) => {
    for (const listed of [true, false]) { // the runtime may or may not still list the socket that is closing
      const { room, host, a, b } = await party();
      clock.advance(60_000);
      if (!listed) room.ctx.drop(host);
      await room.sleep();
      await room.close(host);
      await room.o.webSocketError(host);
      assert.deepEqual(a.take(), [OFFLINE], `listed: ${listed}`);
      assert.deepEqual(b.take(), [OFFLINE]);
      assert.equal(room.ctx.store.get("room").hostLeftAt, Date.now());
      await room.sleep();
      await room.say(a, { t: "sig", data: 1 });
      assert.deepEqual(a.take(), [OFFLINE]);
      assert.deepEqual(host.take(), []);
    }
  });
});

test("sleep: a phone closing is reported to the host once", async () => {
  for (const listed of [true, false]) {
    const { room, host, a, idA } = await party();
    if (!listed) room.ctx.drop(a);
    await room.sleep();
    await room.close(a);
    await room.o.webSocketError(a);
    assert.deepEqual(host.take(), [{ t: "phone-close", id: idA }], `listed: ${listed}`);
    assert.equal(room.o.core.stats().phones, 1);
  }
});

test("sleep: a new host replaces the sleeping one, and the old one reaches nobody", async () => {
  const { room, host: old, a, b, idA, idB } = await party();
  await room.sleep();
  const host = room.host();
  assert.equal(old.code, 4000);
  assert.deepEqual(a.take(), [OFFLINE]);
  assert.deepEqual(b.take(), [OFFLINE]);
  assert.deepEqual(host.take().map((f) => [f.t, f.id]), [["phone-open", idA], ["phone-open", idB]]);
  for (let i = 0; i < 2; i++) {
    await room.say(old, { t: "relay", to: idA, frame: { ev: "stale" } });
    await room.say(old, { t: "kick", to: idB });
    await room.sleep();
  }
  await room.close(old);
  assert.deepEqual(a.take(), []);
  assert.deepEqual(b.take(), []);
  await room.say(a, { t: "sig", data: 2 });
  assert.deepEqual(host.take(), [{ t: "sig", from: idA, data: 2 }]);
});

test("sleep: a kicked phone is closed with 4001 and does not come back", async () => {
  const { room, host, a, idA } = await party();
  await room.sleep();
  await room.say(host, { t: "kick", to: idA });
  assert.equal(a.code, 4001);
  assert.deepEqual(host.take(), [{ t: "phone-close", id: idA }]);
  await room.sleep(); // the closing socket is still listed
  assert.equal(room.o.core.stats().phones, 1);
  await room.say(a, { t: "sig", data: 1 });
  await room.close(a);
  assert.deepEqual(host.take(), []);
});

test("sleep: the relay allowance survives sleep, a host reload and a restart, and resets on a new UTC day", async () => {
  await withClock(20_000 * 86_400_000, async (clock) => {
    const { room, host, a, idA } = await party();
    await room.say(a, { t: "relay", frame: 1 });
    await room.say(host, { t: "relay", to: idA, frame: 2 });
    await room.sleep();
    assert.equal(room.o.core.used, 2);
    await room.say(a, { t: "relay", frame: 3 });
    await room.close(host);
    await room.sleep();
    assert.equal(room.o.core.used, 3, "after a host reload");
    const next = room.host();
    await room.say(a, { t: "relay", frame: 4 });
    await room.sleep();
    assert.equal(room.o.core.used, 4);
    await room.o.alarm(); // the record is saved
    room.ctx.drop(host); room.ctx.drop(next); room.ctx.drop(a);
    for (const ws of room.ctx.getWebSockets()) room.ctx.drop(ws);
    await room.sleep(); // a restart: no sockets left
    assert.equal(room.o.core.used, 4, "after a restart");

    const last = room.host(), c = room.phone();
    clock.advance(86_400_000);
    await room.sleep();
    await room.say(c, { t: "relay", frame: 5 });
    assert.equal(room.o.core.used, 1, "a new day");
    assert.equal(last.sent.at(-1).frame, 5);
  });
});

test("sleep: a phone told it is over the allowance is not told again", async () => {
  const { room, a } = await party();
  room.o.core.used = room.o.core.budget;
  await room.say(a, { t: "relay", frame: 1 });
  assert.equal(a.take().length, 1);
  await room.sleep();
  await room.say(a, { t: "relay", frame: 2 });
  assert.deepEqual(a.take(), []);
});

test("sleep: stats count paths the same, the 17th phone is still refused, and no attachment holds the secret", async () => {
  const { room, host, idA, idB } = await party();
  await room.say(host, { t: "path", to: idA, kind: "direct" });
  await room.say(host, { t: "path", to: idB, kind: "relayed" });
  const before = room.o.core.stats();
  await room.sleep();
  assert.deepEqual(room.o.core.stats(), before);
  for (let i = 2; i < 16; i++) room.phone();
  await room.sleep();
  const late = room.phone();
  assert.equal(late.code, 4002);
  assert.deepEqual(late.take(), [{ t: "error", reason: "room is full" }]);
  await room.sleep();
  assert.equal(room.o.core.stats().phones, 16);
  for (const ws of room.ctx.getWebSockets()) assert.ok(!JSON.stringify(ws.deserializeAttachment()).includes(SECRET));
});

test("sleep: a restart that lost every socket restores hostLeftAt from the last save", async () => {
  await withClock(6_000_000_000, async (clock) => {
    const { room } = await party();
    clock.advance(10 * 60_000);
    await room.sleep();
    await room.o.alarm(); // heartbeat by a room that slept
    const saved = Date.now();
    for (const ws of room.ctx.getWebSockets()) room.ctx.drop(ws);
    clock.advance(60_000);
    await room.sleep();
    assert.equal(room.o.core.hostLeftAt, saved);
    assert.equal(room.o.core.hostConnected(), false);
  });
});

test("sleep: sockets of an expired room do not join the room registered again under its code", async () => {
  await withClock(7_000_000_000, async (clock) => {
    const { room, host, a } = await party();
    await room.close(host);
    clock.advance(EXPIRE_MS + 1);
    await room.o.fetch(init());
    await room.sleep();
    assert.equal(a.code, 1001);
    assert.equal(room.o.core.stats().phones, 0);
  });
});

test("sleep: a new host is told of the phones in join order, also of those that joined after a sleep", async () => {
  const room = await sleepyRoom();
  const first = room.host();
  for (let i = 0; i < 3; i++) room.phone();
  await room.sleep();
  for (let i = 0; i < 3; i++) room.phone();
  const ids = first.take().map((f) => f.id);
  await room.sleep();
  assert.deepEqual(room.host().take().map((f) => f.id), ids);
});

test("sleep: the replaced host is told why before it is closed", async () => {
  const { room, host: old } = await party();
  await room.sleep();
  room.host();
  assert.deepEqual(old.take(), [{ t: "error", reason: "replaced" }]);
  assert.equal(old.code, 4000);
});

test("sleep: a new host opening before the old one's close was seen: every phone still hears 'host offline' once", async () => {
  const { room, host: old, a, b, idA } = await party();
  room.ctx.drop(old); // closing, no longer listed, its event not yet run
  await room.sleep();
  const host = room.host();
  assert.deepEqual(a.take(), [OFFLINE]);
  assert.deepEqual(b.take(), [OFFLINE]);
  await room.close(old); // late: changes nothing
  assert.deepEqual(a.take(), []);
  await room.say(a, { t: "sig", data: 1 });
  assert.deepEqual(host.take().at(-1), { t: "sig", from: idA, data: 1 });
});

test("sleep: a phone that already heard 'host offline' does not hear it again when the next host opens", async () => {
  const { room, host, a, b } = await party();
  await room.close(host);
  await room.sleep();
  const c = room.phone(); // joined with no host: it has not heard it yet
  await room.sleep();
  room.host();
  assert.deepEqual(a.take(), [OFFLINE]);
  assert.deepEqual(b.take(), [OFFLINE]);
  assert.deepEqual(c.take(), [OFFLINE]);
  await room.sleep();
  room.host(); // and the flag was cleared: this replacement is news to all
  for (const p of [a, b, c]) assert.deepEqual(p.take(), [OFFLINE]);
});

// ---- Worker routing with fake namespaces ----

/** A namespace whose one object is `answer`. */
const namespace = (answer) => ({ idFromName: (n) => n, get: () => ({ fetch: answer }) });
function makeEnv(roomStatus) {
  const guard = new GuardDO(fakeCtx(), {});
  return {
    GUARD: namespace((r) => guard.fetch(r)),
    ROOMS: { idFromName: (n) => n, get: (code) => ({ fetch: async (r) => new Response("{}", { status: roomStatus(code, new URL(r.url).pathname) }) }) },
    ASSETS: { fetch: async () => new Response("asset") },
  };
}
const get = (path, ip, extra = {}) => new Request("https://relay.test" + path, { headers: { "CF-Connecting-IP": ip, ...extra } });
const wsReq = (code, ip) => get(`/ws/${code}?role=phone`, ip, { Upgrade: "websocket" });

test("review 2: lookups and phone sockets for an expired room are 410 and never counted as guesses", async () => {
  const env = makeEnv((code) => (code === "GANEZZ" ? 410 : 404));
  for (let i = 0; i < 40; i++) assert.equal((await worker.fetch(get("/api/rooms/GANEZZ", "198.51.100.1"), env)).status, 410);
  for (let i = 0; i < 40; i++) assert.equal((await worker.fetch(wsReq("GANEZZ", "198.51.100.1"), env)).status, 410);
  assert.equal((await worker.fetch(get("/api/rooms/ZZZZZY", "198.51.100.1"), env)).status, 404, "still not rate limited");
});

test("review 2: many addresses guessing wrong codes cannot lock out a different address's correct join", async () => {
  const env = makeEnv((code) => (code === "REALRM" ? 200 : 404));
  for (let a = 0; a < 40; a++) for (let k = 0; k < 10; k++) await worker.fetch(get(`/api/rooms/BAD${String(k).padStart(3, "2")}`, `198.51.100.${a}`), env);
  assert.equal((await worker.fetch(get("/api/rooms/REALRM", "203.0.113.5"), env)).status, 200);
  assert.equal((await worker.fetch(get("/api/rooms/BADAAA", "198.51.100.3"), env)).status, 429, "the guessing address itself is limited");
});

test("review 2: one IPv6 /64 rotating addresses shares one bucket", async () => {
  const env = makeEnv(() => 404);
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await worker.fetch(get("/api/rooms/BADAAA", `2001:db8:9:9::${i + 1}`), env)).status;
  assert.equal(last, 429);
  assert.equal((await worker.fetch(get("/api/rooms/BADAAA", "2001:db8:9:a::1"), env)).status, 404, "another /64 is unaffected");
});

// ---- limits per home (docs/39 §2, §3) ----

const DAY = 86_400_000;
function guardOver(ctx = fakeCtx()) {
  let o = new GuardDO(ctx, {});
  const ask = async (path, params) => {
    const r = await o.fetch(req(path + "?" + new URLSearchParams({ home: HOME, ...params }), { method: "POST" }));
    return { status: r.status, ...(await r.json()) };
  };
  return { ctx, ask, env: { GUARD: namespace((r) => o.fetch(r)) }, restart: () => { o = new GuardDO(ctx, {}); } };
}
const open5 = async (g) => { for (let i = 0; i < 5; i++) await g.ask("/host-open", { code: "ABCDE" + (i + 2), at: Date.now() }); };

test("guard: the rules survive a new GuardDO over the same storage, and nothing stored names the address", async () => {
  const g = guardOver();
  await open5(g);
  await g.ask("/beat", { code: "ABCDE2", frames: HOME_BUDGET });
  g.restart();
  assert.equal((await g.ask("/may-open", { code: "ABCDE9" })).status, 429);
  assert.equal((await g.ask("/may-open", { code: "ABCDE3" })).status, 200);
  assert.equal((await g.ask("/beat", { code: "ABCDE2", frames: 0 })).ok, false);
  assert.equal((await g.ask("/may-open", { code: "ABCDE9", home: "203.0.113.51" })).status, 200, "another home");
  const stored = JSON.stringify([...g.ctx.store]);
  assert.ok(!stored.includes(HOME) && !stored.includes("203.0.113"), stored);
  assert.match([...g.ctx.store.keys()].sort().join(), /^home:[0-9a-f]{64},salt$/);
});

test("guard: asking writes nothing", async () => {
  const g = guardOver();
  await g.ask("/may-open", { code: "ABCDE2" });
  assert.deepEqual([...g.ctx.store.keys()].filter((k) => k !== "salt"), []);
});

test("guard: the daily alarm deletes idle homes and stops when none are left", async () => {
  await withClock(20_000 * DAY + 3_600_000, async (clock) => {
    const g = guardOver();
    const homes = () => [...g.ctx.store.keys()].filter((k) => k.startsWith("home:")).length;
    await g.ask("/host-open", { code: "AA", at: Date.now() });
    await g.ask("/host-open", { code: "BB", at: Date.now(), home: "203.0.113.51" });
    await g.ask("/beat", { code: "AA", frames: 10 });
    assert.equal(g.ctx.alarm, 20_001 * DAY, "at the next midnight, when the day's counts are over");
    clock.advance(DAY);
    await g.ask("/host-open", { code: "BB", at: Date.now(), home: "203.0.113.51" });
    g.restart();
    await new GuardDO(g.ctx, {}).alarm();
    assert.equal(homes(), 1);
    assert.equal(g.ctx.alarm, 20_002 * DAY);
    clock.advance(DAY);
    await g.ctx.storage.deleteAlarm(); // it fired
    await new GuardDO(g.ctx, {}).alarm();
    assert.equal(homes(), 0);
    assert.equal(g.ctx.alarm, null);
  });
});

test("guard: a home with nothing open and nothing used is deleted at once", async () => {
  const g = guardOver();
  await g.ask("/host-open", { code: "AA", at: Date.now() });
  await g.ask("/host-close", { code: "AA", at: Date.now(), frames: 0 });
  assert.deepEqual([...g.ctx.store.keys()], ["salt"]);
});

test("room: it tells the guard of its host, every 5,000 frames, at the alarm and when the host leaves", async () => {
  const calls = [];
  const env = { GUARD: namespace(async (r) => { const u = new URL(r.url); calls.push([u.pathname, Object.fromEntries(u.searchParams)]); return Response.json({ ok: true }); }) };
  const { room, host, a } = await party(env);
  const told = () => calls.splice(0).map(([path, q]) => [path, q.home, q.code, q.frames]);
  assert.deepEqual(told(), [["/host-open", HOME, "ABCDEF", "0"]]);
  for (let i = 0; i < 4999; i++) await room.o.webSocketMessage(a, "junk"); // billed whatever it holds
  assert.deepEqual(told(), []);
  await room.sleep(); // the count survives
  await room.say(a, { t: "sig", data: 1 });
  assert.deepEqual(told(), [["/beat", HOME, "ABCDEF", "5000"]]);
  await room.say(a, { t: "sig", data: 1 });
  await room.o.alarm();
  assert.deepEqual(told(), [["/beat", HOME, "ABCDEF", "1"]]);
  await room.say(a, { t: "sig", data: 1 });
  await room.close(host);
  assert.deepEqual(told(), [["/host-close", HOME, "ABCDEF", "1"]]);
  await room.say(a, { t: "sig", data: 1 });
  await room.o.alarm();
  assert.deepEqual(told(), [], "no host: nobody's frames, nothing to keep open");
  for (const ws of room.ctx.getWebSockets()) assert.ok(!JSON.stringify(ws.deserializeAttachment()).includes(SECRET));
  assert.ok(!JSON.stringify([...room.ctx.store]).includes(HOME), "the home is never in storage");
});

test("room: a host taking over from another home closes the room for the first one", async () => {
  const calls = [];
  const env = { GUARD: namespace(async (r) => { const u = new URL(r.url); calls.push([u.pathname, u.searchParams.get("home")]); return Response.json({ ok: true }); }) };
  const { room } = await party(env);
  calls.length = 0;
  room.host();
  assert.deepEqual(calls.splice(0), [["/host-open", HOME]], "a reload keeps the room open");
  room.host("203.0.113.51");
  await room.ctx.settled();
  assert.deepEqual(calls, [["/host-close", HOME], ["/host-open", "203.0.113.51"]]);
});

test("room: a home over its day stops relaying, after a sleep too, until the next day", async () => {
  await withClock(20_000 * DAY + 1000, async (clock) => {
    const g = guardOver();
    await g.ask("/beat", { code: "OTHER", frames: HOME_BUDGET });
    const { room, host, a, idA } = await party(g.env); // the answer to /host-open already says so
    await room.ctx.settled();
    await room.sleep();
    await room.say(a, { t: "relay", frame: 1 });
    await room.say(host, { t: "relay", to: idA, frame: 2 });
    assert.deepEqual(a.take(), [{ t: "error", reason: BUDGET_REASON, left: 86_399 }]);
    assert.deepEqual(host.take(), [SPENT]);
    await room.say(a, { t: "sig", data: 3 });
    assert.deepEqual(host.take(), [{ t: "sig", from: idA, data: 3 }]);
    clock.advance(DAY);
    await room.sleep();
    await room.say(a, { t: "relay", frame: 4 });
    assert.deepEqual(host.take(), [{ t: "relay", from: idA, frame: 4 }]);
  });
});

test("room: the answer to /beat stops a room in the middle of a match", async () => {
  const g = guardOver();
  const { room, host, a, idA } = await party(g.env);
  await room.ctx.settled();
  await g.ask("/beat", { code: "OTHER", frames: HOME_BUDGET });
  await room.say(a, { t: "relay", frame: 1 });
  assert.equal(host.take().length, 1);
  await room.o.alarm();
  await room.ctx.settled();
  await room.say(host, { t: "relay", to: idA, frame: 2 });
  assert.deepEqual(a.take().map((f) => f.reason), [BUDGET_REASON]);
});

for (const [what, answer] of [["throws", () => { throw new Error("down"); }], ["never answers", () => new Promise(() => {})]]) {
  test(`room: a guard that ${what} holds up neither relaying nor a host coming back`, async () => {
    const { room, host, a, idA } = await party({ GUARD: namespace(answer) });
    await room.say(a, { t: "relay", frame: 1 });
    assert.deepEqual(host.take(), [{ t: "relay", from: idA, frame: 1 }]);
    await room.o.alarm();
    await room.close(host);
    const next = room.host();
    next.take();
    await room.say(next, { t: "relay", to: idA, frame: 2 });
    assert.deepEqual(a.take().at(-1), { t: "relay", frame: 2 });
  });

  test(`worker: a guard that ${what} does not stop a room from opening or a host from returning`, async () => {
    const env = { ...makeEnv(() => 200), GUARD: namespace(answer), ROOMS: namespace(async () => new Response("{}")) };
    const before = Date.now();
    assert.equal((await worker.fetch(new Request("https://relay.test/api/rooms", { method: "POST" }), env)).status, 200);
    assert.equal((await worker.fetch(hostReq("ABCDEF", HOME), env)).status, 200);
    assert.ok(Date.now() - before < 6000, "one second per question at most");
  });
}

const hostReq = (code, ip) => get(`/ws/${code}?role=host`, ip, { Upgrade: "websocket" });

test("worker: a sixth room is refused, to create and to host; phones never are", async () => {
  const env = makeEnv(() => 200);
  const g = guardOver();
  env.GUARD = g.env.GUARD;
  await open5(g);
  const create = (ip) => worker.fetch(new Request("https://relay.test/api/rooms", { method: "POST", headers: { "CF-Connecting-IP": ip } }), env);
  const refused = await create(HOME);
  assert.equal(refused.status, 429);
  assert.deepEqual(await refused.json(), { error: "5 rooms are already open from this network - close one first", reason: "open-rooms" });
  const sixth = await worker.fetch(hostReq("ZZZZZZ", HOME), env);
  assert.equal(sixth.status, 429);
  assert.equal((await sixth.json()).reason, "open-rooms");
  await g.ask("/host-open", { code: "ABCDE2", at: Date.now(), home: HOME });
  assert.equal((await worker.fetch(hostReq("ABCDE2", HOME), env)).status, 200, "a room that is open comes back");
  assert.equal((await worker.fetch(wsReq("ZZZZZZ", HOME), env)).status, 200);
  assert.equal((await create("203.0.113.99")).status, 200);
});

test("room: a phone that will not stop is told why, closed with 4029 and ignored from then on", async () => {
  await withClock(8_000_000_000, async () => {
    const { room, host, a, b, idA } = await party();
    for (let i = 0; i < 340; i++) await room.say(a, { t: "relay", frame: i });
    assert.equal(a.code, 4029);
    assert.deepEqual(a.take(), [{ t: "error", reason: "too many messages" }]);
    assert.deepEqual(host.take().at(-1), { t: "phone-close", id: idA });
    await room.sleep();
    await room.say(a, { t: "sig", data: 1 });
    assert.deepEqual(host.take(), []);
    assert.deepEqual(b.take(), []);
  });
});

test("room: a host that floods is told why, closed with 4029 and gone", async () => {
  await withClock(9_000_000_000, async () => {
    const { room, host, a, idA } = await party();
    for (let i = 0; i < 1001; i++) await room.say(host, { t: "path", to: idA, kind: "direct" });
    assert.equal(host.code, 4029);
    assert.deepEqual(host.take(), [{ t: "error", reason: "too many messages" }]);
    assert.deepEqual(a.take(), [OFFLINE]);
    await room.sleep();
    await room.say(host, { t: "relay", to: idA, frame: 1 });
    assert.deepEqual(a.take(), []);
    assert.equal(room.o.core.hostConnected(), false);
  });
});

test("sleep: of two sockets still marked host, the later one is the host and the other is retired", async () => {
  await withClock(10_000_000_000, async (clock) => {
    for (const oldFirst of [true, false]) {
      const { room, host: old, a, idA } = await party();
      room.ctx.drop(old); // not listed while the new one opens, so nothing marks it replaced
      clock.advance(20_000);
      await room.sleep();
      const host = room.host();
      host.take(); a.take();
      room.ctx.acceptWebSocket(old); // the fake lists the last accepted first
      if (!oldFirst) { room.ctx.drop(host); room.ctx.acceptWebSocket(host); }
      await room.sleep();
      assert.deepEqual(old.deserializeAttachment(), { role: "old" });
      await room.say(a, { t: "sig", data: 1 });
      assert.deepEqual(host.take(), [{ t: "sig", from: idA, data: 1 }]);
      assert.deepEqual(old.take().filter((f) => f.t === "sig"), []);
      await room.close(old);
      assert.deepEqual(a.take(), []);
    }
  });
});

// ---- the gaps around the limits (docs/39 §3) ----

const SPENT = { t: "error", reason: "spent", left: 86_399 }; // said a second after midnight
const AWAY = "203.0.113.51";
/** A guard that records what it is told and answers with `answer(path, home)`. */
function spy(answer = () => ({ ok: true })) {
  const calls = [];
  return {
    calls,
    /** calls since the last one, as [path, home, frames] */
    take: () => calls.splice(0),
    env: { GUARD: namespace(async (r) => {
      const u = new URL(r.url), home = u.searchParams.get("home");
      calls.push([u.pathname, home, Number(u.searchParams.get("frames"))]);
      return Response.json(await answer(u.pathname, home, r));
    }) },
  };
}

test("spent: the host's telling survives a sleep, and a reconnect hears it again", async () => {
  await withClock(30_000 * DAY + 1000, async (clock) => {
    const { room, host, a, idA } = await party();
    room.o.core.used = room.o.core.budget - 1;
    await room.say(a, { t: "relay", frame: 1 });
    assert.deepEqual(host.take(), [{ t: "relay", from: idA, frame: 1 }, SPENT]);
    await room.sleep();
    await room.say(a, { t: "relay", frame: 2 });
    await room.say(host, { t: "relay", to: idA, frame: 3 });
    assert.deepEqual(host.take(), []);
    const next = room.host();
    assert.deepEqual(next.take().at(-1), SPENT);
    await room.sleep();
    await room.say(a, { t: "relay", frame: 4 });
    assert.deepEqual(next.take(), []);
    clock.advance(DAY);
    await room.sleep();
    await room.say(a, { t: "relay", frame: 5 });
    assert.deepEqual(next.take(), [{ t: "relay", from: idA, frame: 5 }]);
  });
});

test("spent: a host that connects to a spent room after a sleep hears it once, also over the next sleep", async () => {
  await withClock(30_000 * DAY + 1000, async () => {
    const { room, host, a } = await party();
    room.o.core.used = room.o.core.budget;
    await room.o.persist();
    await room.close(host);
    await room.sleep();
    const next = room.host();
    assert.deepEqual(next.take().at(-1), SPENT);
    await room.sleep();
    await room.say(a, { t: "relay", frame: 1 });
    assert.deepEqual(next.take(), []);
  });
});

test("spent: a host of a spent home hears it once, whatever the guard repeats", async () => {
  await withClock(30_000 * DAY + 1000, async () => {
    const g = spy(() => ({ ok: false, day: 30_000 }));
    const { room, host } = await party(g.env);
    await room.ctx.settled();
    assert.deepEqual(host.take(), [SPENT]);
    await room.sleep();
    await room.o.alarm();
    await room.ctx.settled();
    assert.deepEqual(host.take(), [{ t: "beat" }], "no second telling");
  });
});

test("room: what a cut-off or kicked socket still sends counts for the home, and reaches nobody", async () => {
  const g = spy();
  const { room, host, a, idA } = await party(g.env);
  await room.say(host, { t: "kick", to: idA });
  host.take(); g.take();
  for (let i = 0; i < 10; i++) await room.say(a, { t: "sig", data: i });
  await room.sleep();
  await room.say(a, { t: "sig", data: 1 });
  assert.deepEqual(host.take(), []);
  await room.o.alarm();
  assert.deepEqual(g.take(), [["/beat", HOME, 12]]); // the kick and eleven from the kicked
});

test("room: a refusal is dated by the day the guard counted, also when midnight passes while it saves", async () => {
  await withClock(30_000 * DAY - 10, async (clock) => {
    const g = guardOver();
    const put = g.ctx.storage.put;
    g.ctx.storage.put = async (k, v) => { await put(k, v); if (k.startsWith("home:")) clock.advance(20); };
    assert.deepEqual(await g.ask("/beat", { code: "AA", frames: HOME_BUDGET }), { status: 200, ok: false, day: 29_999 });
  });
});

test("room: an ok /beat ends a refusal", async () => {
  await withClock(30_000 * DAY + 1000, async () => {
    let ok = false;
    const g = spy(() => ({ ok, day: 30_000 }));
    const { room, host, a, idA } = await party(g.env);
    await room.ctx.settled();
    ok = true;
    await room.o.alarm();
    await room.ctx.settled();
    host.take();
    await room.say(a, { t: "relay", frame: 1 });
    assert.deepEqual(host.take(), [{ t: "relay", from: idA, frame: 1 }]);
  });
});

test("room: a host from another home is not held to the last one's spent day", async () => {
  await withClock(30_000 * DAY + 1000, async () => {
    const g = spy((path, home) => (home === HOME ? { ok: false, day: 30_000 } : new Promise(() => {})));
    const { room, host, a, idA } = await party(g.env);
    await room.ctx.settled();
    await room.close(host);
    a.take();
    const next = room.host(AWAY);
    assert.ok(!next.take().some((f) => f.reason === "spent"));
    await room.say(a, { t: "relay", frame: 1 });
    assert.deepEqual(next.take(), [{ t: "relay", from: idA, frame: 1 }]);
  });
});

test("room: a report is given up after 10 s, and its frames are kept for the next one, without asking at every message", async () => {
  const real = { setTimeout, clearTimeout };
  /** @type {Map<object, () => void>} the 10 s timers still pending */ const limits = new Map();
  globalThis.setTimeout = /** @type {any} */ ((fn, ms) => { if (ms !== 10_000) return real.setTimeout(fn, ms); const id = {}; limits.set(id, fn); return id; });
  globalThis.clearTimeout = (id) => { if (!limits.delete(/** @type {any} */ (id))) real.clearTimeout(id); };
  try {
    let hang = false;
    const g = spy((path, home, r) => (hang ? new Promise((_, rej) => r.signal.addEventListener("abort", () => rej(new Error("aborted")))) : { ok: true }));
    const { room, a } = await party(g.env);
    await room.ctx.settled();
    assert.equal(limits.size, 0, "a finished report leaves no timer: a pending one keeps the object from sleeping");
    g.take();
    hang = true;
    for (let i = 0; i < 5000; i++) await room.o.webSocketMessage(a, "junk");
    assert.deepEqual(g.take(), [["/beat", HOME, 5000]]);
    assert.equal(limits.size, 1);
    for (const giveUp of limits.values()) giveUp();
    await room.ctx.settled();
    hang = false;
    await room.say(a, { t: "sig", data: 1 });
    assert.deepEqual(g.take(), []);
    await room.o.alarm();
    const [[path, , frames]] = g.take();
    assert.equal(path, "/beat");
    assert.equal(frames, 5001, "the unsent 5,000 and the one since");
  } finally { Object.assign(globalThis, real); }
});

test("room: an old host from another home, found after a sleep, closes the room for that home", async () => {
  await withClock(30_000 * DAY + 1000, async (clock) => {
    for (const listed of [true, false]) {
      const g = spy();
      const { room, host: old } = await party(g.env);
      room.ctx.drop(old);
      clock.advance(20_000);
      await room.sleep();
      room.host(AWAY);
      g.take();
      if (listed) { room.ctx.acceptWebSocket(old); await room.sleep(); }
      else await room.close(old);
      assert.deepEqual(g.take().map(([p, h]) => [p, h]), [["/host-close", HOME]], `listed: ${listed}`);
    }
  });
});

test("worker: a host dial costs a hung guard one second, not two; a refused guess still wins", async () => {
  const env = { ...makeEnv(() => 200), GUARD: namespace(() => new Promise(() => {})), ROOMS: namespace(async () => new Response("{}")) };
  const before = Date.now();
  assert.equal((await worker.fetch(hostReq("ABCDEF", HOME), env)).status, 200);
  assert.ok(Date.now() - before < 1800, `${Date.now() - before} ms`);
  env.GUARD = namespace(async () => Response.json({ ok: false }, { status: 429 }));
  assert.match((await (await worker.fetch(hostReq("ABCDEF", HOME), env)).json()).error, /too many attempts/);
});

// ---- a refused Durable Object call (docs/39 §4) ----

test("worker: a refused object answers 503 with why, on every route that needs a room; static pages still answer", async () => {
  await withClock(30_000 * DAY + 1000, async () => {
    for (const [thrown, expected] of [
      ["Exceeded allowed duration in Durable Objects free tier.", { reason: "allowance", resetAt: 30_001 * DAY }],
      ["Exceeded allowed rows read in DURABLE OBJECTS FREE TIER.", { reason: "allowance", resetAt: 30_001 * DAY }],
      ["Network connection lost.", { reason: "unavailable" }],
    ]) {
      const fail = namespace(async () => { throw new Error(thrown); });
      const env = { GUARD: fail, ROOMS: fail, ASSETS: { fetch: async () => new Response("asset") } };
      const post = new Request("https://relay.test/api/rooms", { method: "POST", headers: { "CF-Connecting-IP": HOME } });
      for (const r of [post, get("/api/rooms/ABCDEF", HOME), get("/api/stats/ABCDEF", HOME), wsReq("ABCDEF", HOME), hostReq("ABCDEF", HOME)]) {
        const res = await worker.fetch(r, env);
        assert.equal(res.status, 503, r.url);
        const { error, ...why } = await res.json();
        assert.equal(typeof error, "string");
        assert.deepEqual(why, expected, r.url);
      }
      assert.equal(await (await worker.fetch(get("/privacy", HOME), env)).text(), "asset");
    }
  });
});

test("room: each alarm sends the host one small frame, so a dead connection fails and closes; it is not traffic", async () => {
  const g = spy();
  const { room, host, a, b } = await party(g.env);
  await room.ctx.settled();
  g.take();
  await room.o.alarm();
  await room.ctx.settled();
  assert.deepEqual(host.take(), [{ t: "beat" }]);
  assert.deepEqual([a.take(), b.take()], [[], []], "the host's alone");
  await room.sleep();
  await room.o.alarm();
  await room.ctx.settled();
  assert.deepEqual(host.take(), [{ t: "beat" }]);
  assert.deepEqual(g.take(), [["/beat", HOME, 0], ["/beat", HOME, 0]], "no frames counted for it");
  assert.equal(room.o.core.used, 0);
  await room.close(host);
  await room.o.alarm();
  assert.deepEqual(host.take(), [], "none to a host that left");
});

test("room: a host that connects sets the alarm again if it was lost, and leaves a set one alone", async () => {
  await withClock(30_000 * DAY + 1000, async (clock) => {
    const { room } = await party();
    const first = room.ctx.alarm;
    clock.advance(60_000);
    room.host();
    await new Promise((res) => setImmediate(res));
    assert.equal(room.ctx.alarm, first);
    await room.ctx.storage.deleteAlarm(); // lost
    room.host();
    await new Promise((res) => setImmediate(res));
    assert.equal(room.ctx.alarm, Date.now() + 5 * 60_000);
  });
});
