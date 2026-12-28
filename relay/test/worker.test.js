// End-to-end through real workerd via Miniflare: registry routes + host/phone sockets (no Cloudflare account).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { RoomCore } from "../src/core.js";
import { fileURLToPath } from "node:url";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { buildId } from "../../platform/server/watchfiles.js";
import { tooBig } from "../scripts/build-public.js";
import { importGraph } from "../../platform/server/webfiles.js";

const scriptPath = fileURLToPath(new URL("../src/worker.js", import.meta.url));
const publicDir = fileURLToPath(new URL("../public", import.meta.url));
/** @type {Miniflare} */ let mf;
let base = "";
/** @type {WebSocket[]} */ const sockets = [];

before(async () => {
  mf = new Miniflare({
    scriptPath,
    modules: true,
    modulesRoot: fileURLToPath(new URL("../..", import.meta.url)), // the worker imports from shared/, above relay/
    modulesRules: [{ type: "ESModule", include: ["**/*.js"] }], // .js files are ES modules (package type=module)
    compatibilityDate: "2026-07-01",
    durableObjects: { ROOMS: "RoomDO", GUARD: "GuardDO" },
    // not unsafeEphemeralDurableObjects: it drops storage when an object hibernates, which the real ones keep. No persist path, so nothing stays behind.
    // The real static assets binding over relay/public (built by scripts/build-public.js, which `npm test` runs first);
    // single-page-application mode as wrangler.toml, so /<CODE> serves the controller page.
    assets: { directory: publicDir, binding: "ASSETS", assetConfig: { not_found_handling: "single-page-application" }, routerConfig: { has_user_worker: true, static_routing: { user_worker: ["/", "/api/*", "/ws/*"] } } },
  });
  base = (await mf.ready).origin; // http://127.0.0.1:port
});

after(async () => {
  for (const s of sockets) try { s.close(); } catch { /* closed */ }
  await mf.dispose();
});

// Each room is registered and dialled from an address of its own, so that the file's rooms, left open, do not count
// against one home (docs/39 §2).
/** @type {Map<string, string>} */ const homes = new Map();
let homeCount = 0;
const from = (/** @type {string} */ path) => {
  const ip = homes.get(path.match(/^\/ws\/([^?]+)/)?.[1] ?? "");
  return ip ? { "cf-connecting-ip": ip } : {};
};

/** Open a WebSocket and collect frames. */
function open(path, protocols) {
  const ws = new WebSocket(base.replace("http", "ws") + path, /** @type {any} */ ({ protocols, headers: from(path) }));
  sockets.push(ws);
  const frames = [];
  const waiters = [];
  ws.addEventListener("message", (e) => {
    const f = JSON.parse(e.data);
    const w = waiters.findIndex((x) => x.pred(f));
    if (w >= 0) waiters.splice(w, 1)[0].res(f); else frames.push(f);
  });
  const next = (pred = () => true) => new Promise((res, rej) => {
    const i = frames.findIndex(pred);
    if (i >= 0) return res(frames.splice(i, 1)[0]);
    const t = setTimeout(() => rej(new Error("timed out waiting for a frame")), 5000);
    waiters.push({ pred, res: (f) => { clearTimeout(t); res(f); } });
  });
  const opened = new Promise((res, rej) => { ws.addEventListener("open", () => res(undefined)); ws.addEventListener("error", () => rej(new Error("ws error"))); });
  return { ws, next, opened };
}

async function newRoom(ip = `192.0.2.${++homeCount}`) {
  const r = await fetch(base + "/api/rooms", { method: "POST", headers: { "cf-connecting-ip": ip } });
  assert.equal(r.status, 200);
  const room = /** @type {any} */ (await r.json());
  homes.set(room.code, ip);
  return room;
}

test("register, join, signal and relay end to end", async () => {
  const { code, hostSecret } = await newRoom();
  assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  assert.match(hostSecret, /^[0-9a-f]{64}$/);

  const look = await fetch(`${base}/api/rooms/${code}`);
  assert.deepEqual(await look.json(), { open: true });

  const host = open(`/ws/${code}?role=host`, ["hearth-host", hostSecret]);
  await host.opened;
  const phone = open(`/ws/${code}?role=phone&id=evil`);
  await phone.opened;

  const joined = await host.next((f) => f.t === "phone-open");
  assert.ok(joined.id && joined.id !== "evil", "phone id is server-chosen");

  phone.ws.send(JSON.stringify({ t: "sig", data: "hi" }));
  const sig = await host.next((f) => f.t === "sig");
  assert.deepEqual(sig, { t: "sig", from: joined.id, data: "hi" });

  host.ws.send(JSON.stringify({ t: "sig", to: joined.id, data: "yo" }));
  assert.deepEqual(await phone.next((f) => f.t === "sig"), { t: "sig", data: "yo" });

  phone.ws.send(JSON.stringify({ t: "relay", frame: { t: "input", x: 1 } }));
  assert.deepEqual(await host.next((f) => f.t === "relay"), { t: "relay", from: joined.id, frame: { t: "input", x: 1 } });
  host.ws.send(JSON.stringify({ t: "relay", to: joined.id, frame: { t: "state" } }));
  assert.deepEqual(await phone.next((f) => f.t === "relay"), { t: "relay", frame: { t: "state" } });

  phone.ws.send("not json{"); // ignored, socket stays up
  host.ws.send(JSON.stringify({ t: "path", to: joined.id, kind: "relayed" }));
  const stats = await (await fetch(`${base}/api/stats/${code}`)).json();
  assert.deepEqual(stats, { phones: 1, direct: 0, relayed: 1, relayMsgs: 2 });

  host.ws.send(JSON.stringify({ t: "kick", to: joined.id }));
  assert.deepEqual(await phone.next((f) => f.t === "error"), { t: "error", reason: "removed" });
  assert.deepEqual(await host.next((f) => f.t === "phone-close"), { t: "phone-close", id: joined.id });
});

test("codes are random per character (not one letter repeated)", async () => {
  const letters = new Set();
  for (let i = 0; i < 3; i++) for (const ch of (await newRoom()).code) letters.add(ch);
  assert.ok(letters.size > 6, `18 characters drew only ${letters.size} distinct letters`);
});

test("wrong host secret is refused with 403", async () => {
  const { code } = await newRoom();
  const res = await mf.dispatchFetch(`${base}/ws/${code}?role=host`, { headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": "hearth-host, " + "0".repeat(64) } });
  assert.equal(res.status, 403);
});

test("unknown code is 404 for lookups and phone sockets", async () => {
  assert.equal((await fetch(`${base}/api/rooms/ZZZZZZ`)).status, 404);
  assert.equal((await fetch(`${base}/api/rooms/bad`)).status, 404);
  const res = await mf.dispatchFetch(`${base}/ws/ZZZZZY?role=phone`, { headers: { Upgrade: "websocket" } });
  assert.equal(res.status, 404);
});

test("a phone with no host gets 'host offline'", async () => {
  const { code } = await newRoom();
  const phone = open(`/ws/${code}?role=phone`);
  await phone.opened;
  phone.ws.send(JSON.stringify({ t: "sig", data: 1 }));
  assert.deepEqual(await phone.next((f) => f.t === "error"), { t: "error", reason: "host offline" });
});

test("GET /<CODE> serves the hosted controller page (SPA fallback), and it never asks for socket.io", async () => {
  for (const path of ["/ABCD", "/ABC234", "/join"]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    const html = await res.text();
    assert.match(html, /<title>Back Alley Arcade/, path);
    assert.ok(!html.includes("/socket.io/socket.io.js"), "hosted page must not request socket.io");
    assert.ok(!html.includes('"/controller/'), "controller URLs are rehomed to the root");
  }
});

test("everything the hosted page references resolves from the root", async () => {
  const html = await (await fetch(base + "/ABCD")).text();
  const refs = new Set([...html.matchAll(/(?:href|src)="(\/[^"#?]+)"/g)].map((m) => m[1]));
  for (const m of html.matchAll(/from "(\/[^"]+)"/g)) refs.add(m[1]);
  refs.add("/shared/protocol.js").add("/shared/tilt.js").add("/vendor/nipplejs.js").add("/vendor/fonts/fonts.css").add("/transport.js");
  for (const path of refs) {
    if (path.startsWith("/games/")) continue; // thumbnails are not shipped to the relay
    if (path === "/feedback") continue; // a page, tested below
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.doesNotMatch(res.headers.get("content-type") || "", /text\/html/, `${path} fell through to the SPA page`);
  }
});

test("game thumbnails are shipped so the hosted admin picker can show them", async () => {
  const games = fileURLToPath(new URL("../../games", import.meta.url));
  const withThumb = readdirSync(games).filter((id) => existsSync(join(games, id, "game.json")))
    .map((id) => ({ id, thumb: JSON.parse(readFileSync(join(games, id, "game.json"), "utf8")).thumbnail }))
    .filter((g) => typeof g.thumb === "string");
  assert.ok(withThumb.length > 0, "at least one game has a thumbnail");
  for (const { id, thumb } of withThumb) {
    const res = await fetch(`${base}/games/${id}/${thumb}`);
    assert.equal(res.status, 200, id);
    assert.match(res.headers.get("content-type") || "", /image\//, id);
  }
});

test("GET /watch?c=ABCDEF serves the watch page, not the controller", async () => {
  const res = await fetch(`${base}/watch?c=ABCDEF`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('data-origin="relay"'));
  assert.ok(!html.includes("/socket.io/socket.io.js"));
});

test("GET /ABCDEF still serves the controller", async () => {
  const res = await fetch(`${base}/ABCDEF`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes("<title>Back Alley Arcade — Controller</title>"));
  assert.ok(!html.includes('data-origin="relay"'));
});

test("game screen modules and assets are published; tests and tools are not", async () => {
  for (const path of ["/games/racer/screen/index.js", "/screen/conn.js"]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.doesNotMatch(res.headers.get("content-type") || "", /text\/html/, `${path} fell through to the SPA page`);
  }
  /** @param {string} dir @returns {string[]} */
  const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const files = walk(join(publicDir, "games")).map((p) => p.slice(publicDir.length).replace(/\\/g, "/"));
  assert.ok(files.length > 0);
  for (const f of files) assert.ok(!/\/(test|tools)\//.test(f), f);
});

test("build.json matches the host's build id", async () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const res = await fetch(`${base}/build.json`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).build, buildId(root));
});

test("tooBig flags files over the limit", () => {
  const dir = mkdtempSync(join(tmpdir(), "toobig-"));
  writeFileSync(join(dir, "f.bin"), "0123456789");
  assert.deepEqual(tooBig(dir, 5), ["f.bin"]);
  assert.deepEqual(tooBig(dir), []);
});

test("manifest and service worker resolve at the hosted root (installable on https)", async () => {
  const man = await fetch(base + "/manifest.webmanifest");
  assert.equal(man.status, 200);
  const m = await man.json();
  // relative start_url/scope/id resolve against /manifest.webmanifest -> the root, which serves the controller
  const root = new URL(base + "/manifest.webmanifest");
  assert.equal(new URL(m.start_url, root).pathname, "/");
  assert.equal(new URL(m.scope, root).pathname, "/");
  assert.equal(new URL(m.id, root).pathname, "/");
  for (const icon of m.icons) assert.equal((await fetch(new URL(icon.src, root))).status, 200, icon.src);
  const sw = await fetch(base + "/sw.js");
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get("content-type") || "", /javascript/);
  assert.equal((await fetch(base + "/install.js")).status, 200);
});

test("the host secret is only accepted as a subprotocol: in the URL it is ignored (403), and it is never echoed back", async () => {
  const { code, hostSecret } = await newRoom();
  const viaUrl = await mf.dispatchFetch(`${base}/ws/${code}?role=host&secret=${hostSecret}`, { headers: { Upgrade: "websocket" } });
  assert.equal(viaUrl.status, 403);
  const host = open(`/ws/${code}?role=host`, ["hearth-host", hostSecret]);
  await host.opened;
  assert.equal(host.ws.protocol, "hearth-host", "only the fixed marker is echoed, not the secret");
});

test("spoofing and flooding over real phone sockets: ids are server-chosen, host-only verbs and 64 KB+ frames are dropped", async () => {
  const { code, hostSecret } = await newRoom();
  const host = open(`/ws/${code}?role=host`, ["hearth-host", hostSecret]);
  await host.opened;
  const a = open(`/ws/${code}?role=phone`); await a.opened;
  const idA = (await host.next((f) => f.t === "phone-open")).id;
  const b = open(`/ws/${code}?role=phone`); await b.opened;
  const idB = (await host.next((f) => f.t === "phone-open")).id;
  assert.notEqual(idA, idB);
  a.ws.send(JSON.stringify({ t: "kick", to: idB }));
  a.ws.send(JSON.stringify({ t: "path", to: idB, kind: "direct" }));
  a.ws.send(JSON.stringify({ t: "relay", frame: "x".repeat(70_000) })); // over 64 KB
  a.ws.send("y".repeat(70_000)); // raw oversized text
  a.ws.send(JSON.stringify({ t: "relay", from: idB, frame: { ev: "ok" } }));
  const got = await host.next((f) => f.t === "relay");
  assert.deepEqual(got, { t: "relay", from: idA, frame: { ev: "ok" } }, "the oversized frames never arrived; from is the real sender");
  host.ws.send(JSON.stringify({ t: "relay", to: idB, frame: { ev: "ping" } }));
  assert.deepEqual(await b.next((f) => f.t === "relay"), { t: "relay", frame: { ev: "ping" } }, "b was not kicked");
  const stats = await (await fetch(`${base}/api/stats/${code}`)).json();
  assert.deepEqual(Object.keys(stats).sort(), ["direct", "phones", "relayMsgs", "relayed"], "anonymous counters only");
  assert.equal(stats.direct, 0);
  assert.ok(!JSON.stringify(stats).includes(idA) && !JSON.stringify(stats).includes("127.0.0.1"));
});

test("the Durable Objects store only the room record (no players), a bare tombstone, the guard's hashed homes and the day's totals", () => {
  const src = readFileSync(scriptPath, "utf8");
  const puts = [...src.matchAll(/storage\.put\(([^;]*)\);/g)].map((m) => m[1].replace(/\s+/g, " "));
  assert.deepEqual(puts, ['"room", this.core.snapshot()', '"room", this.core.snapshot()', '"tombstone", this.tomb', '"salt", (salt = randomHex(32))', "key, d", "key, ledger.state()"]); // d: a day's totals (docs/44); the salt and the ledger: docs/39 §2
  const core = new RoomCore({ code: "", secret: "s".repeat(32) });
  core.phoneOpen("p1", "1.2.3.4", () => {});
  assert.deepEqual(Object.keys(core.snapshot()).sort(), ["createdAt", "day", "hostLeftAt", "secret", "used"]); // day, used: docs/39 §1
});

test("review 3: the 17th phone socket gets 'room is full' and is closed; the host never hears about it", async () => {
  const { code, hostSecret } = await newRoom();
  const host = open(`/ws/${code}?role=host`, ["hearth-host", hostSecret]);
  await host.opened;
  for (let i = 0; i < 16; i++) { const p = open(`/ws/${code}?role=phone`); await p.opened; await host.next((f) => f.t === "phone-open"); }
  const late = open(`/ws/${code}?role=phone`);
  const closed = new Promise((res) => late.ws.addEventListener("close", (e) => res(e.code)));
  assert.deepEqual(await late.next((f) => f.t === "error"), { t: "error", reason: "room is full" });
  assert.equal(await closed, 4002);
  assert.equal((await (await fetch(`${base}/api/stats/${code}`)).json()).phones, 16);
});

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
/** what each page has that no other does */
const PAGES = {
  host: (h) => h.includes('<html lang="en" data-origin="tab">'), join: (h) => h.includes("<title>Back Alley Arcade — Controller</title>"),
  watch: (h) => h.includes('<html lang="en" data-origin="relay">'), privacy: (h) => h.includes("<title>Back Alley Arcade — Privacy</title>"),
  feedback: (h) => h.includes("<title>Back Alley Arcade — Feedback</title>"), numbers: (h) => h.includes("<title>Back Alley Arcade — Numbers</title>"),
};

test("each address serves its page: the big screen to a computer, the join page to a phone", async () => {
  for (const [path, ua, extra, page] of [
    ["/", MAC, {}, "host"], ["/", IPHONE, {}, "join"], ["/", MAC, { "sec-ch-ua-mobile": "?1" }, "join"],
    ["/", IPHONE, { "sec-ch-ua-mobile": "?0" }, "host"],
    ["/?app=1", MAC, {}, "join"], ["/join", MAC, {}, "join"], ["/ABCDEF", MAC, {}, "join"],
    ["/watch?c=ABCDEF", MAC, {}, "watch"], ["/privacy", MAC, {}, "privacy"], ["/feedback", IPHONE, {}, "feedback"], ["/numbers", MAC, {}, "numbers"],
  ]) {
    const what = `${path} ${ua === MAC ? "mac" : "iphone"} ${JSON.stringify(extra)}`;
    const res = await mf.dispatchFetch(base + path, { headers: { "user-agent": ua, ...extra }, redirect: "manual" });
    assert.equal(res.status, 200, what);
    const html = await res.text();
    for (const [name, is] of Object.entries(PAGES)) assert.equal(is(html), name === page, `${what}: ${name} page`);
  }
});

test("/ is not to be cached across devices", async () => {
  for (const ua of [MAC, IPHONE]) {
    const res = await mf.dispatchFetch(base + "/", { headers: { "user-agent": ua } });
    assert.equal(res.headers.get("vary"), "Sec-CH-UA-Mobile, User-Agent");
    assert.equal(res.headers.get("cache-control"), "no-cache");
  }
});

test("the tab host's and the page's modules are served as JavaScript, and everything the host page references resolves", async () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const html = await (await fetch(base + "/host")).text();
  const refs = new Set([...html.matchAll(/(?:href|src)="(\/[^"#?]+)"|(?:from |import\()"(\/[^"$]+)"/g)].map((m) => m[1] || m[2]));
  for (const f of [...importGraph(root, "platform/web/worker.js"), ...importGraph(root, "platform/web/page.js")]) refs.add("/" + f);
  for (const path of refs) {
    if (["/join", "/privacy", "/feedback"].includes(path)) continue; // pages, tested above
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    const type = res.headers.get("content-type") || "";
    assert.doesNotMatch(type, /text\/html/, `${path} fell through to the SPA page`);
    if (path.endsWith(".js")) assert.match(type, /javascript/, path);
  }
});

test("a second host takes over like an offline host coming back: phones hear 'host offline', the first is closed", async () => {
  const { code, hostSecret } = await newRoom();
  const first = open(`/ws/${code}?role=host`, ["hearth-host", hostSecret]);
  await first.opened;
  const phone = open(`/ws/${code}?role=phone`);
  await phone.opened;
  const { id } = await first.next((f) => f.t === "phone-open");
  const closed = new Promise((res) => first.ws.addEventListener("close", (e) => res(e.code)));

  const second = open(`/ws/${code}?role=host`, ["hearth-host", hostSecret]);
  await second.opened;
  assert.deepEqual(await phone.next((f) => f.t === "error"), { t: "error", reason: "host offline" });
  assert.equal((await second.next((f) => f.t === "phone-open")).id, id);
  assert.equal(await closed, 4000);

  // the old socket's late close must change nothing: the phone still talks to the second host
  await new Promise((res) => setTimeout(res, 200));
  phone.ws.send(JSON.stringify({ t: "relay", frame: { ev: "ok" } }));
  assert.deepEqual(await second.next((f) => f.t === "relay"), { t: "relay", from: id, frame: { ev: "ok" } });
});

/** A host on a bare socket: unlike WebSocket, it can ignore the close frame and keep talking. @returns {Promise<(frame: object) => void>} */
const rawHost = (code, secret) => new Promise((res, rej) => {
  const req = request(`${base}/ws/${code}?role=host`, { headers: {
    ...from(`/ws/${code}`),
    Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13",
    "Sec-WebSocket-Key": Buffer.alloc(16, 1).toString("base64"), "Sec-WebSocket-Protocol": `hearth-host, ${secret}`,
  } });
  req.on("error", rej);
  req.on("upgrade", (_, socket) => {
    sockets.push({ close: () => socket.destroy() });
    socket.on("error", () => {});
    socket.resume(); // whatever the server says, the close frame included, goes unanswered
    res((frame) => {
      const data = Buffer.from(JSON.stringify(frame));
      assert.ok(data.length < 126, "one-byte length only");
      socket.write(Buffer.concat([Buffer.from([0x81, 0x80 | data.length, 0, 0, 0, 0]), data])); // a zero mask leaves data as is
    });
  });
  req.end();
});

test("what a replaced host still sends before its socket closes reaches no phone", async () => {
  const { code, hostSecret } = await newRoom();
  const oldSend = await rawHost(code, hostSecret);
  const phone = open(`/ws/${code}?role=phone`);
  await phone.opened;
  const second = open(`/ws/${code}?role=host`, ["hearth-host", hostSecret]);
  await second.opened;
  const { id } = await second.next((f) => f.t === "phone-open");

  oldSend({ t: "relay", to: id, frame: { ev: "stale" } });
  await new Promise((res) => setTimeout(res, 200));
  second.ws.send(JSON.stringify({ t: "relay", to: id, frame: { ev: "fresh" } }));
  assert.deepEqual(await phone.next((f) => f.t === "relay"), { t: "relay", frame: { ev: "fresh" } });
});

test("a quiet room sleeps and wakes with its sockets: signalling, a phone leaving and the host leaving all work (docs/39 §1)", async () => {
  async function pair() {
    const { code, hostSecret } = await newRoom();
    const host = open(`/ws/${code}?role=host`, ["hearth-host", hostSecret]);
    await host.opened;
    const phone = open(`/ws/${code}?role=phone`);
    await phone.opened;
    const { id } = await host.next((f) => f.t === "phone-open");
    phone.ws.send(JSON.stringify({ t: "relay", frame: 1 }));
    await host.next((f) => f.t === "relay");
    return { code, host, phone, id };
  }
  const talk = await pair(), phoneLeaves = await pair(), hostLeaves = await pair();
  await new Promise((res) => setTimeout(res, 12_000)); // an object hibernates after 10 s without events

  talk.phone.ws.send(JSON.stringify({ t: "sig", data: "hi" }));
  assert.deepEqual(await talk.host.next(), { t: "sig", from: talk.id, data: "hi" }, "and no second phone-open before it");
  talk.host.ws.send(JSON.stringify({ t: "sig", to: talk.id, data: "yo" }));
  assert.deepEqual(await talk.phone.next(), { t: "sig", data: "yo" });
  const stats = await (await fetch(`${base}/api/stats/${talk.code}`)).json();
  // relayMsgs lives only in memory, so 0 (it was 1) shows the object really was rebuilt
  assert.deepEqual(stats, { phones: 1, direct: 0, relayed: 0, relayMsgs: 0 });

  phoneLeaves.phone.ws.close(1000);
  assert.deepEqual(await phoneLeaves.host.next(), { t: "phone-close", id: phoneLeaves.id });
  hostLeaves.host.ws.close(1000);
  assert.deepEqual(await hostLeaves.phone.next(), { t: "error", reason: "host offline" });
});

test("a phone's close is answered at once, also in a room too busy to sleep", async () => {
  const { code, hostSecret } = await newRoom();
  const host = open(`/ws/${code}?role=host`, ["hearth-host", hostSecret]);
  await host.opened;
  const stays = open(`/ws/${code}?role=phone`);
  await stays.opened;
  const { id } = await host.next((f) => f.t === "phone-open");
  const leaves = open(`/ws/${code}?role=phone`);
  await leaves.opened;
  const tick = setInterval(() => host.ws.send(JSON.stringify({ t: "sig", to: id, data: 1 })), 500);
  try {
    const closed = new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error("no close event")), 3000);
      leaves.ws.addEventListener("close", (e) => { clearTimeout(t); res(e); });
    });
    leaves.ws.close(1000);
    const e = /** @type {any} */ (await closed);
    assert.equal(e.wasClean, true);
    assert.equal(e.code, 1000);
  } finally { clearInterval(tick); }
});

test("one home has at most 5 open rooms; closing one frees its place at once (docs/39 §2)", async () => {
  const ip = "192.0.2.200", create = () => fetch(base + "/api/rooms", { method: "POST", headers: { "cf-connecting-ip": ip } });
  const hosts = [];
  for (let i = 0; i < 5; i++) {
    const { code, hostSecret } = await newRoom(ip);
    hosts.push(open(`/ws/${code}?role=host`, ["hearth-host", hostSecret]));
    await hosts[i].opened;
  }
  /** the reports are in the background: ask until the guard has them @param {number} status */
  const until = async (status) => {
    for (let i = 0; i < 50; i++) {
      const r = await create();
      if (r.status === status) return r.json();
      await r.arrayBuffer();
      await new Promise((res) => setTimeout(res, 100));
    }
    assert.fail(`never ${status}`);
  };
  assert.equal((await until(429)).reason, "open-rooms");
  hosts[0].ws.close(1000);
  await until(200);
});

test("a phone that floods hears why and is closed with 4029 (docs/39 §3)", async () => {
  const { code } = await newRoom();
  const phone = open(`/ws/${code}?role=phone`);
  await phone.opened;
  const closed = new Promise((res) => phone.ws.addEventListener("close", (e) => res(e.code)));
  for (let i = 0; i < 400; i++) phone.ws.send(JSON.stringify({ t: "sig", data: i }));
  await phone.next((f) => f.reason === "too many messages");
  assert.equal(await closed, 4029);
});

test("wrong-code guesses are rate limited (429) — keep last, it burns this address's budget", async () => {
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await fetch(`${base}/api/rooms/ZZZZZ${"ABCDEFGHJKLM"[i]}`)).status;
  assert.equal(last, 429);
});

test("no other site may frame a page: /, /join, /<CODE>, /watch and /privacy say so", async () => {
  for (const [path, ua] of [["/", "Mozilla/5.0 (Macintosh)"], ["/", "Mozilla/5.0 (iPhone) Mobile"], ["/join", ""], ["/ABCD23", ""], ["/watch?c=ABCD23", ""], ["/privacy", ""]]) {
    const res = await fetch(base + path, { headers: { "user-agent": ua } });
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get("content-security-policy"), "frame-ancestors 'none'", `${path} ${ua}`);
    assert.equal(res.headers.get("x-frame-options"), "DENY", `${path} ${ua}`);
    await res.arrayBuffer();
  }
});
