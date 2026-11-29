// The road's runtime paint: lines land on the right metres of the road, symmetric about the centre.
import { test } from "node:test";
import assert from "node:assert/strict";
import { paintLines, EDGE_W, EDGE_INSET } from "../screen/road-paint.js";

test("edge lines are 0.25 m wide, inset 0.3 m from the tarmac edge, symmetric; dashes centred", () => {
  const width = 14, half = 7.75, L = paintLines(width, half), m = (/** @type {number} */ u) => u * 2 * half - half;
  const [[a0, a1], [, b1]] = L.edges;
  assert.ok(Math.abs((a1 - a0) * 2 * half - EDGE_W) < 1e-9);
  assert.ok(Math.abs(m(b1) - (width / 2 - EDGE_INSET)) < 1e-9, "outer edge of the right line is 0.3 m inside the tarmac edge");
  assert.ok(Math.abs(m(a0) + (width / 2 - EDGE_INSET)) < 1e-9);
  assert.ok(Math.abs(m(L.dash[0]) + m(L.dash[1])) < 1e-9, "dash centred");
  assert.ok(L.dashV[1] - L.dashV[0] > 0 && L.dashV[1] < 1);
  assert.equal(L.planks, 16);
});

test("a track's asphalt colour comes from track_meta", async () => {
  const { asphaltOf, ASPHALT } = await import("../screen/road-paint.js"), { prepareGlbMaterials } = await import("../screen/track3d.js"), { THREE } = await import("../screen/three.js");
  assert.equal(asphaltOf({ asphalt: "#C9BBA0" }, false), 0xc9bba0);
  assert.equal(asphaltOf(null, false), ASPHALT.day);
  assert.equal(asphaltOf(null, true), ASPHALT.night);
  assert.equal(asphaltOf({}, false), ASPHALT.day);
  assert.equal(asphaltOf({ asphalt: "nonsense" }, false), ASPHALT.day, "a bad value is the old colour");
  assert.equal(asphaltOf({ asphalt: "#C9BBA0" }, true), ASPHALT.night, "the dressing is day only; a night look keeps the night asphalt");
  /** @param {any} extras */
  const roadWith = (extras) => {
    const root = new THREE.Group(), meta = new THREE.Object3D(); meta.name = "track_meta"; meta.userData = extras; root.add(meta);
    const m = new THREE.MeshStandardMaterial(); m.name = "baked_road_lm";
    root.add(new THREE.Mesh(new THREE.BufferGeometry(), m));
    prepareGlbMaterials(root, { night: false });
    return /** @type {any} */ (root.children[1]).material;
  };
  const fair = roadWith({ asphalt: "#C9BBA0" });
  assert.ok(fair.isMeshBasicMaterial); assert.equal(fair.color.getHex(), new THREE.Color(0xc9bba0).getHex());
  assert.equal(roadWith({}).color.getHex(), new THREE.Color(0x6b6f7e).getHex(), "old tracks: today's fallback");
});
