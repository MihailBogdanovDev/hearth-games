// controller-e2e — headless check of the phone controller for one game (#71). Boots the server,
// joins a fake host + bot over socket.io, opens the controller in a phone-sized headless Chrome,
// starts the game, then:
//   - layout "gamepad": drives the stick with page.mouse (nipplejs ignores Touch events — see
//     CLAUDE.md) WHILE a second, touch pointer presses the south + east buttons; checks the input
//     stream kept flowing across the presses, and that portrait shows the rotate overlay.
//   - aimStick (docs/17 §T0): the right half is a second stick — a touch finger drags it while the
//     mouse holds the move stick; one input frame must carry both dx and ax; shoulders still fire.
//   - default layout: checks the old column renders and no gamepad bits leak in.
// Screenshots land in $OUT (default: a temp dir). Not part of `npm test` — it needs a browser:
//
//   npm i --no-save playwright-core
//   node scripts/controller-e2e.js football          # uses installed Google Chrome
//   CHROME=/path/to/chrome node scripts/controller-e2e.js racer
/* global document, getComputedStyle */ // used inside page.evaluate callbacks (run in the browser)
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { io } from "socket.io-client";

const gameId = process.argv[2] || "football";
const port = process.env.PORT || "5390";
const out = process.env.OUT || mkdtempSync(join(tmpdir(), "hearth-e2e-"));
const { chromium } = await import("playwright-core").catch(() => {
  console.error("controller-e2e needs playwright-core: npm i --no-save playwright-core");
  process.exit(2);
});

const srv = spawn(process.execPath, ["platform/server/index.js"], { env: { ...process.env, PORT: port } });
await new Promise((r) => srv.stdout.on("data", (d) => String(d).includes("Games") && r(undefined)));
const base = `http://localhost:${port}`;
const host = io(base);
/** @type {any} */
const room = await new Promise((r) => { host.on("room", r); host.emit("hello"); });
const bot = io(base); // most games need 2 players to start
await new Promise((r) => { bot.on("joined", r); bot.emit("join", { code: room.code, name: "Bot", token: "e2ebot" }); });
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });

async function phone(width, height, name) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { throw e; });
  // record what the page emits (the socket is module-private): wrap io() as socket.io assigns it
  await page.addInitScript(() => {
    const w = /** @type {any} */ (globalThis);
    w.__sent = [];
    let real;
    Object.defineProperty(w, "io", { configurable: true, get: () => real, set: (v) => {
      real = (...a) => {
        const s = v(...a); const emit = s.emit.bind(s);
        s.emit = (ev, ...rest) => { if (ev !== "ping-rt") w.__sent.push([ev, rest[0]]); return emit(ev, ...rest); };
        return s;
      };
    } });
  });
  await page.goto(`${base}/controller/?c=${room.code}`);
  await page.fill("#name", name); await page.click("#go");
  await page.waitForFunction(() => document.getElementById("gate").style.display === "none");
  return page;
}

try {
  const land = await phone(844, 390, "Land");
  host.emit("start", { id: gameId });
  await land.waitForFunction(() => document.getElementById("idle").style.display === "none");
  await land.waitForTimeout(300);
  await land.screenshot({ path: join(out, `${gameId}-landscape.png`) });
  const gamepad = await land.evaluate(() => document.body.classList.contains("gp"));
  const aim = await land.evaluate(() => document.body.classList.contains("aim"));
  const ZERO = aim ? { dx: 0, dy: 0, ax: 0, ay: 0 } : { dx: 0, dy: 0 };

  if (gamepad) {
    const btns = await land.$$eval(".gbtn", (els) => els.map((e) => {
      const r = e.getBoundingClientRect();
      return { slot: e.dataset.slot, x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }));
    assert.ok(btns.every((b) => b.x > 844 / 2 || b.slot === "l1"), "buttons sit on the right half (l1 aside)");
    await land.evaluate(() => { /** @type {any} */ (globalThis).__sent.length = 0; });
    await land.mouse.move(200, 250); await land.mouse.down();
    await land.mouse.move(260, 250, { steps: 6 }); await land.waitForTimeout(150);
    const cdp = await land.context().newCDPSession(land);
    if (aim) { // second finger drags the aim stick while the mouse holds the move stick
      assert.equal(await land.evaluate(() => getComputedStyle(document.getElementById("face")).display), "none", "no face diamond");
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 640, y: 250, id: 8 }] });
      for (let i = 1; i <= 6; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 640 + i * 10, y: 250 - i * 8, id: 8 }] });
        await land.waitForTimeout(20);
      }
      await land.waitForTimeout(150);
      await land.screenshot({ path: join(out, `${gameId}-twin.png`) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await land.waitForTimeout(100);
    }
    const pressed = btns.filter((b) => (aim ? ["l1", "r1"] : ["south", "east"]).includes(b.slot));
    for (const b of pressed) { // second finger, while the mouse still holds the stick
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: b.x, y: b.y, id: 7 }] });
      await land.waitForTimeout(120);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await land.waitForTimeout(60);
    }
    await land.mouse.move(260, 200, { steps: 4 }); await land.waitForTimeout(150);
    await land.screenshot({ path: join(out, `${gameId}-active.png`) });
    await land.mouse.up(); await land.waitForTimeout(150);
    /** @type {[string, any][]} */
    const sent = await land.evaluate(() => /** @type {any} */ (globalThis).__sent);
    const inputs = sent.filter(([ev]) => ev === "input").map(([, v]) => v);
    const firstAction = sent.findIndex(([ev]) => ev === "action");
    assert.ok(inputs.some((v) => v.dx > 0.5), "stick right → dx > 0.5");
    assert.ok(inputs.some((v) => v.dy < -0.3), "stick up → dy < 0 (y flipped)");
    assert.deepEqual(inputs.at(-1), ZERO, "release sends a zero vector");
    if (aim) {
      assert.ok(inputs.some((v) => v.dx > 0.5 && v.ax > 0.3 && v.ay < -0.3), "one frame carries both sticks (move right + aim up-right, y flipped)");
      assert.ok(inputs.every((v) => "ax" in v && "ay" in v), "aim schemes always send ax/ay");
    } else assert.ok(inputs.every((v) => !("ax" in v)), "no ax/ay without an aim stick");
    assert.ok(firstAction >= 0, "button presses emitted actions");
    assert.equal(new Set(sent.filter(([ev]) => ev === "action").map(([, a]) => a.id)).size, pressed.length,
      "each pressed button fired");
    assert.ok(sent.slice(firstAction).some(([ev, v]) => ev === "input" && v.dx !== 0), "stick kept streaming during presses");

    // the OS takes the touch away mid-drag (app switch, notification shade, lock, a call): no pointerup
    // or pointercancel ever arrives. The stick must still let go instead of streaming its last vector.
    await land.evaluate(() => { /** @type {any} */ (globalThis).__sent.length = 0; });
    await land.mouse.move(200, 250); await land.mouse.down();
    await land.mouse.move(270, 250, { steps: 6 }); await land.waitForTimeout(150);
    const setHidden = (/** @type {boolean} */ hidden) => land.evaluate((h) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    await setHidden(true); await land.waitForTimeout(250); await setHidden(false); await land.waitForTimeout(250);
    /** @type {[string, any][]} */
    const lost = await land.evaluate(() => /** @type {any} */ (globalThis).__sent);
    const lostInputs = lost.filter(([ev]) => ev === "input").map(([, v]) => v);
    assert.ok(lostInputs.some((v) => v.dx > 0.5), "stick was live before the page hid");
    assert.deepEqual(lostInputs.at(-1), ZERO, "a hidden page releases the stick (zero vector), no stuck steering");
    await land.mouse.up(); await land.waitForTimeout(100);
    // and the stick still works afterwards
    await land.evaluate(() => { /** @type {any} */ (globalThis).__sent.length = 0; });
    await land.mouse.move(200, 250); await land.mouse.down(); await land.mouse.move(140, 250, { steps: 6 }); await land.waitForTimeout(120);
    await land.mouse.up(); await land.waitForTimeout(120);
    const again = (await land.evaluate(() => /** @type {any} */ (globalThis).__sent)).filter(([ev]) => ev === "input").map(([, v]) => v);
    assert.ok(again.some((v) => v.dx < -0.5), "stick works again after the page comes back");
    assert.deepEqual(again.at(-1), ZERO);

    const por = await phone(390, 844, "Port");
    await por.waitForTimeout(300);
    await por.screenshot({ path: join(out, `${gameId}-portrait.png`) });
    assert.equal(await por.evaluate(() => getComputedStyle(document.getElementById("rotate")).display), "flex",
      "portrait shows the rotate overlay");
  } else {
    assert.equal(await land.evaluate(() => getComputedStyle(document.getElementById("pad")).display), "block", "default pad shown");
    assert.equal(await land.$$eval(".gbtn", (els) => els.length), 0, "no gamepad buttons in the default layout");
  }
  console.log(`✓ controller-e2e [${gameId}] ${aim ? "aim-stick gamepad" : gamepad ? "gamepad" : "default"} layout OK — screenshots in ${out}`);
} finally {
  await browser.close(); host.close(); bot.close(); srv.kill();
}
