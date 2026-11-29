// Lighting looks (research §2.4–2.5): golden-hour day preset, fog in the horizon colour, the per-track `look` field.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LOOKS, lookFor, wantsMountains, skyAt, ridgeProfile } from "../screen/look.js";
import { exportTrack } from "../tools/export-track.js";
import { trackById } from "../tracks/index.js";

test("lookFor: explicit look wins, else the track's time, default day", () => {
  assert.equal(lookFor({ time: "night" }), "night");
  assert.equal(lookFor({ time: "day" }), "day");
  assert.equal(lookFor({ time: "night", look: "day" }), "day");
  assert.equal(lookFor({ look: "night" }), "night");
  assert.equal(lookFor({ look: "bogus", time: "night" }), "night");
  assert.equal(lookFor(null), "day");
});

test("day is golden hour: warm key #FFE2B0, sky fill #8FD3FF, sun about 30 degrees up", () => {
  const D = LOOKS.day;
  assert.equal(D.key, 0xffe2b0);
  assert.equal(D.hemiSky, 0x8fd3ff);
  assert.equal(D.zenith, 0x6ec3ff);
  assert.equal(D.horizon, 0xcdebff);
  assert.ok(D.fogNear >= 200, "fog only softens beyond ~250 m");
  const el = (Math.asin(D.keyDir.y) * 180) / Math.PI;
  assert.ok(el > 28 && el < 32, `elevation ${el}`);
  assert.ok(Math.abs(Math.hypot(D.keyDir.x, D.keyDir.y, D.keyDir.z) - 1) < 1e-9, "unit vector");
  // the Blender sun is at sim azimuth -39 deg: sim (+x, -y) -> three (+x, up, +z)
  assert.ok(D.keyDir.x > 0 && D.keyDir.z > 0);
});

test("fog is the sky's horizon colour in both looks, and day starts hazing later than night", () => {
  for (const k of /** @type {const} */ (["night", "day"])) {
    const L = LOOKS[k];
    assert.equal(L.fog, L.horizon, k);
    const [r, g, b] = skyAt(L, 0);
    assert.deepEqual([r, g, b], [((L.horizon >> 16) & 255) / 255, ((L.horizon >> 8) & 255) / 255, (L.horizon & 255) / 255]);
    assert.ok(L.fogFar > L.fogNear);
  }
  assert.ok(LOOKS.day.fogNear > LOOKS.night.fogNear);
});

test("skyAt: horizon at/below 0, zenith at 1, monotone in between", () => {
  const L = LOOKS.day;
  assert.deepEqual(skyAt(L, -1), skyAt(L, 0));
  const top = skyAt(L, 1);
  assert.ok(Math.abs(top[2] - ((L.zenith & 255) / 255)) < 1e-9);
  let prev = skyAt(L, 0)[0];
  for (let t = 0.05; t <= 1; t += 0.05) { const r = skyAt(L, t)[0]; assert.ok(r <= prev + 1e-9, `r rises at ${t}`); prev = r; }
});

test("mountains only for a day track that is not on open sea", () => {
  assert.equal(wantsMountains({ dressing: "boardwalk" }, "day"), false);
  assert.equal(wantsMountains({ dressing: "sprint" }, "day"), true);
  assert.equal(wantsMountains({ dressing: "downtown" }, "night"), false);
  assert.equal(wantsMountains(null, "day"), true);
});

test("ridgeProfile is deterministic, bounded and wraps without a seam", () => {
  const a = ridgeProfile(256, 7, 0.6), b = ridgeProfile(256, 7, 0.6), c = ridgeProfile(256, 8, 0.6);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.ok(a.every((v) => v >= 0.15 - 1e-9 && v <= 1 + 1e-9));
  assert.ok(Math.abs(a[0] - a[255]) < 0.2, "wraps");
});

test("export-track carries the optional look field only when the def sets it", () => {
  const def = /** @type {any} */ (trackById("boardwalk"));
  assert.ok(!("look" in exportTrack(def)));
  assert.equal(/** @type {any} */ (exportTrack({ ...def, look: "night" })).look, "night");
});
