// index.js with no WebGL: the "3D not available" message once, one warning, the frame loop stopped, no 2D canvas (docs/33 §9).
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeThree, installDom } from "./three-stub.js";

/** @type {any} */ (globalThis).__FIGHT_THREE__ = makeThree({ failRenderer: true });
installDom();
const rafs = [], cancelled = [], warns = [];
/** @type {any} */ const g = globalThis;
g.requestAnimationFrame = (f) => { rafs.push(f); return rafs.length; };
g.cancelAnimationFrame = (id) => { cancelled.push(id); };
g.location = { search: "" };
const origWarn = console.warn; console.warn = (...a) => { warns.push(a.join(" ")); };
const { mount } = await import("../screen/index.js");

const makeRoot = () => { const kids = []; return { kids, appendChild(c) { kids.push(c); return c; }, getBoundingClientRect: () => ({ width: 1280, height: 720 }) }; };
const flush = () => new Promise((r) => setTimeout(r, 30));

test("no WebGL: the message is shown once, one warning, the loop is cancelled, no canvas is mounted", async () => {
  const root = makeRoot();
  const screen = mount(/** @type {any} */ (root));
  for (let i = 0; i < 5; i++) screen.render({ phase: "match", fighters: [], match: { phase: "fight" } });
  await flush();
  for (const f of rafs.splice(0)) f(16); // frames after the failure
  await flush();
  console.warn = origWarn;
  const note = root.kids[0];
  assert.equal(note.textContent, "3D not available on this device");
  assert.equal(note.style.display, "flex");
  assert.equal(warns.filter((w) => /bonk brawl: 3D failed/.test(w)).length, 1, `warnings: ${warns.join(" | ")}`);
  assert.ok(cancelled.length >= 1, "the rAF loop was cancelled");
  assert.equal(root.kids.length, 1, "only the message element: no WebGL or 2D canvas");
  for (let i = 0; i < 3; i++) screen.render({ phase: "match", fighters: [] });
  assert.equal(rafs.length, 0, "no new frame is scheduled after the failure");
  screen.unmount();
});

test("?debug=1 keeps the 2D debug canvas", () => {
  g.location = { search: "?debug=1" };
  const root = makeRoot();
  const screen = mount(/** @type {any} */ (root));
  assert.equal(root.kids.length, 1);
  screen.unmount();
});
