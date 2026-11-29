// @ts-check
// Kart effects in the 3D scene (docs/29 §1, §4, §7). ONE THREE.Points holds every spark, wisp, dust puff and confetti piece (the
// pool lives in fx-model.js), so the effects add no render call and no per-particle objects (Review Focus 3). Per kart there is
// one pooled boost flame and one shield bubble, sharing one geometry and one material each, parented to the kart's tilt group.
// What to emit comes from fx-model.js: drift sparks by tier (1 blue, 2 orange, 3 purple), flame while boosting, slipstream
// wisps, landing dust (`land`), wall sparks (`wall`), a shield pop on a blocked hit.

import { THREE } from "./three.js";
import { toThree } from "./cam3d.js";
import { createSkids } from "./skid-model.js";
import { TIER_HEX, BOOST_HEX, sparkSpec, flameSpec, wispRate, createParticles, createEmitters } from "./fx-model.js";

const MAX_PARTICLES = 1200;
const SHIELD_HEX = 0x7fe08a, DUST_HEX = 0x9a8f80, WALL_HEX = 0xffe08a;
const CONFETTI = [0xff3d8b, 0x46e3e8, 0xffb43b, 0x7fe08a, 0xb060ff, 0xffffff];
const rnd = (/** @type {number} */ a, /** @type {number} */ b) => a + Math.random() * (b - a);
const num = (/** @type {unknown} */ v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** A soft dot for the points (canvas; null in tests → square points). */
function dotTexture() {
  try {
    const c = document.createElement("canvas"); c.width = c.height = 32;
    const g = c.getContext("2d");
    if (!g) return null;
    const r = g.createRadialGradient(16, 16, 1, 16, 16, 15);
    r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.5, "rgba(255,255,255,.6)"); r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r; g.fillRect(0, 0, 32, 32);
    return new THREE.CanvasTexture(c);
  } catch { return null; }
}

/** @param {{ scene: any, karts: { actors: Map<string, any> } }} o */
export function createFx(o) {
  const P = createParticles(MAX_PARTICLES), emitters = createEmitters();
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(P.pos, 3), colAttr = new THREE.BufferAttribute(P.col, 3);
  posAttr.setUsage?.(THREE.DynamicDrawUsage); colAttr.setUsage?.(THREE.DynamicDrawUsage);
  geo.setAttribute("position", posAttr); geo.setAttribute("color", colAttr);
  const tex = dotTexture();
  const mat = new THREE.PointsMaterial({ size: 0.5, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, map: tex });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  o.scene.add(points);
  // skid marks: one capped ring-buffer mesh for every kart (skid-model.js)
  const skids = createSkids();
  const skidGeo = new THREE.BufferGeometry();
  const skidPos = new THREE.BufferAttribute(skids.pos, 3), skidCol = new THREE.BufferAttribute(skids.col, 4);
  skidPos.setUsage?.(THREE.DynamicDrawUsage); skidCol.setUsage?.(THREE.DynamicDrawUsage);
  skidGeo.setAttribute("position", skidPos); skidGeo.setAttribute("color", skidCol); skidGeo.setIndex(new THREE.BufferAttribute(skids.indices, 1));
  const skidMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const skidMesh = new THREE.Mesh(skidGeo, skidMat);
  skidMesh.frustumCulled = false; skidMesh.renderOrder = 1;
  o.scene.add(skidMesh);
  // shared flame + bubble
  const flameGeo = new THREE.ConeGeometry(0.2, 1, 10, 1, true);
  flameGeo.translate?.(0, 0.5, 0); flameGeo.rotateX?.(-Math.PI / 2); // base at the origin, tip along −z (the kart's rear)
  const flameMat = new THREE.MeshBasicMaterial({ color: BOOST_HEX, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const bubbleGeo = new THREE.SphereGeometry(1, 16, 12);
  const bubbleMat = new THREE.MeshBasicMaterial({ color: SHIELD_HEX, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false });
  /** @type {Map<string, { flame: any, bubble: any, pop: number, parent: any }>} */ const extras = new Map();
  let nextConfetti = 0;

  /** @param {string} id @param {any} actor */
  function extrasFor(id, actor) {
    let e = extras.get(id);
    if (!e || e.parent !== actor.tilt) {
      if (e) { e.parent.remove?.(e.flame, e.bubble); }
      const flame = new THREE.Mesh(flameGeo, flameMat), bubble = new THREE.Mesh(bubbleGeo, bubbleMat);
      flame.position.set(0, 0.42, -1.35); flame.visible = false; flame.frustumCulled = false;
      bubble.position.set(0, 0.8, 0); bubble.scale.set(1.5, 1.05, 2.1); bubble.visible = false; bubble.frustumCulled = false;
      actor.tilt.add(flame, bubble);
      e = { flame, bubble, pop: 0, parent: actor.tilt };
      extras.set(id, e);
    }
    return e;
  }

  /** @param {number} n @param {number} x @param {number} y @param {number} z @param {number} hex @param {number} speed @param {number} up @param {number} life */
  function ring(n, x, y, z, hex, speed, up, life) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd(0, 0.4), s = speed * rnd(0.5, 1);
      P.emit(x, y, z, Math.cos(a) * s, up * rnd(0.5, 1.2), Math.sin(a) * s, life * rnd(0.7, 1.2), hex, 7);
    }
  }

  return {
    particles: P, skids,
    /** Every geometry this module draws with (perf.js groups meshes by it). */
    geos: [geo, skidGeo, flameGeo, bubbleGeo],
    /** A burst of coloured sparks at a three.js point (item boxes popping, drone hits). @param {number} n @param {number} x @param {number} y @param {number} z @param {number} hex */
    burst(n, x, y, z, hex) { ring(n, x, y, z, hex, 4, 4, 0.55); },
    /** One slow particle left behind a projectile. @param {number} x @param {number} y @param {number} z @param {number} hex */
    trail(x, y, z, hex) { P.emit(x + rnd(-0.1, 0.1), y + rnd(-0.1, 0.1), z + rnd(-0.1, 0.1), rnd(-0.4, 0.4), rnd(0, 0.6), rnd(-0.4, 0.4), 0.45, hex, 1); },
    /** One-off effects from race events: landing dust, wall sparks, a shield pop. @param {any} ev @param {Map<string, any>} byId */
    event(ev, byId) {
      if (!ev || typeof ev !== "object") return;
      const k = typeof ev.id === "string" ? byId.get(ev.id) : null;
      if (ev.t === "land" && k) { const p = toThree(num(k.x), num(k.y), num(k.z)); ring(14, p.x, p.y + 0.2, p.z, DUST_HEX, Math.min(7, 2 + num(ev.v) * 0.12), 1.6, 0.7); }
      else if (ev.t === "wall" && k) {
        const p = toThree(Number.isFinite(ev.x) ? ev.x : num(k.x), Number.isFinite(ev.y) ? ev.y : num(k.y), num(k.z) + 0.5);
        for (let i = 0; i < 14; i++) P.emit(p.x, p.y, p.z, rnd(-5, 5), rnd(1, 5), rnd(-5, 5), rnd(0.25, 0.5), WALL_HEX, 12);
      } else if (ev.t === "hit" && ev.blocked && k) {
        const e = extras.get(ev.id);
        if (e) e.pop = 0.4;
        const p = toThree(num(k.x), num(k.y), num(k.z) + 0.8);
        ring(16, p.x, p.y, p.z, SHIELD_HEX, 5, 2.5, 0.5);
      }
    },
    /** Confetti from above the podium stage. @param {number} dt */
    confetti(dt) {
      nextConfetti += dt * 70;
      for (; nextConfetti >= 1; nextConfetti--) P.emit(rnd(-9, 9), rnd(8, 11), rnd(-6, 6), rnd(-0.6, 0.6), rnd(-1, 0), rnd(-0.6, 0.6), rnd(3, 5), CONFETTI[Math.floor(Math.random() * CONFETTI.length)], 1.6);
    },
    /** One frame of per-kart effects, then the pool step. @param {any[]} list interpolated karts @param {number} dt @param {number} clock @param {boolean} racing */
    sync(list, dt, clock, racing) {
      const live = new Set();
      for (const k of list) {
        const actor = o.karts.actors.get(k.id);
        if (!actor) continue;
        live.add(k.id);
        const e = extrasFor(k.id, actor), p = toThree(num(k.x), num(k.y), num(k.z)), h = num(k.h), v = num(k.v);
        const f = { x: Math.cos(h), z: -Math.sin(h) }, r = { x: Math.sin(h), z: Math.cos(h) };
        const on = racing && actor.actor.visible !== false;
        const sp = on ? sparkSpec(k) : null;
        if (sp) {
          for (const side of [-1, 1]) {
            const n = emitters.take(`s${k.id}${side}`, sp.rate, dt);
            for (let i = 0; i < n; i++) {
              const rx = p.x - f.x * 1.25 + r.x * 0.72 * side, rz = p.z - f.z * 1.25 + r.z * 0.72 * side;
              P.emit(rx, p.y + 0.12, rz, -f.x * v * 0.12 + rnd(-1.6, 1.6), rnd(1.2, 3.5), -f.z * v * 0.12 + rnd(-1.6, 1.6), rnd(0.2, 0.42), sp.tier ? TIER_HEX[sp.tier] : TIER_HEX[0], 11);
            }
          }
        }
        const fl = on ? flameSpec(k) : null;
        e.flame.visible = !!fl;
        if (fl) {
          e.flame.scale.set(1, fl.len * (0.85 + 0.3 * Math.sin(clock * 55 + k.seat * 1.7)), 1);
          const n = emitters.take(`f${k.id}`, 40, dt);
          for (let i = 0; i < n; i++) P.emit(p.x - f.x * 1.5 + rnd(-0.1, 0.1), p.y + 0.42, p.z - f.z * 1.5 + rnd(-0.1, 0.1), -f.x * (3 + v * 0.1) + rnd(-0.6, 0.6), rnd(-0.3, 0.8), -f.z * (3 + v * 0.1) + rnd(-0.6, 0.6), rnd(0.25, 0.45), 0xffd070, 0);
        }
        const wr = on ? wispRate(k) : 0, nw = emitters.take(`w${k.id}`, wr, dt);
        for (let i = 0; i < nw; i++) {
          const side = Math.random() < 0.5 ? -1 : 1;
          P.emit(p.x + f.x * 0.4 + r.x * 0.95 * side, p.y + rnd(0.3, 0.7), p.z + f.z * 0.4 + r.z * 0.95 * side, f.x * v * 0.5, rnd(-0.1, 0.2), f.z * v * 0.5, rnd(0.3, 0.5), 0xcfe8ff, 0);
        }
        // shield bubble: steady, blinking in its last 1.5 s, swelling on a blocked hit
        const sh = num(k.shield);
        e.pop = Math.max(0, e.pop - dt);
        e.bubble.visible = on && (sh > 0 || e.pop > 0) && (sh > 1.5 || sh <= 0 || Math.floor(clock * 8) % 2 === 0);
        if (e.bubble.visible) {
          const s = 1 + e.pop * 0.9 + 0.03 * Math.sin(clock * 6);
          e.bubble.scale.set(1.5 * s, 1.05 * s, 2.1 * s);
        }
      }
      for (const [id, e] of extras) if (!live.has(id)) { e.parent.remove?.(e.flame, e.bubble); extras.delete(id); emitters.forget(`s${id}-1`); emitters.forget(`s${id}1`); emitters.forget(`f${id}`); emitters.forget(`w${id}`); }
      bubbleMat.opacity = 0.2 + 0.08 * Math.sin(clock * 5);
      skids.step(racing ? list : [], clock);
      skidPos.needsUpdate = true; skidCol.needsUpdate = true;
      P.step(dt);
      posAttr.needsUpdate = true; colAttr.needsUpdate = true;
      geo.setDrawRange?.(0, P.count);
    },
    dispose() {
      o.scene.remove(points, skidMesh); skidGeo.dispose(); skidMat.dispose();
      for (const e of extras.values()) e.parent.remove?.(e.flame, e.bubble);
      extras.clear();
      geo.dispose(); mat.dispose(); mat.map?.dispose?.(); flameGeo.dispose(); flameMat.dispose(); bubbleGeo.dispose(); bubbleMat.dispose();
    },
  };
}
