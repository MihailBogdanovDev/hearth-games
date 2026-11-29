// Adapter-level tests that run in plain Node: RoomDO over a fake ctx (eviction = a new instance over the same
// storage) and the Worker's routing with fake namespaces. The real sockets are covered in worker.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { RoomDO, GuardDO } from "../src/worker.js";
import { EXPIRE_MS, TOMBSTONE_MS } from "../src/core.js";

function fakeCtx(store = new Map()) {
  let alarm = null;
  return {
    store,
    get alarm() { return alarm; },
    blockConcurrencyWhile: (fn) => fn(),
    storage: {
      get: async (k) => store.get(k),
      put: async (k, v) => { store.set(k, structuredClone(v)); },
      delete: async (k) => store.delete(k),
      deleteAll: async () => { store.clear(); }, // like the real one, the alarm is NOT cleared
      deleteAlarm: async () => { alarm = null; },
      setAlarm: async (t) => { alarm = t; },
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

// ---- Worker routing with fake namespaces ----

function makeEnv(roomStatus) {
  const guard = new GuardDO();
  return {
    GUARD: { idFromName: (n) => n, get: () => ({ fetch: (r) => guard.fetch(r) }) },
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
