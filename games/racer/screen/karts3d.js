// @ts-check
// Kart actors (docs/29 §7): one per kart from assets/karts/kart_street.glb (cloned; `paint` recoloured to the kart colour,
// `glow` too at night; wheel_FL/FR/RL/RR empties spin by speed and the front pair steer; `underglow` plane at night; the
// chassis tilts with the road's bank and pitch, rolls into drifts and bounces on landing), with the crew skin from
// assets/crew3d/<driver>_skin.glb (six animals, docs/25 §1b; `tail_kart` shown, `tail` hidden) seated on the `seat` empty in a pose built in code (three.js strips the dots from bone
// names: DEF-thigh.L → DEF-thighL). Body leans with steering and drift, the head turns to the nearest kart behind.
// An AnimationMixer per driver (crew3d.js) plays the upper-body one-shots and finish/podium holds over the seated pose.

import { THREE } from "./three.js";
import { toThree } from "./cam3d.js";
import { holdFor } from "./crew-clips.js";
import { buildCrewClips, createCrew } from "./crew3d.js";
import { loadSkin } from "./crew-pick.js";
import { crewMaterial, isCrewMaterial } from "./crew-glsl.js";
import { createSprings } from "./spring.js";

export const BOT_GREY = "#8A8F9E";
export const DRIVERS = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
/** Seated pose offsets (radians) from the rest pose; tuned in the concept preview. */
export const POSE = { thigh: -1.45, thighOut: 0.12, shin: 1.35, arm: 1.6, armIn: -0.6, armTwist: 0, fore: -0.2, spine: -0.15 };
/** One scale for every skin (docs/25 §1b): the rig is 1.8 m tall, so tails, Silk's neck and Dart's 0.8 squash keep their designed size. */
const DRIVER_HEIGHT = 1.6, RIG_HEIGHT = 1.8, DRIVER_SCALE = DRIVER_HEIGHT / RIG_HEIGHT, WHEEL_R = 0.28, MAX_STEER = 0.45, HEAD_RANGE = 1.1, HEAD_DIST = 30, LEAN_STEER = 0.12, LEAN_DRIFT = 0.18;
const SKIN_MARGIN = 1.6, HIP_ABOVE_SEAT = 0.12, SPRING_K = 140, SPRING_C = 10, DRIFT_ROLL = 0.06;
const WHEELS = ["wheel_FL", "wheel_FR", "wheel_RL", "wheel_RR"];

/** @param {number} a @param {number} b @param {number} t */
const lerp = (a, b, t) => a + (b - a) * t;
/** Frame-rate independent smoothing. @param {number} rate @param {number} dt */
const sm = (rate, dt) => 1 - Math.exp(-rate * dt);
/** @param {unknown} v @param {number} [d] */
const num = (v, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** The racer shows `tail_kart` and hides `tail` (docs/25 §1b). By node name on any node: a multi-material mesh loads as a Group `tail` with children.
 * @param {any} root */
export function setTails(root) {
  root.traverse?.((/** @type {any} */ n) => { if (n.name === "tail") n.visible = false; else if (n.name === "tail_kart") n.visible = true; });
}

/** Load the kart and the six crew skins. @param {string} base folder URL of assets/ (trailing slash) @param {"v1" | "v2"} [crew] the skins (crew-pick.js) */
export async function loadKartAssets(base, crew = "v1") {
  const loader = new THREE.GLTFLoader();
  const get = (/** @type {string} */ f) => loader.loadAsync(new URL(f, base).href);
  const [kart, anims, celebrate, ...skins] = await Promise.all([get("karts/kart_street.glb"), get("crew3d/anims.glb").catch(() => ({ animations: [] })), // no clips: the drivers just stay seated
    get("crew3d/celebrate.glb").catch((/** @type {any} */ err) => { console.warn("racer: celebrate.glb failed to load, drivers cheer with MX_Cheer.", err instanceof Error ? err.message : err); return { animations: [] }; }), // optional (docs/32 §8)
    ...DRIVERS.map((d) => loadSkin(get, d, crew))]);
  const list = (/** @type {any} */ g) => (Array.isArray(g?.animations) ? g.animations : []);
  return { kart, skins: Object.fromEntries(DRIVERS.map((d, i) => [d, skins[i]])), anims: [...list(anims), ...list(celebrate)] };
}

/** Pure: which kart is nearest behind `me` within HEAD_DIST, as a head yaw in radians (0 = looking ahead, + = left; clamped), else 0.
 * @param {{ x: number, y: number, h: number, id: string }} me @param {{ x: number, y: number, id: string }[]} all */
export function headTurn(me, all) {
  let best = null, bd = HEAD_DIST;
  for (const o of all) {
    if (o.id === me.id) continue;
    const dx = o.x - me.x, dy = o.y - me.y, d = Math.hypot(dx, dy);
    if (d >= bd) continue;
    const rel = Math.atan2(Math.sin(Math.atan2(dy, dx) - me.h), Math.cos(Math.atan2(dy, dx) - me.h)); // 0 ahead, + left
    if (Math.abs(rel) > Math.PI / 2) { best = rel; bd = d; } // behind
  }
  if (best === null) return 0;
  const side = Math.sign(best) || 1, behind = Math.PI - Math.abs(best); // 0 = straight behind
  return side * Math.min(HEAD_RANGE, HEAD_RANGE * (1 - behind / (Math.PI / 2)) + 0.5 * HEAD_RANGE);
}

/** Skinned meshes are culled by a bounding sphere three.js computes once, from whatever pose the skeleton has at that moment: a sphere taken
 * from the bind pose cuts off a seated, waving driver. Give each one a sphere that holds the seated pose, the bind pose and every upper-body clip
 * (measured over every clip, lean and head turn, the worst vertex is 1.0 m past the bind-and-seated sphere; `margin` is in rig units, 1.8 m tall, so 1.6 keeps 60% headroom). Call after the pose, so the skeleton is posed.
 * @param {any} root a cloned skin @param {number} [margin] */
export function setSkinBounds(root, margin = SKIN_MARGIN) {
  root.updateMatrixWorld?.(true);
  root.traverse?.((/** @type {any} */ n) => {
    if (!n.isSkinnedMesh) return;
    n.computeBoundingSphere();
    const posed = n.boundingSphere.clone();
    if (!n.geometry.boundingSphere) n.geometry.computeBoundingSphere();
    const bind = n.geometry.boundingSphere;
    posed.radius = Math.max(posed.radius, posed.center.distanceTo(bind.center) + bind.radius) + margin;
    n.boundingSphere = posed; n.boundingBox = null;
    n.frustumCulled = true;
  });
}

/** Free a removed actor's GPU leftovers: every cloned skeleton owns a bone texture that nothing else would ever dispose (a rebuild per track look,
 * driver switch or field change leaked ~90 textures for six karts). Geometry, materials and the palette are shared and stay. @param {{ actor: any, driver: any, mixer: any }} a */
export function releaseActor(a) {
  a.mixer?.stopAllAction?.(); a.mixer?.uncacheRoot?.(a.driver);
  a.actor.traverse?.((/** @type {any} */ n) => { if (n.isSkinnedMesh) n.skeleton?.dispose?.(); });
}

/** Shared per-colour materials so eight karts do not make eight copies. */
function makePalette() {
  /** @type {Map<string, any>} */ const cache = new Map();
  return {
    /** @param {string} key @param {() => any} make */
    get(key, make) { let m = cache.get(key); if (!m) { m = make(); cache.set(key, m); } return m; },
    dispose() { for (const m of cache.values()) m.dispose?.(); cache.clear(); },
  };
}

/** The seated pose on a rest-posed crew skin: offsets from each bone's rest rotation (`userData.rest`). The skins face +Z like the
 * kart's nose; the arm signs are the ones that reach FORWARD to the wheel (a sign flip once threw them to the rear).
 * @param {Record<string, any>} bones @param {typeof POSE} P */
export function seatPose(bones, P) {
  const e = new THREE.Euler(), q = new THREE.Quaternion();
  const R = (/** @type {string} */ n, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => { const b = bones[n]; if (b) b.quaternion.copy(b.userData.rest).multiply(q.setFromEuler(e.set(x, y, z))); };
  R("DEF-thighL", P.thigh, 0, P.thighOut); R("DEF-thighR", P.thigh, 0, -P.thighOut);
  R("DEF-shinL", P.shin, 0, 0); R("DEF-shinR", P.shin, 0, 0);
  R("DEF-upper_armL", P.arm, P.armTwist, P.armIn); R("DEF-upper_armR", P.arm, -P.armTwist, -P.armIn);
  R("DEF-forearmL", P.fore, 0, 0); R("DEF-forearmR", P.fore, 0, 0);
  R("DEF-spine001", P.spine, 0, 0);
}

/** @param {any} assets { kart, skins, anims } @param {{ scene: any, night: boolean }} o */
export function createKarts(assets, o) {
  const palette = makePalette();
  /** One clip map per driver (its own celebration inside), made on first use. @type {Map<string, Map<string, any>>} */
  const clipMaps = new Map();
  const clipsFor = (/** @type {string} */ n) => { let m = clipMaps.get(n); if (!m) clipMaps.set(n, m = buildCrewClips(assets.anims || [], n)); return m; };
  let night = o.night;
  const root = new THREE.Group();
  o.scene.add(root);
  const underGeo = new THREE.PlaneGeometry(1.7, 2.8);
  const blobGeo = new THREE.PlaneGeometry(2.4, 3.2);
  const blobMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false, map: blobTexture() });
  /** @type {Map<string, ReturnType<typeof makeActor>>} */
  const actors = new Map();

  /** @param {any} src @param {string} slot @param {string} hex */
  const recolour = (src, slot, hex) => palette.get(`${slot}:${hex}:${night}`, () => { const m = src.clone(); m.color.set(hex); if (slot === "glow") m.emissive?.set(hex); else if (night && m.emissive) { m.emissive.set(hex); m.emissiveIntensity = 0.3; } return m; });

  /** The skin a kart wants right now: its colour and crew driver (an actor is rebuilt when either, or the night palette, changes).
   * @param {any} k */
  function wantOf(k) {
    return {
      color: k.human === false || k.bot ? BOT_GREY : String(k.color || BOT_GREY),
      name: DRIVERS.includes(k.driver) ? String(k.driver) : DRIVERS[Math.abs(hashId(k.id)) % DRIVERS.length],
    };
  }

  /** @param {any} k */
  function makeActor(k) {
    const { color, name } = wantOf(k);
    const body = THREE.cloneSkinned(assets.kart.scene);
    /** @type {Record<string, any>} */ const wheel = {};
    /** @type {any[]} */ const spinners = [];
    body.traverse?.((/** @type {any} */ n) => {
      if (n.isMesh) {
        const swap = (/** @type {any} */ m) => (m.name === "paint" ? recolour(m, "paint", color) : m.name === "glow" && night ? recolour(m, "glow", color) : m);
        n.material = Array.isArray(n.material) ? n.material.map(swap) : swap(n.material);
      }
      if (WHEELS.includes(n.name)) wheel[n.name] = n;
    });
    for (const n of Object.values(wheel)) for (const c of n.children || []) spinners.push(c);
    const tilt = new THREE.Group(), sway = new THREE.Group(), actor = new THREE.Group();
    sway.add(body); tilt.add(sway); actor.add(tilt);
    const seatNode = body.getObjectByName?.("seat"), glowNode = body.getObjectByName?.("underglow");
    const under = new THREE.Mesh(underGeo, recolourUnder(color));
    under.rotation.x = -Math.PI / 2; under.visible = night;
    (glowNode && glowNode.isObject3D ? glowNode : body).add(under);
    const blob = new THREE.Mesh(blobGeo, blobMat);
    blob.rotation.x = -Math.PI / 2;
    root.add(actor, blob);

    // ---- the crew driver ----
    const skin = assets.skins[name], driver = THREE.cloneSkinned(skin.scene);
    /** @type {Record<string, any>} */ const bones = {};
    driver.traverse?.((/** @type {any} */ n) => {
      if (n.isBone) { bones[n.name] = n; n.userData.rest = n.quaternion.clone(); }
    });
    // GLTFLoader binds skinned meshes with an identity matrix, so a skin's own Rig node scale (Dart: 1.12/0.8/1.12) never reaches the mesh.
    // Re-bind to the real world matrix at identity root scale (same fix as Couch Cup prepChar), then scale the driver node.
    driver.updateMatrixWorld?.(true);
    driver.traverse?.((/** @type {any} */ n) => { if (n.isSkinnedMesh) n.bind(n.skeleton, n.matrixWorld); });
    driver.traverse?.((/** @type {any} */ n) => { if (n.isMesh && isCrewMaterial(n.material)) crewMaterial(n.material); }); // one-material skins: kit/region attributes (the shared source material, idempotent; the racer never tints)
    setTails(driver);
    const springs = createSprings(driver, name, { tails: false });   // Silk's neck (the racer hides `tail`); null for a skin without SPR_ bones. Before the scale, the seated pose and the first mixer update: it reads the bind pose
    driver.scale.setScalar(DRIVER_SCALE); // on this node, so the skin's own Rig node scale (Dart's 1.12/0.8/1.12) survives underneath
    seatPose(bones, POSE);
    setSkinBounds(driver);   // after the pose: culling stays on, with bounds that hold for every clip
    sway.add(driver);
    // hips on the seat: seat the rest-posed driver at the origin, read where the hip bone lands (world position, so the driver and Rig scales count), shift by the difference
    const seatP = seatNode ? { x: num(seatNode.position?.x), y: num(seatNode.position?.y, 0.35), z: num(seatNode.position?.z, -0.32) } : { x: 0, y: 0.35, z: -0.32 };
    driver.position.set(0, 0, 0);
    actor.updateMatrixWorld(true);
    const hip = new THREE.Vector3();
    if (bones["DEF-hips"]) { bones["DEF-hips"].getWorldPosition(hip); sway.worldToLocal(hip); driver.position.set(seatP.x - num(hip.x), seatP.y + HIP_ABOVE_SEAT - num(hip.y), seatP.z - num(hip.z)); }
    else driver.position.set(seatP.x, seatP.y, seatP.z);
    const mixer = new THREE.AnimationMixer(driver), crew = createCrew(mixer, clipsFor(name));

    return {
      id: k.id, color, name, night, actor, tilt, sway, blob, under, wheel, spinners, bones, driver, mixer, crew, wasSpin: false, springs, pinned: false,
      spin: 0, steer: 0, roll: 0, pitch: 0, lean: 0, head: 0, bounce: 0, bounceV: 0, wasAir: false, groundY: num(k.z), vz: 0, snapped: false,
    };
  }

  /** @param {string} color */
  function recolourUnder(color) {
    return palette.get(`under:${color}`, () => new THREE.MeshBasicMaterial({ color, map: glowTexture(), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
  }

  /** The torso leans and the head turns on top of the seated pose. @param {ReturnType<typeof makeActor>} a */
  function applyUpper(a) {
    const chest = a.bones["DEF-spine003"], head = a.bones["DEF-head"];
    if (chest) { chest.quaternion.copy(chest.userData.rest); chest.rotateZ(a.lean); }
    if (head) { head.quaternion.copy(head.userData.rest); head.rotateY(a.head); }
  }

  return {
    root, actors,
    get night() { return night; },
    /** A one-shot clip for a driver (a CLIPS key from crew-clips.js). @param {string} id @param {string} clip */
    cue(id, clip) { actors.get(id)?.crew.shot(clip); },
    /** Milliseconds the spring solvers took in the last sync, all drivers (the renderer's stats.springMs). */
    springMs() { let t = 0; for (const a of actors.values()) t += a.springs ? a.springs.ms : 0; return t; },
    /** @param {boolean} on */
    setNight(on) { night = on; for (const a of actors.values()) a.under.visible = on; },
    /** One frame: create / remove actors for the kart list, then pose each from its (interpolated) state.
     * `ctx.phase` drives the finish/podium holds; `ctx.over` (podium) pins kart ids to {x,y,z,yaw,scale?} (three.js axes) and hides the rest.
     * @param {any[]} karts @param {number} dt @param {number} clock @param {{ phase?: string, over?: Map<string, { x: number, y: number, z: number, yaw: number, scale?: number }> | null }} [ctx] */
    sync(karts, dt, clock, ctx = {}) {
      const ids = new Set(karts.map((k) => k.id));
      for (const [id, a] of actors) if (!ids.has(id)) { root.remove(a.actor, a.blob); releaseActor(a); actors.delete(id); }
      for (const k of karts) {
        let a = actors.get(k.id);
        if (a) { // same id, new look (driver switch in pick, a reused `ai:N` filler id, the other track's night palette): rebuild
          const w = wantOf(k);
          if (a.color !== w.color || a.name !== w.name || a.night !== night) { root.remove(a.actor, a.blob); releaseActor(a); actors.delete(k.id); a = undefined; }
        }
        if (!a) { a = makeActor(k); actors.set(k.id, a); }
        const ov = ctx.over ? ctx.over.get(k.id) : undefined;
        const p = ov ? { x: ov.x, y: ov.y, z: ov.z } : toThree(num(k.x), num(k.y), num(k.z)), air = !ov && !!k.air, v = ov ? 0 : num(k.v), drift = ov ? 0 : num(k.drift), steer = ov ? 0 : Math.max(-1, Math.min(1, num(k.steer)));
        a.actor.position.set(p.x, p.y, p.z);
        a.actor.rotation.y = ov ? ov.yaw : num(k.h) + Math.PI / 2;
        a.actor.scale.setScalar(ov && ov.scale ? ov.scale : 1);
        // suspension: a landing kicks the chassis down and it springs back
        if (air) a.vz = num(k.vz);
        else if (a.wasAir) a.bounceV = -Math.min(3.5, Math.abs(a.vz) * 0.35);
        a.wasAir = air;
        a.bounceV += (-SPRING_K * a.bounce - SPRING_C * a.bounceV) * dt;
        a.bounce += a.bounceV * dt;
        a.sway.position.y = Math.max(-0.18, Math.min(0.12, a.bounce * 0.12));
        // tilt: road bank + pitch on the ground, the flight arc in the air; a little roll into drifts
        const bank = ov ? 0 : num(k.bank), pitch = ov ? 0 : air ? Math.max(-0.5, Math.min(0.5, Math.atan2(num(k.vz), Math.max(5, Math.abs(v))))) : num(k.pitch);
        a.roll = lerp(a.roll, bank + drift * DRIFT_ROLL * Math.min(1, Math.abs(v) / 15), sm(10, dt));
        a.pitch = lerp(a.pitch, pitch, sm(air ? 4 : 12, dt));
        a.tilt.rotation.set(-a.pitch, 0, a.roll);
        // wheels
        a.steer = lerp(a.steer, steer * MAX_STEER, sm(14, dt));
        a.spin += (v / WHEEL_R) * dt;
        for (const n of WHEELS) if (a.wheel[n]) a.wheel[n].rotation.y = n.startsWith("wheel_F") ? a.steer : 0;
        for (const c of a.spinners) c.rotation.x = a.spin;
        // driver
        a.lean = lerp(a.lean, steer * LEAN_STEER + drift * LEAN_DRIFT, sm(6, dt));
        a.head = lerp(a.head, ov ? 0 : headTurn({ id: k.id, x: num(k.x), y: num(k.y), h: num(k.h) }, karts), sm(5, dt));
        applyUpper(a);
        // crew clips: a spin-out also starts on the state's edge (an oil slick may send no `hit` event)
        const spun = num(k.spin) > 0;
        if (spun && !a.wasSpin) a.crew.shot("spinOut");
        a.wasSpin = spun;
        a.crew.hold(holdFor({ phase: String(ctx.phase || ""), finished: !!k.finished, pos: num(k.pos), field: karts.length }));
        a.crew.update(dt);
        if (a.springs) {   // after the mixer; a podium pin (and the release) teleports the kart: restart the chains from the animated rest
          if (!!ov !== a.pinned) { a.pinned = !!ov; a.springs.reset(); }
          a.springs.update(dt);
        }
        // contact shadow stays on the road under a flying kart
        if (!air) a.groundY = ov ? ov.y : num(k.z);
        a.blob.visible = !ov;
        a.blob.position.set(p.x, a.groundY + 0.04, p.z);
        a.blob.rotation.z = num(k.h) - Math.PI / 2; // the plane lies flat (x = −90°); z then yaws it with the kart
        const fly = ov ? 0 : Math.max(0, num(k.z) - a.groundY);
        a.blob.scale.setScalar(Math.max(0.5, 1 - fly * 0.15));
        a.actor.visible = (!ctx.over || !!ov) && !(k.ghost && !ov && Math.floor(clock * 10) % 2);
      }
    },
    dispose() {
      o.scene.remove(root);
      for (const a of actors.values()) releaseActor(a);
      actors.clear(); palette.dispose(); underGeo.dispose(); blobGeo.dispose(); blobMat.map?.dispose?.(); blobMat.dispose();
      glowTex?.dispose?.(); // shared by every race: disposed, it lets go of this renderer (release.js)
    },
  };
}

/** @param {unknown} id */
function hashId(id) { return [...String(id)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7); }

/** A soft round shadow texture (canvas; null in tests). */
function blobTexture() {
  try {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d");
    if (!g) return null;
    const r = g.createRadialGradient(32, 32, 4, 32, 32, 30);
    r.addColorStop(0, "rgba(0,0,0,1)"); r.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  } catch { return null; }
}

/** Soft radial falloff for the underglow, made once for the page (canvas; null in tests). */
/** @type {any} */ let glowTex;
function glowTexture() {
  if (glowTex !== undefined) return glowTex;
  try {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d");
    if (!g) return (glowTex = null);
    const r = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return (glowTex = new THREE.CanvasTexture(c));
  } catch { return (glowTex = null); }
}
