// @ts-check
// Co-Driver Rally in the 3D scene (rally.js): the dusk look with close fog for every team viewport (the co-driver is needed to read what the
// driver cannot see), warm headlight pools on the road, a turret on every kart with a laser sight for human co-drivers, and short tracers
// for `shot` events. Everything is a few meshes parented to the scene; the track and the karts are untouched.

import { THREE } from "./three.js";
import { toThree } from "./cam3d.js";

/** Dusk: fog ~48 m to black-blue, exposure down, no sky. Visibility (fog far) is what makes the co-driver necessary. */
export const DUSK = { fog: 0x0b0818, near: 4, far: 50, exposure: 0.22 };
export const TRACER_LIFE = 0.16, MAX_TRACERS = 12, BEAM_LEN = 34, BEAM_W = 11, LASER_LEN = 40;
/** Visibility in metres of the dusk fog (where the scene is 95 % fog). */
export const visibility = () => DUSK.near + (DUSK.far - DUSK.near) * 0.95;

const num = (/** @type {unknown} */ v, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** A headlight pool: bright at the kart, fading ahead, narrow near / wide far (canvas; null in tests). */
function beamTexture() {
  try {
    const c = document.createElement("canvas"); c.width = 128; c.height = 64;
    const g = c.getContext("2d");
    if (!g) return null;
    const grad = g.createLinearGradient(0, 0, 128, 0);
    grad.addColorStop(0, "rgba(255,244,210,.0)"); grad.addColorStop(0.12, "rgba(255,244,210,.85)"); grad.addColorStop(1, "rgba(255,236,190,0)");
    g.fillStyle = grad;
    g.beginPath(); g.moveTo(0, 26); g.lineTo(128, 0); g.lineTo(128, 64); g.lineTo(0, 38); g.closePath(); g.fill();
    const soft = g.createLinearGradient(0, 0, 0, 64);
    soft.addColorStop(0, "rgba(0,0,0,1)"); soft.addColorStop(0.22, "rgba(0,0,0,0)"); soft.addColorStop(0.78, "rgba(0,0,0,0)"); soft.addColorStop(1, "rgba(0,0,0,1)");
    g.globalCompositeOperation = "destination-out"; g.fillStyle = soft; g.fillRect(0, 0, 128, 64);
    return new THREE.CanvasTexture(c);
  } catch { return null; }
}

/** @param {{ scene: any, sky: { show(on: boolean): void }, renderer: any }} o */
export function createRally3d(o) {
  const root = new THREE.Group();
  o.scene.add(root);
  const beamGeo = new THREE.PlaneGeometry(BEAM_LEN, BEAM_W), beamMat = new THREE.MeshBasicMaterial({ map: beamTexture(), color: 0xfff1c8, transparent: true, opacity: 0.55,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const baseGeo = new THREE.CylinderGeometry(0.22, 0.28, 0.2, 10), barrelGeo = new THREE.BoxGeometry(1, 0.11, 0.11), tipGeo = new THREE.BoxGeometry(0.16, 0.14, 0.14);
  const metal = new THREE.MeshBasicMaterial({ color: 0x2a3140, fog: false }), tipMat = new THREE.MeshBasicMaterial({ color: 0xffb43b, fog: false });
  const laserGeo = new THREE.BoxGeometry(1, 0.035, 0.035), laserMat = new THREE.MeshBasicMaterial({ color: 0xff4a4a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const tracerGeo = new THREE.BoxGeometry(1, 0.09, 0.09);
  /** @type {Map<string, { g: any, beam: any, turret: any, laser: any }>} */ const rigs = new Map();
  /** @type {{ m: any, t: number }[]} */ const tracers = [];
  /** @type {{ color: number | undefined, near: number, far: number, bg: any, exposure: number } | null} */ let saved = null;
  /** A tracer's material (one per shot, as ever). @param {number} color */
  const tracerMaterial = (color) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  /** @type {any} */ let tracerProbe = null;

  /** @param {string} id */
  function rig(id) {
    let r = rigs.get(id);
    if (r) return r;
    const g = new THREE.Group(), beam = new THREE.Mesh(beamGeo, beamMat), turret = new THREE.Group();
    beam.rotation.x = -Math.PI / 2; beam.position.set(BEAM_LEN / 2 + 1, 0.16, 0); beam.renderOrder = 5; beam.frustumCulled = false;
    const base = new THREE.Mesh(baseGeo, metal), barrel = new THREE.Mesh(barrelGeo, metal), tip = new THREE.Mesh(tipGeo, tipMat), laser = new THREE.Mesh(laserGeo, laserMat);
    base.position.y = 0; barrel.position.set(0.5, 0.12, 0); tip.position.set(1.05, 0.12, 0);
    laser.scale.x = LASER_LEN; laser.position.set(1.1 + LASER_LEN / 2, 0.12, 0); laser.frustumCulled = false;
    turret.position.set(-0.55, 1.05, 0); turret.add(base, barrel, tip, laser);
    g.add(beam, turret); root.add(g);
    r = { g, beam, turret, laser }; rigs.set(id, r);
    return r;
  }

  return {
    group: root,
    /** The tracer's material before the first shot (see items3d probeMaterials). */
    probeMaterials() { return [(tracerProbe ??= tracerMaterial(0xffffff))]; },
    /** Place the rig of every rally kart. @param {any[]} list the interpolated karts @param {boolean} on rally race / countdown */
    sync(list, on) {
      const live = new Set(on ? list.filter((k) => k.team).map((k) => k.id) : []);
      for (const [id, r] of rigs) if (!live.has(id)) { root.remove(r.g); rigs.delete(id); }
      if (!on) return;
      for (const k of list) {
        if (!k.team) continue;
        const r = rig(k.id), p = toThree(num(k.x), num(k.y), num(k.z));
        r.g.position.set(p.x, p.y, p.z); r.g.rotation.y = num(k.h);
        r.turret.rotation.y = -num(k.team.aim); // + aim = clockwise from above = a negative turn about three.js up
        r.laser.visible = !k.team.coBot && !k.finished;
        r.g.visible = !(k.ghost);
      }
    },
    /** A `shot` event: a tracer from the muzzle along the aim for `d` metres. @param {any} ev @param {Map<string, any>} byId */
    event(ev, byId) {
      if (!ev || ev.t !== "shot") return;
      const k = byId.get(ev.id);
      if (!k) return;
      const aim = num(ev.aim), h = num(k.h) - aim, len = Math.max(1, Math.min(60, num(ev.d, 40)));
      const m = new THREE.Mesh(tracerGeo, tracerMaterial(ev.hit ? 0xffe08a : 0xffffff));
      const mx = num(k.x) + Math.cos(num(k.h)) * -0.55 + Math.cos(h) * (1.1 + len / 2), my = num(k.y) + Math.sin(num(k.h)) * -0.55 + Math.sin(h) * (1.1 + len / 2);
      const p = toThree(mx, my, num(k.z) + 1.15);
      m.position.set(p.x, p.y, p.z); m.scale.x = len; m.rotation.y = h; m.frustumCulled = false;
      root.add(m); tracers.push({ m, t: 0 });
      while (tracers.length > MAX_TRACERS) { const o2 = /** @type {{ m: any }} */ (tracers.shift()); root.remove(o2.m); o2.m.material.dispose(); }
    },
    /** Fade tracers. @param {number} dt */
    tick(dt) {
      for (let i = tracers.length - 1; i >= 0; i--) {
        const tr = tracers[i];
        tr.t += dt; tr.m.material.opacity = Math.max(0, 1 - tr.t / TRACER_LIFE);
        if (tr.t >= TRACER_LIFE) { root.remove(tr.m); tr.m.material.dispose(); tracers.splice(i, 1); }
      }
    },
    /** Switch the scene to dusk for the viewports about to draw (call `dayAgain` afterwards). */
    dusk() {
      const fog = o.scene.fog;
      saved = { color: fog?.color?.getHex?.(), near: fog?.near ?? 0, far: fog?.far ?? 0, bg: o.scene.background, exposure: o.renderer.toneMappingExposure };
      if (fog) { fog.color.setHex(DUSK.fog); fog.near = DUSK.near; fog.far = DUSK.far; }
      o.scene.background = new THREE.Color(DUSK.fog);
      o.renderer.toneMappingExposure = DUSK.exposure;
      o.sky.show(false);
    },
    dayAgain() {
      if (!saved) return;
      const fog = o.scene.fog;
      if (fog && saved.color !== undefined) { fog.color.setHex(saved.color); fog.near = saved.near; fog.far = saved.far; }
      o.scene.background = saved.bg; o.renderer.toneMappingExposure = saved.exposure;
      o.sky.show(true); saved = null;
    },
    dispose() {
      o.scene.remove(root);
      for (const tr of tracers) tr.m.material.dispose();
      tracerProbe?.dispose?.(); beamGeo.dispose(); beamMat.map?.dispose?.(); beamMat.dispose(); baseGeo.dispose(); barrelGeo.dispose(); tipGeo.dispose(); metal.dispose(); tipMat.dispose();
      laserGeo.dispose(); laserMat.dispose(); tracerGeo.dispose();
    },
  };
}
