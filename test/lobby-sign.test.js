// @ts-check
// Where the start page's words go: inside the bulbs of the alley's code board, at every shape of screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installPage } from "./fixtures/alley-dom.js";
import { signRect } from "../platform/client/screen/lobby/sign.js";

installPage();
const THREE = await import("../platform/client/screen/alley/vendor/three.bundle.min.js");
const { buildScene } = await import("../platform/client/screen/alley/scene.js");
const { BOARD } = await import("../platform/client/screen/alley/signs.js");
const BULB = 0.14, R = 0.052; // the bulbs' middles in from the board's edge, and their size (alley/props.js)

test("the rectangle lies inside the bulbs and fills most of the space between them", () => {
  const s = buildScene(THREE);
  for (const [w, h] of /** @type {[number, number][]} */ ([[1280, 720], [1920, 1080], [1024, 768], [2560, 1080]])) {
    s.fit(w, h);
    const [a, b] = s.signs.areas().board, mid = a.clone().add(b).multiplyScalar(0.5);
    const at = (/** @type {number} */ x, /** @type {number} */ y) => {
      const v = new THREE.Vector3(mid.x + x, mid.y + y, mid.z).project(s.camera);
      return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
    };
    const dx = BOARD.w / 2 - BULB - R, dy = BOARD.h / 2 - BULB - R, [left, top] = at(-dx, dy), [right, bottom] = at(dx, -dy), r = signRect(w, h);
    assert.ok(r.left >= left && r.top >= top && r.left + r.width <= right && r.top + r.height <= bottom, `${w}x${h}: touches the bulbs`);
    assert.ok(r.height > (bottom - top) * 0.9 && r.width > (right - left) * 0.9, `${w}x${h}: too small`);
    assert.ok(Math.abs(r.top + r.height / 2 - (top + bottom) / 2) < 2, `${w}x${h}: not in the middle`);
  }
});
