// Feedback by mail and the owner's numbers (docs/44): the Worker and the guard in plain Node, over a Map for storage.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { GuardDO } from "../src/worker.js";
import { RoomCore, readFeedback, countGame, gameId, FEEDBACK_PER_DAY, FEEDBACK_MAX, KEEP_DAYS } from "../src/core.js";

const SITE = "https://arcade.test";
const DAY = 86_400_000;

function setup(vars = {}) {
  const data = new Map();
  const storage = {
    get: async (k) => structuredClone(data.get(k)), put: async (k, v) => { data.set(k, structuredClone(v)); }, delete: async (k) => data.delete(k),
    list: async ({ prefix }) => new Map([...data].filter(([k]) => k.startsWith(prefix)).sort()),
    getAlarm: async () => 1, setAlarm: async () => {},
  };
  const guard = new GuardDO({ storage, waitUntil() {}, blockConcurrencyWhile: (f) => f() }, {});
  const mails = [];
  const env = {
    GUARD: { idFromName: () => "guard", getByName: () => stub, get: () => stub }, FEEDBACK_TO: "owner@arcade.test", STATS_KEY: "right",
    EMAIL: { send: async (m) => { mails.push(m); } }, ...vars,
  };
  const stub = { fetch: (url, init) => guard.fetch(new Request(url, init)) };
  const send = (body, { ip = "192.0.2.1", origin = SITE } = {}) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return worker.fetch(new Request(SITE + "/api/feedback", { method: "POST", body: text, headers: { "cf-connecting-ip": ip, origin, "content-length": String(text.length) } }), env);
  };
  const numbers = (key = "right", ip = "192.0.2.9") => worker.fetch(new Request(SITE + "/api/numbers", { headers: { "cf-connecting-ip": ip, authorization: "Bearer " + key } }), env);
  const tell = (path) => guard.fetch(new Request("https://do" + path, { method: "POST" }));
  return { data, guard, env, mails, send, numbers, tell };
}

test("a message becomes one plain mail to the owner, with the sender's address to answer to", async () => {
  const s = setup();
  const res = await s.send({ text: "  <b>Love</b> it\r\nBye ", reply: "ann@example.com" });
  assert.equal(res.status, 200);
  assert.equal(s.mails.length, 1);
  const [m] = s.mails;
  assert.equal(m.to, "owner@arcade.test");
  assert.equal(m.from, "feedback@arcade.test");
  assert.equal(m.replyTo, "ann@example.com");
  assert.ok(m.text.startsWith("<b>Love</b> it\nBye\n"));
  assert.equal(m.html, undefined);
  assert.doesNotMatch(await (await s.numbers()).text(), /Love|ann@|192\.0/, "nothing of it is kept");
  assert.doesNotMatch(JSON.stringify([...s.data]), /Love|ann@|192\.0/);
});

test("refused: another site's page, nothing written, too long, not JSON; a robot is told it worked", async () => {
  const s = setup();
  assert.equal((await s.send({ text: "hello" }, { origin: "https://evil.test" })).status, 403);
  for (const bad of [{ text: "  " }, { text: 5 }, {}, "null", "{", "[]"]) assert.equal((await s.send(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await s.send({ text: "x".repeat(20_000) })).status, 413);
  assert.equal((await s.send({ text: "buy pills", site: "x" })).status, 200);
  assert.equal(s.mails.length, 0);
});

test("three messages an hour from one address, and a day's limit for everybody that survives sleep", async () => {
  const s = setup();
  for (let i = 0; i < 3; i++) assert.equal((await s.send({ text: "hello" })).status, 200);
  assert.equal((await s.send({ text: "hello" })).status, 429);
  for (let i = 3; i < FEEDBACK_PER_DAY; i++) assert.equal((await s.send({ text: "hello" }, { ip: `198.51.100.${i}` })).status, 200);
  assert.equal((await s.send({ text: "hello" }, { ip: "203.0.113.1" })).status, 429);
  assert.equal(s.mails.length, FEEDBACK_PER_DAY);
});

test("no mail when the guard is down, and the visitor hears when mailing fails or is not set up", async () => {
  const down = setup();
  down.guard.fetch = async () => { throw new Error("down"); };
  assert.notEqual((await down.send({ text: "hello" }).catch(() => ({ status: 500 }))).status, 200);
  assert.equal(down.mails.length, 0);
  assert.equal((await setup({ EMAIL: { send: async () => { throw new Error("no"); } } }).send({ text: "hello" })).status, 503);
  assert.equal((await setup({ FEEDBACK_TO: undefined }).send({ text: "hello" })).status, 503);
});

test("readFeedback: cut to size, control characters out, an odd address dropped but not the message", () => {
  assert.equal(readFeedback({ text: "x".repeat(9999) })?.text.length, FEEDBACK_MAX);
  assert.equal(readFeedback({ text: "a\u0000b\u202ec\nd" })?.text, "a b c\nd");
  for (const reply of ["nope", "a@b", "a@b.com\r\nBcc: x@y.com", "a@b.com,c@d.com", "<a@b.com>", 7, `${"a".repeat(200)}@b.com`]) {
    assert.deepEqual(readFeedback({ text: "hello", reply }), { text: "hello", reply: "" }, String(reply));
  }
});

test("the numbers: rooms and games now and per day, only with the key", async () => {
  const s = setup();
  for (const [ip, code] of [["1", "AAAAAA"], ["2", "BBBBBB"]]) {
    assert.equal((await s.tell(`/create?ip=192.0.2.${ip}`)).status, 200);
    await s.tell(`/host-open?home=${ip}&code=${code}&at=${Date.now()}&frames=0`);
  }
  await s.tell("/game?home=1&code=AAAAAA&id=racer&started=1");
  await s.tell("/game?home=2&code=BBBBBB&id=fight&started=1");
  await s.tell("/game?home=2&code=BBBBBB&id=");
  await s.tell("/game?home=1&code=AAAAAA&id=racer"); // the host came back: the same game
  const body = await (await s.numbers()).json();
  assert.deepEqual(body.now, { rooms: 2, playing: { racer: 1 } });
  assert.deepEqual(body.days, [{ day: Math.floor(Date.now() / DAY), rooms: 2, games: { racer: 1, fight: 1 } }]);
  assert.doesNotMatch(JSON.stringify(body), /AAAAAA|home/);
  await s.tell(`/host-close?home=1&code=AAAAAA&at=${Date.now()}&frames=0`);
  assert.deepEqual((await (await s.numbers()).json()).now, { rooms: 1, playing: {} });

  assert.equal((await s.numbers("wrong")).status, 403);
  assert.equal((await setup({ STATS_KEY: undefined }).numbers("")).status, 404);
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await s.numbers("wrong", "192.0.2.77")).status;
  assert.equal(last, 429, "guessing the key is limited");
});

test("totals are kept for a while, then cleared by the nightly sweep", async () => {
  const s = setup(), today = Math.floor(Date.now() / DAY);
  s.data.set(`day:${today - KEEP_DAYS}`, { rooms: 1 }).set(`day:${today - 1}`, { rooms: 2 });
  await s.guard.alarm();
  assert.deepEqual([...s.data.keys()].filter((k) => k.startsWith("day:")), [`day:${today - 1}`]);
});

test("a host's game frame: ids are checked, a flood of them is dropped, a phone's is ignored", () => {
  const core = new RoomCore({ code: "ABCDEF", secret: "s", now: () => 5000 });
  assert.deepEqual(core.fromHost({ t: "game", id: "racer", started: true }), { game: { id: "racer", started: true } });
  assert.deepEqual(core.fromHost({ t: "game", id: null, started: true }), { game: { id: null, started: false } });
  for (const id of [undefined, 5, "", "A b", "x".repeat(25), "__proto__!"]) assert.equal(gameId(id), undefined);
  let through = 0;
  for (let i = 0; i < 100; i++) if (core.fromHost({ t: "game", id: "racer", started: true })) through++;
  assert.ok(through < 10, String(through));
  /** @type {any} */ const day = {};
  for (let i = 0; i < 50; i++) countGame(day, "g" + i);
  for (const id of ["constructor", "__proto__", "toString"]) countGame(day, id);
  assert.equal(Object.keys(day.games).length, 21);
  assert.equal(Object.values(day.games).reduce((a, b) => a + b, 0), 53);
});
