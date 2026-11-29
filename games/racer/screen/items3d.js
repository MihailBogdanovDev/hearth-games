// @ts-check
// Item visuals in the scene (docs/29 §4): oil puddles and paint splats on the road, the paint bomb and drone in flight, the
// Boombox pulse ring. Fed by the state's `items` ({ hazards, projectiles }) each frame; one shared geometry and material per
// shape, pooled meshes, no render calls of their own. A paint bomb that vanishes leaves a splat where it was last seen.
// The splat on the victim's own viewport is a 2D overlay (overlays.js), not this.

import { THREE } from "./three.js";
import { toThree } from "./cam3d.js";
import { BOOMBOX_R, OIL_R } from "../items.js";

const PULSE_T = 0.6, DECAL_T = 7, MAX_DECALS = 8, PAINT_R = 3, PAINT_HEX = 0xff3d8b, DRONE_HEX = 0xb07cff, AMBER = 0xffb43b;
const num = (/** @type {unknown} */ v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** @param {{ scene: any, fx: { burst: (n: number, x: number, y: number, z: number, hex: number) => void, trail: (x: number, y: number, z: number, hex: number) => void }, roadZ: (x: number, y: number) => number }} o */
export function createItems3d(o) {
  const group = new THREE.Group();
  o.scene.add(group);
  const owned = /** @type {any[]} */ ([]);
  const own = (/** @type {any} */ x) => { owned.push(x); return x; };
  const disc = own(new THREE.CircleGeometry(1, 28)), sheenGeo = own(new THREE.RingGeometry(0.5, 0.9, 28)), pulseGeo = own(new THREE.RingGeometry(0.9, 1, 48));
  const oilMat = own(new THREE.MeshBasicMaterial({ color: 0x05060d, transparent: true, opacity: 0.88, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  const sheenMat = own(new THREE.MeshBasicMaterial({ color: 0x6a52ff, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }));
  const splatMat = own(new THREE.MeshBasicMaterial({ color: PAINT_HEX, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  const ballGeo = own(new THREE.SphereGeometry(0.45, 12, 8)), ballMat = own(new THREE.MeshBasicMaterial({ color: PAINT_HEX }));
  const droneBody = own(new THREE.BoxGeometry(0.85, 0.26, 0.85)), rotorGeo = own(new THREE.BoxGeometry(1.7, 0.05, 0.14));
  const droneMat = own(new THREE.MeshStandardMaterial({ color: 0x2a2150, emissive: DRONE_HEX, emissiveIntensity: 0.7, roughness: 0.5 }));
  const rotorMat = own(new THREE.MeshBasicMaterial({ color: 0xd9c8ff, transparent: true, opacity: 0.7 }));
  /** The Boombox ring's material (a new one per ring, as ever). */
  const pulseMaterial = () => new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  /** @type {any} */ let pulseProbe = null;
  /** @type {Map<number, any>} */ const puddles = new Map();
  /** @type {Map<number, { obj: any, kind: string, last: { x: number, y: number, z: number }, yaw: number, rotor: any }>} */ const flying = new Map();
  /** @type {{ obj: any, age: number }[]} */ const decals = [];
  /** @type {{ mesh: any, age: number }[]} */ const pulses = [];

  function makePuddle() {
    const g = new THREE.Group(), a = new THREE.Mesh(disc, oilMat), b = new THREE.Mesh(sheenGeo, sheenMat);
    a.rotation.x = b.rotation.x = -Math.PI / 2; b.position.y = 0.01; a.renderOrder = 1; b.renderOrder = 2;
    g.add(a, b); g.scale.set(OIL_R, 1, OIL_R);
    return g;
  }
  function makeDrone() {
    const g = new THREE.Group(), body = new THREE.Mesh(droneBody, droneMat), rotor = new THREE.Group();
    const r1 = new THREE.Mesh(rotorGeo, rotorMat), r2 = new THREE.Mesh(rotorGeo, rotorMat);
    r2.rotation.y = Math.PI / 2; rotor.add(r1, r2); rotor.position.y = 0.2;
    g.add(body, rotor);
    return { g, rotor };
  }
  /** A splat of five blobs on the road. @param {number} x @param {number} y sim coords */
  function splat(x, y) {
    const t = toThree(x, y, o.roadZ(x, y) + 0.06);
    let d = decals.length >= MAX_DECALS ? /** @type {NonNullable<typeof decals[number]>} */ (decals.shift()) : null;
    if (!d) {
      const g = new THREE.Group();
      for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(disc, splatMat); m.rotation.x = -Math.PI / 2; m.renderOrder = 1; g.add(m); }
      group.add(g);
      d = { obj: g, age: 0 };
    }
    d.age = 0; d.obj.position.set(t.x, t.y, t.z); d.obj.visible = true;
    d.obj.children.forEach((/** @type {any} */ m, /** @type {number} */ i) => {
      const a = (i / 5) * Math.PI * 2 + x, r = i ? PAINT_R * 0.5 : 0;
      m.position.set(Math.cos(a) * r, i * 0.002, Math.sin(a) * r); m.scale.setScalar(i ? PAINT_R * 0.32 : PAINT_R * 0.55);
    });
    decals.push(d);
  }

  return {
    group,
    get puddles() { return puddles.size; },
    get decals() { return decals.length; },
    get pulses() { return pulses.length; },
    /** Every material this module will draw with, before its meshes exist (they are made on demand): the Comic look compiles and first-draws them in the countdown, so the first drone or oil slick of a race does not stall. Nothing draws with the probe. */
    probeMaterials() { return [oilMat, sheenMat, splatMat, ballMat, droneMat, rotorMat, (pulseProbe ??= own(pulseMaterial()))]; },
    /** The Boombox ring on `use`. @param {any} ev @param {Map<string, any>} byId */
    event(ev, byId) {
      if (!ev || ev.t !== "use" || ev.kind !== "boombox") return;
      const k = byId.get(ev.id);
      if (!k) return;
      const t = toThree(num(k.x), num(k.y), num(k.z) + 0.35);
      const mesh = new THREE.Mesh(pulseGeo, pulseMaterial());
      mesh.rotation.x = -Math.PI / 2; mesh.position.set(t.x, t.y, t.z); mesh.renderOrder = 3;
      group.add(mesh); pulses.push({ mesh, age: 0 });
      o.fx.burst(14, t.x, t.y, t.z, AMBER);
    },
    /** @param {{ hazards?: any[], projectiles?: any[] } | null | undefined} items @param {number} dt @param {number} clock */
    sync(items, dt, clock) {
      const hz = Array.isArray(items?.hazards) ? items.hazards : [], pr = Array.isArray(items?.projectiles) ? items.projectiles : [];
      const hid = new Set(hz.map((h) => h.id));
      for (const [id, m] of puddles) if (!hid.has(id)) { group.remove(m); puddles.delete(id); }
      for (const h of hz) {
        let m = puddles.get(h.id);
        if (!m) { m = makePuddle(); puddles.set(h.id, m); group.add(m); }
        const t = toThree(num(h.x), num(h.y), num(h.z) + 0.07);
        m.position.set(t.x, t.y, t.z);
      }
      const pid = new Set(pr.map((p) => p.id));
      for (const [id, f] of flying) if (!pid.has(id)) {
        group.remove(f.obj); flying.delete(id);
        const t = toThree(f.last.x, f.last.y, f.last.z);
        if (f.kind === "paint") { splat(f.last.x, f.last.y); o.fx.burst(18, t.x, t.y - 0.6, t.z, PAINT_HEX); } else o.fx.burst(10, t.x, t.y, t.z, DRONE_HEX);
      }
      for (const p of pr) {
        let f = flying.get(p.id);
        if (!f) {
          if (p.kind === "drone") { const d = makeDrone(); f = { obj: d.g, kind: "drone", last: { x: p.x, y: p.y, z: p.z }, yaw: 0, rotor: d.rotor }; }
          else f = { obj: new THREE.Mesh(ballGeo, ballMat), kind: "paint", last: { x: p.x, y: p.y, z: p.z }, yaw: 0, rotor: null };
          flying.set(p.id, f); group.add(f.obj);
        }
        const dx = num(p.x) - f.last.x, dy = num(p.y) - f.last.y;
        if (Math.hypot(dx, dy) > 0.05) f.yaw = Math.atan2(dy, dx);
        f.last = { x: num(p.x), y: num(p.y), z: num(p.z) };
        const t = toThree(f.last.x, f.last.y, f.last.z + (f.kind === "drone" ? Math.sin(clock * 9) * 0.06 : 0));
        f.obj.position.set(t.x, t.y, t.z);
        if (f.kind === "drone") { f.obj.rotation.y = f.yaw + Math.PI / 2; f.rotor.rotation.y = clock * 40; if (Math.random() < 0.5) o.fx.trail(t.x, t.y - 0.1, t.z, DRONE_HEX); }
        else o.fx.trail(t.x, t.y, t.z, PAINT_HEX);
      }
      for (let i = decals.length - 1; i >= 0; i--) {
        const d = decals[i];
        d.age += dt;
        const left = DECAL_T - d.age, s = Math.max(0, Math.min(1, left / 1.5));
        d.obj.scale.set(s, 1, s);
        if (left <= 0) { group.remove(d.obj); decals.splice(i, 1); }
      }
      for (let i = pulses.length - 1; i >= 0; i--) {
        const q = pulses[i];
        q.age += dt;
        const u = Math.min(1, q.age / PULSE_T), e = 1 - (1 - u) * (1 - u);
        q.mesh.scale.setScalar(0.5 + (BOOMBOX_R - 0.5) * e);
        q.mesh.material.opacity = 0.8 * (1 - u);
        if (u >= 1) { group.remove(q.mesh); q.mesh.material.dispose?.(); pulses.splice(i, 1); }
      }
    },
    dispose() {
      o.scene.remove(group);
      for (const q of pulses) q.mesh.material.dispose?.();
      pulses.length = 0; decals.length = 0; puddles.clear(); flying.clear();
      for (const x of owned) x.dispose?.();
    },
  };
}
