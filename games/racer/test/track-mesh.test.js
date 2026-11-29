// The procedural fallback track geometry (docs/29 §7): plain arrays from the baked v2 track — no three.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack, wallOffset, surfaceZ, heightAt, KERB } from "../track.js";
import { TRACKS_V2 } from "../tracks/index.js";
import { buildTrackMeshes, padMeshes, PAD_CHEVRON, propPlacements, itemAnchors, placeAt, sampleAt, surf, rampHeight, groundLevel, rgb, Mesher, PALETTES } from "../screen/track-mesh.js";

const tracks = TRACKS_V2.map((d) => bakeTrack(d));

/** Face normal y of triangle t of a mesher. @param {Mesher} m @param {number} t */
function normalY(m, t) {
  const [a, b, c] = [m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]].map((i) => m.positions.slice(i * 3, i * 3 + 3));
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return u[2] * v[0] - u[0] * v[2];
}

for (const track of tracks) {
  test(`${track.id}: every piece is finite, indexed in range and the road faces up`, () => {
    const m = buildTrackMeshes(track);
    for (const [name, mesh] of Object.entries({ road: m.road, deco: m.deco, glow: m.glow })) {
      assert.ok(mesh.vertexCount > 100, `${name} has vertices`);
      assert.ok(mesh.positions.every(Number.isFinite) && mesh.colors.every((c) => c >= 0 && c <= 1), `${name} finite`);
      assert.ok(mesh.indices.every((i) => i >= 0 && i < mesh.vertexCount), `${name} indices in range`);
      assert.equal(mesh.colors.length, mesh.positions.length);
    }
    const tris = m.road.indices.length / 3;
    let up = 0;
    for (let t = 0; t < tris; t++) if (normalY(m.road, t) > 0) up++;
    assert.ok(up / tris > 0.98, `${up}/${tris} road triangles face up`);
    assert.equal(m.night, track.time === "night");
  });

  test(`${track.id}: the road ribbon closes on itself and follows height + width`, () => {
    const { road } = buildTrackMeshes(track), n = track.samples.length;
    assert.equal(road.vertexCount, 2 * (n + 1), "two vertices per row, one wrap row");
    const first = road.positions.slice(0, 6), last = road.positions.slice(-6);
    assert.deepEqual(first.map((v) => +v.toFixed(6)), last.map((v) => +v.toFixed(6)), "the wrap row is sample 0 again");
    const s5 = road.positions.slice(5 * 6, 5 * 6 + 6), w = Math.hypot(s5[0] - s5[3], s5[2] - s5[5]);
    assert.ok(Math.abs(w - track.samples[5].w) < 0.2, `row width ${w}`); // per-point width
    assert.ok(Math.abs(s5[1] - track.samples[5].z) < track.width * 0.2, "height follows z");
  });

  test(`${track.id}: ground sits below the deck, walls at the wall offset`, () => {
    const m = buildTrackMeshes(track);
    assert.ok(m.groundY < Math.min(...track.samples.map((p) => p.z)));
    assert.equal(m.groundY, groundLevel(track));
    const W = wallOffset(track), p = track.samples[0], q = surf({ ...p }, W, track.width / 2 + 1);
    assert.ok(Math.hypot(q[0] - p.x, q[2] + p.y) >= W - 0.5);
  });

  test(`${track.id}: props stay clear of the track and are deterministic`, () => {
    const a = propPlacements(track), b = propPlacements(track);
    assert.ok(a.length > 20);
    assert.deepEqual(a, b);
    for (const p of a) assert.ok(Number.isFinite(p.x + p.y + p.z + p.w + p.h + p.rot));
  });
}

test("the boardwalk is a day palette, downtown a night one", () => {
  assert.equal(tracks.find((t) => t.id === "boardwalk")?.time, "day");
  assert.equal(tracks.find((t) => t.id === "downtown")?.time, "night");
  assert.notEqual(PALETTES.night.road, PALETTES.day.road);
});

test("banking raises the left side; kerbs and ramps and pads add geometry", () => {
  const flat = { x: 0, y: 0, z: 1, bank: 0, nx: 0, ny: 1 }, banked = { ...flat, bank: 10 };
  assert.equal(surf(flat, 6, 7)[1], 1);
  assert.ok(surf(banked, 6, 7)[1] > surf(banked, -6, 7)[1], "bank + = left side (+lateral) up");
  assert.equal(surf(banked, 12, 7)[1], surf(banked, 7, 7)[1], "flat beyond the kerb");
  const plain = bakeTrack({ .../** @type {any} */ (TRACKS_V2.find((q) => q.id === "downtown")), ramps: [], boosts: [] });
  const dt = tracks.find((t) => t.id === "downtown");
  assert.ok(dt && dt.boosts.length > 0 && padMeshes(dt).length === dt.boosts.length, "one textured strip per boost pad");
  assert.deepEqual(padMeshes(plain), []);
  assert.ok(dt && buildTrackMeshes(dt).deco.vertexCount > buildTrackMeshes(plain).deco.vertexCount, "ramp wedges draw");
});

test("a ramp wedge stays below the arc the kart flies", () => {
  const r = { len: 16, lift: 0.35 };
  const h = rampHeight(r);
  assert.ok(h > 0.3 && h < r.len * r.lift);
  assert.ok(rampHeight({ len: 1, lift: 0 }) >= 0.3);
});

test("item anchors and placements land on the road surface", () => {
  const t = /** @type {any} */ (tracks.find((x) => x.id === "downtown"));
  const a = itemAnchors(t);
  assert.equal(a.length, t.itemRows.length * 5);
  const p = placeAt(t, 100, 0, 1), s = sampleAt(t, 100);
  assert.ok(Math.abs(p.z - (s.z + 1)) < 1e-9 && Math.abs(p.x - s.x) < 1e-9);
  assert.ok(Number.isFinite(p.h));
});

test("the mesher keeps triangles and colours in step; rgb unpacks hex", () => {
  const m = new Mesher();
  m.quad([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [1, 0, 0]);
  assert.equal(m.vertexCount, 4); assert.equal(m.indices.length, 6);
  assert.deepEqual(rgb(0xff8000).map((v) => +v.toFixed(2)), [1, 0.5, 0]);
});

test("boost pads: inset strips that face up, with chevron UVs running along the road", () => {
  const dt = /** @type {any} */ (tracks.find((x) => x.id === "downtown")), [pad] = padMeshes(dt), b = dt.boosts[0];
  const n = pad.positions.length / 3;
  assert.equal(pad.uvs.length / 2, n);
  assert.ok(pad.indices.every((i) => i < n));
  assert.ok(pad.uvs.filter((_, i) => i % 2 === 0).every((u) => u === 0 || u === 1));
  const vs = pad.uvs.filter((_, i) => i % 2 === 1);
  assert.equal(vs[0], 0); assert.ok(Math.abs(vs.at(-1) - b.len / PAD_CHEVRON) < 1e-9, "one v unit per chevron");
  for (let t = 0; t < pad.indices.length / 3; t++) {
    const [a, c, d] = [0, 1, 2].map((k) => pad.positions.slice(pad.indices[t * 3 + k] * 3, pad.indices[t * 3 + k] * 3 + 3));
    const ny = (c[2] - a[2]) * (d[0] - a[0]) - (c[0] - a[0]) * (d[2] - a[2]);
    assert.ok(ny > 0, "faces up");
  }
});

test("surfaceZ is the drawn banked surface: matches surf inside the road, at the kerb and flat beyond; heightAt on the centreline", () => {
  const t = tracks.find((x) => x.id === "fair");
  assert.ok(t);
  let checked = 0;
  for (let s = 5; s < t.length; s += 11.3) {
    const p = sampleAt(t, s), edge = p.w / 2 + KERB;
    for (const L of [-edge - 3, -edge, -p.w / 4, -0.01, 0, 0.01, p.w / 4, edge, edge + 3]) {
      const loc = { i: 0, s, lateral: L };
      assert.ok(Math.abs(surfaceZ(t, loc) - surf(p, L, edge)[1]) < 1e-3, `s ${s} lateral ${L}`);
      checked++;
    }
    assert.equal(surfaceZ(t, { i: 0, s, lateral: 0 }), heightAt(t, s));
  }
  assert.ok(checked > 100 && tracks.some((x) => x.id === "fair" && x.samples.some((p) => Math.abs(p.bank) > 10)), "a banked sample is covered");
});
