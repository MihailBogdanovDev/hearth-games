// watch-e2e — headless check of remote watch (docs/35). Runs a local relay (wrangler dev) and a host in
// --online mode against it, keeps the host's big-screen page open (it answers WebRTC offers), starts racer
// from the shelf with a LAN phone, then opens /watch on the relay as a viewer, with the code in the URL and
// again through the gate. Asserts the viewer reaches the game over a direct channel, the relay WebSocket only
// ever carried {t:"sig"} frames, and that the viewer recovers after the host page reloads.
// Before the game, a viewer sees the lobby's alley with the same players and characters, and nothing to press.
// Screenshots land in $OUT (default: a temp dir). Not part of `npm test`; needs a browser:
//
//   npm i --no-save playwright-core
//   node scripts/watch-e2e.js                       # installed Google Chrome; CHROME=/path, PLAYWRIGHT=/path/to/playwright-core/index.mjs to override
/* global document, getComputedStyle, requestAnimationFrame, window */ // used inside page.evaluate callbacks (run in the browser)
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { io } from "socket.io-client";

const PORT = "5261", RELAY_PORT = "8788";
const out = process.env.OUT || mkdtempSync(join(tmpdir(), "hearth-watch-e2e-"));
const PLAYWRIGHT = process.env.PLAYWRIGHT || "playwright-core";
const { chromium } = await import(PLAYWRIGHT).catch(() => {
  console.error("watch-e2e needs playwright-core: npm i --no-save playwright-core");
  process.exit(2);
});

/** @type {import("node:child_process").ChildProcess[]} */
const procs = [];
const stop = () => { for (const p of procs) { if (p.pid) { try { process.kill(-p.pid, "SIGKILL"); } catch { /* gone */ } } } };
process.on("exit", stop);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(1));
/** @param {import("node:child_process").ChildProcess} p @param {RegExp} re */
const ready = (p, re) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(`timeout waiting for ${re}`)), 60000);
  let buf = "";
  const on = (d) => { buf += String(d); if (re.test(buf)) { clearTimeout(t); res(buf); } };
  p.stdout?.on("data", on); p.stderr?.on("data", on);
  p.on("exit", (c) => rej(new Error(`exited ${c} before ${re}: ${buf.slice(-400)}`)));
});

const relayDir = new URL("../relay/", import.meta.url).pathname;
const root = new URL("../", import.meta.url).pathname;
const b = spawnSync(process.execPath, ["scripts/build-public.js"], { cwd: relayDir, stdio: "inherit" });
assert.equal(b.status, 0, "relay build-public failed");
// state of its own: rooms of an earlier run would still be open, and a home may have only five
const relay = spawn("npx", ["wrangler", "dev", "--port", RELAY_PORT, "--ip", "127.0.0.1", "--persist-to", join(out, "relay-state")], { cwd: relayDir, detached: true });
procs.push(relay);
await ready(relay, /Ready on/i);
const RELAY = `http://127.0.0.1:${RELAY_PORT}`;

const srv = spawn(process.execPath, ["platform/server/index.js", "--online"], { cwd: root, env: { ...process.env, PORT, HEARTH_REGISTRY_URL: RELAY }, detached: true });
procs.push(srv);
await ready(srv, /Online at/);

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const errs = [];
  const watch = (page, tag) => { page.on("pageerror", (e) => errs.push(`${tag}: ${e.message}`)); page.on("console", (m) => { if (m.type() === "error") errs.push(`${tag} console: ${m.text()}`); }); };

  const host = await ctx.newPage(); watch(host, "host");
  await host.goto(`http://localhost:${PORT}/`);
  const code = await host.waitForFunction(() => { const t = document.getElementById("code")?.textContent || ""; return /^[A-Z0-9]{6}$/.test(t) ? t : false; }, null, { timeout: 20000 }).then((h) => h.jsonValue());
  console.log("room code", code);

  // a phone on the LAN, then start racer from the shelf
  const phone = io(`http://localhost:${PORT}`);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("phone join timed out")), 10000);
    phone.on("joined", () => { clearTimeout(t); res(undefined); });
    phone.on("join-err", (e) => { clearTimeout(t); rej(new Error("phone join refused: " + JSON.stringify(e))); });
    phone.emit("join", { code, name: "Phone", token: "watche2e" });
  });
  phone.emit("character", { id: "riot" });
  await host.waitForFunction(() => document.querySelector('.alley [data-player][data-char="riot"]'), null, { timeout: 30000 });
  // the host lobby while online: one button copies the watch link (look at the screenshot). The clipboard is a stand-in:
  // headless Chrome may reach the computer's own
  await host.waitForSelector("#copyBtn:not([hidden])", { timeout: 20000 });
  await host.evaluate(() => { navigator.clipboard.writeText = async (t) => { /** @type {any} */ (window).__copied = t; }; });
  await host.click("#copyBtn");
  await host.waitForFunction(() => document.getElementById("copyBtn")?.textContent === "Link copied");
  assert.equal(await host.evaluate(() => /** @type {any} */ (window).__copied), `${RELAY}/watch?c=${code}`);
  await host.waitForTimeout(800);
  await host.screenshot({ path: join(out, "host-lobby-online.png") });
  // a watcher in the lobby: the same alley and the same people, nothing to press
  const alley = (p) => p.waitForFunction(() => document.body.dataset.lobby === "alley", null, { timeout: 30000 });
  const people = (p) => p.evaluate(() => [...document.querySelectorAll(".alley [data-player]")].map((e) => [e.textContent, /** @type {HTMLElement} */ (e).dataset.char]));
  await alley(host);
  const v0 = await ctx.newPage(); watch(v0, "viewer0");
  await v0.goto(`${RELAY}/watch?c=${code}`);
  await alley(v0);
  await v0.waitForFunction(() => document.querySelector(".alley [data-player]"), null, { timeout: 15000 });
  assert.deepEqual(await people(v0), await people(host), "the watcher's players and characters");
  assert.deepEqual((await people(v0)).map(([, char]) => char), ["riot"]);
  assert.equal(await v0.locator("button.poster, #dock button:visible, .kick, #alleyBtn:visible").count(), 0, "a watcher has nothing to press");
  await v0.waitForTimeout(1500); // the lights stutter on
  await v0.screenshot({ path: join(out, "viewer-lobby.png") });
  await v0.close();
  console.log("viewer (lobby) ok");

  await host.locator('button.poster[aria-label^="Sofa Speedway"]').click();
  await host.waitForFunction(() => getComputedStyle(document.getElementById("game")).display !== "none");

  /** frames the viewer sent / received over its relay WebSocket
   * @param {import("playwright-core").Page} page @returns {{ sent: string[], got: string[] }} */
  const record = (page) => {
    const r = { sent: [], got: [] };
    page.on("websocket", (ws) => { ws.on("framesent", (f) => r.sent.push(String(f.payload))); ws.on("framereceived", (f) => r.got.push(String(f.payload))); });
    return r;
  };
  const connected = (page) => page.waitForFunction(() => (document.getElementById("status")?.textContent || "").startsWith("connected"), null, { timeout: 15000 });
  // racer's WebGL canvas (inserted before the HUD canvas) is created only after the first STATE arrives, so 2 canvases = state is flowing
  const stateIn = (page) => page.waitForFunction(() => document.querySelectorAll("#gameRoot canvas").length >= 2, null, { timeout: 15000 });
  /** the scene is up: the HUD canvas (2D, on top) paints an opaque "loading…" fill until the track is built, so
   * its corner must be transparent, and the 3D canvas (sampled in a rAF callback: a WebGL buffer is blank outside
   * one) must hold many distinct colours */
  const assertRendered = (page, label) => page.waitForFunction(() => new Promise((res) => requestAnimationFrame(() => {
    const [c3, hud] = /** @type {HTMLCanvasElement[]} */ ([...document.querySelectorAll("#gameRoot canvas")]);
    if (!c3 || !hud) return res(false);
    const corner = hud.getContext("2d")?.getImageData(4, 4, 1, 1).data[3];
    if (corner !== 0) return res(false);
    const t = document.createElement("canvas"); t.width = 32; t.height = 18;
    const g = t.getContext("2d"); if (!g) return res(false);
    g.drawImage(c3, 0, 0, 32, 18);
    const d = g.getImageData(0, 0, 32, 18).data, seen = new Set();
    for (let i = 0; i < d.length; i += 4) seen.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4) | (d[i + 3] ? 4096 : 0));
    res(seen.size >= 8);
  })), null, { timeout: 30000 }).catch(() => { throw new Error(`${label}: the scene never rendered`); });
  /** @param {import("playwright-core").Page} page @param {string} label @param {{sent:string[],got:string[]}} fr */
  async function assertWatching(page, label, fr) {
    await stateIn(page);
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("verBanner")).display), "none", `${label}: version banner hidden`);
    assert.ok(fr.sent.length > 0, `${label}: viewer sent something over its WebSocket`);
    for (const f of fr.sent) assert.equal(JSON.parse(f).t, "sig", `${label}: only sig frames sent over the relay WebSocket (got ${f.slice(0, 80)})`);
    for (const f of fr.got) {
      let m; try { m = JSON.parse(f); } catch { m = null; }
      assert.ok(m && (m.t !== "relay" || m.frame?.ev === "relay-hello"), `${label}: no platform frames received over the relay WebSocket (got ${f.slice(0, 80)}); only the relay-hello control frame is allowed`);
    }
  }

  // 1) code in the URL
  const v1 = await ctx.newPage(); watch(v1, "viewer1");
  const f1 = record(v1);
  await v1.goto(`${RELAY}/watch?c=${code}`);
  await connected(v1);
  await assertWatching(v1, "url", f1);
  await assertRendered(v1, "url");
  await v1.waitForTimeout(1500); // the compositor lags a freshly drawn WebGL canvas
  await v1.screenshot({ path: join(out, "viewer-url.png") });
  console.log("viewer (url) ok");

  // 2) no code: gate, type it
  const v2 = await ctx.newPage(); watch(v2, "viewer2");
  const f2 = record(v2);
  await v2.goto(`${RELAY}/watch`);
  await v2.waitForFunction(() => document.body.classList.contains("gated"), null, { timeout: 10000 });
  await v2.screenshot({ path: join(out, "viewer-gate.png") });
  await v2.fill("#gateCode", code.toLowerCase());
  await v2.click("#gateBtn");
  await connected(v2);
  await assertWatching(v2, "gate", f2);
  await assertRendered(v2, "gate");
  await v2.waitForTimeout(1500); // the compositor lags a freshly drawn WebGL canvas
  await v2.screenshot({ path: join(out, "viewer-gate-game.png") });
  console.log("viewer (gate) ok");

  // 3) host page reload: the viewers must re-admit and re-mount (new canvas element), with state flowing again
  const views = [[v1, "url", f1], [v2, "gate", f2]];
  for (const [p] of views) await p.evaluate(() => { /** @type {any} */ (window).__old = document.querySelector("#gameRoot canvas"); });
  await host.reload();
  await host.waitForFunction(() => /^[A-Z0-9]{6}$/.test(document.getElementById("code")?.textContent || ""), null, { timeout: 20000 });
  for (const [p, l, f] of views) {
    await p.waitForFunction(() => { const c = document.querySelector("#gameRoot canvas"); return c && c !== /** @type {any} */ (window).__old; }, null, { timeout: 20000 });
    await connected(p);
    await assertWatching(p, `${l} after host reload`, f);
    await assertRendered(p, `${l} after host reload`);
  }
  await v1.waitForTimeout(1500); // the compositor lags a freshly drawn WebGL canvas
  await v1.screenshot({ path: join(out, "viewer-after-reload.png") });
  await v2.waitForTimeout(1500); // the compositor lags a freshly drawn WebGL canvas
  await v2.screenshot({ path: join(out, "viewer-gate-after-reload.png") });
  console.log("viewer recovered after host reload");

  const fatal = errs.filter((e) => /^viewer\d: /.test(e) && !/^viewer\d console: /.test(e)); // page errors only (not console.error lines)
  assert.deepEqual(fatal, [], "viewer page errors");
  const bad = errs.filter((e) => !/favicon|Failed to load resource/.test(e));
  if (bad.length) console.log("page errors (info):\n  " + bad.join("\n  "));
  phone.close();
  console.log(`watch-e2e: ok  (screenshots in ${out})`);
} catch (e) {
  console.error("watch-e2e: FAIL", e);
  process.exitCode = 1;
} finally {
  await browser.close();
  stop();
}
process.exit(process.exitCode || 0);
