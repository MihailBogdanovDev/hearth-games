import test from "node:test";
import assert from "node:assert/strict";
import { makeOnline, makeStarter } from "../platform/server/online.js";
import { pickRegistry, registryOrigin, loadConfig } from "../platform/server/config.js";

function rig(start) {
  const room = { code: "ABCD", recode(n) { this.code = "Z".repeat(n); } };
  const seen = [];
  const o = makeOnline({ room, startTunnel: start, changed: () => seen.push(o.state.status) });
  return { room, o, seen };
}
const tun = (url = "https://a.trycloudflare.com") => { const t = { url, stopped: 0, stop() { t.stopped++; } }; return t; };

test("going online: starting -> on, re-codes the room to 6, off keeps the code", async () => {
  const t = tun();
  const { room, o, seen } = rig(async () => t);
  await o.set(true);
  assert.deepEqual(seen, ["starting", "on"]);
  assert.equal(o.state.url, t.url);
  assert.equal(room.code.length, 6);
  const code = room.code;
  await o.set(false);
  assert.equal(t.stopped, 1);
  assert.equal(o.state.status, "off");
  assert.equal(o.state.url, null);
  assert.equal(room.code, code);
});

test("a failed start is an error with the message, and can be retried", async () => {
  let n = 0; const t = tun();
  const { room, o } = rig(async () => { if (n++ === 0) throw new Error("cloudflared is not installed — install it: brew install cloudflared"); return t; });
  await o.set(true);
  assert.equal(o.state.status, "error");
  assert.match(o.state.message, /brew install cloudflared/);
  assert.equal(room.code, "ABCD", "no re-code on failure");
  await o.set(true);
  assert.equal(o.state.status, "on");
});

test("switching off while starting cancels it and stops the late tunnel", async () => {
  const t = tun(); let go;
  const { room, o } = rig(() => new Promise((r) => { go = () => r(t); }));
  const p = o.set(true);
  assert.equal(o.state.status, "starting");
  await o.set(false);
  go(); await p;
  assert.equal(o.state.status, "off");
  assert.equal(t.stopped, 1);
  assert.equal(room.code, "ABCD");
});

test("a second 'on' while starting or on does not start another tunnel", async () => {
  let n = 0; const { o } = rig(async () => { n++; return tun(); });
  const p = o.set(true); await o.set(true); await p; await o.set(true);
  assert.equal(n, 1);
});

test("the tunnel dying turns the state to error and the url is dropped", async () => {
  let died; const { o } = rig(async ({ onDied }) => { died = onDied; return tun(); });
  await o.set(true);
  died("the tunnel stopped (cloudflared exited 1)");
  assert.equal(o.state.status, "error");
  assert.equal(o.state.url, null);
  assert.match(o.state.message, /stopped/);
});

test("a fixed public url (npm run share) is on for good and ignores the toggle", async () => {
  let n = 0;
  const o = makeOnline({ room: { recode() {} }, startTunnel: async () => { n++; return tun(); }, fixedUrl: "https://x.ngrok.app" });
  assert.deepEqual({ ...o.state }, { status: "on", url: "https://x.ngrok.app", message: "" });
  await o.set(false); await o.set(true);
  assert.equal(n, 0);
  assert.equal(o.state.status, "on");
});

// ---- mode select (docs/28 §Room registry): registry when configured, else the quick tunnel ----
test("pickRegistry: env beats config, HEARTH_TUNNEL=cloudflared forces the tunnel, junk is ignored", () => {
  const cfg = { registryUrl: "https://relay.example" };
  assert.equal(pickRegistry({}, cfg), "https://relay.example");
  assert.equal(pickRegistry({ HEARTH_REGISTRY_URL: "http://127.0.0.1:8787/" }, cfg), "http://127.0.0.1:8787");
  assert.equal(pickRegistry({ HEARTH_REGISTRY_URL: "https://env.example" }, { registryUrl: null }), "https://env.example");
  assert.equal(pickRegistry({ HEARTH_TUNNEL: "cloudflared", HEARTH_REGISTRY_URL: "https://env.example" }, cfg), null);
  assert.equal(pickRegistry({}, { registryUrl: null }), null);
  assert.equal(pickRegistry({ HEARTH_REGISTRY_URL: "ftp://x" }, { registryUrl: null }), null);
  assert.equal(registryOrigin("http://evil.example"), null, "plain http only for a local relay");
  assert.equal(registryOrigin("https://r.example/path"), null);
});

test("the shipped config points at the deployed relay (R11)", () => {
  assert.deepEqual(loadConfig(), { registryUrl: "https://hearth-relay.hearth-couch.workers.dev" });
});

test("makeStarter: no registry -> the tunnel, with the bound port", async () => {
  let got;
  const s = makeStarter({ registryUrl: null, port: () => 5252, hub: /** @type {any} */ ({}), room: { code: "", setCode() {} }, tunnelFn: /** @type {any} */ (async (o) => { got = o; return tun(); }), linkFn: async () => { throw new Error("no"); } });
  assert.equal(s.mode, "tunnel");
  const t = await s.start({ onDied() {} });
  assert.equal(got.port, 5252);
  assert.equal(t.url, "https://a.trycloudflare.com");
});

test("makeStarter: registry -> linkRoom; the relay origin is the url; stop unlinks; code stays the registry's", async () => {
  let args, stopped = 0;
  const room = { code: "ABCD", setCode(c) { this.code = c; }, recode(n) { if (this.code.length < n) this.code = "Z".repeat(n); } };
  const s = makeStarter({ registryUrl: "https://relay.example", port: () => 1, hub: /** @type {any} */ ({ h: 1 }), room,
    linkFn: /** @type {any} */ (async (a) => { args = a; room.setCode("QWERTY"); return { code: "QWERTY", stop: () => stopped++ }; }),
    tunnelFn: async () => { throw new Error("no"); } });
  assert.equal(s.mode, "registry");
  const o = makeOnline({ room, startTunnel: s.start });
  await o.set(true);
  assert.equal(args.url, "https://relay.example");
  assert.equal(o.state.status, "on");
  assert.equal(o.state.url, "https://relay.example");
  assert.equal(room.code, "QWERTY", "recode(6) does not replace a registry code");
  await o.set(false);
  assert.equal(stopped, 1);
});

test("makeStarter: a registry failure (including Node without WebSocket) lands in the error state with its message", async () => {
  const room = { code: "ABCD", setCode() {}, recode() {} };
  const s = makeStarter({ registryUrl: "https://relay.example", port: () => 1, hub: /** @type {any} */ ({}), room,
    linkFn: async () => { throw new Error("Online play needs Node 22 or newer (the desktop app has it)"); } });
  const o = makeOnline({ room, startTunnel: s.start });
  await o.set(true);
  assert.equal(o.state.status, "error");
  assert.match(o.state.message, /Node 22 or newer/);
});
