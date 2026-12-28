// The plain lobby keeps its elements across updates: a press and its release must land on the same nodes.
import test from "node:test";
import assert from "node:assert/strict";
import { El, installDom } from "./fixtures/fake-dom.js";
import { mountPlain } from "../platform/client/screen/lobby/plain.js";
import { mountDock } from "../platform/client/screen/lobby/dock.js";

installDom();

const game = (o = {}) => ({ id: "duo", name: "Duo", title: "Two of you", content: "teen", thumb: "/games/duo/assets/thumb.png", players: "2–4 PLAYERS", note: "", enabled: true, online: false, ...o });
const person = (o = {}) => ({ id: "p1", name: "Ann", color: "#FF3D8B", char: "riot", connected: true, bot: false, host: true, ...o });
const view = (o = {}) => ({ code: "ABCD", qr: null, wifiQr: null, ssid: "", viewer: false, watchUrl: null, joinCard: null, games: [game()], players: [person()], ...o });

function mount(v = view()) {
  const root = new El("div"), picture = mountPlain(/** @type {any} */ (root));
  picture.update(v);
  return { root, picture, cab: () => root.querySelector(".cab"), seat: () => root.querySelector("#roster").children[0], pic: () => root.querySelector(".pic") };
}

test("a game card is built once: an update changes text and classes only", () => {
  const { picture, cab } = mount();
  const before = [cab(), ...cab().all()];
  picture.update(view({ games: [game({ note: "NEEDS 2 PLAYERS", enabled: false, online: true })] }));
  const after = [cab(), ...cab().all()];
  assert.equal(after.length, before.length);
  after.forEach((el, i) => assert.equal(el, before[i]));
  assert.match(cab().textContent, /NEEDS 2 PLAYERS/);
  assert.ok(cab().classList.contains("dim"));
  assert.equal(cab().querySelector(".net").hidden, false);
});

test("a player's seat and its buttons are kept too", () => {
  const { picture, seat } = mount();
  const before = [seat(), ...seat().all()];
  picture.update(view({ players: [person({ name: "Bea", connected: false })] }));
  const after = [seat(), ...seat().all()];
  assert.equal(after.length, before.length);
  after.forEach((el, i) => assert.equal(el, before[i]));
});

test("every game shows its content label, and its description on hover", () => {
  const { cab } = mount();
  assert.equal(cab().querySelector(".age").textContent, "teen");
  assert.equal(cab().title, "Two of you");
});

test("the pressed look survives updates; a refusal or the way back clears it", () => {
  const { picture, cab } = mount();
  const pressed = [];
  picture.on("game", (id) => pressed.push(id));
  cab().dispatch("click");
  picture.update(view());
  assert.deepEqual([pressed, cab().classList.contains("sel")], [["duo"], true]);
  picture.standDown?.();
  assert.equal(cab().classList.contains("sel"), false);
  cab().dispatch("click");
  picture.comeBack();
  assert.equal(cab().classList.contains("sel"), false);
});

test("a picture that loads after it was replaced does not hide the face", () => {
  const { picture, pic } = mount(view({ players: [person({ char: "dart" })] }));
  const old = pic().querySelector("img");
  picture.update(view({ players: [person({ char: "riot" })] }));
  old.dispatch("load");
  assert.equal(pic().classList.contains("has"), false);
  pic().querySelector("img").dispatch("load");
  assert.equal(pic().classList.contains("has"), true);
});

test("a picture that failed is asked for again after a change", () => {
  const { picture, pic } = mount(view({ players: [person({ char: "dart" })] }));
  pic().querySelector("img").dispatch("error");
  assert.equal(pic().querySelector("img"), null);
  picture.update(view({ players: [person({ char: "riot" })] }));
  picture.update(view({ players: [person({ char: "dart" })] }));
  assert.equal(pic().querySelector("img").getAttribute("src"), "/crew/dart.webp");
});

test("a player slides in once: the mark goes when the slide ends", () => {
  const { picture, seat } = mount(view({ players: [] }));
  picture.update(view());
  assert.ok(seat().classList.contains("join"));
  seat().dispatch("animationend");
  assert.equal(seat().classList.contains("join"), false);
});

test("the dock writes only what changed", () => {
  const root = new El("div"), dock = mountDock(/** @type {any} */ (root), { online() {}, addBot() {}, wifi() {} });
  const joinCard = { address: "mac.local:5261", plain: null, plainLabel: "Android", code: "ABCD" };
  dock.update(view({ joinCard }), {});
  let writes = 0;
  const own = Object.getOwnPropertyDescriptor(El.prototype, "textContent");
  Object.defineProperty(El.prototype, "textContent", { ...own, set(v) { writes++; own?.set?.call(this, v); } });
  try { dock.update(view({ joinCard }), {}); } finally { Object.defineProperty(El.prototype, "textContent", /** @type {PropertyDescriptor} */ (own)); }
  assert.equal(writes, 0);
});

test("\"Can't scan?\": focus goes into the box, and back to the button when it closes", () => {
  let key = /** @type {(e: any) => void} */ (() => {});
  const real = globalThis.addEventListener;
  globalThis.addEventListener = /** @type {any} */ ((_ev, fn) => { key = fn; });
  const root = new El("div");
  try {
    mountDock(/** @type {any} */ (root), { online() {}, addBot() {}, wifi() {} }).update(view({ joinCard: { address: "a.test", plain: null, plainLabel: "Android", code: "ABCD" } }), {});
  } finally { globalThis.addEventListener = real; }
  const went = /** @type {string[]} */ ([]);
  for (const el of root.all()) /** @type {any} */ (el).focus = () => went.push(el.id || el.textContent);
  const open = () => /** @type {any} */ (root.querySelector("#cardBtn")).dispatch("click");
  open();
  assert.deepEqual(went, ["Close"]);
  open(); // the same button shuts it
  assert.deepEqual(went, ["Close", "cardBtn"]);
  open(); key({ key: "Escape" });
  assert.deepEqual(went, ["Close", "cardBtn", "Close", "cardBtn"]);
  key({ key: "Escape" }); // nothing open: focus stays where it is
  assert.equal(went.length, 4);
});
