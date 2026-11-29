// @ts-check
// Ambient motion of a generated track (research §2.9, docs/29): the windmill's sails turn, hot-air balloons bob and drift, the lake
// and creek water scrolls. Cheap: a handful of nodes and one texture offset per frame, whatever the number of viewports.
// Contract with tools/blender/track_gen.py (Sunny Sprint Park): the sails are the mesh node `windmill_sails` (child of the empty
// `windmill_hub`, whose local +Y points where the sails face; the blades lie in the sails' XZ plane, so they turn about the node's
// local Z once the glTF axes are converted), balloons are the nodes `balloon_<n>` (origin at the basket), water is the mesh
// `scenery_water` (UV0 = world metres / 16; vertex colours carry the deep -> shallow tint).

import { THREE } from "./three.js";

export const SAIL_RATE = 0.32;                 // rad/s: a turn in ~20 s, slow enough to read as a landmark, fast enough to see
export const BOB = { amp: 1.1, rate: 0.45 };   // balloon bob (m, rad/s)
export const DRIFT = { radius: 7, rate: 0.045 }; // balloon drift circle (m, rad/s)
export const WATER_SCROLL = { x: 0.011, y: 0.007 };

/** @param {number} i */
const phase = (i) => i * 2.1 + 0.7;

/** A soft ripple texture for the water: near-white with a few lighter diagonal streaks and sparkles (canvas; null in tests). */
function rippleTexture() {
  try {
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#e9f6ff"; g.fillRect(0, 0, 128, 128);
    let seed = 99;
    const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    g.lineCap = "round";
    for (let i = 0; i < 26; i++) {
      const x = r() * 128, y = r() * 128, l = 10 + r() * 22;
      g.strokeStyle = `rgba(255,255,255,${0.35 + r() * 0.4})`; g.lineWidth = 1.5 + r() * 2;
      for (const dx of [-128, 0, 128]) for (const dy of [-128, 0, 128]) { g.beginPath(); g.moveTo(x + dx, y + dy); g.lineTo(x + dx + l, y + dy + l * 0.25); g.stroke(); }
    }
    for (let i = 0; i < 14; i++) { g.fillStyle = "rgba(255,255,255,0.95)"; g.fillRect(r() * 126, r() * 126, 2, 2); }
    g.fillStyle = "rgba(120,190,230,0.22)";
    for (let i = 0; i < 10; i++) g.fillRect(r() * 100, r() * 100, 14 + r() * 24, 3);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  } catch { return null; }
}

/** Find the animated parts of a loaded track scene. Returns a `tick(clock)` (seconds) and the textures it owns (for dispose).
 * @param {any} root the glTF scene */
export function createAmbient(root) {
  /** @type {any[]} */ const sails = [];
  /** @type {any[]} */ const water = [];
  /** @type {{ o: any, x: number, y: number, z: number, i: number }[]} */ const balloons = [];
  root.traverse?.((/** @type {any} */ o) => {
    const n = String(o.name || "");
    if (/^windmill_sails$/i.test(n)) sails.push(o);
    else if (/^balloon_\d+$/i.test(n)) balloons.push({ o, x: o.position.x, y: o.position.y, z: o.position.z, i: balloons.length });
    else if (/^scenery_water/i.test(n) && o.isMesh) water.push(o);
  });
  /** @type {any[]} */ const owned = [];
  let tex = null;
  if (water.length) {
    tex = rippleTexture();
    if (tex) owned.push(tex);
    for (const m of water) {
      const old = m.material;
      m.material = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, map: tex || null });
      for (const k of Array.isArray(old) ? old : [old]) k?.dispose?.();
      owned.push(m.material);
    }
  }
  /** @param {number} clock */
  const tick = (clock) => {
    for (const s of sails) s.rotation.z = (clock * SAIL_RATE) % (Math.PI * 2);
    for (const b of balloons) {
      const p = phase(b.i);
      b.o.position.set(b.x + Math.cos(clock * DRIFT.rate + p) * DRIFT.radius, b.y + Math.sin(clock * BOB.rate + p) * BOB.amp, b.z + Math.sin(clock * DRIFT.rate + p) * DRIFT.radius);
      b.o.rotation.y = clock * 0.03 + p;
    }
    if (tex?.offset) tex.offset.set(clock * WATER_SCROLL.x, clock * WATER_SCROLL.y);
  };
  return { tick, owned, sails: sails.length, balloons: balloons.length, water: water.length };
}
