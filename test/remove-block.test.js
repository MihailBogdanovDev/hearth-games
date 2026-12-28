// Remove and Block (owner, 2026-12-26): REMOVE frees the seat and the phone may join again; BLOCK keeps that phone's token out of the room.
import test from "node:test";
import assert from "node:assert/strict";
import { Hub, MsgConn } from "../platform/server/hub.js";
import { Room } from "../platform/server/rooms.js";
import { wire } from "../platform/server/net.js";
import { MSG } from "../shared/protocol.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A room with its big screen. `phone`: at home (lan) or online (relay, rtc), all behind one address. */
function boot() {
  const hub = new Hub(), room = new Room(hub);
  wire({ hub, room, games: new Map(), roomInfo: async () => ({ code: room.code }) });
  hub.rtc = null;
  const host = new MsgConn({ id: "host", kind: "lan", send() {} });
  Object.assign(host.handshake, { address: "127.0.0.1", headers: { host: "localhost:5252" } });
  hub.attach(host);
  host.receive({ ev: "hello", data: {} });
  let n = 0;
  const phone = (/** @type {"lan" | "relay" | "rtc"} */ kind = "lan") => {
    /** @type {any[]} */ const got = [];
    const conn = new MsgConn({ id: `${kind}:${++n}`, kind, via: { remote: kind !== "lan", ip: kind === "lan" ? null : "203.0.113.9" }, send: (f) => got.push(f) });
    hub.attach(conn);
    const p = {
      conn, got, closed: false,
      say: (/** @type {string} */ ev, /** @type {any} */ data) => conn.receive({ ev, data }),
      join: (/** @type {string} */ token, code = room.code) => { p.say(MSG.JOIN, { code, name: token, token }); return p; },
      heard: (/** @type {string} */ ev) => got.filter((f) => f.ev === ev).map((f) => f.data),
    };
    conn.onClose(() => { p.closed = true; });
    return p;
  };
  const kick = (/** @type {string} */ token, /** @type {any} */ extra = {}) => host.receive({ ev: MSG.KICK, data: { playerId: room.players.get(token)?.id, ...extra } });
  const close = () => { for (const t of room._grace.values()) clearTimeout(t); room._grace.clear(); };
  return { hub, room, host, phone, kick, close };
}
const KINDS = /** @type {const} */ (["lan", "relay", "rtc"]);

for (const kind of KINDS) {
  test(`${kind}: removed: told so, the seat free at once, then cut off; the same phone joins again`, async () => {
    const b = boot();
    try {
      const ann = b.phone(kind).join("ann");
      b.kick("ann");
      assert.equal(b.room.players.size, 0);
      assert.deepEqual(ann.heard(MSG.REMOVED), [{ blocked: false, code: b.room.code }]);
      assert.equal(ann.closed, false, "the message goes first: the close must not overtake it on another path");
      await wait(700);
      assert.equal(ann.closed, true);
      assert.equal(b.room.banned.size, 0);
      assert.equal(b.phone(kind).join("ann").heard(MSG.JOINED).length, 1);
    } finally { b.close(); }
  });

  test(`${kind}: blocked: refused on every path, also with an old room code; a neighbour on the same address joins`, () => {
    const b = boot();
    try {
      const ann = b.phone(kind).join("ann");
      b.kick("ann", { block: true });
      assert.deepEqual(ann.heard(MSG.REMOVED), [{ blocked: true }]);
      const old = b.room.code;
      for (const code of [old, (b.room.code = "ZZZZ")]) {
        for (const via of KINDS) {
          const back = b.phone(via).join("ann", old);
          assert.deepEqual(back.heard(MSG.JOIN_ERR), [{ reason: "you can't come back to this room", blocked: true }], `${via} after ${code}`);
        }
      }
      assert.equal(b.phone(kind).join("bob").heard(MSG.JOINED).length, 1);
      assert.equal(b.room.players.size, 1);
    } finally { b.close(); }
  });
}

test("a phone that lost its connection: blocked it stays out, removed it gets in as if new", () => {
  const b = boot();
  try {
    for (const t of ["ann", "bob"]) b.phone().join(t).conn.close();
    assert.equal(b.room.players.get("ann")?.connected, false);
    b.kick("ann", { block: true }); b.kick("bob");
    assert.equal(b.phone().join("ann").heard(MSG.JOIN_ERR)[0]?.blocked, true);
    assert.equal(b.phone().join("bob").heard(MSG.JOINED).length, 1);
  } finally { b.close(); }
});

test("only the big screen blocks: the admin phone's block is nothing, and a bot is never blocked", () => {
  const b = boot();
  try {
    const ann = b.phone("relay").join("ann"); b.phone("relay").join("bob");
    ann.say(MSG.KICK, { playerId: b.room.players.get("bob")?.id, block: true });
    assert.ok(b.room.players.has("bob"));
    ann.say(MSG.ADD_BOT, {});
    const bot = () => [...b.room.players.values()].find((p) => p.bot);
    ann.say(MSG.KICK, { playerId: bot()?.id, block: true });
    assert.equal(bot(), undefined);
    b.host.receive({ ev: MSG.ADD_BOT, data: {} });
    b.host.receive({ ev: MSG.KICK, data: { playerId: bot()?.id, block: true } });
    assert.equal(bot(), undefined);
    assert.equal(b.room.banned.size, 0);
  } finally { b.close(); }
});

test("a malformed block only removes, and junk does nothing", () => {
  const b = boot();
  try {
    for (const block of ["yes", 1, {}, [true], null]) {
      b.phone().join("ann");
      b.kick("ann", { block });
      assert.equal(b.room.players.size, 0);
      assert.equal(b.room.banned.size, 0, JSON.stringify(block));
    }
    for (const data of [null, undefined, "x", { playerId: "nobody", block: true }]) b.host.receive({ ev: MSG.KICK, data });
    assert.equal(b.room.banned.size, 0);
  } finally { b.close(); }
});

// The app re-codes the room when Play online goes on; seated phones still hold the old code (review of 2026-12-26).
test("re-coded: the removal carries the code as it is now, and joining with it works", () => {
  const b = boot();
  try {
    const ann = b.phone().join("ann");
    b.room.recode(6);
    b.kick("ann");
    const { code } = ann.heard(MSG.REMOVED)[0];
    assert.equal(code.length, 6);
    assert.equal(b.phone().join("ann", code).heard(MSG.JOINED).length, 1);
    const bob = b.phone().join("bob");
    b.kick("bob", { block: true });
    assert.deepEqual(bob.heard(MSG.REMOVED), [{ blocked: true }], "a block carries no code");
  } finally { b.close(); }
});

test("removed while offline, then re-coded: the old code lets that phone in once", () => {
  const b = boot();
  try {
    const old = b.room.code;
    b.phone().join("ann").conn.close();
    b.room.recode(6);
    b.kick("ann");
    assert.equal(b.phone().join("ann", old).heard(MSG.JOINED).length, 1);
    b.room.removePlayer(b.room.players.get("ann")?.id); // gone by some other way than the × (its grace ran out)
    assert.equal(b.phone().join("ann", old).heard(MSG.JOIN_ERR)[0]?.reason, "wrong room code");
  } finally { b.close(); }
});

test("the old code opens nothing for a phone that never sat here, and still counts as a guess", () => {
  const b = boot();
  try {
    const old = b.room.code;
    b.phone("relay").join("ann").conn.close();
    b.room.recode(6);
    b.kick("ann");
    const errs = [];
    for (let i = 0; i < 40; i++) errs.push(b.phone("relay").join(`stranger${i}`, old).heard(MSG.JOIN_ERR)[0]?.reason);
    assert.equal(errs[0], "wrong room code");
    assert.match(errs.at(-1) ?? "", /too many attempts/);
    assert.equal(b.room.players.size, 0);
  } finally { b.close(); }
});

test("what is remembered of removed phones: no bots, none that is blocked, and no more than 64", () => {
  const b = boot();
  try {
    b.host.receive({ ev: MSG.ADD_BOT, data: {} });
    b.host.receive({ ev: MSG.KICK, data: { playerId: [...b.room.players.values()][0].id } });
    assert.equal(b.room.removed.size, 0);
    b.phone().join("ann"); b.kick("ann");
    assert.ok(b.room.removed.has("ann"));
    b.phone().join("ann");
    assert.ok(!b.room.removed.has("ann"), "back in: the code counts again");
    b.kick("ann", { block: true });
    assert.equal(b.room.removed.size, 0);
    for (let i = 0; i < 80; i++) { b.phone().join(`p${i}`); b.kick(`p${i}`); }
    assert.equal(b.room.removed.size, 64);
    assert.ok(b.room.removed.has("p79") && !b.room.removed.has("p0"), "the oldest go first");
  } finally { b.close(); }
});
