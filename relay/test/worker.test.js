// End-to-end through real workerd via Miniflare: registry routes + host/phone sockets (no Cloudflare account).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { RoomCore } from "../src/core.js";
import { fileURLToPath } from "node:url";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const scriptPath = fileURLToPath(new URL("../src/worker.js", import.meta.url));
const publicDir = fileURLToPath(new URL("../public", import.meta.url));
/** @type {Miniflare} */ let mf;
let base = "";
/** @type {WebSocket[]} */ const sockets = [];

before(async () => {
  mf = new Miniflare({
    scriptPath,
    modules: true,
    modulesRules: [{ type: "ESModule", include: ["**/*.js"] }], // .js files are ES modules (package type=module)
    compatibilityDate: "2026-07-01",
    durableObjects: { ROOMS: "RoomDO", GUARD: "GuardDO" },
    unsafeEphemeralDurableObjects: true, // no .mf state on disk
    // The real static assets binding over relay/public (built by scripts/build-public.js, which `npm test` runs first);
    // single-page-application mode as wrangler.toml, so /<CODE> serves the controller page.
    assets: { directory: publicDir, binding: "ASSETS", assetConfig: { not_found_handling: "single-page-application" }, routerConfig: { has_user_worker: true, static_routing: { user_worker: ["/api/*", "/ws/*"] } } },
  });
  base = (await mf.ready).origin; // http://127.0.0.1:port
});

after(async () => {
  for (const s of sockets) try { s.close(); } catch { /* closed */ }
  await mf.dispose();
});

/** Open a WebSocket and collect frames. */
function open(path, protocols) {
  const ws = new WebSocket(base.replace("http", "ws") + path, protocols);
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

async function newRoom() {
  const r = await fetch(base + "/api/rooms", { method: "POST" });
  assert.equal(r.status, 200);
  return r.json();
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
  for (const path of ["/ABCD", "/ABC234", "/"]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    const html = await res.text();
    assert.match(html, /<title>Hearth/, path);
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

test("the Durable Object stores only { secret, createdAt, hostLeftAt } and a bare tombstone (nothing about players)", () => {
  const src = readFileSync(scriptPath, "utf8");
  const puts = [...src.matchAll(/storage\.put\(([^;]*)\);/g)].map((m) => m[1].replace(/\s+/g, " "));
  assert.deepEqual(puts, ['"room", this.core.snapshot()', '"room", this.core.snapshot()', '"tombstone", this.tomb']);
  const core = new RoomCore({ code: "", secret: "s".repeat(32) });
  core.phoneOpen("p1", "1.2.3.4", () => {});
  assert.deepEqual(Object.keys(core.snapshot()).sort(), ["createdAt", "hostLeftAt", "secret"]);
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

test("wrong-code guesses are rate limited (429) — keep last, it burns this address's budget", async () => {
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await fetch(`${base}/api/rooms/ZZZZZ${"ABCDEFGHJKLM"[i]}`)).status;
  assert.equal(last, 429);
});
