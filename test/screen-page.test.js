// The big-screen page's own order of events, run from its source: the lobby, a game loading, and the way back.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { latest } from "../platform/client/screen/guard.js";

const html = readFileSync(new URL("../platform/client/screen/index.html", import.meta.url), "utf8");
const part = (re) => { const m = html.match(re); assert.ok(m, String(re)); return m[0]; };
const source = [
  part(/ {4}function showGame\(\)[\s\S]*?(?=\n {4}function flashOverlay)/),
  ...["LOBBY", "GAME_START", "GAME_OVER"].map((ev) => part(new RegExp(` {4}socket\\.on\\(MSG\\.${ev}, [\\s\\S]*?\\n {4}\\}\\);`))),
].join("\n").replace("import(`", "load(`"); // the one dynamic import, so a test can hold or fail it

const later = () => { let done = /** @type {(v?: any) => void} */ (() => {}); const promise = new Promise((r) => { done = r; }); return { promise, done }; };
const tick = () => new Promise((r) => setTimeout(r, 0));

/** @param {{ mount?: () => any, games?: { id: string, name: string }[] | null }} [o] */
function page({ mount = () => ({}), games = null } = {}) {
  const calls = /** @type {string[]} */ ([]), els = /** @type {Record<string, any>} */ ({}), on = /** @type {Record<string, any>} */ ({});
  const loading = later(), leaving = later();
  const $ = (id) => (els[id] ||= { style: {}, textContent: "" });
  const picture = Object.fromEntries(["pause", "resume", "comeBack", "standDown"].map((n) => [n, () => calls.push(n)]));
  const music = { set: (mode) => calls.push(`music ${mode}`) };
  const doc = { hidden: false, body: { dataset: {} }, addEventListener: (ev, fn) => { on[ev] = fn; } };
  picture.leaveForGame = () => { calls.push("leave"); return leaving.promise; };
  new Function("socket", "MSG", "$", "picture", "draw", "load", "onShelf", "flashOverlay", "latest", "games", "console", "document", "music",
    `let players = [], admin = null, room = games && { games }, away = false, leaving, renderer = null, fresh = true, holding = false; const turn = latest();\n${source}\nsocket.on("shows", lobbyShows);`)(
    { on: (ev, fn) => { on[ev] = fn; } }, { LOBBY: "lobby", GAME_START: "start", GAME_OVER: "over" }, $, picture,
    () => calls.push("draw"), () => loading.promise, () => true, () => {}, latest, games, { warn: (e) => calls.push(`warn ${e.message}`) }, doc, music);
  const loaded = () => loading.done({ mount: () => { calls.push("mount"); return mount(); } });
  return { on, calls, $, doc, loaded, left: () => leaving.done() };
}
const start = (p) => p.on.start({ id: "racer" });
const without = (calls) => calls.filter((c) => c !== "draw" && !c.startsWith("warn") && !c.startsWith("music"));
const music = (calls) => calls.filter((c) => c.startsWith("music"));

test("LOBBY while playing: the lobby stays hidden and 'Could not load' stays readable", () => {
  const p = page();
  p.$("note").textContent = "Could not load it";
  p.on.lobby({ players: [], status: "playing" });
  assert.deepEqual([p.$("note").textContent, p.$("lobby").style.display, p.calls], ["Could not load it", undefined, ["draw"]]);
  p.on.lobby({ players: [], status: "lobby" });
  assert.deepEqual([p.$("note").textContent, p.$("lobby").style.display], ["", "block"]);
});

test("GAME_OVER while the game is still loading: nothing mounts and they come back", async () => {
  const p = page();
  start(p);
  p.on.over({ result: {} });
  p.loaded(); p.left();
  await tick();
  assert.deepEqual(without(p.calls), ["leave", "standDown", "resume", "comeBack"]);
});

test("GAME_OVER during the run to the door: they come back and nothing mounts", async () => {
  const p = page();
  start(p);
  p.loaded();
  await tick();
  p.on.over({ result: {} });
  p.left();
  await tick();
  assert.deepEqual(without(p.calls), ["leave", "standDown", "resume", "comeBack"]);
  assert.equal(p.$("game").style.display, "none");
});

test("GAME_START again mid-game: they do not leave twice", async () => {
  const p = page();
  start(p);
  p.loaded(); p.left();
  await tick();
  start(p);
  await tick();
  assert.deepEqual(without(p.calls), ["leave", "mount", "pause", "mount", "pause"]);
});

test("a game that will not mount: the picture comes back at once", async () => {
  const p = page({ mount: () => { throw new Error("boom"); } });
  start(p);
  p.loaded(); p.left();
  await tick();
  assert.deepEqual(without(p.calls), ["leave", "mount", "standDown", "resume", "comeBack"]);
  assert.equal(p.$("note").textContent, "racer could not load. Try again.");
  assert.ok(p.calls.includes("warn boom"), "the technical words go to the console");
  assert.deepEqual([p.$("game").style.display, p.$("lobby").style.display], ["none", "block"]);
});

test("they run to the door while the game loads, and it shows when both are done", async () => {
  const p = page();
  start(p);
  assert.deepEqual(without(p.calls), ["leave"]);
  p.loaded();
  await tick();
  assert.deepEqual(without(p.calls), ["leave"]);
  p.left();
  await tick();
  assert.deepEqual(without(p.calls), ["leave", "mount", "pause"]);
});

test("a second game that will not load: the one still mounted goes too", async () => {
  let n = 0, unmounted = 0;
  const p = page({ mount: () => { if (n++) throw new Error("boom"); return { unmount: () => { unmounted++; } }; } });
  start(p);
  p.loaded(); p.left();
  await tick();
  start(p);
  await tick();
  assert.equal(unmounted, 1);
  assert.equal(p.$("game").style.display, "none");
});

test("the note names the game as the shelf does", async () => {
  const p = page({ mount: () => { throw new Error("boom"); }, games: [{ id: "racer", name: "Sofa Speedway" }] });
  start(p);
  p.loaded(); p.left();
  await tick();
  assert.equal(p.$("note").textContent, "Sofa Speedway could not load. Try again.");
});

test("while the start panel is up the lobby is shut: no lights, and no QR to scan", () => {
  const draw = part(/ {4}function draw\(\)[\s\S]*?\n {4}\}\n/);
  for (const closed of [true, false]) {
    let view, lights;
    new Function("viewer", "room", "players", "admin", "lobbyView", "picture", "dock", "closed", `${draw}\ndraw();`)(
      false, { code: "ABCD" }, [], null, () => ({ code: "ABCD", qr: "q", wifiQr: "w" }), { update: (v) => { view = v; }, setLights: (on) => { lights = on; } }, { update() {} }, closed);
    assert.deepEqual([view.qr, view.wifiQr, lights], closed ? [null, null, false] : ["q", "w", true]);
  }
});

test("the page's script parses (one slip in it and no button shows)", () => {
  const script = part(/<script type="module">[\s\S]*?<\/script>/).replace(/<[^>]*script[^>]*>/g, "").replace(/^ *import .*$/gm, "");
  assert.doesNotThrow(() => new Function(`return async () => {${script}\n};`));
});

test("after a game its picture stays until a lobby can be seen: never a dark screen between", async () => {
  let unmounted = 0;
  const p = page({ mount: () => ({ unmount: () => { unmounted++; } }) });
  start(p);
  p.loaded(); p.left();
  await tick();
  p.on.over({ result: {} });
  p.on.lobby({ players: [], status: "lobby" });
  p.on.shows("dark");
  assert.deepEqual([p.$("game").style.display, p.$("lobby").style.display, unmounted], ["block", "block", 0]); // the lobby is built under it
  p.on.shows("alley");
  assert.deepEqual([p.$("game").style.display, p.$("lobby").style.display, unmounted], ["none", "block", 1]);
});

/** A game on the screen, and how often it was unmounted. */
async function playing() {
  let unmounted = 0;
  const p = page({ mount: () => ({ unmount: () => { unmounted++; } }) });
  start(p);
  p.loaded(); p.left();
  await tick();
  return { p, unmounted: () => unmounted };
}

test("a hidden tab holds no game: it would sound on with nobody looking", async () => {
  const { p, unmounted } = await playing();
  p.doc.hidden = true;
  p.on.over({ result: {} });
  assert.deepEqual([p.$("game").style.display, unmounted()], ["none", 1]);
});

test("a tab hidden while the last picture is held lets the game go at once", async () => {
  const { p, unmounted } = await playing();
  p.on.over({ result: {} });
  p.on.visibilitychange();
  assert.equal(unmounted(), 0); // still looked at
  p.doc.hidden = true; p.on.visibilitychange();
  assert.deepEqual([p.$("game").style.display, unmounted()], ["none", 1]);
});

test("a game that is running stays when its tab is hidden", async () => {
  const { p, unmounted } = await playing();
  p.doc.hidden = true; p.on.visibilitychange();
  assert.deepEqual([p.$("game").style.display, unmounted()], ["block", 0]);
});

test("music: on through the run to the door, out when the game's screen is up, back with the lobby", async () => {
  const p = page();
  start(p);
  assert.deepEqual(music(p.calls), []);
  p.loaded(); p.left();
  await tick();
  start(p); // a viewer let in again: nothing opens up under the game
  await tick();
  assert.deepEqual(music(p.calls), ["music off", "music off"]);
  p.on.over({ result: {} });
  p.on.shows("alley");
  assert.equal(music(p.calls).at(-1), "music lobby");
});

test("music: a game that will not load leaves the lobby its music", async () => {
  const p = page({ mount: () => { throw new Error("boom"); } });
  start(p);
  p.loaded(); p.left();
  await tick();
  assert.deepEqual(music(p.calls), ["music lobby"]);
});

test("music: it stops behind the asleep and other-tab panels, not the start panel, and ROOM brings it back", () => {
  const calls = /** @type {string[]} */ ([]), on = /** @type {Record<string, any>} */ ({});
  const shutAndRoom = `${part(/ {4}const shut = [^\n]*/)}\n${part(/ {4}socket\.on\(MSG\.ROOM, [\s\S]*?\n {4}\}\);/)}\nreturn shut;`;
  const shut = new Function("socket", "MSG", "$", "music", "draw",
    `let closed = false, room, admin, players, watchCode, fresh = false; const viewer = false, hosted = false, gate = () => {}, greeted = () => {}, syncRtc = () => {}, showLobby = () => {};\n${shutAndRoom}`)(
    { on: (ev, fn) => { on[ev] = fn; } }, { ROOM: "room" }, () => ({}), { set: (m) => calls.push(m) }, () => {});
  for (const state of ["idle", "opening", "error"]) shut(state);
  assert.deepEqual(calls, []);
  for (const state of ["asleep", "taken"]) {
    calls.length = 0;
    shut(state);
    on.room({ status: "lobby" });
    assert.deepEqual(calls, ["off", "lobby"]);
  }
  calls.length = 0;
  shut("taken"); on.room({ status: "playing" });
  assert.deepEqual(calls, ["off"]);
});
