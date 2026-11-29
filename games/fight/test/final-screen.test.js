// Screen-side geometry: the camera stays inside the crowd's inner ellipse, the stage has no fence on the camera's side to stand in the shot, and the HUD / fx survive the new state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeThree, installDom } from "./three-stub.js";
import { CLIPS_NEEDED } from "../screen/anim3d.js";
/** @type {any} */ (globalThis).__FIGHT_THREE__ = makeThree({ clips: [...CLIPS_NEEDED, "FIST"], touched: new Set() });
installDom();
const { sideCam, CAM_BOUNDS, STAGE_HALF } = await import("../screen/cam3d.js");
const { cagePosts, cagePoly, TIER0, CAGE } = await import("../screen/arena3d.js");

test("the camera's ellipse is inside the crowd's inner ellipse (tier 0 on solid risers) and the cage ends are the walls at +-4.5", () => {
  assert.ok(CAM_BOUNDS.x < TIER0.x && CAM_BOUNDS.z < TIER0.z);
  assert.equal(CAGE.x, STAGE_HALF); assert.equal(STAGE_HALF, 4.5);
});

test("no cage post stands between the camera and the fighters' midpoint (the camera's side is open)", () => {
  const posts = cagePosts(cagePoly());
  assert.ok(posts.length > 0 && posts.every(([, z]) => z <= 2.4), "no post on the camera's side");
  for (const ax of [-4.5, -2, 0, 1.5]) for (const gap of [0.6, 2, 5]) {
    const bx = ax + gap; if (bx > 4.5) continue;
    const s = sideCam({ x: ax, y: 0 }, { x: bx, y: 0 }, {}), mid = { x: (ax + bx) / 2, z: 0 };
    const dx = mid.x - s.pos.x, dz = mid.z - s.pos.z, L2 = dx * dx + dz * dz;
    for (const [px, pz] of posts) {
      const t = Math.max(0, Math.min(1, ((px - s.pos.x) * dx + (pz - s.pos.z) * dz) / L2));
      const d = Math.hypot(px - (s.pos.x + dx * t), pz - (s.pos.z + dz * t));
      assert.ok(d > 0.25 || t >= 1 - 1e-9 || t <= 1e-9, `post (${px}, ${pz}) ${d.toFixed(2)} m from the camera ray`);
    }
  }
});
