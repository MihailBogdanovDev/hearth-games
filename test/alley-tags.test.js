// @ts-check
// The names in the alley (docs/40 §3, §4): never on each other, never on the code, a QR or a poster, and anyone's text stays text.
import test from "node:test";
import assert from "node:assert/strict";
import { installPage } from "./fixtures/alley-dom.js";

installPage();
const THREE = /** @type {any} */ (await import("../platform/client/screen/alley/vendor/three.bundle.min.js"));
/** @type {any} */ (globalThis).__ALLEY_THREE__ = THREE;
const { buildScene } = await import("../platform/client/screen/alley/scene.js");
const { layoutTags, createTags, FONT } = await import("../platform/client/screen/alley/tags.js");

/** @typedef {{ l: number, r: number, t: number, b: number }} Box */
const apart = (/** @type {Box} */ a, /** @type {Box} */ b) => a.r <= b.l + 0.01 || b.r <= a.l + 0.01 || a.b <= b.t + 0.01 || b.b <= a.t + 0.01;
const WIDE = 12 * 0.9 + 1.7 + 1.4, TWO = 1.9, ONE = 1.35; // em: twelve W and a crown; a tag's height with and without a note
const SHAPES = /** @type {[string, number, number][]} */ ([["4:3", 1024, 768], ["16:10", 1440, 900], ["1280x720", 1280, 720], ["16:9", 1920, 1080], ["21:9", 2560, 1080]]);

for (const [shape, W, H] of SHAPES) test(`${shape}: eight names of twelve W, standing, choosing or gone quiet: all in the picture, none on another, a sign or a poster`, () => {
  const s = buildScene(THREE), game = (/** @type {number} */ n) => /** @type {any} */ ({ id: `g${n}`, name: "G", title: "G", content: "family", thumb: null, players: "", note: "", enabled: true, online: false });
  s.signs.setCode("WMWMWM"); s.signs.setQr("data:,"); s.signs.setWifi("data:,"); s.signs.setGames([0, 1, 2, 3, 4, 5].map(game)); s.fit(W, H);
  const on = (/** @type {any[]} */ pts) => { const p = pts.map((v) => v.clone().project(s.camera)), x = p.map((v) => (v.x * 0.5 + 0.5) * W), y = p.map((v) => (0.5 - v.y * 0.5) * H); return { l: Math.min(...x), r: Math.max(...x), t: Math.min(...y), b: Math.max(...y) }; };
  const u = Math.min(W / 1280, H / 720), dock = { l: 0, r: W, t: H - 35 * u, b: H }; // the page's buttons
  const signs = [...[...Object.values(s.signs.areas()), ...s.posters().map((p) => p.corners)].map(on), dock], spots = s.spots.map(([x, z]) => { const b = on([new THREE.Vector3(x, 0, z + 0.6)]); return [b.l, b.t]; });
  const em = (FONT * H) / 1080, rows = s.spots.map((p) => (p[1] > 3 ? 0 : 1));
  for (const notes of [0, 0b111, 0xff, 0b10100101]) { // whose tag has a second line
    const tags = spots.map(([x, y], seat) => ({ kind: /** @type {const} */ ("spot"), x, y, seat, w: WIDE * em, h: ((notes >> seat) & 1 ? TWO : ONE) * em }));
    const boxes = layoutTags({ W, H, spots, rows, tags }).map((p, i) => ({ l: p.x, r: p.x + tags[i].w * p.k, t: p.y, b: p.y + tags[i].h, k: p.k }));
    for (const [i, a] of boxes.entries()) {
      assert.ok(a.l >= 0 && a.r <= W && a.t >= 0 && a.b <= H, `${notes}: ${i} leaves the picture`);
      assert.ok(a.k > 0.4, `${notes}: ${i} is squeezed to ${a.k.toFixed(2)}`);
      for (const [j, b] of boxes.entries()) assert.ok(j <= i || apart(a, b), `${notes}: ${i} lies on ${j}`);
      for (const [j, b] of signs.entries()) assert.ok(apart(a, b), `${notes}: ${i} lies on sign ${j}`);
    }
  }
  s.dispose();
});

const player = (/** @type {number} */ n, o = {}) => ({ id: `p${n}`, name: `N${n}`, color: "#FF3D8B", char: "snaps", connected: true, bot: false, host: n === 1, ...o });
const parts = (/** @type {any} */ root, /** @type {number} */ i = 0) => ({ el: root.children[i], name: root.children[i].querySelector(".pn"), kick: root.children[i].querySelector(".kick") });

test("a tag: the name as text, the colour, the crown, and what one waits for", () => {
  const t = createTags({ viewer: false, onKick() {} });
  t.update([player(1, { name: "<b>x</b>" }), player(2, { char: null }), player(3, { connected: false })]);
  const [a, b, c] = [0, 1, 2].map((i) => parts(t.root, i));
  assert.equal(a.name.textContent, "<b>x</b>"); assert.equal(a.name.children.length, 0);
  assert.equal(a.el.style["--c"], "#FF3D8B");
  assert.deepEqual([a, b].map((x) => x.el.getAttribute("data-host")), ["", null]);
  assert.deepEqual([a, b, c].map((x) => x.name.getAttribute("data-note")), [null, "… is choosing", "reconnecting…"]);
  assert.deepEqual([a, b, c].map((x) => x.el.getAttribute("data-off")), [null, null, ""]);
  t.update([player(1), player(2), player(3)]);
  assert.deepEqual([a, b, c].map((x) => x.name.getAttribute("data-note")), [null, null, null]);
});

test("the ×: a tap or the keyboard shows it, a click asks which way that player goes; a watcher has none", () => {
  const gone = /** @type {string[]} */ ([]);
  const t = createTags({ viewer: false, onKick: (id) => gone.push(id) });
  t.update([player(1), player(2)]);
  const { el, name, kick } = parts(t.root, 1);
  assert.equal(name.tagName, "BUTTON"); assert.equal(kick.getAttribute("aria-label"), "Remove or block N2");
  name.dispatch("click");
  assert.ok(el.classList.contains("open")); assert.equal(gone.length, 0);
  kick.dispatch("click");
  el.querySelector(".rm").dispatch("click");
  assert.deepEqual(gone, ["p2"]);
  const w = createTags({ viewer: true, onKick: (id) => gone.push(id) });
  w.update([player(1)]);
  assert.equal(w.root.all().filter((/** @type {any} */ e) => e.tagName === "BUTTON").length, 0);
});

test("a tag follows a hop aside, and is not to be seen while its owner is inside", () => {
  const t = createTags({ viewer: false, onKick() {} }), spots = [[400, 900]];
  t.update([player(1)]);
  let kind = "spot", x = 400;
  const place = (dt = 1 / 60) => t.place(1920, 1080, spots, [0], () => /** @type {any} */ ({ kind, x, y: 900, seat: 0 }), dt), at = () => parseFloat(parts(t.root).el.style.transform.slice(10));
  place(0); const from = at();
  x = 440; place(); const mid = at();
  for (let i = 0; i < 60; i++) place();
  assert.ok(from < mid && mid < at() && Math.abs(at() - from - 40) < 1, `${from} ${mid} ${at()}`);
  kind = "none"; place();
  assert.equal(parts(t.root).el.getAttribute("data-gone"), "");
});

test("a host from before there were characters sends none: nobody \"is choosing\"", () => {
  const t = createTags({ viewer: false, onKick: () => {} }), { char: _, ...old } = player(1);
  t.update([/** @type {any} */ (old), player(2, { char: null })]);
  assert.deepEqual(t.root.querySelectorAll(".pn").map((/** @type {any} */ n) => n.getAttribute("data-note")), [null, "… is choosing"]);
});
