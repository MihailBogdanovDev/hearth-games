// @ts-check
// Neon 3D (docs/26 §2): the spike's night court as a live three.js scene — skyline backdrop, glowing court
// texture, back wall with two neon strips, light poles with bulbs and additive glow, amber emissive goals with
// nets, hemisphere + two spot keys + rose/aqua rim lights, fog, and the ball with its blob shadow. Sized from the
// state's pitch (cam3d.sceneScale), not hard-coded. Shadows are decals, never shadow maps.
// Ported 1:1 from the spike page's court loop (hearth-art/spike/court2.html), parameterised on the court size.

import { THREE } from "./three.js";
import { sceneScale, BAR_M } from "./cam3d.js";

/** Court length of the spike's court (14 m deep); the dressing (poles, lights) is laid out for it and scaled to the real one. */
const SPIKE_L = 28, CELL = 0.18; // CELL: net mesh size in metres

/** @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} r @param {string} c @param {number} a */
function bokeh(g, x, y, r, c, a) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, c + Math.round(a * 255).toString(16).padStart(2, "0")); gr.addColorStop(1, c + "00");
  g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
}
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** @param {number} w @param {number} h @param {(g: CanvasRenderingContext2D, w: number, h: number) => void} f @param {boolean} [srgb] */
function canvasTex(w, h, f, srgb = true) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  f(/** @type {CanvasRenderingContext2D} */ (c.getContext("2d")), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const DISPLAY = "Impact, 'Arial Black', ui-sans-serif, sans-serif";
function skylineTex() {
  return canvasTex(2048, 640, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, "#070f26"); gr.addColorStop(0.55, "#0e2a52"); gr.addColorStop(1, "#0b3340");
    g.fillStyle = gr; g.fillRect(0, 0, w, h); seed = 11;
    bokeh(g, w * 0.78, h * 0.18, h * 0.55, "#FF3D8B", 0.22); bokeh(g, w * 0.2, h * 0.3, h * 0.5, "#46E3E8", 0.16); bokeh(g, w * 0.5, h * 0.4, h * 0.4, "#FFB43B", 0.07);
    for (let layer = 0; layer < 3; layer++) {
      let x = -10; const base = h * (0.78 + layer * 0.04), col = ["#0c1a3a", "#08122b", "#050b1c"][layer];
      while (x < w) {
        const bw = 50 + rnd() * 90, bh = h * (0.2 + rnd() * 0.38) * (1 - layer * 0.12);
        g.fillStyle = col; g.fillRect(x, base - bh, bw, bh + 90);
        for (let wy = base - bh + 12; wy < base - 10; wy += 16) for (let wx = x + 8; wx < x + bw - 10; wx += 14) {
          if (rnd() < 0.34 - layer * 0.08) { g.fillStyle = rnd() < 0.7 ? "rgba(255,180,59,.85)" : "rgba(70,227,232,.75)"; g.fillRect(wx, wy, 6, 8); }
        }
        x += bw + 4 + rnd() * 14;
      }
    }
    g.save(); g.shadowColor = "#FF3D8B"; g.shadowBlur = 26; g.strokeStyle = "#FF3D8B"; g.lineWidth = 5; g.strokeRect(w * 0.1, h * 0.2, w * 0.17, h * 0.08);
    g.shadowColor = "#46E3E8"; g.strokeStyle = "#46E3E8"; g.beginPath(); g.moveTo(w * 0.115, h * 0.33); g.lineTo(w * 0.255, h * 0.33); g.stroke(); g.restore();
    g.font = `700 34px ${DISPLAY}`; g.fillStyle = "#FF3D8B"; g.shadowColor = "#FF3D8B"; g.shadowBlur = 14; g.fillText("CUP", w * 0.12, h * 0.268);
  });
}

/** The court texture: the floor plane is (L+12) × (D+6) metres, the lines sit centred on it.
 * @param {{ L: number, D: number, goalW: number }} s */
function courtTex(s) {
  const pw = s.L + 12, ph = s.D + 6, W = 2048, H = Math.round((W * ph) / pw), m = W / pw;
  return canvasTex(W, H, (g, w, h) => {
    g.fillStyle = "#0b1f33"; g.fillRect(0, 0, w, h); seed = 3;
    for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${(60 + rnd() * 40) | 0},${(90 + rnd() * 50) | 0},${(120 + rnd() * 60) | 0},${0.03 + rnd() * 0.06})`; g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2); }
    bokeh(g, w * 0.25, h * 0.5, 260, "#46E3E8", 0.08); bokeh(g, w * 0.78, h * 0.46, 300, "#FF3D8B", 0.07);
    const cx = w / 2, cy = h / 2, cw = s.L * m, ch = s.D * m;
    g.lineWidth = 7; g.strokeStyle = "rgba(70,227,232,.9)"; g.shadowColor = "#46E3E8"; g.shadowBlur = 12;
    g.strokeRect(cx - cw / 2, cy - ch / 2, cw, ch);
    g.beginPath(); g.moveTo(cx, cy - ch / 2); g.lineTo(cx, cy + ch / 2); g.stroke();
    g.beginPath(); g.arc(cx, cy, 2.4 * m, 0, 7); g.stroke();
    g.strokeStyle = "rgba(255,180,59,.85)"; g.shadowColor = "#FFB43B";
    const bw = Math.min(s.D * 0.6, s.goalW * 2.1), bd = 4.2; // the amber boxes
    for (const side of [-1, 1]) g.strokeRect(side < 0 ? cx - cw / 2 : cx + cw / 2 - bd * m, cy - (bw / 2) * m, bd * m, bw * m);
    g.shadowBlur = 0; g.fillStyle = "rgba(255,61,139,.85)"; g.beginPath(); g.arc(cx, cy, 9, 0, 7); g.fill();
  });
}

function netTex() {
  return canvasTex(256, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.strokeStyle = "rgba(235,245,255,.55)"; g.lineWidth = 2;
    for (let x = 0; x <= w; x += 16) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    for (let y = 0; y <= h; y += 16) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  });
}
export function blobTex() {
  return canvasTex(64, 64, (g) => {
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30); gr.addColorStop(0, "rgba(0,0,0,.65)"); gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  }, false);
}
function ballTex() {
  return canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = "#f4f4f1"; g.fillRect(0, 0, w, h); g.fillStyle = "#17181e";
    for (let i = 0; i < 10; i++) {
      const x = (i % 5) * w / 5 + w / 10, y = i < 5 ? h * 0.3 : h * 0.72;
      g.beginPath(); for (let k = 0; k < 5; k++) { const a = (k / 5) * 6.283 - 1.57; g.lineTo(x + Math.cos(a) * 15, y + Math.sin(a) * 15); } g.fill();
    }
  });
}

/** Build the scene for a court of this size. Returns the scene and the few things the frame loop moves.
 * The set of lights and of shader variants never changes mid-match, in any look: three.js bakes the number of lights into every lit program, so a spotlight appearing mid-match recompiled every lit material
 * (a >1 s freeze at blackout start). So the three blackout spotlights stay visible and counted (intensity 0 when off), and the floor carries its emissive map from the start (the blackout's faint lines).
 * `opts.comic` only draws the meteor's target ring bolder.
 * @param {import("./cam3d.js").Dims} dims @param {{ comic?: boolean }} [opts] */
export function createCourt(dims, opts = {}) {
  const s = sceneScale(dims), { L, D } = s, sx = L / SPIKE_L;
  const wallZ = -(D / 2 + 1);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x08122b, 34, 95);

  const sky = new THREE.Mesh(new THREE.PlaneGeometry(190, 58), new THREE.MeshBasicMaterial({ map: skylineTex(), fog: false, toneMapped: false }));
  sky.material.userData.look = { sky: true }; // hints for the Comic look (inert otherwise): the skyline is the sky card, not a surface
  sky.position.set(0, 21, -(D / 2 + 30)); scene.add(sky);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(L + 12, D + 6), new THREE.MeshStandardMaterial({ map: courtTex(s), roughness: 0.55, metalness: 0.12 }));
  ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const out = new THREE.Mesh(new THREE.PlaneGeometry(200, 120), new THREE.MeshStandardMaterial({ color: 0x08162a, roughness: 0.9 }));
  out.rotation.x = -Math.PI / 2; out.position.y = -0.02; scene.add(out);

  const hemi = new THREE.HemisphereLight(0x7f95d8, 0x1a2140, 1.05);
  scene.add(hemi);
  const key = new THREE.SpotLight(0xffe6b8, 1500, 70, 0.62, 0.55, 1.6); key.position.set(-9 * sx, 12, D / 2 + 2); key.target.position.set(0, 0, 0); scene.add(key, key.target);
  const key2 = new THREE.SpotLight(0xffd7a0, 1200, 70, 0.62, 0.55, 1.6); key2.position.set(10 * sx, 12, D / 2 + 2); key2.target.position.set(6 * sx, 0, 0); scene.add(key2, key2.target);
  // fill keys over the two ends: the spike's camera never left the middle, a match visits the goals
  const fillL = new THREE.SpotLight(0xffe6b8, 1100, 70, 0.62, 0.55, 1.6); fillL.position.set(-L * 0.4, 12, D / 2 + 2); fillL.target.position.set(-L * 0.4, 0, 0); scene.add(fillL, fillL.target);
  const fillR = new THREE.SpotLight(0xffd7a0, 1100, 70, 0.62, 0.55, 1.6); fillR.position.set(L * 0.4, 12, D / 2 + 2); fillR.target.position.set(L * 0.4, 0, 0); scene.add(fillR, fillR.target);
  const rimL = new THREE.PointLight(0xFF3D8B, 80, 34, 1.6); rimL.position.set(-5 * sx, 3.2, wallZ - 1); scene.add(rimL);
  const rimR = new THREE.PointLight(0x46E3E8, 90, 34, 1.6); rimR.position.set(8 * sx, 3.2, wallZ - 1); scene.add(rimR);

  /** Everything the blackout dims, with its normal level (Street Events). @type {{ l: any, base: number, floor: number }[]} */
  const dimmable = [{ l: hemi, base: 1.05, floor: 0.06 }, { l: key, base: 1500, floor: 0.01 }, { l: key2, base: 1200, floor: 0.01 }, { l: fillL, base: 1100, floor: 0.01 }, { l: fillR, base: 1100, floor: 0.01 }, { l: rimL, base: 80, floor: 0.05 }, { l: rimR, base: 90, floor: 0.05 }];

  // back wall + the two neon strips
  const wall = new THREE.Mesh(new THREE.BoxGeometry(L + 6, 1.1, 0.3), new THREE.MeshStandardMaterial({ color: 0x0d1a36, roughness: 0.8 }));
  wall.position.set(0, 0.55, wallZ); scene.add(wall);
  const rose = new THREE.Mesh(new THREE.BoxGeometry(L + 6, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: 0xFF3D8B, toneMapped: false }));
  rose.material.userData.look = { glow: true };
  rose.position.set(0, 1.14, wallZ + 0.1); scene.add(rose);
  const aqua = new THREE.Mesh(new THREE.BoxGeometry(L + 6, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: 0x46E3E8, toneMapped: false }));
  aqua.material.userData.look = { glow: true };
  aqua.position.set(0, 1.26, wallZ + 0.1); scene.add(aqua);

  // light poles with a warm bulb and an additive glow
  /** @type {any[]} */ const poleGlow = [];
  /** @type {{ m: any, c: any }[]} */ const dimColors = [];
  const glowTex = canvasTex(128, 128, (g) => bokeh(g, 64, 64, 60, "#FFB43B", 0.9), true);
  for (const x of [-(L / 2 + 1), L / 2 + 1, -5 * sx, 5 * sx]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 7.5, 8), new THREE.MeshStandardMaterial({ color: 0x111a33, roughness: 0.7 }));
    p.position.set(x, 3.75, wallZ - 0.4); scene.add(p);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 8), new THREE.MeshBasicMaterial({ color: 0xFFD78A, toneMapped: false }));
    b.material.userData.look = { glow: true };
    b.position.set(x, 7.6, wallZ - 0.1); scene.add(b);
    const gl = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    gl.scale.set(3.4, 3.4, 1); gl.position.copy(b.position); scene.add(gl);
    poleGlow.push(gl.material); dimColors.push({ m: b.material, c: b.material.color.clone() });
  }

  // goals: amber emissive frames with a net (the back net can ripple)
  const goalMat = new THREE.MeshStandardMaterial({ color: 0xFFB43B, emissive: 0xFFB43B, emissiveIntensity: 0.5, roughness: 0.4 });
  goalMat.userData.look = { glow: true };
  const net = netTex();
  const H = BAR_M, gw = s.goalW / 2, gd = s.depth;
  /** @type {Record<string, { back: any, x: number }>} */ const nets = {};
  /** @type {any[]} */ const goalGroups = [];
  /** @param {number} dir */
  function goal(dir) {
    const g = new THREE.Group();
    const add = (/** @type {number} */ w, /** @type {number} */ h, /** @type {number} */ d, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), goalMat); m.position.set(x, y, z); g.add(m);
    };
    add(0.1, H, 0.1, 0, H / 2, -gw); add(0.1, H, 0.1, 0, H / 2, gw); add(0.1, 0.1, s.goalW, 0, H, 0);
    add(gd, 0.07, 0.07, (gd / 2) * dir, H, -gw); add(gd, 0.07, 0.07, (gd / 2) * dir, H, gw);
    const nm = (/** @type {number} */ w, /** @type {number} */ h) => { // a net whose cells stay ~18 cm however big the panel is
      const t = net.clone(); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(w / CELL / 16, h / CELL / 8); t.needsUpdate = true;
      return new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false });
    };
    const back = new THREE.Mesh(new THREE.PlaneGeometry(s.goalW, H), nm(s.goalW, H)); back.position.set(gd * dir, H / 2, 0); back.rotation.y = Math.PI / 2; g.add(back);
    for (const z of [-gw, gw]) { const sd = new THREE.Mesh(new THREE.PlaneGeometry(gd, H), nm(gd, H)); sd.position.set((gd / 2) * dir, H / 2, z); g.add(sd); }
    const top = new THREE.Mesh(new THREE.PlaneGeometry(gd, s.goalW).rotateX(Math.PI / 2), nm(gd, s.goalW)); top.position.set((gd / 2) * dir, H, 0); g.add(top);
    g.position.x = dir * (L / 2); scene.add(g); goalGroups.push(g);
    nets[dir > 0 ? "right" : "left"] = { back, x: back.position.x };
  }
  goal(1); goal(-1);

  // the ball and its blob shadow
  const R = 0.18;
  const ball = new THREE.Mesh(new THREE.SphereGeometry(R, 20, 14), new THREE.MeshStandardMaterial({ map: ballTex(), roughness: 0.5, emissive: 0x9fd8ff, emissiveIntensity: 0 }));
  ball.material.userData.look = { emit: 0.45 }; // the blackout's emissive glow must not wash the pattern out
  scene.add(ball);
  const ballLight = new THREE.PointLight(0xbfe4ff, 0, 11, 1.5); scene.add(ballLight); // the only light on the court in a blackout
  const blob = blobTex();
  const ballShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false }));
  ballShadow.material.userData.look = { soft: true };
  ballShadow.rotation.x = -Math.PI / 2; ballShadow.position.y = 0.01; scene.add(ballShadow);

  const axis = new THREE.Vector3();

  // ---- Street Events (events.js): blackout, spotlights, meteors, big goals ----
  const trailMat = () => new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: 0xaee0ff, opacity: 0 });
  const trail = Array.from({ length: 9 }, () => { const sp = new THREE.Sprite(trailMat()); sp.visible = false; scene.add(sp); return sp; });
  /** @type {{ x: number, y: number, z: number }[]} */ const trailPts = [];
  let trailT = 0, dark = 0, goalKw = 1, goalKh = 1, goalPulse = 0;
  const spotTex = canvasTex(128, 128, (g) => bokeh(g, 64, 64, 62, "#FFF2D0", 0.95), true);
  const SPOT_N = 3, SPOT_H = 11, SPOT_ANG = 0.3, SPOT_R = SPOT_H * Math.tan(SPOT_ANG) * 0.8;
  const spots = Array.from({ length: SPOT_N }, () => {
    const light = new THREE.SpotLight(0xfff1d0, 0, 40, SPOT_ANG, 0.55, 1.4); light.position.set(0, SPOT_H, 0); light.target.position.set(0, 0, 0);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(SPOT_R, 36), new THREE.MeshBasicMaterial({ map: spotTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, toneMapped: false }));
    pool.rotation.x = -Math.PI / 2; pool.position.y = 0.03;
    const beam = new THREE.Mesh(new THREE.ConeGeometry(SPOT_R * 0.95, SPOT_H, 28, 1, true), new THREE.MeshBasicMaterial({ color: 0xfff1d0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, side: THREE.FrontSide, toneMapped: false }));
    beam.position.y = SPOT_H / 2;
    light.visible = true; pool.visible = beam.visible = false;
    scene.add(light, light.target, pool, beam);
    return { light, pool, beam };
  });
  const MET_N = 6, ringGeo = new THREE.RingGeometry(opts.comic ? 0.8 : 0.93, 1, 56), discGeo = new THREE.CircleGeometry(1, 40);
  const meteors = Array.from({ length: MET_N }, () => {
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xff7a2a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    const disc = new THREE.Mesh(discGeo, new THREE.MeshBasicMaterial({ color: 0xff3a1a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    disc.material.userData.look = { glow: true, normal: true }; // the Comic look draws the target's fill as a plain translucent red, which reads on its lifted floor (additive would not)
    for (const m of [ring, disc]) { m.rotation.x = -Math.PI / 2; m.position.y = 0.04; m.visible = false; scene.add(m); }
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.5, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffe9a8, toneMapped: false })); core.visible = false; core.material.userData.look = { glow: true }; scene.add(core);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: 0xff7a2a })); glow.visible = false; scene.add(glow);
    const tail = Array.from({ length: 6 }, () => { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: 0xff5a1a })); sp.visible = false; scene.add(sp); return sp; });
    return { ring, disc, core, glow, tail };
  });
  /** Blasts: a flash light, a shock ring and a scorch, for ~0.6 s / 3 s. @type {{ x: number, z: number, t: number }[]} */ const blasts = [];
  const flashLight = new THREE.PointLight(0xff9a40, 0, 30, 1.3); scene.add(flashLight);
  const BLAST_N = 4;
  const shocks = Array.from({ length: BLAST_N }, () => {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffc27a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false }));
    const scorch = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: blob, transparent: true, opacity: 0, depthWrite: false }));
    scorch.material.userData.look = { soft: true };
    for (const m of [ring, scorch]) { m.rotation.x = -Math.PI / 2; m.visible = false; scene.add(m); }
    ring.position.y = 0.05; scorch.position.y = 0.035;
    return { ring, scorch };
  });
  const ground0 = ground.material, skyMat = sky.material, fog0 = scene.fog.color.clone(), fogDark = new THREE.Color(0x02040a);
  ground0.emissiveMap = ground0.map; // (the emissive colour is black until a blackout: nothing changes, but the program already has the map)
  for (const m of [rose.material, aqua.material]) dimColors.push({ m, c: m.color.clone() });

  return {
    scene, scale: s, blob, ball, R,
    /** What perf.js (?perf=1) groups as "ball" and as "fx": the ball and its shadow; the ball trail, spotlight pools and beams, meteors, blasts. */
    ballNodes: [ball, ballShadow],
    fxNodes: [...trail, ...spots.flatMap((sp) => [sp.pool, sp.beam]), ...meteors.flatMap((m) => [m.ring, m.disc, m.core, m.glow, ...m.tail]), ...shocks.flatMap((sh) => [sh.ring, sh.scorch])],
    /** The Street Events look for this frame; scene units (metres). `dark` 0..1 is the blackout; `spots` [{x, z, a}] ceiling spotlights with
     * their snap-on / fade alpha; `meteors` [{x, z, u}] u 0..1 is the warning's progress (impact at 1); `goal` the width / height multipliers.
     * @param {{ dark: number, spots: { x: number, z: number, a: number }[], meteors: { x: number, z: number, u: number }[], goal: { w: number, h: number }, dt: number, rad: number }} f */
    setEvent(f) {
      const d = Math.max(0, Math.min(1, f.dark));
      if (Math.abs(d - dark) > 1e-3 || d === 0) {
        dark = d;
        for (const o of dimmable) o.l.intensity = o.base * (1 - d * (1 - o.floor));
        scene.fog.color.copy(fog0).lerp(fogDark, d);
        skyMat.color.setScalar(1 - d * 0.88);
        for (const t of dimColors) t.m.color.copy(t.c).multiplyScalar(1 - d * 0.82);
        for (const m of poleGlow) m.opacity = 1 - d * 0.9;
        ground0.emissiveMap = ground0.map; ground0.emissive.setHex(0xffffff); ground0.emissiveIntensity = d * 0.09; // the lines stay faintly there
        ball.material.emissiveIntensity = d * 1.7; ballLight.intensity = d * 34;
      }
      // spotlights
      spots.forEach((sp, i) => {
        const o = f.spots[i], on = !!o && o.a > 0.01;
        sp.pool.visible = sp.beam.visible = on;
        if (!on) { sp.light.intensity = 0; return; }
        sp.light.position.set(o.x, SPOT_H, o.z); sp.light.target.position.set(o.x, 0, o.z);
        sp.light.intensity = 1700 * o.a; sp.pool.position.x = o.x; sp.pool.position.z = o.z; sp.pool.material.opacity = 0.4 * o.a;
        sp.beam.position.x = o.x; sp.beam.position.z = o.z; sp.beam.material.opacity = 0.045 * o.a;
      });
      // meteors: a growing target circle on the ground and a fireball falling down a slanted line
      meteors.forEach((mt, i) => {
        const o = f.meteors[i], on = !!o;
        for (const m of [mt.ring, mt.disc, mt.core, mt.glow, ...mt.tail]) m.visible = on;
        if (!on) return;
        const u = Math.max(0, Math.min(1, o.u)), grow = 0.3 + 0.7 * (1 - Math.pow(1 - u, 2)), pulse = 0.65 + 0.35 * Math.sin(u * 38);
        for (const m of [mt.ring, mt.disc]) { m.position.x = o.x; m.position.z = o.z; m.scale.setScalar(f.rad * grow); }
        mt.ring.material.opacity = 0.55 + 0.45 * pulse; mt.disc.material.opacity = 0.1 + 0.28 * u * pulse;
        const at = (/** @type {number} */ v) => ({ x: o.x - (1 - v) * 11, y: 0.3 + (1 - v) * 26, z: o.z - (1 - v) * 7 });
        const p = at(u);
        mt.core.position.set(p.x, p.y, p.z); mt.core.scale.setScalar(0.7 + 0.7 * u);
        mt.glow.position.set(p.x, p.y, p.z); mt.glow.scale.setScalar(3.4 + 2.6 * u);
        mt.tail.forEach((sp, j) => { const q = at(Math.max(0, u - 0.018 * (j + 1))); sp.position.set(q.x, q.y, q.z); sp.scale.setScalar(2.4 - j * 0.28); sp.material.opacity = 0.7 - j * 0.1; });
      });
      // blasts: age, flash light, shock ring, scorch
      for (let i = blasts.length - 1; i >= 0; i--) { blasts[i].t += f.dt; if (blasts[i].t > 3) blasts.splice(i, 1); }
      let fl = 0;
      shocks.forEach((sh, i) => {
        const b = blasts[blasts.length - 1 - i], on = !!b;
        sh.ring.visible = sh.scorch.visible = on;
        if (!on) return;
        const t = b.t, r = f.rad * (0.35 + 1.5 * Math.min(1, t / 0.45));
        sh.ring.position.x = sh.scorch.position.x = b.x; sh.ring.position.z = sh.scorch.position.z = b.z;
        sh.ring.scale.setScalar(r); sh.ring.material.opacity = Math.max(0, 0.9 - t * 2.2);
        sh.scorch.scale.setScalar(f.rad * 1.05); sh.scorch.material.opacity = 0.75 * Math.max(0, 1 - t / 3);
        if (t < 0.4) { fl = Math.max(fl, (1 - t / 0.4) * 3200); flashLight.position.set(b.x, 3, b.z); }
      });
      flashLight.intensity = fl;
      // big goals: ease toward the sim's size; the frame glows hotter while it is big or changing
      const k = Math.min(1, f.dt * 9);
      goalPulse = Math.min(1, Math.abs(f.goal.w - goalKw) * 7);
      goalKw += (f.goal.w - goalKw) * k; goalKh += (f.goal.h - goalKh) * k;
      for (const g of goalGroups) g.scale.set(1, goalKh, goalKw);
      goalMat.emissiveIntensity = 0.5 + 0.9 * (goalKw - 1) + 1.1 * goalPulse;
      goalMat.color.setHex(goalPulse > 0.05 || goalKw > 1.05 ? 0xFFD27A : 0xFFB43B);
    },
    /** A meteor landed (scene metres). @param {number} x @param {number} z */
    impact(x, z) { blasts.push({ x, z, t: 0 }); if (blasts.length > 8) blasts.shift(); },
    /** The size the goals are drawn at right now (multipliers). */
    goalScale: () => ({ w: goalKw, h: goalKh }),
    /** Put the ball at a scene position (centre height included), roll it along its velocity.
     * @param {{ x: number, y: number, z: number }} p @param {{ x: number, z: number }} v m/s @param {number} dt */
    setBall(p, v, dt) {
      ball.position.set(p.x, p.y, p.z);
      const sp = Math.hypot(v.x, v.z);
      if (sp > 0.05 && dt > 0) { axis.set(v.z, 0, -v.x).normalize(); ball.rotateOnWorldAxis(axis, (sp * dt) / R); }
      const h = Math.max(0, p.y - R);
      ballShadow.position.x = p.x; ballShadow.position.z = p.z;
      ballShadow.scale.setScalar(1 + h * 0.8);
      ballShadow.material.opacity = Math.max(0.2, Math.min(1, 1 - h * 0.5));
      ballLight.position.set(p.x, p.y + 0.25, p.z);
      if (dark > 0.05 && dt > 0) { // a faint comet tail while the lights are out
        trailT += dt;
        if (trailT > 0.035) { trailT = 0; trailPts.unshift({ x: p.x, y: p.y, z: p.z }); if (trailPts.length > trail.length) trailPts.pop(); }
      } else trailPts.length = 0;
      trail.forEach((sp, i) => {
        const q = trailPts[i + 1];
        sp.visible = !!q;
        if (q) { sp.position.set(q.x, q.y, q.z); sp.scale.setScalar(0.55 - i * 0.04); sp.material.opacity = dark * 0.3 * (1 - i / trail.length); }
      });
    },
    /** Wobble a goal's back net: `amp` metres, `t` seconds. @param {"left" | "right"} side @param {number} amp @param {number} t */
    ripple(side, amp, t) {
      const n = nets[side];
      if (n) n.back.position.x = n.x + Math.sin(t * 25) * amp * (side === "left" ? -1 : 1);
    },
    dispose() {
      scene.traverse((/** @type {any} */ o) => {
        if (o.geometry) o.geometry.dispose();
        const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of ms) { if (m.map) m.map.dispose(); m.dispose(); }
      });
      blob.dispose();
    },
  };
}
