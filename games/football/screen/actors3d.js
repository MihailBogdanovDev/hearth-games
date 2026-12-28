// @ts-check
// Neon 3D (docs/26 §2): the Night Crew on the court. One Actor per body (player or keeper): a SkeletonUtils clone of
// a skin GLB (one of the six, docs/25 §1b), an AnimationMixer fed by anim3d.js's clip choices, the team's kit colour on the jersey,
// a blob shadow, a phone-colour ring and a name plate for humans. Clips are made in-place (hips travel stripped, as the
// spike's makeInPlace): the sim drives position. Ported from the spike's Actor class.

import { THREE } from "./three.js";
import { CEL, CLIPS, createMachine, trigger, startTurn, pickTurn, TURN, stepMachine, createMotion, stepMotion, heading, faceYaw, turnToward, cuesFromEvent, moodFor, matchPhase, leanOf } from "./anim3d.js";
import { toScene, sceneScale } from "./cam3d.js";
import { createSprings } from "./spring.js";
import { isCrewMaterial, crewMaterial, setCrewKit, setCrewGlow } from "./crew-glsl.js";

export const CHARS = /** @type {const} */ (["snaps", "dart", "riot", "ringo", "silk", "christy"]);
/** How far the boot reaches past the toe joint, metres (measured on the skins at rest: tip 0.214 m forward of the foot origin, toe joint 0.113). */
export const SHOE_TIP = 0.1, SHOE_W = 0;

/** Strip the hips' horizontal travel from every clip so the path drives position, keeping the vertical bob.
 * @param {any[]} clips @param {{ x: number, y: number }} hipsRest */
export function makeInPlace(clips, hipsRest) {
  return clips.map((c) => {
    const nc = c.clone();
    nc.tracks = nc.tracks.map((/** @type {any} */ t) => {
      if (!/hips\.position$/.test(t.name)) return t;
      const v = t.values.slice();
      for (let i = 0; i < v.length; i += 3) { v[i] = hipsRest.x; v[i + 1] = hipsRest.y; }
      const nt = t.clone(); nt.values = v; return nt;
    });
    return nc;
  });
}

/** Top of each skin standing (idle, metres, measured in the three.js harness). The name plate floats 0.25 m above it, never below 2.25 (Silk's neck and the mohawk would poke through it). */
export const HEAD_TOP = /** @type {Record<string, number>} */ ({ snaps: 1.97, dart: 1.48, riot: 2.12, ringo: 2.11, silk: 2.08, christy: 1.99 });
export const plateY = (/** @type {string} */ char) => Math.max(2.25, (HEAD_TOP[char] || 0) + 0.25);

/** Which crew member a body is: a hash of its id picks one (keepers get a fixed one per side).
 * @param {string} body */
export function charFor(body) {
  if (body === "keeper:red") return "riot";
  if (body === "keeper:blue") return "snaps"; // the big one: readable from the broadcast camera
  let h = 0; // own hash: fx.spriteVariant is 1..5, which would never reach the sixth skin
  for (const ch of String(body)) h = (h * 31 + (ch.codePointAt(0) || 0)) >>> 0;
  return CHARS[h % CHARS.length];
}

const GLOVE = 0xb8ff3c;
/** The v2 skins (docs/36) have hands about 1.24x as big: on a keeper the finger roots shrink and the neon glove
 * grows and slides from the wrist over the hand to the cuff. anims.glb has (all 1) finger scale tracks, so the shrink goes on after every mixer step.
 * The shipped skins keep their glove; outfield players keep their fingers. */
export const V2_HAND = { finger: 0.4, glove: 1.6, y: 0.08 };
const FINGER_ROOT = /^DEF-(f_(index|middle|ring|pinky)|thumb)\.?01\.?[LR]$/;
/** Team kits (same hexes as street.js KIT): shirt, the darker keeper shell, and a trim per. Neon-lime gloves (GLOVE) sit far from both. */
export const KITS = {
  red: { shirt: 0x881a06, shell: 0x440c06, trim: 0x561006, shellTrim: 0xb83a24 },
  blue: { shirt: 0x0a30cc, shell: 0x061c78, trim: 0x082a90, shellTrim: 0x3a6ae8 },
};
/** Kit colours: a one-material crew skin (docs/32 section 5) takes shirt and trim by its per-vertex `_kit` mask (uniforms, the material colour is left alone, the Comic reads
 * `userData.kit.part === "mask"`). Everything else keeps its own colour.
 * `team` is "red" or "blue"; a keeper gets the darker shell.
 * @param {any} root @param {"red" | "blue"} team @param {boolean} keeper */
export function tintKit(root, team, keeper) {
  const k = KITS[team] || KITS.red, body = keeper ? k.shell : k.shirt, trim = keeper ? k.shellTrim : k.trim;
  root.traverse((/** @type {any} */ o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (isCrewMaterial(m)) { crewMaterial(m); setCrewKit(m, body, trim); if (m.userData) m.userData.kit = { team, keeper, part: "mask" }; } // (the Comic look paints the real team colour from this)
    }
  });
}

/** Clone a skin with its own materials (so each body can wear its own kit).
 * @param {any} gltf */
function prepChar(gltf) {
  const root = THREE.cloneSkinned(gltf.scene);
  // Dart's `Rig` node is scaled (1.12, 0.8, 1.12) with inverse bind matrices that expect it. GLTFLoader binds skinned meshes with an identity
  // bind matrix (the scene's matrices are not yet updated), so the node scale never reaches the mesh: it would stand 1.88 m on bones that are
  // 0.8 high. Re-binding to the meshes' real world matrix gives S * (posed skin): the whole body squashed, bones and mesh agreeing. A no-op at scale 1.
  if (root.updateMatrixWorld) root.updateMatrixWorld(true);
  root.traverse((/** @type {any} */ o) => { if (o.isSkinnedMesh) o.bind(o.skeleton, o.matrixWorld); });
  /** @type {Map<any, any>} */ const mats = new Map();
  const own = (/** @type {any} */ m) => { if (!mats.has(m)) mats.set(m, m.clone()); return mats.get(m); };
  root.traverse((/** @type {any} */ o) => {
    o.frustumCulled = false;
    if (o.name === "tail_kart") o.visible = false; // the racer's tail (docs/25 §1b); every other game shows `tail`
    if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material);
  });
  for (const m of mats.values()) if (isCrewMaterial(m)) crewMaterial(m); // the kit mask and the blackout glow live in this material's shader
  return { root, mats: [...mats.values()] };
}

/** @type {Map<string, any>} */ const plates = new Map();
/** A floating name plate texture (cached by text + colour). @param {string} text @param {string} color */
function plateTex(text, color) {
  const key = `${text}|${color}`;
  let t = plates.get(key);
  if (!t) {
    const c = document.createElement("canvas"); c.width = 256; c.height = 72;
    const g = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d"));
    g.fillStyle = "rgba(5,11,28,.82)"; g.strokeStyle = color; g.lineWidth = 3; g.beginPath();
    if (g.roundRect) g.roundRect(6, 6, 244, 60, 14); else g.rect(6, 6, 244, 60);
    g.fill(); g.stroke();
    g.font = "800 34px ui-sans-serif, system-ui, sans-serif"; g.textAlign = "center"; g.fillStyle = "#fff"; g.fillText(text, 128, 50, 230);
    t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    plates.set(key, t);
  }
  return t;
}
export function disposePlates() { for (const t of plates.values()) t.dispose(); plates.clear(); }

class Actor {
  /** @param {string} id @param {{ skins: Record<string, any>, clips: Record<string, any>, v2?: Set<string> }} assets @param {any} scene @param {any} blob
   * @param {{ char: string, kit: "red" | "blue", keeper: boolean, team: string }} o */
  constructor(id, assets, scene, blob, o) {
    this.id = id; this.char = o.char; this.keeper = o.keeper; this.team = o.team; this.scene = scene;
    const { root, mats } = prepChar(assets.skins[o.char]);
    this.mats = mats; this.root = root; this.clips = assets.clips;
    this.celClip = assets.clips["CEL_" + o.char] ? "CEL_" + o.char : CLIPS.victory; // the personal celebration (celebrate.glb), else the shared one
    tintKit(root, o.kit, o.keeper);
    this.springs = createSprings(root, o.char, { tails: true, ground: 0 });   // neck + tail chains for a skin with SPR_ bones (null otherwise); before the first mixer update: it reads the bind pose
    this.holder = new THREE.Group(); this.holder.add(root); scene.add(this.holder);
    this.mixer = new THREE.AnimationMixer(root); this.acts = /** @type {Record<string, any>} */ ({}); this.cur = null; this.curClip = ""; this.key = "";
    this.trick = false; /** @type {any} */ this.drive = { x: 0, z: 0, yaw: 0, speed: 0, toes: null, sliding: false, clip: "", u: 0, period: 1, trick: false };
    /** @type {any[] | null} */ this.toes = null; /** @type {any[] | null} */ this.feet = null;
    /** @type {{ t: number, ang: number, mps: number }[]} */ this.angs = []; this.clock = 0; this.turnT = -9; this.turnFrom = 0; this.turnDelta = 0; this.shieldW = 0; this.shieldApplied = /** @type {{ b: any, q: any }[]} */ ([]); /** @type {any[] | null} */ this.shieldBones = null;
    this.prevMps = 0; this.prevYaw = o.team === "red" ? Math.PI / 2 : -Math.PI / 2; this.accel = 0; this.yawRate = 0;
    this.machine = createMachine(); this.motion = createMotion(); this.yaw = o.team === "red" ? Math.PI / 2 : -Math.PI / 2;
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false }));
    this.shadow.material.userData.look = { soft: true };
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.position.y = 0.012; scene.add(this.shadow);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.52, 0.66, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = 0.02; this.ring.visible = false; scene.add(this.ring);
    this.plate = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, transparent: true }));
    this.plate.material.userData.look = { plate: true }; // (hint for the Comic look: opaque, hides the ink behind it)
    this.plate.scale.set(1.35, 0.38, 1); this.plate.renderOrder = 10; this.plate.position.y = plateY(o.char); this.plate.visible = false; this.holder.add(this.plate);
    this.plateKey = "";
    // blackout (Street Events): the shirt glows faintly in the team's colour and a thin floor ring marks the body, so teams still read as silhouettes
    this.glowHex = o.kit === "red" ? 0xE5512F : 0x5A78EE; this.dark = 0;
    this.rim = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.8, 40), new THREE.MeshBasicMaterial({ color: this.glowHex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.rim.rotation.x = -Math.PI / 2; this.rim.position.y = 0.016; this.rim.visible = false; scene.add(this.rim);
    /** What it is playing right now, for `__couch3d` (docs/27 §7.2). @type {{ clip: string, shot: string | null, mps: number, carrying: boolean }} */
    this.diag = { clip: "", shot: null, mps: 0, carrying: false };
    /** v2 keeper only: the finger roots held small @type {any[]} */ this.fingers = [];
    if (o.keeper) { // neon gloves on both hands
      const hand = assets.v2?.has(o.char) ? V2_HAND : null;
      root.traverse((/** @type {any} */ b) => {
        if (hand && FINGER_ROOT.test(b.name || "")) this.fingers.push(b);
        if (!/^DEF-hand/.test(b.name || "")) return;
        const glove = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), new THREE.MeshBasicMaterial({ color: GLOVE, toneMapped: false }));
        if (hand) { glove.scale.setScalar(hand.glove); glove.position.y = hand.y; }
        b.add(glove); this.mats.push(glove.material);
      });
    }
  }

  /** Blackout level 0..1: the kit glows faintly, the floor ring shows. @param {number} d */
  setDark(d) {
    if (Math.abs(d - this.dark) < 1e-3) return;
    this.dark = d;
    for (const m of this.mats) {
      if (isCrewMaterial(m)) setCrewGlow(m, this.glowHex, d); // the kit part of the mask glows, the body does not (weights live in the shader)
    }
    this.rim.visible = d > 0.03; this.rim.material.opacity = d * 0.6;
  }

  /** @param {import("./anim3d.js").Pose} pose */
  play(pose) {
    const name = pose.clip === CEL ? this.celClip : pose.clip;
    const clip = this.clips[name];
    if (!clip) return;
    let a = this.acts[name];
    if (!a) a = this.acts[name] = this.mixer.clipAction(clip);
    if (pose.loop && this.cur === a && a.isRunning()) { this.curClip = name; this.key = pose.key; a.timeScale = pose.speed; return; } // the same loop is already playing (a SIUU over the win-mood CEL and back): keep its time, no pop
    a.reset(); a.setLoop(pose.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); a.clampWhenFinished = true;
    let start = pose.start;
    if (pose.from && this.cur && this.curClip === pose.from) { // loop to loop: keep the feet where they are (docs/27 §4.2)
      const d = this.cur.getClip().duration, u = (((this.cur.time % d) + d) % d) / d;
      start = matchPhase(pose.from, u, pose.clip) * clip.duration;
    }
    if (pose.phase !== undefined && pose.loop) start = pose.phase * clip.duration; // a loop picking up after a turn: the same foot planted
    a.timeScale = pose.speed; a.time = start; a.enabled = true;
    if (this.cur && this.cur !== a) { a.fadeIn(pose.fade); this.cur.fadeOut(pose.fade); } else a.setEffectiveWeight(1);
    a.play(); this.cur = a; this.curClip = name; this.key = pose.key;
  }

  /** @param {{ x: number, y: number, fx?: number, fy?: number }} b sim body @param {any} o */
  update(b, o) {
    const { dims, k, dt, animDt, ball } = o;
    stepMotion(this.motion, b.x, b.y, animDt);
    const mps = this.motion.speed * k;
    this.clock += animDt;
    if (o.snap) { this.angs.length = 0; this.turnT = -9; }
    this.watchTurn(mps, o);
    const pose = stepMachine(this.machine, { mps, carrying: !!o.carrying, keeper: this.keeper, mood: o.mood }, animDt);
    this.diag = { clip: pose.clip, shot: this.machine.shot ? this.machine.shot.kind : null, mps, carrying: !!o.carrying };
    this.trick = !!o.trick;
    if (pose.key !== this.key) this.play(pose);
    else if (this.cur && pose.loop && this.machine.shot == null) this.cur.timeScale = pose.speed;
    this.unbrace();
    this.mixer.update(animDt);
    for (const b of this.fingers) b.scale.setScalar(V2_HAND.finger);
    this.brace(!!o.shielding && !this.keeper, animDt);
    const toBall = { dx: ball.x - b.x, dy: ball.y - b.y };
    const dir = this.keeper ? { dx: (b.fx || 0) * 400, dy: toBall.dy } : heading(this.motion, b, toBall); // keepers face the pitch, never their side-step
    if (pose.turn !== undefined) { // a turn clip: the whole heading change is spread over the clip's turning stretch (the clip has no yaw of its own)
      const target = Math.hypot(this.motion.vx, this.motion.vy) > 30 ? faceYaw(this.motion.vx, this.motion.vy) : faceYaw(dir.dx, dir.dy);
      let d = Math.atan2(Math.sin(target - this.turnFrom), Math.cos(target - this.turnFrom));
      const dirn = this.machine.shot && this.machine.shot.turn ? this.machine.shot.turn.dir : 1;
      if (d * dirn < 0 && Math.abs(d) > 2.4) d += dirn * 2 * Math.PI; // a reversal keeps the clip's side
      this.yaw = this.turnFrom + d * pose.turn;
    } else if (Math.hypot(dir.dx, dir.dy) > 1e-3) this.yaw = turnToward(this.yaw, faceYaw(dir.dx, dir.dy), dt, o.snap ? 99 : o.carrying ? 12 : 9); // a carrier cuts sharper (docs/27 §4.2)
    this.lean(mps, animDt, !!this.machine.shot || this.keeper);
    const p = toScene(dims, b.x, b.y);
    const dur = this.cur ? this.cur.getClip().duration : 1;
    const dz = pose.slide * (this.team === "red" ? 1 : -1); // a dive carries the keeper sideways
    this.holder.position.set(p.x, 0, p.z + dz); this.holder.rotation.y = this.yaw;
    if (this.springs) { if (o.snap) this.springs.reset(); this.springs.update(animDt); }   // after the mixer, the brace, the lean and the holder's transform, so the chains see this frame's world; animDt 0 (a frozen replay) leaves them where they are
    this.shadow.position.x = p.x; this.shadow.position.z = p.z + dz;
    this.rim.position.x = p.x; this.rim.position.z = p.z + dz;
    /** What the dribble model needs (dribble3d.js): the DRAWN body, its facing, speed and the active clip's phase, and where the toes are NOW
     * (read after this frame's pose and transform, so a touch lands on the foot as it is drawn). */
    const sk = this.machine.shot ? this.machine.shot.kind : "", sliding = sk === "tackle" || sk === "whiff" || sk === "recover"; // a body on the floor has no dribble: the ball is the sim's until he is up
    const toes = o.carrying && !sliding ? this.toePolar() : null;
    this.drive = /** @type {any} */ ({ x: p.x, z: p.z, yaw: this.yaw, speed: mps, toes, sliding, clip: this.curClip, u: this.cur ? ((((this.cur.time % dur) + dur) % dur) / dur) : 0, period: dur / Math.max(0.1, Math.abs(this.cur ? this.cur.timeScale : 1)), trick: this.trick });
    // ring: phone colour for humans, gold while a keeper holds the ball, white while carrying (the ring must read on red and blue shirts)
    const ringColor = o.holding ? 0xffd84a : o.carrying ? 0xffffff : o.color || null;
    this.ring.visible = !!ringColor;
    if (ringColor) {
      this.ring.material.color.set(ringColor);
      this.ring.position.set(p.x, 0.02, p.z + dz);
      const pulse = o.carrying ? 1.15 + Math.sin(o.clock * 8) * 0.06 : 1;
      this.ring.scale.setScalar(pulse);
    }
    // name plate: world-sized, so shrink it when a close camera (replay, celebration) would make it huge
    if (o.cam) { const d = Math.hypot(o.cam.x - p.x, o.cam.y - 2, o.cam.z - p.z); const k2 = Math.max(0.45, Math.min(1.15, d / 18)); this.plate.scale.set(1.35 * k2, 0.38 * k2, 1); }
    const label = o.label || "";
    this.plate.visible = !!label;
    if (label) {
      const key = `${label}|${o.color || "#8a93b3"}`;
      if (key !== this.plateKey) { this.plateKey = key; this.plate.material.map = plateTex(label, o.color || "#8a93b3"); this.plate.material.needsUpdate = true; }
    }
  }

  /** Watch the direction of travel; a sharp change of heading inside TURN.window while running plays a turn clip (MX_Turn_*): a reversal the 180,
   * a cut the lighter turn, the mirrored clip for the other side. Interruptible (a prio-1 shot), re-armed after TURN.again.
   * @param {number} mps @param {any} o */
  watchTurn(mps, o) {
    if (this.keeper || o.trick) return;
    const h = this.angs, now = this.clock;
    if (this.motion.speed > 30) { // sim units/s: fast enough for the velocity to have a direction
      const ang = faceYaw(this.motion.vx, this.motion.vy);
      while (h.length && now - h[0].t > TURN.window) h.shift();
      let ref = null; // the oldest running heading still inside the window
      for (const e of h) if (e.mps >= TURN.minMps) { ref = e; break; }
      if (ref && mps >= 1.2 && this.machine.shot == null && now - this.turnT > TURN.again) {
        const delta = Math.atan2(Math.sin(ang - ref.ang), Math.cos(ang - ref.ang));
        const clip = pickTurn(delta, Math.max(...h.map((e) => e.mps)));
        if (clip && startTurn(this.machine, clip)) { this.turnT = now; this.turnFrom = this.yaw; h.length = 0; }
      }
      if (mps >= TURN.minMps) h.push({ t: now, ang, mps });
    }
  }

  /** Take the last brace offset off the bones (before the mixer runs). */
  unbrace() { const ap = /** @type {{ b: any, q: any }[]} */ (this.shieldApplied || []); for (const e of ap) e.b.quaternion.multiply(e.q.clone().invert()); this.shieldApplied = []; }

  /** A carrier bracing against a tackle (the sim's `shielding`, 0.6 s): lean over the ball and open the elbows. Small, eased in and out; applied after the
   * clip each frame. @param {boolean} on @param {number} dt */
  brace(on, dt) {
    const k = 1 - Math.exp(-Math.max(0, dt) / 0.07);
    this.shieldW += ((on ? 1 : 0) - this.shieldW) * k;
    if (this.shieldW < 0.01) return;
    if (!this.shieldBones) {
      const sb = /** @type {any[]} */ ([]); this.shieldBones = sb;
      this.root.traverse((/** @type {any} */ b) => { if (/^DEF-(spine\.?00[12]|upper_arm\.?[LR])$/.test(b.name || "")) sb.push(b); });
    }
    const w = this.shieldW, q = this.tmpQ || (this.tmpQ = new THREE.Quaternion()), ax = this.tmpAx || (this.tmpAx = new THREE.Vector3());
    this.shieldApplied = [];
    for (const b of this.shieldBones) { // bones the clip doesn't key keep what we leave in them, so the offset is taken off again before the next mix (unbrace)
      if (/spine/.test(b.name)) ax.set(1, 0, 0), q.setFromAxisAngle(ax, 0.16 * w); else ax.set(0, 0, 1), q.setFromAxisAngle(ax, (/L$/.test(b.name) ? -1 : 1) * 0.55 * w);
      b.quaternion.multiply(q); this.shieldApplied.push({ b, q: q.clone() });
    }
  }

  /** Both shoe tips in the carrier's frame: metres ahead of the pelvis `r`, to its right `s`, and height `y` — from the bones as just posed.
   * The tip is the toe joint pushed on along the foot's heading (SHOE_TIP m, the leading edge of the boot), the point a ball is touched at.
   * @returns {{ L: { r: number, s: number, y: number }, R: { r: number, s: number, y: number } } | null} */
  toePolar() {
    const tips = this.tips();
    if (!tips) return null;
    const hx = this.holder.position.x, hz = this.holder.position.z, yaw = this.holder.rotation.y, fx = Math.sin(yaw), fz = Math.cos(yaw);
    const out = /** @type {any} */ ({});
    for (const t of tips) { const dx = t.p.x - hx, dz = t.p.z - hz; out[t.side] = { r: dx * fx + dz * fz, s: -dx * fz + dz * fx, y: t.p.y }; }
    return out.L && out.R ? out : null;
  }

  /** World positions of the two shoe tips (see toePolar), or null before the rig has toes. @returns {{ side: "L" | "R", p: any }[] | null} */
  tips() {
    const bones = this.toeBones();
    if (bones.length < 2) return null;
    const feet = this.footBones(), v = this.tmp || (this.tmp = new THREE.Vector3()), f = this.tmp2 || (this.tmp2 = new THREE.Vector3());
    return bones.map((b) => {
      const side = /L$/.test(b.name) ? "L" : "R", p = new THREE.Vector3();
      b.getWorldPosition(v); p.copy(v);
      const foot = feet.find((x) => /L$/.test(x.name) === (side === "L"));
      if (foot) { foot.getWorldPosition(f); v.sub(f); v.y = 0; const l = v.length(); if (l > 1e-4) p.addScaledVector(v, SHOE_TIP / l); p.y += 0.005; } // along the foot on the ground plane: the boot's toe cap is level with the joint
      return { side: /** @type {"L" | "R"} */ (side), p };
    });
  }

  /** @returns {any[]} */
  toeBones() {
    if (!this.toes) { this.toes = []; this.root.traverse((/** @type {any} */ b) => { if (/^DEF-toe\.?[LR]$/.test(b.name || "")) /** @type {any[]} */ (this.toes).push(b); }); } // three's GLTFLoader drops the dot from "DEF-toe.L"
    return this.toes;
  }

  /** @returns {any[]} */
  footBones() {
    if (!this.feet) { const fs = /** @type {any[]} */ ([]); this.feet = fs; this.root.traverse((/** @type {any} */ b) => { if (/^DEF-foot\.?[LR]$/.test(b.name || "")) fs.push(b); }); }
    return /** @type {any[]} */ (this.feet);
  }

  /** Distance (m) from the nearer shoe tip to a scene point, for `__couch3d` (docs/27 §7.2): a ball just touching the boot reads its radius.
   * Reads the bones as of the last render. @param {{ x: number, y: number, z: number }} p */
  toeGap(p) {
    let best = Infinity;
    for (const t of this.tips() || []) best = Math.min(best, Math.hypot(t.p.x - p.x, t.p.y - p.y, t.p.z - p.z));
    return best;
  }

  /** How far the ball's surface is from the boot (m): the distance from its centre to the foot-to-tip segment, less its radius and the boot's
   * half-width (SHOE_W). Negative = the ball is inside the boot. The nearer foot. @param {{ x: number, y: number, z: number }} p @param {number} R */
  clearance(p, R) {
    let best = Infinity;
    const tips = this.tips() || [], feet = this.footBones(), a = new THREE.Vector3(), ab = new THREE.Vector3(), ap = new THREE.Vector3();
    for (const t of tips) {
      const foot = feet.find((x) => /L$/.test(x.name) === (t.side === "L")); if (!foot) continue;
      foot.getWorldPosition(a); ab.copy(t.p).sub(a); ap.set(p.x, p.y, p.z).sub(a);
      const k = Math.max(0, Math.min(1, ap.dot(ab) / (ab.lengthSq() || 1)));
      best = Math.min(best, ap.sub(ab.multiplyScalar(k)).length());
    }
    return best - R - SHOE_W;
  }

  /** Same, to the toe joint (the older definition: the boot tip is SHOE_TIP m beyond it). @param {{ x: number, y: number, z: number }} p */
  toeGapBone(p) {
    let best = Infinity;
    const v = this.tmp || (this.tmp = new THREE.Vector3());
    for (const t of this.toeBones()) { t.getWorldPosition(v); best = Math.min(best, Math.hypot(v.x - p.x, v.y - p.y, v.z - p.z)); }
    return best;
  }

  /** Tilt the body forward with acceleration and into turns with yaw rate, smoothed (docs/27 §4.2); none during a one-shot or for keepers.
   * @param {number} mps @param {number} dt @param {boolean} off */
  lean(mps, dt, off) {
    if (dt > 0) {
      const k = 1 - Math.exp(-dt / 0.12), a = (mps - this.prevMps) / dt;
      let dy = this.yaw - this.prevYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.accel += ((Number.isFinite(a) ? Math.max(-12, Math.min(12, a)) : 0) - this.accel) * k;
      this.yawRate += (dy / dt - this.yawRate) * k;
    }
    this.prevMps = mps; this.prevYaw = this.yaw;
    const l = off ? { pitch: 0, roll: 0 } : leanOf(this.accel, this.yawRate);
    this.root.rotation.x += (l.pitch - this.root.rotation.x) * 0.5; this.root.rotation.z += (l.roll - this.root.rotation.z) * 0.5;
  }

  dispose() {
    this.scene.remove(this.holder); this.scene.remove(this.shadow); this.scene.remove(this.ring); this.scene.remove(this.rim); this.rim.material.dispose(); this.rim.geometry.dispose();
    this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.root);
    for (const m of this.mats) m.dispose();
    this.root.traverse((/** @type {any} */ n) => { if (n.isSkinnedMesh) n.skeleton?.dispose?.(); }); // the bone texture is per clone: it leaked for every body that left
    this.shadow.material.dispose(); this.shadow.geometry.dispose(); this.ring.material.dispose(); this.ring.geometry.dispose(); this.plate.material.dispose();
  }
}

/** The cast on the court: creates, updates and removes actors to match each state.
 * @param {{ scene: any, assets: { skins: Record<string, any>, clips: Record<string, any>, v2?: Set<string> }, blob: any }} o */
export function createActors({ scene, assets, blob }) {
  /** @type {Map<string, Actor>} */ const actors = new Map();
  return {
    actors,
    /** Bring the actors in line with a state. `ctx`: dims, dt, animDt (sim seconds), clock, snap (a cut: no turning).
     * @param {any} st @param {{ dims: import("./cam3d.js").Dims, dt: number, animDt: number, clock: number, snap: boolean, cam?: { x: number, y: number, z: number }, safeName: (n: unknown, max: number) => string }} ctx */
    sync(st, ctx) {
      const k = sceneScale(ctx.dims).k, seen = new Set();
      const base = { dims: ctx.dims, k, dt: ctx.dt, animDt: ctx.animDt, clock: ctx.clock, snap: ctx.snap, ball: st.ball, cam: ctx.cam };
      /** `look`: the alley character it wears (server.js), else its own. A changed one is a new Actor that carries on where the old one was.
       * @param {string} id @param {string} team @param {boolean} keeper @param {any} [look] */
      const get = (id, team, keeper, look) => {
        const char = CHARS.includes(look) ? look : charFor(id), old = actors.get(id);
        let a = old;
        if (!a || a.char !== char) {
          a = new Actor(id, assets, scene, blob, { char, kit: team === "red" ? "red" : "blue", keeper, team }); actors.set(id, a);
          if (old) { for (const key of /** @type {const} */ (["machine", "motion", "yaw", "prevYaw", "turnFrom"])) /** @type {any} */ (a)[key] = old[key]; old.dispose(); }
        }
        seen.add(id);
        return a;
      };
      for (const p of st.players || []) {
        const id = p.body || p.id;
        get(id, p.side, false, p.look).update(p, { ...base, mood: moodFor(st, p), trick: !!p.trick, carrying: st.ball.owner === p.id || st.ball.owner === id, shielding: !!p.shielding, color: p.ai ? null : p.color, label: p.ai ? "" : ctx.safeName(p.name, 12) });
      }
      for (const kp of st.keepers || []) {
        const id = `keeper:${kp.team}`;
        get(id, kp.team, true).update({ x: kp.x, y: kp.y, fx: kp.team === "red" ? 1 : -1, fy: 0 }, { ...base, mood: moodFor(st, { keeper: kp.team }), holding: !!kp.holding, label: "GK", color: null });
      }
      for (const [id, a] of actors) if (!seen.has(id)) { a.dispose(); actors.delete(id); }
    },
    /** The actor that carries the ball in a state, or null (loose, a keeper's, or no such body). @param {any} st */
    carrier(st) {
      const o = st.ball && st.ball.owner;
      if (o == null) return null;
      const p = (st.players || []).find((/** @type {any} */ q) => q.id === o || q.body === o);
      const a = p ? actors.get(p.body || p.id) : null;
      return a && !a.keeper ? { id: String(o), actor: a } : null;
    },
    /** Milliseconds the spring solvers took in the last sync, all bodies (stats.springMs). */
    springMs() { let t = 0; for (const a of actors.values()) t += a.springs ? a.springs.ms : 0; return t; },
    /** Blackout level 0..1 on every body. @param {number} d */
    setDark(d) { for (const a of actors.values()) a.setDark(d); },
    /** Per body: the clip it plays, the one-shot in progress, ground speed (m/s) and whether it carries the ball. */
    diag() { return Object.fromEntries([...actors].map(([id, a]) => [id, a.diag])); },
    /** Start the one-shots cues name. @param {{ body: string, kind: any, side?: number }[]} cues */
    cue(cues) {
      for (const c of cues) { const a = actors.get(c.body); if (!a) continue; if (c.kind === "turn") continue; trigger(a.machine, c.kind, c.side || 0, a.diag.mps); }
    },
    /** @param {any} e @param {any} st */
    cueEvent(e, st) { this.cue(cuesFromEvent(e, st)); },
    dispose() { for (const a of actors.values()) a.dispose(); actors.clear(); disposePlates(); },
  };
}
