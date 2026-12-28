// @ts-check
// The alley itself (docs/40 §4): what must be in the picture at every shape of screen, and that nothing of it stays behind.
// The real three.js bundle, without a GPU: it computes places and counts what is freed; scripts/alley-shots.js looks at the pictures.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import QRCode from "qrcode";
import { page, installPage, El } from "./fixtures/alley-dom.js";

installPage();
const REAL = await import("../platform/client/screen/alley/vendor/three.bundle.min.js");
/** What the renderer was asked to do. @type {{ made: any[], renders: number, targets: Set<any>, broken: boolean }} */
const gpu = { made: [], renders: 0, targets: new Set(), broken: false };
class Renderer {
  /** @param {any} o */
  constructor(o) { this.canvas = o.canvas; this.info = { autoReset: true, render: { calls: 0, triangles: 0 }, memory: {}, reset() {} }; this.autoClear = true; this.disposed = false; /** @type {any} */ this.target = null; this.size = [1, 1]; this.ratio = 1; gpu.made.push(this); }
  setPixelRatio(/** @type {number} */ r) { this.ratio = r; } getPixelRatio() { return this.ratio; }
  setSize(/** @type {number} */ w, /** @type {number} */ h) { this.size = [w, h]; }
  getDrawingBufferSize(/** @type {any} */ v) { return v.set(this.size[0] * this.ratio, this.size[1] * this.ratio); }
  setRenderTarget(/** @type {any} */ t) { this.target = t; if (t) gpu.targets.add(t); } getRenderTarget() { return this.target; }
  render() { if (gpu.broken) throw new Error("no shader"); gpu.renders++; } compileAsync() { return Promise.resolve(); }
  setScissorTest() {} setScissor() {} setViewport() {} setClearColor() {} clear() {} forceContextLoss() {}
  dispose() { this.disposed = true; }
}
const THREE = { ...REAL, WebGLRenderer: Renderer };
/** @type {any} */ (globalThis).__ALLEY_THREE__ = THREE;
const { buildScene } = await import("../platform/client/screen/alley/scene.js");
const { readSquares, drawQr } = await import("../platform/client/screen/alley/signs.js");
const { mountAlley } = await import("../platform/client/screen/alley/index.js");
const { brightness } = await import("../platform/client/screen/alley/lights.js");

const SHAPES = [["4:3", 1024, 768], ["1280x720", 1280, 720], ["16:9", 1920, 1080], ["21:9", 2560, 1080]];
const game = (/** @type {number} */ n, o = {}) => /** @type {import("../platform/client/screen/lobby/view.js").GameView} */ ({ id: `g${n}`, name: `Game ${n}`, title: `Game ${n}`, content: "family", thumb: null, players: "1–8 PLAYERS", note: "", enabled: true, online: false, ...o });
const games = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => game(i));
const person = (/** @type {number} */ n) => ({ id: `p${n}`, name: `N${n}`, color: "#FF3D8B", char: "snaps", connected: true, bot: false, host: n === 1 });
const view = (o = {}) => ({ code: "ABCD", qr: "data:image/png;base64,AA", wifiQr: null, ssid: "", viewer: false, watchUrl: null, joinCard: null, games: games(3), players: [person(1), person(2)], ...o });

/** The box on the screen, in pixels, of some points of the world. @param {any} camera @param {any[]} pts @param {number} w @param {number} h */
function boxOf(camera, pts, w, h) {
  const p = pts.map((v) => v.clone().project(camera)), x = p.map((v) => (v.x * 0.5 + 0.5) * w), y = p.map((v) => (0.5 - v.y * 0.5) * h);
  return { l: Math.min(...x), r: Math.max(...x), t: Math.min(...y), b: Math.max(...y) };
}
/** @typedef {ReturnType<typeof boxOf>} Box */
const apart = (/** @type {Box} */ a, /** @type {Box} */ b) => a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t;
/** A figure 0.9 m wide and 2 m high at a spot. @param {number[]} s */
const figure = ([x, z]) => [-0.45, 0.45].flatMap((dx) => [0, 2].map((y) => new THREE.Vector3(x + dx, y, z)));

for (const [name, w, h] of /** @type {[string, number, number][]} */ (SHAPES)) {
  for (const code of ["ABCD", "WMWMWM"]) for (const count of [1, 3, 6]) {
    test(`${name}, ${code}, ${count} games: all in the picture, nobody in front of the code, a QR or a poster`, () => {
      const s = buildScene(THREE);
      s.signs.setCode(code); s.signs.setQr("data:,"); s.signs.setWifi("data:,"); s.signs.setGames(games(count));
      s.fit(w, h);
      const on = (/** @type {any[]} */ pts) => boxOf(s.camera, pts, w, h);
      const signs = Object.fromEntries(Object.entries(s.signs.areas()).map(([k, pts]) => [k, on(pts)]));
      const posters = s.posters().map((p) => on(p.corners)), people = s.spots.map((p) => on(figure(p)));
      assert.equal(posters.length, count);
      assert.equal(people.length, 8);
      for (const [k, b] of [...Object.entries(signs), ...posters.map((b, i) => /** @type {[string, Box]} */ ([`poster ${i}`, b])), ...people.map((b, i) => /** @type {[string, Box]} */ ([`figure ${i}`, b]))]) {
        assert.ok(b.l >= 0 && b.r <= w && b.t >= 0 && b.b <= h, `${k} leaves the picture: ${JSON.stringify(b)}`);
      }
      for (const [i, f] of people.entries()) for (const [k, b] of [["board", signs.board], ["poster", signs.poster], ["wifi", signs.wifi], ...posters.map((p, n) => [`game ${n}`, p])]) {
        assert.ok(apart(f, /** @type {Box} */ (b)), `figure ${i} hides ${k}`);
      }
      for (const [a, b] of [["poster", "wifi"], ["poster", "board"], ["wifi", "board"], ["games", "board"], ["name", "board"]]) assert.ok(apart(signs[a], signs[b]), `${a} on ${b}`);
      assert.ok((signs.code.b - signs.code.t) / h >= 0.11, `code is ${((signs.code.b - signs.code.t) / h * 100).toFixed(1)}% high`);
      assert.ok(signs.code.l > signs.board.l && signs.code.r < signs.board.r, "the letters are on the board");
      if (w === 1920) assert.ok(signs.qr.r - signs.qr.l >= 200, `QR is ${(signs.qr.r - signs.qr.l) | 0} px`);
      s.dispose();
    });
  }
}

test("the string lights and the edge of the roof are whole at every shape, and past the pillar and the games there is alley", () => {
  const s = buildScene(THREE);
  for (const [name, w, h] of /** @type {[string, number, number][]} */ ([...SHAPES, ["16:10", 1440, 900]])) {
    s.fit(w, h);
    for (const [what, pts] of Object.entries(s.edges)) {
      const b = boxOf(s.camera, pts, w, h);
      assert.ok(b.t >= 0 && b.l >= 0 && b.r <= w, `${name}: ${what} is cut: ${JSON.stringify(b)}`);
      if (what === "lights") assert.ok(b.b < boxOf(s.camera, s.signs.areas().name, w, h).t, `${name}: the lights hang in the sign`);
    }
    if (w / h > 1.7) for (const x of [-5.4, 5.4]) assert.ok(Math.abs(new THREE.Vector3(x, 2, 3).project(s.camera).x) < 0.95, `${name}: no wall at the side`);
  }
  s.dispose();
});

test("the camera drifts, but the posters do not move and nobody gets in their way", () => {
  const s = buildScene(THREE);
  s.signs.setCode("ABCDEF"); s.signs.setQr("data:,"); s.signs.setWifi("data:,"); s.signs.setGames(games(6)); s.fit(1920, 1080);
  const still = () => s.posters().map((p) => boxOf(s.camera, p.corners, 1920, 1080)), first = still(), xs = new Set();
  for (let t = 0; t < 40; t += 0.5) {
    s.tick({ t, since: 9, on: true, reduced: false }, 0.5);
    xs.add(Math.sign(Math.round(s.camera.position.x * 10)));
    still().forEach((b, i) => assert.ok(Math.abs(b.l - first[i].l) < 0.5 && Math.abs(b.t - first[i].t) < 0.5, `poster ${i} moved`));
    const signs = [...Object.values(s.signs.areas()), ...s.posters().map((p) => p.corners)].map((p) => boxOf(s.camera, p, 1920, 1080));
    for (const f of s.spots.map((p) => boxOf(s.camera, figure(p), 1920, 1080))) assert.ok(signs.every((b) => apart(f, b)));
  }
  assert.ok(xs.has(1) && xs.has(-1));
  s.tick({ t: 7, since: 9, on: true, reduced: true }, 0.1);
  assert.equal(s.camera.position.x, 0);
  s.dispose();
});

test("spots: eight, no two bodies in one place, in two rows", () => {
  const s = buildScene(THREE);
  assert.equal(s.entry.length, 2); assert.equal(s.door.length, 2);
  for (const [i, a] of s.spots.entries()) for (const b of s.spots.slice(i + 1)) assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 1.2);
  s.dispose();
});

test("games: at most six posters; the seventh is left to the plain lobby", () => {
  const s = buildScene(THREE);
  s.signs.setGames(games(9));
  assert.deepEqual(s.posters().map((p) => p.id), ["g0", "g1", "g2", "g3", "g4", "g5"]);
  s.signs.setGames([]);
  assert.deepEqual(s.posters(), []);
  s.dispose();
});

/** Everything under `root` that holds GPU memory. @param {any} root @returns {Set<any>} */
function holders(root) {
  const all = new Set();
  root.traverse((/** @type {any} */ o) => {
    if (o.isInstancedMesh) all.add(o);
    if (o.geometry) all.add(o.geometry);
    for (const m of [o.material].flat()) if (m) { all.add(m); for (const t of Object.values(m)) if (/** @type {any} */ (t)?.isTexture) all.add(t); }
  });
  return all;
}
const watch = (/** @type {Iterable<any>} */ things) => { const gone = new Set(); for (const x of things) x.addEventListener("dispose", () => gone.add(x)); return gone; };

test("signs: a texture that is replaced is freed, and only that one", () => {
  const s = buildScene(THREE);
  const same = () => { s.signs.setCode("ABCD"); s.signs.setGames(games(2)); s.signs.setQr("data:,1"); s.signs.setWifi("data:,2", "Attic"); };
  same();
  const before = [...holders(s.scene)].filter((x) => x.isTexture), gone = watch(before), drawn = page.canvases.length;
  same(); s.signs.setQr("data:,1"); s.signs.setWifi("data:,2", "Attic");
  assert.deepEqual([gone.size, page.canvases.length - drawn], [0, 0], "nothing new, nothing drawn or freed");
  s.signs.setCode("WXYZ12");
  assert.equal(gone.size, 1);
  s.signs.setGames(games(3));
  assert.equal(gone.size, 2);
  assert.equal([...holders(s.scene)].filter((x) => x.isTexture).length, before.length);
  s.dispose();
});

test("signs: a thumbnail that failed is asked for again, one that came is not", () => {
  const s = buildScene(THREE), first = page.images.length, asked = () => page.images.length - first, set = () => s.signs.setGames([game(0, { thumb: "/a.png" })]);
  set(); set();
  assert.equal(asked(), 1);
  page.images.at(-1).onerror?.();
  set();
  assert.equal(asked(), 2);
  page.images.at(-1).onload();
  set();
  assert.equal(asked(), 2);
  s.dispose();
});

const { PNG } = createRequire(createRequire(import.meta.url).resolve("qrcode"))("pngjs"); // the one qrcode itself draws with
for (const text of ["http://a.io/ABCD", "http://192.168.100.200:5252/join?code=WMBY2E", `https://backalleyarcade.example/c/?r=${"x".repeat(150)}`]) {
  test(`a QR as the platform draws it, ${text.length} letters: read back square by square, drawn with a border of four`, async () => {
    const real = QRCode.create(text, {}).modules, n = real.size, img = PNG.sync.read(await QRCode.toBuffer(text, { margin: 1, width: 320 }));
    const all = (/** @type {(x: number, y: number) => any} */ f) => Array.from({ length: n * n }, (_, i) => (f(i % n, Math.floor(i / n)) ? 1 : 0)).join("");
    const want = all((x, y) => real.get(y, x)), sq = readSquares(img);
    assert.equal(sq?.n, n);
    assert.equal(all((x, y) => sq?.dark(x, y)), want);

    /** @type {[string, number, number, number, number][]} */ const rects = [];
    const g = { fillStyle: "", fillRect(/** @type {[number, number, number, number]} */ ...r) { rects.push([this.fillStyle, ...r]); } }, make = page.doc.createElement;
    page.doc.createElement = () => ({ getContext: () => ({ drawImage() {}, getImageData: () => img }) });
    try { drawQr(/** @type {any} */ (g), img, 20, 256, 860); } finally { page.doc.createElement = make; }
    const [paper, ...dark] = rects, cell = dark[0][3];
    assert.deepEqual(paper, ["#fff", 20, 256, 860, 860]);
    const left = Math.min(...dark.map((r) => r[1])), top = Math.min(...dark.map((r) => r[2])), right = Math.max(...dark.map((r) => r[1] + r[3])), low = Math.max(...dark.map((r) => r[2] + r[4]));
    for (const space of [left - 20, top - 256, 880 - right, 1116 - low]) assert.ok(space >= 4 * cell, `${space} px of white, a square is ${cell}`);
    const at = new Set(dark.map((r) => `${(r[1] - left) / cell},${(r[2] - top) / cell}`));
    assert.equal(all((x, y) => at.has(`${x},${y}`)), want);
  });
}

test("few draws, and dispose() frees all of it", () => {
  const s = buildScene(THREE);
  s.signs.setCode("WMBY2E"); s.signs.setQr("data:,"); s.signs.setWifi("data:,"); s.signs.setGames(games(6));
  let draws = 0;
  s.scene.traverseVisible((/** @type {any} */ o) => { if (o.isMesh) draws++; });
  assert.ok(draws <= 40, `${draws} meshes`);
  const all = holders(s.scene), gone = watch(all);
  assert.ok(all.size > 20);
  s.dispose();
  assert.deepEqual([...all].filter((x) => !gone.has(x)).map((x) => x.name || x.type || x.constructor.name), []);
});

// ---------- the Picture ----------

/** @param {any} [o] */
async function mounted(o = {}) {
  const root = new El("div"), was = page.doc.on.length;
  const p = mountAlley(/** @type {any} */ (root), { reducedMotion: false, viewer: false, ...o });
  for (let i = 0; i < 20 && !page.frames.size; i++) await new Promise((r) => setTimeout(r, 1));
  page.tick(16);
  return { root: /** @type {any} */ (root), was, pic: await p, byId: (/** @type {string} */ id) => /** @type {any} */ (root.all().find((e) => e.id === id)) };
}

test("no WebGL2: mountAlley rejects and leaves nothing on the page", async () => {
  page.webgl = false;
  const root = new El("div");
  try { await assert.rejects(mountAlley(/** @type {any} */ (root), { reducedMotion: false, viewer: false }), /WebGL2/); } finally { page.webgl = true; }
  assert.equal(root.children.length, 0);
});

/** A mount that must fail: waits for that, but not forever, and looks for what it left. @param {any} o @param {(root: any, canvas: any) => void | Promise<void>} act */
async function mustFail(o, act) {
  const root = new El("div"), was = page.doc.on.length, renderers = gpu.made.length;
  page.canvases.length = 0;
  if (o.size === 0) root.clientWidth = root.clientHeight = 0;
  const p = mountAlley(/** @type {any} */ (root), { reducedMotion: false, viewer: false, ...o }), canvas = page.canvases[0];
  const end = p.then(() => "mounted", (/** @type {any} */ e) => e);
  await act(root, canvas);
  const said = await Promise.race([end, new Promise((r) => setTimeout(r, 300, "still pending"))]);
  assert.ok(said instanceof Error, String(said));
  assert.deepEqual([root.children.length, page.doc.on.length - was, page.frames.size, canvas?.on.length ?? 0], [0, 0, 0, 0], "elements, listeners, frames, the canvas's listeners");
  assert.ok(gpu.made.slice(renderers).every((r) => r.disposed));
  return said;
}
const built = async () => { for (let i = 0; i < 50 && !page.frames.size; i++) await new Promise((r) => setTimeout(r, 1)); assert.ok(page.frames.size, "it waits for a frame"); };

test("mount: a context lost before the first frame rejects and leaves nothing", async () => {
  assert.match((await mustFail({}, async (_root, canvas) => { await built(); canvas.dispatch("webglcontextlost"); })).message, /lost/);
  try { assert.match((await mustFail({}, async () => { await built(); page.lost = true; page.tick(16); })).message, /lost/, "the frame comes before the news"); } finally { page.lost = false; }
});
test("mount: a context lost while the files load rejects and leaves nothing", async () => {
  assert.match((await mustFail({}, (_root, canvas) => { canvas.dispatch("webglcontextlost"); })).message, /lost/);
  page.lost = true;
  try { assert.match((await mustFail({}, () => {})).message, /lost/); } finally { page.lost = false; }
});
test("mount: a first frame that throws rejects with its error and leaves nothing", async () => {
  gpu.broken = true;
  try { assert.match((await mustFail({}, async () => { await built(); page.tick(16); })).message, /no shader/); } finally { gpu.broken = false; }
});
test("mount: without a size it waits, and can be called off; then with a size it mounts", async () => {
  const stop = new AbortController();
  assert.equal((await mustFail({ size: 0, signal: stop.signal }, async () => { await built(); page.tick(16); page.tick(32); stop.abort(new Error("too slow")); })).message, "too slow");
  const root = new El("div"); root.clientWidth = 0;
  const p = mountAlley(/** @type {any} */ (root), { reducedMotion: false, viewer: false });
  await built(); page.tick(16); root.clientWidth = 1280; page.tick(32);
  (await p).dispose();
});
test("mount: called off while the files load, or before it began", async () => {
  const stop = new AbortController();
  await mustFail({ signal: stop.signal }, () => stop.abort());
  await mustFail({ signal: stop.signal }, () => {});
});
test("mount: nothing is to be seen before the first frame; the signal is only for the mounting", async () => {
  const root = /** @type {any} */ (new El("div")), stop = new AbortController(), p = mountAlley(root, { reducedMotion: false, viewer: false, signal: stop.signal });
  await built();
  const box = root.children.find((/** @type {any} */ e) => e.className === "alley");
  assert.equal(box.style.visibility, "hidden");
  page.tick(16);
  const pic = await p;
  assert.equal(box.style.visibility, "");
  stop.abort();
  assert.equal(root.children.length, 2);
  pic.dispose();
});

test("the sharpness follows the screen the window is on", async () => {
  const { pic } = await mounted();
  assert.equal(gpu.made.at(-1).ratio, 1);
  /** @type {any} */ (globalThis).devicePixelRatio = 1.5;
  try { page.tick(32); assert.equal(gpu.made.at(-1).ratio, 1.5); } finally { /** @type {any} */ (globalThis).devicePixelRatio = 1; pic.dispose(); }
});

test("the same view again draws no picture anew", async () => {
  const { pic } = await mounted(), v = () => view({ wifiQr: "data:,w", ssid: "Attic", games: [game(0, { thumb: "/b.png" }), game(1)] });
  pic.update(v());
  const n = page.canvases.length, asked = page.images.length;
  pic.update(v()); pic.update(v());
  assert.deepEqual([page.canvases.length - n, page.images.length - asked], [0, 0]);
  pic.dispose();
});

test("visitors get no diagnostics; the shots script asks for them", async () => {
  const g = /** @type {any} */ (globalThis), a = await mounted();
  assert.equal(g.__alley, undefined);
  a.pic.dispose();
  g.location = { search: "?alley-shots" };
  try { const b = await mounted(); assert.ok(g.__alley.alley); b.pic.dispose(); assert.equal(g.__alley, undefined); } finally { delete g.location; }
});

test("a full Picture; the code and the players are on the page as text", async () => {
  const { pic, byId } = await mounted();
  for (const f of ["update", "react", "setLights", "leaveForGame", "comeBack", "pause", "resume", "dispose", "on"]) assert.equal(typeof (/** @type {any} */ (pic)[f]), "function", f);
  pic.update(view());
  assert.equal(byId("code").textContent, "ABCD");
  assert.deepEqual(byId("roster").children.map((/** @type {any} */ e) => [e.dataset.player, e.textContent]), [["p1", "N1"], ["p2", "N2"]]);
  const says = () => byId("roster").children.map((/** @type {any} */ e) => [e.dataset.player, e.dataset.char, e.getAttribute("data-off")]);
  assert.deepEqual(says(), [["p1", "snaps", null], ["p2", "snaps", null]]);
  const [one, two] = byId("roster").children, moved = /** @type {any[]} */ ([]), put = byId("roster").insertBefore;
  byId("roster").insertBefore = function (/** @type {any} */ el, /** @type {any} */ before) { moved.push(el); put.call(this, el, before); };
  pic.update(view({ players: [person(1), person(3), { ...person(2), char: null, connected: false }] }));
  assert.deepEqual(says(), [["p1", "snaps", null], ["p3", "snaps", null], ["p2", "", ""]]);
  assert.ok(moved.length === 1 && !moved.includes(one) && !moved.includes(two), "only the new one is put in: a moved element loses the focus");
  pic.update(view({ players: [person(2)] }));
  assert.deepEqual(says(), [["p2", "snaps", null]]);
  pic.react("p2", "wave");
  await pic.leaveForGame(); pic.comeBack();
  pic.dispose();
});

test("posters are buttons that say what they are; a watcher gets none", async () => {
  const { pic, root } = await mounted();
  /** @type {string[]} */ const asked = [];
  pic.on("game", (id) => asked.push(id));
  pic.update(view({ games: [game(0), game(1, { enabled: false, note: "NEEDS 2 PLAYERS", content: "teen" })] }));
  const posters = () => root.all().filter((/** @type {any} */ e) => e.className === "poster"), buttons = posters();
  assert.equal(buttons.length, 2);
  assert.match(buttons[1].getAttribute("aria-label"), /Game 1.*teen.*NEEDS 2 PLAYERS/i);
  assert.ok(parseFloat(buttons[0].style.width) > 40 && parseFloat(buttons[0].style.left) > 640, "on the right, over its poster");
  const pressed = () => buttons.map((/** @type {any} */ b) => b.getAttribute("aria-pressed"));
  buttons[1].dispatch("click");
  assert.deepEqual([asked, pressed()], [["g1"], ["false", "true"]]);
  buttons[0].dispatch("click");
  assert.deepEqual(pressed(), ["true", "false"]);
  pic.update(view({ games: [game(0), game(1)] }));
  assert.ok(posters().every((/** @type {any} */ b, /** @type {number} */ i) => b === buttons[i]), "the same buttons: a press held during an update still clicks");
  assert.deepEqual(pressed(), ["true", "false"], "news from the room does not let go of it");
  pic.standDown?.();
  assert.deepEqual(pressed(), ["false", "false"]);
  pic.dispose();
  const w = await mounted({ viewer: true });
  w.pic.update(view({ viewer: true, qr: null }));
  assert.equal(w.root.all().filter((/** @type {any} */ e) => e.tagName === "BUTTON").length, 0);
  w.pic.dispose();
});

test("a hidden tab and a paused picture draw nothing", async () => {
  const { pic } = await mounted();
  const drawn = () => { const n = gpu.renders; page.tick(1000); page.tick(1016); return gpu.renders - n; };
  assert.ok(drawn() > 0);
  page.doc.hidden = true; page.doc.dispatch("visibilitychange");
  assert.equal(drawn(), 0);
  page.doc.hidden = false; page.doc.dispatch("visibilitychange");
  assert.ok(drawn() > 0);
  pic.pause();
  assert.equal(drawn(), 0);
  page.doc.dispatch("visibilitychange");
  assert.equal(drawn(), 0, "coming back to the tab does not wake a paused picture");
  pic.resume();
  assert.ok(drawn() > 0);
  pic.dispose();
  assert.equal(drawn(), 0);
});

test("a hidden tab with people on their way: longer than a second or ten minutes, they stand at their spots, and nothing old is played", async () => {
  for (const away of [1500, 600000]) {
    const { pic, cast, now, crew } = await peopled();
    pic.update(view({ players: [person(1), person(2), person(3)] })); pic.react("p1", "dance"); frames(now, 30);
    assert.ok(cast.bodies().some((/** @type {any} */ b) => b.mode === "in"));
    const real = performance.now, t0 = real.call(performance);
    page.doc.hidden = true; page.doc.dispatch("visibilitychange");
    const renders = gpu.renders; page.tick(now + 1000); assert.equal(gpu.renders, renders);
    pic.react("p2", "cheer");
    try {
      performance.now = () => t0 + away;
      page.doc.hidden = false; page.doc.dispatch("visibilitychange");
    } finally { performance.now = real; }
    frames(now + away, 3);
    const l = cast.bodies();
    assert.deepEqual(l.map((/** @type {any} */ b) => [b.mode, b.clip]), [1, 2, 3].map(() => ["stand", "Idle_Loop"]), `${away}`);
    for (const b of l) { const s = crew.cast.seat(b.playerId); assert.ok(s >= 0 && b.y === 0); }
    pic.dispose();
  }
});

test("who is choosing has a tag at their spot, and it stays there while they walk in to it", async () => {
  const { pic, root, now, cast } = await peopled(), tag = (/** @type {string} */ id) => root.all().find((/** @type {any} */ e) => e.dataset?.player === id && e.className === "who");
  const at = () => tag("p3").style.transform.match(/[\d.]+/g).map(Number);
  pic.update(view({ players: [person(1), person(2), { ...person(3), char: null }] })); let t = frames(now, 60);
  const [x, y] = at();
  assert.ok(x > 100 && y > 300, "in the picture, not at its edge"); assert.equal(tag("p3").getAttribute("data-gone"), null);
  pic.update(view({ players: [person(1), person(2), person(3)] }));
  for (let i = 0; i < 40; i++) { t = frames(t, 6); if (cast.bodies().find((/** @type {any} */ b) => b.playerId === "p3")?.mode !== "stand") assert.ok(Math.hypot(at()[0] - x, at()[1] - y) < 5, `${at()}`); } // the camera drifts a little
  assert.equal(cast.bodies().find((/** @type {any} */ b) => b.playerId === "p3").mode, "stand");
  pic.dispose();
});

test("a lost context stops the drawing and reaches the page once", async () => {
  const { pic, root } = await mounted();
  let lost = 0;
  pic.on("lost", () => lost++);
  const canvas = root.all().find((/** @type {any} */ e) => e.tagName === "CANVAS");
  canvas.dispatch("webglcontextlost"); canvas.dispatch("webglcontextlost");
  const n = gpu.renders; page.tick(2000);
  assert.deepEqual([lost, gpu.renders - n], [1, 0]);
  let late = 0;
  pic.on("lost", () => late++);
  await null;
  assert.equal(late, 1, "who asks after it happened is told too");
  pic.dispose();
  assert.equal(lost, 1);
});

test("a frame that throws after mounting: the page hears it once, and nothing more is drawn", async () => {
  const { pic } = await mounted();
  let lost = 0;
  pic.on("lost", () => lost++);
  gpu.broken = true;
  try {
    assert.throws(() => page.tick(32), /no shader/); // the console says why
    assert.deepEqual([lost, page.frames.size], [1, 0]);
    pic.update(view()); pic.resume(); page.doc.dispatch("visibilitychange"); page.tick(48);
    assert.deepEqual([lost, page.frames.size], [1, 0]);
  } finally { gpu.broken = false; }
  pic.dispose();
  assert.equal(lost, 1);
});

/** Frames, one after the other. @param {number} from ms @param {number} n @param {number} [each] ms */
const frames = (from, n, each = 1000 / 60) => { for (let i = 1; i <= n; i++) page.tick(from + i * each); return from + n * each; };
/** A mounted alley where everybody has a skin and stands. */
async function peopled(/** @type {any} */ o = {}, v = view()) {
  const g = /** @type {any} */ (globalThis);
  g.location = { search: "?alley-shots" };
  const m = await mounted(o), { crew } = g.__alley;
  delete g.location;
  m.pic.update(v);
  for (let i = 0; i < 1000 && crew.loading(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(!crew.loading(), "all six skins came");
  return { ...m, crew, cast: crew.cast, now: frames(100, 600) };
}

test("a computer that is too weak: \"slow\" once, and the picture goes on", async () => {
  const { pic, now, root } = await peopled(), plain = () => root.all().filter((/** @type {any} */ e) => e.className === "plainqr");
  let slow = 0;
  pic.setLights(true); frames(now, 5);
  assert.equal(plain().length, 0);
  pic.on("slow", () => slow++);
  let t = now; // a picture takes a tenth of a second, a frame without one is there at once
  for (const end = t + 40000; t < end;) { const was = gpu.renders; page.tick(t); t += gpu.renders > was ? 100 : 1000 / 60; }
  assert.equal(slow, 1);
  assert.ok(gpu.made.at(-1).ratio <= 0.5, `sharpness ${gpu.made.at(-1).ratio}`);
  assert.deepEqual(plain().map((/** @type {any} */ e) => e.src), ["data:image/png;base64,AA"], "a coarse picture gets a QR that a phone can read");
  assert.ok(parseFloat(plain()[0].style.width) > 100 && parseFloat(plain()[0].style.left) < 300, JSON.stringify(plain()[0].style));
  pic.update(view({ qr: null })); frames(t, 2);
  assert.equal(plain().length, 0);
  assert.equal(page.frames.size, 1);
  pic.dispose();
});

test("nothing new for a minute: about 30 a second; any news: every frame; the clocks keep their time at 30 and 24", async () => {
  const { pic, now, crew } = await peopled();
  const count = (/** @type {number} */ from, /** @type {number} */ n) => { const was = gpu.renders, end = frames(from, n); return { drawn: gpu.renders - was, end }; };
  const busy = count(now, 60), rest = count(frames(busy.end, 61 * 60), 60);
  assert.ok(Math.abs(rest.drawn / busy.drawn - 0.5) < 0.05, `${rest.drawn} of ${busy.drawn}`);
  pic.react("p1", "wave");
  let end = count(rest.end, 60);
  assert.equal(end.drawn, busy.drawn);
  for (const hz of [30, 24]) { // a slow display, long at rest: every picture, and nobody idles in slow motion
    end.end = frames(end.end, 65 * hz, 1000 / hz);
    let t = 0; const step = crew.step;
    crew.step = (/** @type {number} */ dt) => { t += dt; step(dt); };
    end = count(end.end, 0); end.end = frames(end.end, 10 * hz, 1000 / hz);
    crew.step = step;
    assert.ok(Math.abs(t - 10) < 0.3, `${t.toFixed(1)} s of 10 at ${hz}`);
  }
  pic.dispose();
});

test("into the game: it waits for the run, never longer than 1.2 s, and not at all when nothing is drawn", async () => {
  const { pic, cast, now } = await peopled();
  let done = 0, t = now;
  void pic.leaveForGame().then(() => { done = t; });
  while (!done && t < now + 3000) { t = frames(t, 1); await null; await null; }
  assert.ok(cast.inside() && done - now > 300 && done - now <= 1230, `${done - now} ms`);
  pic.comeBack(); t = frames(t, 600);
  assert.ok(cast.bodies().length === 2 && cast.bodies().every((/** @type {any} */ b) => b.mode === "stand"));
  await pic.leaveForGame(); // no frame comes: the clock on the wall ends it
  pic.comeBack(); frames(t, 600);
  const cut = pic.leaveForGame(); pic.pause(); await cut;
  await pic.leaveForGame();
  pic.resume(); pic.comeBack(); frames(t + 20000, 600);
  const hidden = pic.leaveForGame(); page.doc.hidden = true; page.doc.dispatch("visibilitychange"); await hidden;
  page.doc.hidden = false; pic.dispose();
});

/** A mounted alley, and what every frame since then was told. */
async function told() {
  const g = /** @type {any} */ (globalThis);
  g.location = { search: "?alley-shots" };
  const m = await mounted(), { alley, crew } = g.__alley, seen = /** @type {any[]} */ ([]), tick = alley.tick;
  delete g.location;
  alley.tick = (/** @type {any} */ now, /** @type {number} */ dt) => { seen.push({ ...now }); tick(now, dt); };
  return { ...m, crew, seen };
}
const LIT = /** @type {["letter" | "sign" | "lamp", number][]} */ ([...[0, 1, 2, 3, 4, 5].map((i) => ["letter", i]), ["sign", 0], ["sign", 1], ["sign", 9], ["lamp", 1]]);
const levels = (/** @type {any} */ now) => LIT.map(([k, i]) => (now.on ? brightness(k, i, now.t, now.since, false) : 0));

test("lights that were on already: every letter at full brightness from the first frame, and drawn before the dark one is shown", async () => {
  const { pic, seen } = await told();
  pic.update(view()); pic.setLights(true, { instant: true }); pic.comeBack();
  await null;
  assert.equal(seen.length, 1, "drawn at once, not a frame later");
  frames(100, 40);
  for (const now of seen) assert.deepEqual(levels(now), LIT.map(() => 1), `after ${now.since}`);
  assert.equal(page.frames.size, 1);
  pic.setLights(true); frames(1000, 1);
  assert.ok(levels(seen.at(-1)).every((b) => b > 0), "on again is no news");
  pic.setLights(false, { instant: true }); await null;
  assert.ok(!seen.at(-1).on && seen.at(-1).since > 60);
  pic.setLights(true); frames(2000, 2);
  assert.ok(levels(seen.at(-1)).some((b) => b < 1), "the first START of a room stutters");
  pic.dispose(); pic.setLights(true, { instant: true }); await null;
  assert.equal(page.frames.size, 0);
});

test("a new picture after a game: everybody walks out of the door; the lights are not its business", async () => {
  const { pic, crew, seen } = await told();
  pic.update(view()); pic.comeBack(); frames(100, 1);
  assert.ok(!seen[0].on);
  for (let i = 0; i < 1000 && crew.loading(); i++) await new Promise((r) => setTimeout(r, 5));
  /** @type {Map<string, number>} */ const from = new Map(); // one after the other
  for (let i = 0, t = 200; i < 600; i++) { t = frames(t, 1); for (const b of crew.cast.bodies()) if (!from.has(b.key)) from.set(b.key, b.z); }
  assert.ok(from.size === 2 && [...from.values()].every((z) => z < 0), `from inside: ${[...from.values()]}`);
  assert.ok(crew.cast.bodies().every((/** @type {any} */ b) => b.mode === "stand"));
  pic.dispose();
});

test("reactions sent to a picture nobody sees do not come later", async () => {
  const { pic, cast, now } = await peopled();
  pic.pause(); pic.react("p1", "cheer"); pic.resume(); frames(now, 5);
  assert.ok(cast.bodies().every((/** @type {any} */ b) => b.clip === "Idle_Loop"));
  pic.react("p1", "cheer"); frames(now + 100, 5);
  assert.equal(cast.bodies()[0].clip, "MX_Cheer");
  pic.dispose();
});

test("dispose() takes away the elements, the listeners, the renderer and its targets", async () => {
  const { pic, root, was } = await mounted();
  pic.update(view());
  page.tick(3000);
  const gone = watch(gpu.targets), n = gpu.targets.size;
  pic.dispose();
  assert.equal(root.children.length, 0);
  assert.equal(page.doc.on.length, was);
  assert.equal(page.frames.size, 0);
  assert.ok(gpu.made.at(-1).disposed);
  assert.ok(n >= 2 && [...gpu.targets].slice(-2).every((t) => gone.has(t)), "the picture's and the puddles' targets");
  pic.dispose(); // twice is fine
});

test("a browser that guards its canvas: no bulbs placed by reading it, plain letters, and the real QR over the poster", async () => {
  page.blank = true;
  try {
    page.reads.length = 0;
    const s = buildScene(THREE);
    s.signs.setCode("WMBY2E"); s.fit(1280, 720);
    assert.equal(s.signs.plain, true);
    assert.deepEqual(page.reads.filter((/** @type {number} */ w) => w === 256), [], "no letter is read back");
    s.dispose();
    const { pic, now, root } = await peopled();
    pic.setLights(true); frames(now, 5);
    assert.deepEqual(root.all().filter((/** @type {any} */ e) => e.className === "plainqr").map((/** @type {any} */ e) => e.src), ["data:image/png;base64,AA"]);
    pic.dispose();
  } finally { page.blank = false; }
});

test("a browser that gives back what was drawn keeps its bulbs", () => {
  page.reads.length = 0;
  const s = buildScene(THREE);
  s.signs.setCode("ABCD");
  assert.equal(s.signs.plain, false);
  assert.equal(page.reads.filter((/** @type {number} */ w) => w === 256).length, 4);
  s.dispose();
});
