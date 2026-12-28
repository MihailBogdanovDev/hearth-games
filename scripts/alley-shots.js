// @ts-check
// alley-shots — pictures of the back alley (docs/40 §10) from the real app, in every shape of screen, and a check that a phone could read its QR.
// Starts the app on port 5263, lets fake phones join and pick a character, mounts the alley over the app's page and feeds it the app's own lobby view. Also saves
// strips: eight moments of a walk, a wave, each reaction and the run to the door in one picture. Fails when the QR in a
// picture does not say the room's address, when Chrome has no BarcodeDetector, on any page error, or when dispose() leaves something on the GPU.
//
//   npm i --no-save playwright-core
//   node scripts/alley-shots.js [out]        # PLAYWRIGHT=/path/to/playwright-core/index.mjs, CHROME=/path, ONLY=part-of-a-name to override
/* global window, document, requestAnimationFrame, createImageBitmap */ // used inside page.evaluate callbacks (run in the browser)
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { io as phone } from "socket.io-client";
import QRCode from "qrcode";
import { MSG } from "../shared/protocol.js";
import { CREW_IDS } from "../shared/crew.js";

const PORT = "5263", SITE = `http://localhost:${PORT}`;
const out = process.argv[2] || mkdtempSync(join(tmpdir(), "alley-shots-"));
mkdirSync(out, { recursive: true });
const PLAYWRIGHT = process.env.PLAYWRIGHT || "playwright-core"; // a name tsc does not follow: it is not a dependency
const { chromium } = await import(PLAYWRIGHT).catch(() => { console.error("alley-shots needs playwright-core: npm i --no-save playwright-core"); process.exit(2); });

const app = spawn(process.execPath, ["platform/server/index.js"], { cwd: new URL("../", import.meta.url).pathname, env: { ...process.env, PORT }, stdio: ["ignore", "pipe", "pipe"] });
process.on("exit", () => app.kill("SIGKILL"));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(1));
await new Promise((ok, no) => {
  const t = setTimeout(() => no(new Error("the app did not start")), 20000);
  app.on("exit", (c) => no(new Error(`the app exited (${c})`)));
  app.stdout.on("data", (d) => { if (String(d).includes(PORT)) { clearTimeout(t); ok(undefined); } });
});

const SHAPES = /** @type {Record<string, [number, number]>} */ ({ "1280x720": [1280, 720], "1920x1080": [1920, 1080], "1024x768": [1024, 768], "2560x1080": [2560, 1080] });
/** What differs from the app's own view. @typedef {{ name: string, shape: string, phones: number, lights?: boolean, code?: string, games?: number, viewer?: boolean, wifi?: boolean, wide?: boolean, mixed?: boolean, leap?: number, dull?: boolean }} Shot
 * @type {Shot[]} */
const SHOTS = [
  ...Object.keys(SHAPES).map((shape) => ({ name: `full-${shape}`, shape, phones: 8, code: "WMBY2E" })),
  { name: "empty-1920x1080", shape: "1920x1080", phones: 0 }, { name: "one-1280x720", shape: "1280x720", phones: 1 },
  ...["1920x1080", "1024x768", "2560x1080"].map((shape) => ({ name: `closed-${shape}`, shape, phones: 0, lights: false })),
  { name: "six-games-1920x1080", shape: "1920x1080", phones: 8, games: 6 }, { name: "six-games-1024x768", shape: "1024x768", phones: 8, games: 6, code: "WMWMWM" }, { name: "no-games-1280x720", shape: "1280x720", phones: 1, games: 0 },
  { name: "wifi-1280x720", shape: "1280x720", phones: 8, wifi: true, code: "WMBY2E" }, { name: "wifi-1920x1080", shape: "1920x1080", phones: 0, wifi: true }, { name: "wifi-1024x768", shape: "1024x768", phones: 8, wifi: true },
  ...["1024x768", "1920x1080"].map((shape) => ({ name: `names-${shape}`, shape, phones: 8, wide: true, code: "WMWMWM" })), { name: "mixed-1920x1080", shape: "1920x1080", phones: 8, mixed: true }, { name: "mixed-1024x768", shape: "1024x768", phones: 8, mixed: true, wide: true },
  ...[0.6, 0.86].map((leap) => ({ name: `leap-${leap}-1280x720`, shape: "1280x720", phones: 8, leap, code: "WMWMWM" })), { name: "dull-1280x720", shape: "1280x720", phones: 8, dull: true, wifi: true }, // everybody in the air at once; half as sharp, for a weak computer
  { name: "watching-1920x1080", shape: "1920x1080", phones: 8, viewer: true },
].sort((a, b) => a.phones - b.phones); // the room keeps the seat of a phone that goes
const NAMES = ["Misho", "Ana", "Big Tony", "Lu", "Grandma", "Zed", "Kiki", "Bartholomew"];
const WIFI = "WIFI:T:WPA;S:Granny's Attic 5G;P:not-a-real-password;;";
const wifiQr = await QRCode.toDataURL(WIFI, { margin: 1, width: 320 }); // as platform/server/wifi.js draws it

const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }), args: ["--mute-audio", ...(process.platform === "darwin" ? ["--use-angle=metal"] : [])] });
/** @type {any[]} */ const phones = [];
/** @type {string[]} */ const errors = [];
/** @param {any} page */
function listen(page) {
  page.on("pageerror", (/** @type {Error} */ e) => errors.push(e.message));
  page.on("console", (/** @type {any} */ m) => { if (["error", "warning"].includes(m.type())) errors.push(m.text().slice(0, 900)); });
  page.on("request", (/** @type {any} */ r) => { if (!/^(data|blob):/.test(r.url()) && new URL(r.url()).host !== `localhost:${PORT}`) errors.push(`asked ${r.url()}`); });
}
try {
  const page = await browser.newPage();
  listen(page);
  await page.goto(`${SITE}/?alley-shots&lobby=plain`); // the page's own alley would be a second one
  await page.evaluate(async (/** @type {any} */ MSG) => {
    const w = /** @type {any} */ (window);
    w.room = null; w.players = []; w.admin = null;
    const s = w.io();
    s.on("connect", () => s.emit(MSG.HELLO));
    s.on(MSG.ROOM, (/** @type {any} */ r) => { w.room = r; w.players = r.players; w.admin = r.admin; });
    s.on(MSG.LOBBY, (/** @type {any} */ l) => { w.players = l.players; w.admin = l.admin; });
    w.box = document.createElement("div");
    w.box.style.cssText = "position:fixed;inset:0;z-index:99";
    document.body.append(w.box);
  }, MSG);
  await page.waitForFunction(() => /** @type {any} */ (window).room);
  const { code, url } = await page.evaluate(() => /** @type {any} */ (window).room);

  /** @param {number} n */
  async function crowd(n) {
    while (phones.length < n) {
      const p = phone(SITE, { forceNew: true }), i = phones.push(p);
      await new Promise((ok, no) => { p.on(MSG.JOINED, ok); p.on(MSG.JOIN_ERR, (/** @type {any} */ e) => no(new Error(e.reason))); p.emit(MSG.JOIN, { code, name: NAMES[i - 1] }); });
      p.emit(MSG.CHARACTER, { id: CREW_IDS[(i - 1) % 6] });
    }
  }
  /** Mount it new, as the page will. @param {boolean} viewer */
  const mount = (viewer) => page.evaluate(async (/** @type {boolean} */ viewer) => {
    const w = /** @type {any} */ (window), t0 = performance.now();
    w.pic?.dispose();
    const { mountAlley } = await import(/** @type {any} */ ("/screen/alley/index.js"));
    w.pic = await mountAlley(w.box, { reducedMotion: false, viewer });
    return performance.now() - t0;
  }, viewer);
  /** What a phone reads in a picture. @param {Buffer} png @returns {Promise<string[]>} */
  const read = (png) => page.evaluate(async (/** @type {string} */ b64) => {
    if (!("BarcodeDetector" in window)) throw new Error("this Chrome has no BarcodeDetector");
    const pic = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    return (await new /** @type {any} */ (window).BarcodeDetector({ formats: ["qr_code"] }).detect(pic)).map((/** @type {any} */ q) => q.rawValue);
  }, png.toString("base64"));

  /** How fast one screen is with eight people, and what stays on the graphics card. @param {number} width @param {number} height @param {number} scale real pixels to one of the page */
  async function measure(width, height, scale) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
    listen(page);
    await page.goto(`${SITE}/?alley-shots&lobby=plain`); // the page's own alley would be a second one
    const speed = await page.evaluate(async (/** @type {any} */ [ids, names]) => {
      const w = /** @type {any} */ (window), box = document.createElement("div");
      box.style.cssText = "position:fixed;inset:0;z-index:99";
      document.body.append(box);
      const { mountAlley } = await import(/** @type {any} */ ("/screen/alley/index.js")), pic = await mountAlley(box, { reducedMotion: false, viewer: false });
      const { lobbyView } = await import(/** @type {any} */ ("/screen/lobby/view.js")), colors = ["#FF3D8B", "#FFB43B", "#46E3E8", "#8BE04E", "#B07CFF", "#FF7A3D", "#43A8F5", "#FF6AD5"];
      pic.setLights(true);
      pic.update(lobbyView({ room: { code: "WMBY2E" }, viewer: false, wifi: null, admin: "p0", players: names.map((/** @type {string} */ name, /** @type {number} */ i) => ({ id: `p${i}`, name, color: colors[i], char: ids[i % 6], connected: true })) }));
      while (w.__alley.crew.loading()) await new Promise((ok) => setTimeout(ok, 50));
      await new Promise((ok) => setTimeout(ok, 5000));
      for (let i = 0; i < 8; i++) pic.react(`p${i}`, ["dance", "cheer", "taunt", "wave"][i % 4]); // busy, as in a full room
      const bytes = performance.getEntriesByType("resource").filter((/** @type {any} */ e) => /screen.alley|crew|fonts/.test(e.name)).reduce((/** @type {number} */ n, /** @type {any} */ e) => n + e.encodedBodySize, 0);
      const { renderer, alley, comic } = w.__alley, gl = renderer.getContext(), px = new Uint8Array(4), at = [];
      let last = performance.now();
      for (let i = 0; i < 180; i++) { await new Promise(requestAnimationFrame); const t = performance.now(); at.push(t - last); last = t; }
      const { calls, triangles } = renderer.info.render, script = w.__alley.spent, cam = alley.camera, t0 = performance.now(); // draw as fast as it goes, and wait for the card each time
      for (let i = 0; i < 60; i++) { alley.wet.draw(renderer, cam, i); comic.begin(); comic.draw(alley.scene, cam); comic.finish(box.clientWidth, box.clientHeight); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
      const whole = (performance.now() - t0) / 60, { memory } = renderer.info, held = { ...memory };
      const size = [gl.drawingBufferWidth, gl.drawingBufferHeight], puddles = [alley.wet.target.width, alley.wet.target.height];
      at.sort((a, b) => a - b);
      pic.dispose(); pic.dispose();
      return { calls, triangles, bytes, size, puddles, median: at[90], worst: at[178], script, whole, memory: held, after: { ...memory }, left: box.children.length };
    }, [CREW_IDS, NAMES]);
    await page.close();
    console.log(`${width}x${height} at ${scale}, eight people: drawn at ${speed.size.join("x")} (puddles ${speed.puddles.join("x")}), ${speed.calls} draw calls, ${speed.triangles} triangles; ` +
      `a frame every ${speed.median.toFixed(1)} ms (99%: ${speed.worst.toFixed(1)}); script ${speed.script.toFixed(2)} ms, all of it ${speed.whole.toFixed(2)} ms; ` +
      `${(speed.bytes / 1e6).toFixed(2)} MB loaded; GPU memory ${JSON.stringify(speed.memory)}, after dispose() ${JSON.stringify(speed.after)}`);
    assert.deepEqual([speed.after.geometries, speed.after.textures, speed.left], [0, 0, 0], "dispose() left something");
    return { screen: [width, height, scale], ...speed };
  }

  let viewer = false, lit = false;
  console.log(`mounted in ${(await mount(false)).toFixed(0)} ms`);
  for (const s of SHOTS.filter((x) => x.name.includes(process.env.ONLY || ""))) {
    await page.setViewportSize({ width: SHAPES[s.shape][0], height: SHAPES[s.shape][1] });
    await crowd(s.phones);
    if (viewer !== !!s.viewer) { viewer = !!s.viewer; lit = false; await mount(viewer); }
    await page.evaluate(async (/** @type {any} */ [s, wifiQr]) => {
      const w = /** @type {any} */ (window), { lobbyView } = await import(/** @type {any} */ ("/screen/lobby/view.js"));
      const view = lobbyView({ room: { ...w.room, ...(s.code && { code: s.code }) }, players: w.players, admin: w.admin, viewer: !!s.viewer, wifi: s.wifi ? { qr: wifiQr, ssid: "Granny's Attic 5G" } : null });
      if (s.lights === false) { view.code = ""; view.qr = null; view.games = []; }
      const more = ["Neon Alley Golf", "Pinball", "Laundry Day Riot"];
      if (s.games === 6) view.games = [...view.games, ...more.map((name, i) => ({ ...view.games[i], id: `x${i}`, name, enabled: i !== 1, note: i === 1 ? "MAX 4 PLAYERS" : "", online: i === 2, content: ["party", "family", "teen"][i] }))];
      if (s.games === 0) view.games = [];
      w.pic.setLights(s.lights !== false);
      if (s.wide) view.players.forEach((/** @type {any} */ p, /** @type {number} */ i) => { p.name = i === 4 ? "🦎🔥🎉🦎🔥🎉" : "WWWWWWWWWWWW"; });
      if (s.mixed) for (const i of [1, 4, 6, 7]) Object.assign(view.players[i], i === 4 ? { connected: false } : { char: null }); // three choose, one phone is gone
      if (s.leap) for (const p of view.players) p.char = "dart";
      w.__alley.sharp = s.dull ? 0.5 : 1; // and not what this computer makes of it while it does other things
      w.pic.update(view);
      const { crew } = w.__alley;
      while (crew.loading()) await new Promise((ok) => setTimeout(ok, 50));
      w.__alley.hold = !!s.leap;
      crew.cast.step(20); // everyone at home
      if (s.leap) { for (const p of view.players) w.pic.react(p.id, "dance"); w.__alley.step = s.leap; }
    }, [s, wifiQr]);
    await page.waitForTimeout(lit === (s.lights !== false) ? 600 : 2300); // the lights take their time
    lit = s.lights !== false;
    const png = await page.screenshot({ path: join(out, `${s.name}.png`) });
    if (s.lights !== false && !s.viewer) {
      const said = await read(png);
      assert.ok(said.includes(url), `${s.name}: the QR says ${JSON.stringify(said)}, not ${url}`);
      if (s.wifi) assert.ok(said.includes(WIFI), `${s.name}: the Wi-Fi QR says ${JSON.stringify(said)}`);
    }
    console.log(`  ${s.name}`);
  }

  // ---------- strips: the clock stands, and is moved by hand ----------
  /** @type {{ name: string, box: [number, number, number, number], n: number, act: string, from?: number, every: number, char?: string }[]} */
  const STRIPS = [
    { name: "walk-in", box: [0, 200, 1280, 520], n: 3, act: "join", from: 0.6, every: 0.47 }, { name: "turn", box: [230, 330, 440, 380], n: 3, act: "join", from: 2.9, every: 0.13 }, { name: "squeeze", box: [320, 330, 640, 390], n: 5, act: "join", from: 1.3, every: 0.22 }, { name: "wave", box: [380, 340, 400, 340], n: 2, act: "wave", every: 0.24 },
    ...["cheer", "taunt"].flatMap((act) => ["snaps", "riot", "silk"].map((char) => ({ name: `${act}-${char}`, box: /** @type {[number, number, number, number]} */ ([380, 340, 400, 340]), n: 2, act, every: act === "cheer" ? 0.36 : 0.22, char }))), // and the next one beside them
    ...CREW_IDS.map((char) => ({ name: `dance-${char}`, box: /** @type {[number, number, number, number]} */ ([250, 340, 540, 340]), n: 3, act: "dance", every: 0.26, char })),
    { name: "change", box: [0, 200, 1280, 520], n: 4, act: "change", from: 0.2, every: 0.4 }, { name: "to-the-door", box: [320, 320, 640, 380], n: 8, act: "door", every: 0.15 }, { name: "out-again", box: [320, 320, 640, 380], n: 8, act: "back", every: 0.35 },
  ];
  const strips = STRIPS.filter((x) => `strip-${x.name}`.includes(process.env.ONLY || ""));
  if (strips.length) { await crowd(8); await page.setViewportSize({ width: 1280, height: 720 }); await mount(false); await page.evaluate(() => /** @type {any} */ (window).pic.setLights(true)); await page.waitForTimeout(2500); }
  for (const s of strips) {
    await page.evaluate(async (/** @type {any} */ [s, ids]) => {
      const w = /** @type {any} */ (window), { lobbyView } = await import(/** @type {any} */ ("/screen/lobby/view.js")), A = w.__alley, first = s.char ? ids.indexOf(s.char) : 0;
      const view = (/** @type {number} */ n, /** @type {any} */ o = {}) => lobbyView({ room: w.room, admin: w.admin, viewer: false, wifi: null, players: w.players.slice(0, n).map((/** @type {any} */ p, /** @type {number} */ i) => ({ ...p, char: ids[(i + first) % 6], ...(i === 0 && o) })) });
      w.pic.setLights(true); w.pic.update(view(s.act === "join" ? s.n - 1 : s.n));
      while (A.crew.loading()) await new Promise((ok) => setTimeout(ok, 50));
      A.hold = true; A.sharp = 1;
      if (s.act !== "back") A.crew.cast.step(20);
      w.go = async (/** @type {number} */ t) => { A.step = t; for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame); };
      await w.go(s.act === "back" ? 1 / 60 : 0.4);
      if (s.act === "join") w.pic.update(view(s.n)); else if (s.act === "change") w.pic.update(view(s.n, { char: "silk" })); else if (s.act === "door") void w.pic.leaveForGame(); else if (s.act === "back") w.pic.comeBack(); else for (const p of w.players.slice(0, s.act === "dance" ? 1 : 2)) w.pic.react(p.id, s.act);
      await w.go(s.from ?? 0.08);
    }, [s, CREW_IDS]);
    const [x, y, width, height] = s.box, pics = [];
    for (let i = 0; i < 8; i++) { pics.push((await page.screenshot({ clip: { x, y, width, height } })).toString("base64")); await page.evaluate((/** @type {number} */ t) => /** @type {any} */ (window).go(t), s.every); }
    const strip = await page.evaluate(async (/** @type {any} */ [pics, w, h]) => {
      const c = Object.assign(document.createElement("canvas"), { width: w * 4, height: h * 2 }), g = /** @type {any} */ (c.getContext("2d"));
      for (const [i, b] of pics.entries()) g.drawImage(await createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob()), (i % 4) * w, i > 3 ? h : 0);
      return c.toDataURL("image/png").split(",")[1];
    }, [pics, width, height]);
    writeFileSync(join(out, `strip-${s.name}.png`), Buffer.from(strip, "base64"));
    console.log(`  strip-${s.name}`);
  }

  if (!process.env.ONLY) {
    await page.evaluate(() => /** @type {any} */ (window).pic.dispose()); // or two alleys share the graphics card
    const numbers = [];
    for (const [width, height, scale] of [[1920, 1080, 1], [1440, 900, 2]]) numbers.push(await measure(width, height, scale));
    writeFileSync(join(out, "numbers.json"), JSON.stringify(numbers, null, 1));
  }
  assert.deepEqual([...new Set(errors)], []);
  console.log(`alley-shots: OK, pictures in ${out}`);
} catch (e) {
  console.error([...new Set(errors)].join("\n"));
  throw e;
} finally {
  for (const p of phones) p.disconnect();
  await browser.close();
}
process.exit(0);
