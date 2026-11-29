// @ts-check
// Sky for the big screen (research §2.5): a vertex-coloured gradient dome in the look's horizon / mid / zenith colours and, for
// day tracks off the sea, a distant two-layer mountain ring card (canvas silhouette, hazed into the fog colour). Both follow the
// viewport's camera every draw (one scene, several cameras), ignore fog, never write depth: two cheap draws per viewport.

import { THREE } from "./three.js";
import { LOOKS, skyAt, ridgeProfile } from "./look.js";

const DOME_R = 450, RING_R = 400, RING_H = 90, RING_BASE = -10, COLS = 1024, ROWS = 160;

/** The mountain silhouette texture (null without a canvas: tests). @param {import('./look.js').Look} L */
function ridgeTexture(L) {
  try {
    const c = document.createElement("canvas"); c.width = COLS; c.height = ROWS;
    const g = c.getContext("2d");
    if (!g) return null;
    const hex = (/** @type {number} */ h) => `#${h.toString(16).padStart(6, "0")}`;
    for (const [seed, rough, top, col, lo] of /** @type {[number, number, number, number, number][]} */ ([[11, 0.5, 0.95, L.ridgeFar, 0.45], [29, 0.8, 0.55, L.ridgeNear, 0.3]])) {
      const prof = ridgeProfile(COLS, seed, rough);
      const grad = g.createLinearGradient(0, ROWS * (1 - top), 0, ROWS);
      grad.addColorStop(0, hex(col)); grad.addColorStop(1, hex(L.horizon));
      g.fillStyle = grad; g.globalAlpha = 1;
      g.beginPath(); g.moveTo(0, ROWS);
      for (let i = 0; i <= COLS; i++) g.lineTo(i, ROWS * (1 - lo * 0.5 - (top - lo * 0.5) * prof[i % COLS] * 0.9));   // to COLS inclusive: no transparent 1 px seam where the ring wraps
      g.lineTo(COLS, ROWS); g.closePath(); g.fill();
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping;
    return t;
  } catch { return null; }
}

/** @param {{ scene: any, comic?: { createSky(): { mesh: any, setLook(look: "night" | "day", hills: boolean): void, dispose(): void } } | null }} o comic: the Comic look's dome (comic.js) replaces the gradient dome and the mountain card */
export function createSky(o) {
  const group = new THREE.Group();
  group.frustumCulled = false;
  const geo = new THREE.SphereGeometry(DOME_R, 24, 14);
  const colors = new Float32Array(geo.attributes.position.count * 3);
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const dome = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false }));
  dome.renderOrder = -10; dome.frustumCulled = false;
  const ringGeo = new THREE.CylinderGeometry(RING_R, RING_R, RING_H, 48, 1, true);
  ringGeo.translate?.(0, RING_BASE + RING_H / 2, 0);
  const ringMat = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.renderOrder = -9; ring.frustumCulled = false; ring.visible = false;
  group.add(dome, ring);
  const cs = o.comic ? o.comic.createSky() : null;
  if (cs) { dome.visible = false; group.add(cs.mesh); }
  o.scene.add(group);
  let key = "";
  const tmp = new THREE.Color();

  return {
    group,
    /** Recolour for a look (cheap no-op when unchanged). @param {"night" | "day"} look @param {boolean} mountains */
    setLook(look, mountains) {
      const k = `${look}:${mountains}`;
      if (k === key) return;
      key = k;
      if (cs) { cs.setLook(look, mountains); return; }
      const L = LOOKS[look], pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const c = skyAt(L, pos.getY(i) / DOME_R);
        tmp.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);        // the gradient is authored in sRGB; vertex colours are linear
        colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
      }
      geo.attributes.color.needsUpdate = true;
      ringMat.map?.dispose?.();
      ringMat.map = mountains ? ridgeTexture(L) : null;
      ringMat.needsUpdate = true;
      ring.visible = mountains && !!ringMat.map;
    },
    /** Centre on the camera that is about to draw. @param {{ x: number, y: number, z: number }} p */
    follow(p) { group.position.set(p.x, 0, p.z); dome.position.y = p.y; if (cs) cs.mesh.position.y = p.y; },
    /** The minimap's top-down camera sees no sky. @param {boolean} on */
    show(on) { group.visible = on; },
    dispose() { cs?.dispose(); o.scene.remove(group); geo.dispose(); ringGeo.dispose(); dome.material.dispose(); ringMat.map?.dispose?.(); ringMat.dispose(); },
  };
}
