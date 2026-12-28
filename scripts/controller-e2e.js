// controller-e2e — headless check of the phone controller for one game (#71). Boots the server,
// joins a fake host + bot over socket.io, opens the controller in a phone-sized headless Chrome,
// starts the game, then:
//   - layout "gamepad": drives the stick with page.mouse (nipplejs ignores Touch events — see
//     CLAUDE.md) WHILE a second, touch pointer presses the south + east buttons; checks the input
//     stream kept flowing across the presses, and that portrait draws the pad turned.
//   - aimStick (docs/17 §T0): the right half is a second stick — a touch finger drags it while the
//     mouse holds the move stick; one input frame must carry both dx and ax; shoulders still fire.
//   - default layout: checks the old column renders and no gamepad bits leak in.
// Before the game it walks the phone's lobby (docs/40 §5): choose, wait, react, reload, as guest and as host.
// Screenshots land in $OUT (default: a temp dir). Not part of `npm test` — it needs a browser:
//
//   npm i --no-save playwright-core
//   node scripts/controller-e2e.js football          # uses installed Google Chrome
//   CHROME=/path/to/chrome node scripts/controller-e2e.js racer
/* global document, getComputedStyle, localStorage, MutationObserver, innerWidth, innerHeight */ // used inside page.evaluate callbacks (run in the browser)
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { io } from "socket.io-client";
import { MSG } from "../shared/protocol.js";

const gameId = process.argv[2] || "football";
const port = process.env.PORT || "5390";
const out = process.env.OUT || mkdtempSync(join(tmpdir(), "hearth-e2e-"));
const { chromium } = await import("playwright-core").catch(() => {
  console.error("controller-e2e needs playwright-core: npm i --no-save playwright-core");
  process.exit(2);
});

const srv = spawn(process.execPath, ["platform/server/index.js"], { env: { ...process.env, PORT: port } });
process.on("exit", () => srv.kill()); // a thrown page error skips the finally
await new Promise((r) => srv.stdout.on("data", (d) => String(d).includes("Games") && r(undefined)));
const base = `http://localhost:${port}`;
const host = io(base);
/** @type {any} */
const room = await new Promise((r) => { host.on("room", r); host.emit("hello"); });
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
/** The big screen's view of the room. @type {any[]} */ let roster = [];
host.on(MSG.LOBBY, (m) => { roster = m.players; });
/** @type {any[]} */ const reacted = [];
host.on(MSG.REACTED, (m) => reacted.push({ ...m, at: Date.now() }));

async function phone(width, height, name, remembered = "", noStorage = false) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { throw e; });
  // record what the page emits (the socket is module-private): wrap io() as socket.io assigns it
  if (noStorage) await page.addInitScript(() => Object.defineProperty(globalThis, "localStorage", { get() { throw new Error("storage blocked"); } }));
  if (remembered) await page.addInitScript((c) => { if (!localStorage.getItem("hearth_char")) localStorage.setItem("hearth_char", c); }, remembered);
  await page.addInitScript(() => {
    // did the choice ever show since this page load? (a reload must not flash it)
    new MutationObserver(() => {
      const l = document.getElementById("plobby");
      if (l && !l.hidden && l.dataset.view === "choose") /** @type {any} */ (globalThis).__chose = true;
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["hidden", "data-view"] });
    const w = /** @type {any} */ (globalThis);
    w.__sent = [];
    let real;
    Object.defineProperty(w, "io", { configurable: true, get: () => real, set: (v) => {
      real = (...a) => {
        const s = v(...a); const emit = s.emit.bind(s);
        w.__socket = s;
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

/** @typedef {import("playwright-core").Page} Page */
const waitFor = async (/** @type {() => unknown} */ ok, /** @type {string} */ what) => {
  for (const end = Date.now() + 5000; !ok(); ) {
    assert.ok(Date.now() < end, `timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};
const view = (/** @type {Page} */ page, /** @type {string} */ v) =>
  page.waitForFunction((v) => { const l = document.getElementById("plobby"); return !!l && !l.hidden && l.dataset.view === v; }, v);
const sent = (/** @type {Page} */ page, /** @type {string} */ ev) =>
  page.evaluate((ev) => /** @type {any} */ (globalThis).__sent.filter((/** @type {any[]} */ s) => s[0] === ev).map((/** @type {any[]} */ s) => s[1]), ev);
const seat = (/** @type {string} */ name) => roster.find((p) => p.name === name);
/** Tap a card while the connection is down, then let it come back: the pick must still arrive. @param {Page} page @param {string} name @param {string} char */
async function pickWhileDropped(page, name, char) {
  await page.evaluate(() => /** @type {any} */ (globalThis).__socket.disconnect());
  await waitFor(() => seat(name)?.connected === false, `${name} dropped`);
  await page.click(`.card[data-char="${char}"]`);
  assert.equal(await page.$$eval(".card.sent", (els) => els.length), 1, "the tapped card lights");
  await page.evaluate(() => /** @type {any} */ (globalThis).__socket.connect());
  await waitFor(() => seat(name)?.char === char, `${char} on the server after the drop`);
  await view(page, "wait");
  assert.equal(await page.$$eval(".card.sent", (els) => els.length), 0, "nothing stays lit");
}
/** Both ways round, with a screenshot of each. @param {Page} page @param {string} tag @param {() => Promise<void>} [check] */
async function bothWays(page, tag, check) {
  for (const [width, height] of [[375, 667], [667, 375]]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => [...document.querySelectorAll("#plobby img")].every((i) => /** @type {HTMLImageElement} */ (i).complete));
    await page.waitForTimeout(150);
    await page.screenshot({ path: join(out, `${tag}-${width}x${height}.png`) });
    await check?.();
  }
}
/** All six cards whole, with nothing to scroll. @param {Page} page */
const sixInView = async (page) => assert.deepEqual(await page.evaluate(() => {
  const idle = /** @type {HTMLElement} */ (document.getElementById("idle"));
  const boxes = [...document.querySelectorAll("#plobby .card")].map((c) => c.getBoundingClientRect());
  return [boxes.length, boxes.every((r) => r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height >= 64),
    idle.scrollHeight <= idle.clientHeight];
}), [6, true, true]);
const tall = async (/** @type {Page} */ page) => assert.ok((await page.$$eval(".react", (els) => els.map((e) => e.getBoundingClientRect().height))).every((h) => h >= 64));

async function lobbyWalk() {
  const misho = await phone(375, 667, "WWWWWWWWWWWW"); // first in: the host
  const ana = await phone(375, 667, "Ana", "dart");
  const others = await Promise.all(["x", "y"].map((t) => new Promise((r) => {
    const s = io(base);
    s.on(MSG.JOINED, () => { s.emit(MSG.CHARACTER, { id: "silk" }); r(s); });
    s.emit(MSG.JOIN, { code: room.code, name: t, token: `e2e${t}` });
  })));
  await view(ana, "choose");
  await ana.waitForFunction(() => document.querySelectorAll('.card[data-char="silk"] .dots i').length === 2);
  assert.deepEqual((await sent(ana, MSG.JOIN)).map((j) => j.char), ["dart"], "JOIN carries the remembered one");
  assert.equal(seat("Ana").char, null, "remembered is not picked");
  assert.deepEqual(await ana.$$eval(".card.marked", (els) => els.map((e) => e.getAttribute("aria-label"))), ["Dart, last time"]);
  assert.equal(await ana.getAttribute('.card[data-char="silk"]', "aria-label"), "Silk, also picked by 2");
  await bothWays(ana, "choose", async () => {
    await sixInView(ana);
    assert.ok(await ana.evaluate(() => {
      const c = /** @type {Element} */ (document.querySelector(".card.marked"));
      const t = /** @type {Element} */ (c.querySelector("em")).getBoundingClientRect(), i = /** @type {Element} */ (c.querySelector("img")).getBoundingClientRect();
      return t.top >= i.bottom - 1 || t.left >= i.right - 1;
    }), "the tag is off the picture");
  });
  await ana.setViewportSize({ width: 375, height: 667 });

  await pickWhileDropped(ana, "Ana", "silk"); // and so Silk is in the big screen's roster
  assert.equal(await ana.textContent("#plobby .forwhat"), "Waiting for WWWWWWWWWWWW to pick a game…");
  assert.equal(await ana.isHidden("#admin"), true);
  await bothWays(ana, "wait-guest", () => tall(ana));

  const tapped = Date.now();
  await ana.click('[data-react="wave"]');
  await waitFor(() => reacted.length === 1, "one reacted");
  assert.ok(reacted[0].at - tapped < 200, `reaction took ${reacted[0].at - tapped} ms`);
  assert.deepEqual([reacted[0].id, reacted[0].playerId], ["wave", seat("Ana").id]);
  assert.equal(await ana.$eval(".reacts", (e) => /** @type {HTMLElement} */ (e).style.getPropertyValue("--rest")), "1100ms", "the rest covers the server's second");
  await ana.screenshot({ path: join(out, "wait-guest-resting.png") });
  await ana.waitForTimeout(Math.max(0, tapped + 200 - Date.now()));
  const box = /** @type {{ x: number, y: number }} */ (await ana.locator('[data-react="cheer"]').boundingBox());
  await ana.mouse.click(box.x + 20, box.y + 20);
  await ana.waitForTimeout(150);
  assert.equal((await sent(ana, MSG.REACT)).length, 1, "a tap 200 ms later sends none");
  assert.equal(reacted.length, 1);
  await ana.waitForSelector('[data-react="cheer"]:not([disabled])', { timeout: 2000 });

  await ana.reload();
  await ana.fill("#name", "Ana"); await ana.click("#go");
  await view(ana, "wait");
  assert.equal(await ana.getAttribute("#plobby .pic", "src"), "/crew/silk.webp", "a reload keeps Silk");
  assert.equal(await ana.evaluate(() => !!(/** @type {any} */ (globalThis).__chose)), false, "the choice never showed after the reload");

  await ana.click("#plobby .change"); await view(ana, "choose");
  assert.equal(await ana.getAttribute('.card[data-char="silk"]', "aria-label"), "Silk, you, also picked by 2");
  assert.deepEqual(await ana.$$eval(".card.marked em", (els) => els.map((e) => e.textContent)), ["you"]);
  await ana.click('.card[data-char="silk"]'); await view(ana, "wait"); // the same one again
  await ana.click("#plobby .change"); await view(ana, "choose");
  await pickWhileDropped(ana, "Ana", "riot");
  assert.equal(await ana.evaluate(() => localStorage.getItem("hearth_char")), "riot");

  await view(misho, "choose");
  await misho.click('.card[data-char="christy"]'); await view(misho, "wait");
  await misho.waitForSelector("#admin .game");
  await bothWays(misho, "wait-host", async () => {
    await tall(misho);
    const tops = await misho.$$eval(".react", (els) => new Set(els.map((e) => e.getBoundingClientRect().top)).size);
    assert.equal(tops, 1, "the host's four sit in one row");
    assert.ok(await misho.evaluate(() => /** @type {Element} */ (document.querySelector(".reacts")).getBoundingClientRect().bottom
      <= /** @type {Element} */ (document.querySelector("#admin")).getBoundingClientRect().top), "above the game list");
    const lefts = await misho.evaluate(() => [".reacts", "#admin"].map((q) => /** @type {Element} */ (document.querySelector(q)).getBoundingClientRect().left));
    assert.equal(lefts[0], lefts[1], "the four and the game list share a left edge");
    await misho.locator("#admin .addbot").scrollIntoViewIfNeeded();
    await misho.screenshot({ path: join(out, `wait-host-scrolled-${await misho.evaluate(() => innerWidth)}.png`) });
    await misho.evaluate(() => { /** @type {HTMLElement} */ (document.getElementById("idle")).scrollTop = 0; });
  });

  // blocked storage costs only the memory, not the page
  const shy = await phone(375, 667, "Shy", "", true);
  await view(shy, "choose");
  await shy.click('.card[data-char="ringo"]'); await view(shy, "wait");
  await shy.context().close();
  for (const s of others) /** @type {any} */ (s).close();
  for (const p of roster.filter((p) => !["Ana", "WWWWWWWWWWWW"].includes(p.name))) host.emit(MSG.KICK, { playerId: p.id });
  await waitFor(() => roster.length === 2, "two phones left");
  // someone still choosing when a game starts has a character when it ends: the choice must not flash back
  const late = await phone(375, 667, "Late");
  await view(late, "choose");

  // a game takes the views away at once, and they come back after it
  await ana.click("#plobby .change"); await view(ana, "choose");
  host.emit(MSG.START, { id: gameId });
  await ana.waitForFunction(() => getComputedStyle(/** @type {HTMLElement} */ (document.getElementById("idle"))).display === "none");
  assert.equal(await ana.isVisible("#plobby"), false);
  await late.waitForFunction(() => getComputedStyle(/** @type {HTMLElement} */ (document.getElementById("idle"))).display === "none");
  await late.evaluate(() => { /** @type {any} */ (globalThis).__chose = false; });
  host.emit(MSG.END);
  await view(ana, "wait"); await view(misho, "wait"); await view(late, "wait");
  assert.equal(await late.evaluate(() => !!(/** @type {any} */ (globalThis).__chose)), false, "no flash of the choice after a game");

  await misho.context().close(); await ana.context().close(); await late.context().close();
  for (const p of [...roster]) host.emit(MSG.KICK, { playerId: p.id });
  await waitFor(() => roster.length === 0, "the lobby walk's players gone");
}

const bot = io(base); // most games need 2 players to start
try {
  await lobbyWalk();
  await new Promise((r) => { bot.on("joined", r); bot.emit("join", { code: room.code, name: "Bot", token: "e2ebot" }); });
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
    assert.ok(await por.evaluate(() => /\bt(m)?90\b/.test(document.body.className)), "portrait draws the pad turned (docs/20 §1)");
  } else {
    assert.equal(await land.evaluate(() => getComputedStyle(document.getElementById("pad")).display), "block", "default pad shown");
    assert.equal(await land.$$eval(".gbtn", (els) => els.length), 0, "no gamepad buttons in the default layout");
  }
  console.log(`✓ controller-e2e [${gameId}] ${aim ? "aim-stick gamepad" : gamepad ? "gamepad" : "default"} layout OK — screenshots in ${out}`);
} finally {
  await browser.close(); host.close(); bot.close(); srv.kill();
}
