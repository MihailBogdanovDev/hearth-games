import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { parseTunnelUrl, startTunnel } from "../platform/server/tunnel.js";
import { installHint } from "../platform/server/hints.js";

test("parseTunnelUrl finds the quick-tunnel address in cloudflared's log lines", () => {
  assert.equal(parseTunnelUrl("2026-10-27T10:00:00Z INF |  https://calm-fox-test-1.trycloudflare.com                  |"), "https://calm-fox-test-1.trycloudflare.com");
  assert.equal(parseTunnelUrl("INF Visit https://Some-Words.TryCloudflare.com now"), "https://some-words.trycloudflare.com");
});

test("parseTunnelUrl ignores everything else, including Cloudflare's own API host", () => {
  assert.equal(parseTunnelUrl("INF Requesting new quick Tunnel on trycloudflare.com..."), null);
  assert.equal(parseTunnelUrl("ERR Post \"https://api.trycloudflare.com/tunnel\": EOF"), null);
  assert.equal(parseTunnelUrl("http://abc.trycloudflare.com"), null);
  assert.equal(parseTunnelUrl("https://evil.example/x.trycloudflare.com"), null);
  assert.equal(parseTunnelUrl(""), null);
});

/** a stand-in for the cloudflared child */
function fake() {
  const c = /** @type {any} */ (new EventEmitter());
  c.stdout = new PassThrough(); c.stderr = new PassThrough(); c.killed = false;
  c.kill = () => { c.killed = true; setImmediate(() => c.emit("exit", null)); return true; };
  const calls = [];
  const spawnFn = /** @type {any} */ ((bin, args) => { calls.push([bin, args]); return c; });
  return { c, spawnFn, calls };
}

test("startTunnel spawns cloudflared at the local port and resolves with the url from stderr", async () => {
  const { c, spawnFn, calls } = fake();
  const p = startTunnel({ port: 5263, bin: "cf", spawnFn });
  c.stderr.write("INF Starting\nINF |  https://a-b-c.trycloudflare.com |\n");
  const t = await p;
  assert.equal(t.url, "https://a-b-c.trycloudflare.com");
  assert.deepEqual(calls[0], ["cf", ["tunnel", "--url", "http://localhost:5263", "--no-autoupdate"]]);
  t.stop();
  assert.equal(c.killed, true);
});

test("a line split across chunks still parses", async () => {
  const { c, spawnFn } = fake();
  const p = startTunnel({ port: 1, spawnFn });
  c.stdout.write("INF https://sp");
  c.stdout.write("lit-name.trycloudflare.com\n");
  assert.equal((await p).url, "https://split-name.trycloudflare.com");
});

test("a missing binary rejects with the install hint", async () => {
  const { c, spawnFn } = fake();
  const p = startTunnel({ port: 1, spawnFn });
  c.emit("error", Object.assign(new Error("spawn cloudflared ENOENT"), { code: "ENOENT" }));
  await assert.rejects(p, (e) => e.message.includes(installHint("cloudflared")) && /not installed/.test(e.message));
});

test("no address in time rejects and kills the process", async () => {
  const { c, spawnFn } = fake();
  await assert.rejects(startTunnel({ port: 1, spawnFn, timeoutMs: 30 }), /no tunnel address/);
  assert.equal(c.killed, true);
});

test("exiting before an address rejects with the last error line", async () => {
  const { c, spawnFn } = fake();
  const p = startTunnel({ port: 1, spawnFn });
  c.stderr.write("2026 ERR failed to request quick Tunnel\n");
  await new Promise((r) => setImmediate(r));
  c.emit("exit", 1);
  await assert.rejects(p, /exited \(1\).*failed to request/);
});

test("onDied fires when the tunnel dies by itself, not when we stop it", async () => {
  const a = fake(); let died = "";
  const ta = await (async () => { const p = startTunnel({ port: 1, spawnFn: a.spawnFn, onDied: (m) => { died = m; } }); a.c.stdout.write("https://x1.trycloudflare.com\n"); return p; })();
  a.c.emit("exit", 1);
  assert.match(died, /tunnel stopped/);
  void ta;
  const b = fake(); let diedB = "";
  const pb = startTunnel({ port: 1, spawnFn: b.spawnFn, onDied: (m) => { diedB = m; } });
  b.c.stdout.write("https://x2.trycloudflare.com\n");
  (await pb).stop();
  await new Promise((r) => setImmediate(r));
  assert.equal(diedB, "");
});
