// @ts-check
// website-e2e — headless check of the website (docs/38). Builds relay/public, serves it with wrangler dev on port
// 5269 and drives headless Chrome: the start screen, a room hosted by the tab, a phone joining, Remove and Block, every game on the
// big screen (also behind another tab), a watcher, a reload mid-game, clicks during a slow load, a second tab, a refused room service, the update note,
// and no request to any other host. Of the alley (docs/40): START works while it loads, the plain lobby stands in when it is missing, it is back within
// a second of a game's end, ten games do not grow the page, and what a first visit weighs. Screenshots land in $OUT (default: a temp dir). Not part of `npm test`; needs
// a browser:
//
//   npm i --no-save playwright-core
//   node scripts/website-e2e.js                     # installed Google Chrome; CHROME=/path, PLAYWRIGHT=/path/to/playwright-core/index.mjs to override
/* global document, getComputedStyle, requestAnimationFrame, window, innerWidth */ // used inside page.evaluate callbacks (run in the browser)
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { MSG } from "../shared/protocol.js";

const PORT = "5269", SITE = `http://localhost:${PORT}`;
const LONG_HOST = "hearth-preview.hearth-couch.workers.dev";
const out = process.env.OUT || mkdtempSync(join(tmpdir(), "hearth-website-e2e-"));
mkdirSync(out, { recursive: true });
// a name tsc does not follow: playwright-core is not a dependency, so the project check must pass without it
const PLAYWRIGHT = process.env.PLAYWRIGHT || "playwright-core";
const { chromium } = await import(PLAYWRIGHT).catch(() => {
  console.error("website-e2e needs playwright-core: npm i --no-save playwright-core");
  process.exit(2);
});

const profile = mkdtempSync(join(tmpdir(), "hearth-website-e2e-chrome-"));
/** @type {import("node:child_process").ChildProcess[]} */
const procs = [];
const stop = () => {
  for (const p of procs) { if (p.pid) { try { process.kill(-p.pid, "SIGKILL"); } catch { /* gone */ } } }
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Chrome still writing: it is in the temp dir */ }
};
process.on("exit", stop);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(1));
/** @param {import("node:child_process").ChildProcess} p @param {RegExp} re @returns {Promise<RegExpMatchArray>} */
const ready = (p, re) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(`timeout waiting for ${re}`)), 60000);
  let buf = "";
  const on = (/** @type {unknown} */ d) => { buf += String(d); const m = buf.match(re); if (m) { clearTimeout(t); res(m); } };
  p.stdout?.on("data", on); p.stderr?.on("data", on);
  p.on("exit", (c) => rej(new Error(`exited ${c} before ${re}: ${buf.slice(-400)}`)));
});

const started = Date.now();
const relayDir = new URL("../relay/", import.meta.url).pathname;
const b = spawnSync(process.execPath, ["scripts/build-public.js"], { cwd: relayDir, stdio: "inherit" });
assert.equal(b.status, 0, "relay build-public failed");
// every game can be started here, the ones that are "coming soon" too: this checks the site, not the shelf
const listed = join(relayDir, "public/games.json");
writeFileSync(listed, JSON.stringify(JSON.parse(readFileSync(listed, "utf8")).map((/** @type {any} */ g) => ({ ...g, manifest: { ...g.manifest, comingSoon: false } }))));
// state of its own: rooms of an earlier run would still be open, and a home may have only five
const relay = spawn("npx", ["wrangler", "dev", "--port", PORT, "--ip", "127.0.0.1", "--persist-to", join(profile, "relay")], { cwd: relayDir, detached: true });
procs.push(relay);
await ready(relay, /Ready on/i);

// Chrome is started by hand and joined over CDP with noDefaults: Playwright's own launch keeps every tab "visible",
// and a tab behind another one must really be hidden here
const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome");
// --mute-audio: the games have sound
const chrome = spawn(CHROME, ["--headless=new", "--mute-audio", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run",
  ...(process.platform === "darwin" ? ["--use-angle=metal"] : []), "about:blank"], { stdio: ["ignore", "ignore", "pipe"], detached: true });
procs.push(chrome);
const browser = await chromium.connectOverCDP((await ready(chrome, /DevTools listening on (ws:\S+)/))[1], { noDefaults: true });

/** @typedef {any} Page Playwright's, untyped here (see PLAYWRIGHT) */
/** @typedef {any} Context */
/** @type {string[]} every URL any page or worker asked for */ const urls = [];
/** @type {string[]} */ const errors = [];
/** @type {string[]} */ const consoleErrors = [];
/** @type {Map<Page, string>} */ const names = new Map();
let hostSockets = 0;
/** one per room opened or reopened: the main room and its reload, three changes of tab, the retry after the 429, the slow loads */
const HOST_SOCKETS = 7;

/** Records every request of a context, and its pages' sockets (a worker's too) and errors.
 * @param {Context} ctx @param {string} tag */
async function record(ctx, tag) {
  ctx.on("request", (/** @type {any} */ r) => urls.push(r.url()));
  let n = 0;
  const onPage = (/** @type {Page} */ p) => {
    const name = `${tag}${++n}`;
    names.set(p, name);
    p.on("websocket", (/** @type {any} */ ws) => { urls.push(ws.url()); if (ws.url().includes("role=host")) hostSockets++; });
    p.on("pageerror", (/** @type {Error} */ e) => errors.push(`${name}: ${e.message}`));
    p.on("console", (/** @type {any} */ m) => { if (m.type() === "error") consoleErrors.push(`${name}: ${m.text()}`); });
    p.on("dialog", (/** @type {any} */ d) => { void d.accept(); }); // "leave the page?" on a reload with people in the room
  };
  ctx.pages().forEach(onPage);
  ctx.on("page", onPage);
  // counted from the page: the states its worker sends it, and when a phone's channel to it opened
  await ctx.addInitScript((/** @type {{ STATE: string, RTC_UP: string }} */ { STATE, RTC_UP }) => {
    const w = /** @type {any} */ (window);
    w.__states = 0;
    const Real = window.Worker;
    w.Worker = class extends Real {
      constructor(/** @type {any[]} */ ...a) {
        super(.../** @type {[string, WorkerOptions]} */ (a));
        this.addEventListener("message", (e) => { if (e.data?.ev === STATE) w.__states++; });
      }
      /** @param {any} m @param {any} [o] */
      postMessage(m, o) { if (m?.ev === RTC_UP) w.__rtcUp = Date.now(); super.postMessage(m, o); }
    };
  }, { STATE: MSG.STATE, RTC_UP: MSG.RTC_UP });
}

// waits poll on a timer: Playwright's default is rAF, which a tab behind another one does not get
const polling = 100;
/** @param {Page} p @returns {Promise<string>} the room code, once the lobby shows it */
const lobby = (p) => p.waitForFunction(() => {
  const code = document.getElementById("code")?.textContent || "";
  return !!document.getElementById("start")?.classList.contains("done") && /^[A-Z0-9]{6}$/.test(code) && code;
}, null, { polling, timeout: 30000 }).then((/** @type {any} */ h) => /** @type {Promise<string>} */ (h.jsonValue()));
/** @param {Page} p @param {string} text the start panel says */
const says = (p, text) => p.waitForFunction((/** @type {string} */ t) => !document.getElementById("start")?.classList.contains("done") && !!document.getElementById("startMsg")?.textContent?.includes(t), text, { polling, timeout: 15000 });
/** @param {Page} p @param {string} name connected in the big screen's roster @param {number} [timeout] */
const inRoster = (p, name, timeout = 15000) => p.waitForFunction((/** @type {string} */ n) => [...document.querySelectorAll("#roster [data-player]:not([data-off])")].some((e) => (e.querySelector(".pn") ?? e).textContent === n), name, { polling, timeout });
/** @param {Page} p @param {number} [timeout] */
const direct = (p, timeout = 15000) => p.waitForFunction(() => document.getElementById("linkdot")?.title === "Online (direct)", null, { polling, timeout });
/** @param {Page} p */
const inGame = (p) => p.waitForFunction(() => getComputedStyle(/** @type {HTMLElement} */ (document.getElementById("game"))).display !== "none", null, { polling, timeout: 30000 });
/** @param {Page} p @param {string} id */
const display = (p, id) => p.evaluate((/** @type {string} */ i) => getComputedStyle(/** @type {HTMLElement} */ (document.getElementById(i))).display, id);
/** A game's card in the plain lobby, or its poster in the alley. @param {Page} p @param {string} name */
const cabinet = (p, name) => p.locator(`#shelf .cab:has-text("${name}"):visible, button.poster[aria-label^="${name}"]:visible`).first().click();
/** What the lobby draws: "dark", "plain" or "alley". @param {Page} p @param {string} kind @param {number} [timeout] */
const drawn = (p, kind, timeout = 20000) => p.waitForFunction((/** @type {string} */ k) => document.body.dataset.lobby === k, kind, { polling: 20, timeout });
/** @param {Page} p @param {string} name */
const shot = (p, name) => p.screenshot({ path: join(out, name + ".png") });

/** The game's picture is up: its WebGL canvas (sampled in a rAF callback: the buffer is blank outside one) holds many
 * colours, and no 2D canvas above it still paints an opaque "loading…" fill. @param {Page} page @param {string} label */
const assertRendered = (page, label) => page.waitForFunction(() => new Promise((res) => requestAnimationFrame(() => {
  let picture = false;
  for (const c of /** @type {HTMLCanvasElement[]} */ ([...document.querySelectorAll("#gameRoot canvas")])) {
    if (!c.width || !c.height || getComputedStyle(c).display === "none") continue;
    const flat = c.getContext("2d");
    if (flat) { if (flat.getImageData(4, 4, 1, 1).data[3] === 255) return res(false); continue; }
    const t = document.createElement("canvas"); t.width = 32; t.height = 18;
    const g = /** @type {CanvasRenderingContext2D} */ (t.getContext("2d"));
    g.drawImage(c, 0, 0, 32, 18);
    const d = g.getImageData(0, 0, 32, 18).data, seen = new Set();
    for (let i = 0; i < d.length; i += 4) seen.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4) | (d[i + 3] ? 4096 : 0));
    picture ||= seen.size >= 8;
  }
  res(picture);
})), null, { timeout: 30000 }).catch((/** @type {unknown} */ cause) => { throw new Error(`${label}: the scene never rendered`, { cause }); });

/** State frames a second the page gets from its worker over `ms`. @param {Page} p @param {number} ms */
const stateRate = (p, ms) => p.evaluate(async (/** @type {number} */ ms) => {
  const w = /** @type {any} */ (window), n = w.__states, t = performance.now();
  await new Promise((res) => setTimeout(res, ms));
  return (w.__states - n) / ((performance.now() - t) / 1000);
}, ms);

/** @param {string} tag @param {string} [userAgent] a phone's browser */
async function newContext(tag, userAgent) {
  const ctx = await browser.newContext(userAgent ? { userAgent, viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } });
  await record(ctx, tag);
  return ctx;
}
const PHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

/** A phone that joins room `code` by its address. @param {string} code @param {string} name */
async function joinPhone(code, name) {
  const phone = await (await newContext(`phone-${name}-`, PHONE_UA)).newPage();
  await phone.goto(`${SITE}/${code}`);
  await phone.fill("#name", name);
  await phone.click("#go");
  return phone;
}

/** The long preview address, written into the "Can't scan?" card: it must fit it, and the card the stage.
 * @param {Page} host */
async function checkLongHostName(host) {
  await host.click("#cardBtn");
  await host.waitForSelector("#joinCard.open");
  assert.equal(await host.textContent("#cardAddress"), `localhost:${PORT}`, "the address to type, without a path");
  const problems = await host.evaluate((/** @type {string} */ name) => {
    const el = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
    const address = el("cardAddress"), was = address.textContent;
    address.textContent = name;
    Object.assign(window, { __restore: () => { address.textContent = was; } });
    const stage = el("stage").getBoundingClientRect(), card = el("joinCard").getBoundingClientRect(), a = address.getBoundingClientRect();
    const bad = [];
    if (card.left < stage.left || card.right > stage.right || card.top < stage.top || card.bottom > stage.bottom) bad.push("the card leaves the stage");
    if (address.scrollWidth > address.clientWidth || a.left < card.left || a.right > card.right) bad.push("the address leaves the card");
    if (a.height > 60) bad.push("the address wraps"); // one broken in two is hard to type
    return bad;
  }, LONG_HOST);
  await shot(host, "lobby-long-host-name");
  await host.evaluate(() => /** @type {any} */ (window).__restore());
  assert.deepEqual(problems, [], "the card with the long host name at " + await host.evaluate(() => innerWidth));
  await host.click("#joinCard [data-close]");
}

/** Counts what this context is sent, headers and bodies as they came; the returned function says what so far.
 * The characters are the alley's models and the phones' pictures. @param {Context} ctx */
function weight(ctx) {
  /** @type {Promise<{ url: string, bytes: number }>[]} */ const got = [];
  const on = (/** @type {any} */ r) => got.push(r.sizes().then((/** @type {any} */ s) => ({ url: r.url(), bytes: s.responseBodySize + s.responseHeadersSize }), () => ({ url: r.url(), bytes: 0 })));
  ctx.on("requestfinished", on);
  return async () => {
    ctx.off("requestfinished", on);
    const list = await Promise.all(got), sum = (/** @type {typeof list} */ l) => l.reduce((n, x) => n + x.bytes, 0);
    return { before: sum(list.filter((x) => !/\/(screen\/alley\/assets|crew)\//.test(new URL(x.url).pathname))), all: sum(list) };
  };
}

/** Ten games and back: the alley stands within a second, and the page's memory stays near what it was after the first games.
 * The racer's screen is a stand-in that draws nothing: what is measured is the shell's and the alley's, not a game's (the games keep some of each
 * match, with the plain lobby too). The page must not have loaded the real one. @param {Page} host */
async function returns(host) {
  await host.context().route("**/games/racer/screen/index.js", (/** @type {any} */ r) => r.fulfill({ contentType: "text/javascript", body: "export const mount = () => ({ render() {} });" }));
  await host.click("#addBot");
  const cdp = await host.context().newCDPSession(host);
  /** @type {number[]} */ const memory = [], times = [];
  for (let i = 0; i < 10; i++) {
    await cabinet(host, "Sofa Speedway");
    await inGame(host);
    await host.waitForTimeout(300);
    const t0 = Date.now();
    await host.click("#endBtn"); // GAME_OVER follows at once
    await host.waitForFunction(() => document.getElementById("game")?.style.display === "none" && document.body.dataset.lobby === "alley", null, { polling: 20, timeout: 5000 });
    times.push(Date.now() - t0);
    assert.equal(await host.locator("#alley canvas").count(), 1, "one scene, not more");
    await cdp.send("HeapProfiler.collectGarbage");
    const m = await cdp.send("Runtime.getHeapUsage");
    memory.push(m.usedSize + (m.embedderHeapUsedSize ?? 0) + (m.backingStorageSize ?? 0));
  }
  await cdp.detach();
  const mb = (/** @type {number} */ n) => (n / 1e6).toFixed(0);
  console.log(`8 ten returns: the alley after ${Math.min(...times)} to ${Math.max(...times)} ms; memory ${memory.map(mb).join(" ")} MB`);
  assert.ok(Math.max(...times) <= 1000, `the alley took ${Math.max(...times)} ms to come back`);
  // a reading swings by a few MB with what the collector left: the highest of the last three against the highest of the first five
  const early = Math.max(...memory.slice(0, 5)), late = Math.max(...memory.slice(7));
  assert.ok(late <= early * 1.2, `memory grew from ${mb(early)} to ${mb(late)} MB over ten returns`);
}

/** Steps 1 to 7 of the plan, on one room. */
async function mainRoom() {
  const ctx = browser.contexts()[0]; // Playwright keeps every tab of a newContext() "visible"; step 4 needs a hidden one
  await record(ctx, "host");
  const host = await ctx.newPage();
  await host.setViewportSize({ width: 1280, height: 720 });
  let posts = 0;
  ctx.on("request", (/** @type {any} */ r) => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/rooms") posts++; });

  const weigh = weight(ctx);
  // 1: the start screen, and no room until the click
  await host.goto(SITE + "/");
  await host.waitForSelector("#startBtn:not([hidden])");
  await host.waitForLoadState("networkidle");
  await host.waitForTimeout(500);
  assert.equal(await host.textContent("#startBtn"), "Start a room");
  assert.equal(posts, 0, "a room was registered before the click");
  await shot(host, "start");
  await host.click("#startBtn");
  const code = await lobby(host);
  assert.equal(posts, 1, "one room for one click");
  console.log("1 start screen, then room", code);
  await drawn(host, "alley");
  await host.waitForLoadState("networkidle");
  await host.waitForTimeout(1500); // what the alley fetches when it has nothing else to do
  const { before, all } = await weigh();
  console.log(`1 a first visit: ${(before / 1e6).toFixed(2)} MB over the wire before characters, ${(all / 1e6).toFixed(2)} MB in all`);
  assert.ok(before <= 1.5e6, `${before} B before characters, over 1.5 MB`);
  assert.ok(all <= 6e6, `${all} B in all, over 6 MB`);

  // 2: a phone joins and goes direct
  const phone = await joinPhone(code, "Ana");
  await inRoster(host, "Ana");
  await direct(phone);
  await host.waitForTimeout(800); // the joining player slides in
  await shot(host, "lobby");
  await shot(phone, "phone-lobby");
  await checkLongHostName(host);
  console.log("2 phone joined, direct");
  await removeAndBlock(host, code);

  // 3, 4, 6 and the update note: every game, one after another
  await host.click("#addBot"); // Couch Cup needs two
  const other = await ctx.newPage();
  const watcher = await (await newContext("watcher")).newPage();
  for (const [id, name] of [["racer", "Sofa Speedway"], ["football", "Couch Cup"], ["fight", "Bonk Brawl"]]) {
    await host.bringToFront();
    await cabinet(host, name);
    await inGame(host);
    await assertRendered(host, id);
    if (id !== "racer") assert.equal(await display(host, "verBanner"), "none", "the update note is hidden during a game");
    const rate = await stateRate(host, 3000);
    assert.ok(rate >= 25, `${id}: ${rate.toFixed(1)} states a second`);
    await shot(host, `game-${id}`);
    await shot(phone, `phone-${id}`);
    console.log(`3 ${id}: ${rate.toFixed(1)} states a second`);
    if (id === "racer") {
      await other.bringToFront();
      const hiddenRate = await stateRate(host, 5000);
      assert.equal(await host.evaluate(() => document.hidden), true, "the host tab is behind another");
      assert.ok(hiddenRate >= 25, `hidden: ${hiddenRate.toFixed(1)} states a second`);
      console.log(`4 hidden tab: ${hiddenRate.toFixed(1)} states a second`);
      await host.bringToFront();
      // the site was deployed again: answered here, not by editing the file (wrangler dev would drop the sockets)
      await ctx.route("**/build.json", (/** @type {any} */ r) => r.fulfill({ contentType: "application/json", body: '{"build":"x","site":"deployed-again"}' }));
    }
    if (id === "fight") {
      await watcher.goto(`${SITE}/watch?c=${code}`);
      await watcher.waitForFunction(() => (document.getElementById("status")?.textContent || "").startsWith("connected"), null, { polling, timeout: 15000 });
      await assertRendered(watcher, "watcher");
      await watcher.waitForTimeout(1500); // the compositor lags a freshly drawn WebGL canvas
      await shot(watcher, "watcher");
      await watcher.close();
      console.log("6 watcher renders the game");
    }
    await host.click("#endBtn");
    await host.waitForFunction(() => document.getElementById("game")?.style.display === "none"
      && !!document.getElementById("verBanner")?.textContent?.includes("Back Alley Arcade was updated"), null, { polling, timeout: 10000 });
    assert.equal(await display(host, "verBanner"), "block", "the update note shows in the lobby");
    if (id === "racer") await shot(host, "lobby-updated");
  }
  await ctx.unroute("**/build.json");
  await other.close();
  await host.bringToFront();

  // 5: reload in a running match. Direct again is what both ends say: the new page has an open channel, and the phone's dot is green
  await cabinet(host, "Sofa Speedway");
  await inGame(host);
  await pad(phone, true);
  await direct(phone);
  const t0 = Date.now();
  await host.reload();
  assert.equal(await lobby(host), code, "the same room code after a reload");
  await inRoster(host, "Ana", 40000);
  const roster = Date.now() - t0;
  assert.ok(roster <= 5000, `the phone was back in the roster after ${roster} ms, over 5000`);
  const up = await host.waitForFunction(() => /** @type {any} */ (window).__rtcUp, null, { polling, timeout: 40000 });
  const took = /** @type {number} */ (await up.jsonValue()) - t0;
  assert.ok(took <= 10000, `the phone was direct again after ${took} ms, over 10000`);
  await direct(phone, Math.max(1, t0 + 10000 - Date.now()));
  // the new host never says the old match is over: the lobby it sends has to take the pad away
  await pad(phone, false);
  await cabinet(host, "Sofa Speedway");
  await inGame(host);
  await pad(phone, true);
  console.log(`5 reload mid-game: in the roster after ${roster} ms, direct after ${took} ms; the phone's pad went and came back`);
}

/** The × at a name (docs/40), on a second phone: REMOVE and one press brings it back, BLOCK keeps it out. @param {Page} host @param {string} code */
async function removeAndBlock(host, code) {
  const t0 = Date.now(), rex = await joinPhone(code, "Rex");
  const tag = host.locator("#roster [data-player]").filter({ has: host.getByText("Rex", { exact: true }) });
  const choose = async (/** @type {string} */ button) => {
    await tag.locator(".pn").hover();
    await tag.locator(".kick").click();
    await tag.locator(button).click();
    await tag.waitFor({ state: "detached" });
  };
  const told = (/** @type {string} */ text) => rex.waitForFunction((/** @type {string} */ t) => !document.getElementById("removed")?.hidden && document.getElementById("removedtext")?.textContent === t, text, { polling, timeout: 15000 });
  await inRoster(host, "Rex");
  await choose(".rm");
  await told("You were taken out of the room.");
  await rex.click("#again");
  await inRoster(host, "Rex");
  await choose(".bl");
  await told("You can't come back to this room.");
  await rex.reload();
  await rex.fill("#name", "Rex");
  await rex.click("#go");
  await told("You can't come back to this room.");
  assert.equal(await tag.count(), 0, "a blocked phone came back");
  await rex.context().close();
  console.log(`2 removed and back by one press, then blocked and out: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

/** The phone shows a game's pad, or the lobby view it gets between games. @param {Page} phone @param {boolean} on */
const pad = (phone, on) => phone.waitForFunction((/** @type {boolean} */ on) => {
  const shown = (/** @type {string} */ id) => getComputedStyle(/** @type {HTMLElement} */ (document.getElementById(id))).display !== "none";
  return shown("gp") === on && shown("idle") === !on;
}, on, { polling, timeout: 15000 });

/** Clicks faster than a game loads: the screen ends where the server is, on the second game or in the lobby. */
async function slowLoads() {
  const ctx = await newContext("slow");
  await ctx.route("**/screen/alley/**", (/** @type {any} */ r) => r.fulfill({ status: 404 })); // this room has no 3D
  const page = await ctx.newPage();
  await page.goto(SITE + "/");
  await page.click("#startBtn");
  await lobby(page);
  await drawn(page, "plain");
  await page.waitForSelector("#alleyBtn", { state: "visible" });
  await shot(page, "lobby-plain");
  await page.click("#addBot");
  await page.click("#addBot");
  let release = () => {};
  /** Holds back a game's screen until release(). @param {string} id */
  const hold = (id) => {
    const held = new Promise((res) => { release = () => res(undefined); });
    return ctx.route(`**/games/${id}/screen/index.js`, async (/** @type {any} */ r) => { await held; await r.continue().catch(() => {}); });
  };
  const loaded = (/** @type {string} */ id) => page.waitForEvent("requestfinished", { predicate: (/** @type {any} */ r) => r.url().endsWith(`/games/${id}/screen/index.js`) });
  /** the shelf is under the game view while the first game loads, so it can still be clicked @param {string} name */
  const pick = (name) => cabinet(page, name);
  const view = () => page.evaluate(() => ({ game: getComputedStyle(/** @type {HTMLElement} */ (document.getElementById("game"))).display,
    canvases: document.querySelectorAll("#gameRoot canvas").length, marked: !!document.querySelector("#gameRoot canvas[data-mine]"),
    note: document.getElementById("note")?.textContent }));

  // a second cabinet while the first game's files are on their way
  await hold("racer");
  await pick("Sofa Speedway");
  await pick("Couch Cup");
  await inGame(page);
  await assertRendered(page, "second cabinet");
  // mounting a game empties #gameRoot, so this mark is gone if the first one takes over after all
  await page.evaluate(() => { /** @type {HTMLElement} */ (document.querySelector("#gameRoot canvas")).dataset.mine = "1"; });
  let done = loaded("racer");
  release();
  await done;
  await page.waitForTimeout(1000); // the late module has run by now, and must have changed nothing
  const after = await view();
  assert.deepEqual([after.game, after.marked, after.note], ["block", true, ""], "the late first game replaced the second");
  await page.click("#endBtn");

  // the match ends while its game is still loading ("◄ Lobby" is not on view yet, so it is clicked from the page)
  await ctx.unroute("**/games/racer/screen/index.js");
  await hold("fight");
  await pick("Bonk Brawl");
  await page.evaluate(() => /** @type {HTMLElement} */ (document.getElementById("endBtn")).click());
  await page.waitForTimeout(500);
  done = loaded("fight");
  release();
  await done;
  await page.waitForTimeout(1000);
  const ended = await view();
  assert.deepEqual([ended.game, ended.canvases, ended.note], ["none", 0, ""], "a game opened over the lobby after the match ended");
  console.log("e) without the alley's files the plain lobby works");
  console.log("c) clicks during a slow load: the second game shows; an ended match stays in the lobby");
}

/** The phone is in this tab's roster, on a channel to this tab: its dot alone could still show the old host's.
 * The caller clears __rtcUp if this page had a channel before. @param {Page} host @param {Page} phone @param {string} name */
async function linked(host, phone, name) {
  await inRoster(host, name);
  await host.waitForFunction(() => /** @type {any} */ (window).__rtcUp, null, { polling, timeout: 15000 });
  await direct(phone);
}

/** A match from this tab runs at full rate. @param {Page} host @param {string} label */
async function plays(host, label) {
  await cabinet(host, "Sofa Speedway");
  await inGame(host);
  const rate = await stateRate(host, 2000);
  assert.ok(rate >= 25, `${label}: ${rate.toFixed(1)} states a second`);
}

/** Duplicate tab: the newer tab hosts, the older says so and can take the room back; the phone stays through both. */
async function secondTab() {
  const ctx = await newContext("twice");
  const first = await ctx.newPage();
  await first.goto(SITE + "/");
  await first.click("#startBtn");
  const code = await lobby(first);
  const phone = await joinPhone(code, "Bo");
  await linked(first, phone, "Bo");
  await plays(first, "first tab");

  const second = await ctx.newPage();
  const key = /** @type {string} */ (await first.evaluate(() => window.sessionStorage.getItem("hearth_room")));
  await second.addInitScript((/** @type {string} */ k) => { if (!window.sessionStorage.getItem("hearth_room")) window.sessionStorage.setItem("hearth_room", k); }, key);
  await second.goto(SITE + "/");
  assert.equal(await lobby(second), code, "the second tab reopens the same room");
  await says(first, "This room is open in another tab");
  assert.equal(await display(first, "game"), "none", "the takeover ended the first tab's match");
  await shot(first, "taken");
  await linked(second, phone, "Bo");
  await plays(second, "second tab");

  assert.equal(await first.textContent("#startBtn"), "Use this tab");
  await first.evaluate(() => { /** @type {any} */ (window).__rtcUp = 0; });
  await first.click("#startBtn");
  assert.equal(await lobby(first), code, "Use this tab takes the room back");
  await says(second, "This room is open in another tab");
  await linked(first, phone, "Bo");
  await plays(first, "first tab again");
  await pad(phone, true);
  console.log("a) second tab takes over mid-game and gives back, the phone plays on");
}

/** The room service says 429: the start screen shows why, and the button works again. */
async function refused() {
  const ctx = await newContext("refused");
  await ctx.route("**/api/rooms", (/** @type {any} */ r) => r.fulfill({ status: 429, contentType: "application/json", body: "{}" }), { times: 1 });
  await ctx.route("**/screen/alley/**", async (/** @type {any} */ r) => { await new Promise((res) => setTimeout(res, 5000)); await r.continue().catch(() => {}); }); // the alley asks for many files; some are still held when the route goes
  const page = await ctx.newPage();
  await page.goto(SITE + "/");
  await page.click("#startBtn", { timeout: 3000 }); // START does not wait for the alley
  await says(page, "too many rooms from this network - try again later");
  assert.equal(await page.textContent("#startBtn"), "Try again");
  await page.click("#startBtn");
  await lobby(page);
  assert.equal(await page.evaluate(() => document.body.dataset.lobby), "dark", "the alley is still on its way");
  await drawn(page, "plain", 3000); // the code and the QR are not kept waiting for it
  await shot(page, "lobby-while-loading");
  const t = Date.now();
  await drawn(page, "alley", 60000); // every file is held 5 s, one level of imports after another, and three.js goes first
  console.log(`b) the held alley came after ${((Date.now() - t) / 1000).toFixed(0)} s more`);
  console.log("b) 429 shown, Try again works; START and the room did not wait for a slow alley");
  await ctx.unroute("**/screen/alley/**");
  await returns(page);
}

/** A phone that opens the site gets the join page. */
async function phoneAtRoot() {
  const page = await (await newContext("phone-root", PHONE_UA)).newPage();
  await page.goto(SITE + "/");
  await page.waitForSelector("#gate #code", { state: "visible" });
  assert.equal(await page.inputValue("#code"), "", "an empty code box");
  assert.equal(await page.$("#startBtn"), null, "no big screen on a phone");
  await shot(page, "phone-root");
  console.log("d) a phone at / gets the join page");
}

/** What each of these pages shows now. @param {[Page, string][]} pages */
async function shootFailed(pages) {
  for (const [page, name] of pages) {
    if (page.isClosed()) continue;
    await page.screenshot({ path: join(out, `fail-${name}.png`), timeout: 5000 })
      .catch((/** @type {Error} */ e) => console.log(`no screenshot of ${name}: ${e.message.split("\n")[0]}`));
  }
}

/** A failure says whose it is, and is photographed at once: the other rooms run on and pages close.
 * @param {string} room @param {string[]} tags the names of its pages begin with these @param {() => Promise<void>} run */
const inRoom = (room, tags, run) => run().catch(async (cause) => {
  await shootFailed([...names].filter(([, name]) => tags.some((t) => name.startsWith(t))));
  throw new Error(`${room}: ${cause.message}`, { cause });
});

/** What went wrong besides the rooms' own failures. */
function report() {
  console.log("uncaught errors:\n  " + (errors.join("\n  ") || "none"));
  if (consoleErrors.length) console.log("console errors:\n  " + consoleErrors.join("\n  "));
  console.log(`screenshots in ${out}`);
}

try {
  // side by side, but the second tab's room after them: it runs games of its own, and the rates are measured
  const done = await Promise.allSettled([inRoom("main room", ["host", "watcher", "phone-Ana-", "phone-Rex-"], mainRoom),
    inRoom("429 room", ["refused"], refused), inRoom("phone at /", ["phone-root"], phoneAtRoot)]);
  done.push(...await Promise.allSettled([inRoom("two-tab room", ["twice", "phone-Bo-"], secondTab)]));
  done.push(...await Promise.allSettled([inRoom("slow-load room", ["slow"], slowLoads)]));
  const failed = done.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
  if (failed.length) throw new AggregateError(failed, "rooms failed");

  // 7: nothing but the site itself, and no page errors
  assert.equal(hostSockets, HOST_SOCKETS, "host sockets opened");
  const own = new Set([SITE, `ws://localhost:${PORT}`]);
  const elsewhere = urls.filter((u) => !/^(data|blob|about|chrome-extension):/.test(u) && !own.has(new URL(u).origin)); // chrome-extension: Chrome's own speech engine
  assert.deepEqual(elsewhere, [], "requests to other hosts");
  assert.deepEqual(errors, [], "page errors");
  if (consoleErrors.length) console.log("console errors (info):\n  " + consoleErrors.join("\n  "));
  console.log(`7 ${urls.length} requests, all to ${SITE}; no page errors`);
  console.log(`website-e2e: ok  (${Math.round((Date.now() - started) / 1000)} s, screenshots in ${out})`);
} catch (e) {
  console.error("website-e2e: FAIL");
  // one by one, so that each cause keeps its stack: nested, Node cuts it off
  for (const f of e instanceof AggregateError ? e.errors : [e]) console.error(f.message?.split("\n")[0] ?? "", f.cause ?? f);
  if (!(e instanceof AggregateError)) await shootFailed([...names]); // a check after the rooms
  report();
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  stop();
}
process.exit(process.exitCode || 0);
