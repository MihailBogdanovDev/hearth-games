// @ts-check
// Bonk Brawl fighters (docs/34 §7): one Actor per fighter — a SkeletonUtils clone of a crew skin (the six, docs/25 §1b), an AnimationMixer fed by anim3d.js's pure clip
// choices, the corner colour on the shorts and gloves through the skin's `_kit` mask (crew-glsl.js), a small glove prop on each DEF-hand.*, a blob shadow. After the mixer each
// frame: the FIST pose on clips without finger tracks, then the spring bones (tail, neck).
//
// Side-on: the sim's x is scene x, the jump height `y` lifts the actor root (the stripY clips carry no lift of their own), z is 0. Yaw = +-90 degrees from the sim's `facing`.
// Clips whose root travels (falls, get-up, the throw pair: clips.json root "start") have that drift cancelled with the clip's own hips track, so the body stays on the sim's spot.
// Tag: a fighter with `active: false` (the bench, or KO'd) is hidden (a KO'd one only once its partner has entered). Projectiles are small original props (an acorn for the dart, a fish for the ringo), a few draws in all.
//
// The ult cinematic: `sync(st, { cine: true, cineT })` holds the victim in the hit pose and plays the attacker's finisher over the 2.5 s shot (anim3d `cine`), so the KO fall waits for its end.

import { THREE } from "./three.js";
import { poseFor, reactionFor, pairFor, hitFor, FIST_CLIP, FPS, ENTRY_TICKS, HOP_TICKS } from "./anim3d.js";
import { createSprings } from "./spring.js";
import { isCrewMaterial, crewMaterial, setCrewKit } from "./crew-glsl.js";
import { JUMP } from "../fighter.js";

export const CHARS = /** @type {const} */ (["snaps", "dart", "riot", "ringo", "silk", "christy"]);
/** Corner colours: side a = red, b = blue. Shorts and gloves (the `_kit` mask's two parts), and the glove prop. */
export const KIT = { red: { shirt: 0xe5512f, trim: 0x9a2a12 }, blue: { shirt: 0x5a78ee, trim: 0x2c3fa8 } };
/** @param {number} i fighter index in the state (0 = a) */
export const cornerOf = (i) => /** @type {"red" | "blue"} */ (i === 0 ? "red" : "blue");
/** @param {any} f a sim fighter: its `side` picks the corner (Tag has four fighters), else its index @param {number} i */
const cornerFor = (f, i) => (f && f.side === "b" ? "blue" : f && f.side === "a" ? "red" : cornerOf(i % 2));
/** The side-on yaw (three rotation.y, model forward = +z): facing +1 (toward +x, screen right) = +90 degrees, -1 = -90. @param {number} facing */
export const yawOf = (facing) => (facing < 0 ? -Math.PI / 2 : Math.PI / 2);

const FINGER = /^DEF-(f_|thumb)/;
/** @param {any} clip does this clip animate the fingers (taunts, win)? Everything else gets the static fist. */
export const hasFingers = (clip) => !!clip && clip.tracks.some((/** @type {any} */ t) => FINGER.test(String(t.name)));

/** Shorts and gloves take the corner colour by the `_kit` mask; the material stays one (docs/32 §5), the Comic paints the same colour from `userData.kit`.
 * @param {any} root @param {"red" | "blue"} corner */
export function tintKit(root, corner) {
  const k = KIT[corner];
  root.traverse((/** @type {any} */ o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (isCrewMaterial(m)) { crewMaterial(m); setCrewKit(m, k.shirt, k.trim); if (m.userData) m.userData.kit = { team: corner, keeper: false, part: "mask" }; }
    }
  });
}

/** One glove geometry for every hand of every fighter (a fist-sized squashed sphere), made on first use and kept. @type {any} */
let gloveGeo = null;
const glove = () => (gloveGeo ??= new THREE.SphereGeometry(0.1, 12, 9));

/** Clone a skin with its own materials (so each body can wear its own corner). @param {any} gltf */
function prepChar(gltf) {
  const root = THREE.cloneSkinned(gltf.scene);
  // Dart's `Rig` node is scaled with inverse bind matrices that expect it: re-bind to the meshes' real world matrix (a no-op at scale 1), as Couch Cup does.
  if (root.updateMatrixWorld) root.updateMatrixWorld(true);
  root.traverse((/** @type {any} */ o) => { if (o.isSkinnedMesh) o.bind(o.skeleton, o.matrixWorld); });
  /** @type {Map<any, any>} */ const mats = new Map();
  const own = (/** @type {any} */ m) => { if (!mats.has(m)) mats.set(m, m.clone()); return mats.get(m); };
  root.traverse((/** @type {any} */ o) => {
    o.frustumCulled = false;
    if (o.name === "tail_kart") o.visible = false; // the racer's tail (docs/25 §1b)
    if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material);
  });
  for (const m of mats.values()) if (isCrewMaterial(m)) crewMaterial(m);
  return { root, mats: [...mats.values()] };
}

/** @type {any} */ let blobTexture = null;
/** The soft round shadow decal (shared). */
function blob() {
  if (blobTexture) return blobTexture;
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d")), gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  gr.addColorStop(0, "rgba(0,0,0,.65)"); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return (blobTexture = new THREE.CanvasTexture(c));
}

/** The clip's hips motion (m) at time `t`: fwd = -y, lat = x (the fighter's LEFT: +x in the skin's frame) and up = z of the DEF-hips position track (the rig is Z-up).
 * `has` is false for a clip with no hips track. @param {any} clip @param {number} t @returns {{ fwd: number, lat: number, has: boolean }} */
export function hipsDrift(clip, t) {
  const tr = clip && clip.tracks ? clip.tracks.find((/** @type {any} */ k) => /^DEF-hips\.position$/.test(String(k.name))) : null;
  if (!tr || !tr.times || !tr.times.length) return { fwd: 0, lat: 0, has: false };
  const T = tr.times, V = tr.values, n = T.length, u = Math.max(T[0], Math.min(T[n - 1], t));
  let i = 0; while (i < n - 2 && T[i + 1] < u) i++;
  const span = T[i + 1] - T[i], k = span > 0 ? (u - T[i]) / span : 0, at = (/** @type {number} */ c) => V[i * 3 + c] + (V[(i + 1) * 3 + c] - V[i * 3 + c]) * k;
  return { fwd: -at(1), lat: at(0), has: true };
}

/** The clip's drift sampled once per clip at 30 fps (a table, cached), looked up per frame: no track search while playing. @type {WeakMap<object, { fwd: number, lat: number }[]>} */
const driftTables = new WeakMap();
/** @param {any} clip @param {number} t @returns {{ fwd: number, lat: number }} */
function driftAt(clip, t) {
  let tab = driftTables.get(clip);
  if (!tab) { tab = Array.from({ length: Math.ceil((clip.duration || 0) * FPS) + 2 }, (_, i) => hipsDrift(clip, i / FPS)); driftTables.set(clip, tab); }
  const u = Math.max(0, t) * FPS, i = Math.min(tab.length - 2, Math.floor(u)), k = Math.min(1, u - i), a = tab[Math.max(0, i)], b = tab[Math.max(0, i) + 1] ?? a;
  return { fwd: a.fwd + (b.fwd - a.fwd) * k, lat: a.lat + (b.lat - a.lat) * k };
}

/** @typedef {{ skins: Record<string, any>, clips: Record<string, any>, meta: Record<string, any> }} Assets clips = every AnimationClip by name (additive ones already made additive), meta = clips.json */

class Actor {
  /** @param {string} id @param {Assets} assets @param {any} scene @param {{ char: string, corner: "red" | "blue" }} o */
  constructor(id, assets, scene, o) {
    this.id = id; this.char = o.char; this.corner = o.corner; this.scene = scene; this.assets = assets;
    const { root, mats } = prepChar(assets.skins[o.char]);
    this.root = root; this.mats = mats;
    tintKit(root, o.corner);
    this.springs = createSprings(root, o.char, { tails: true, ground: 0 }); // before the first mixer update: it reads the bind pose
    this.holder = new THREE.Group(); this.holder.add(root); scene.add(this.holder);
    this.mixer = new THREE.AnimationMixer(root);
    /** @type {Record<string, any>} */ this.acts = {}; /** @type {any} */ this.cur = null; this.curClip = ""; this.key = ""; /** @type {import("./anim3d.js").Pose | null} */ this.pose = null;
    this.glovemat = new THREE.MeshStandardMaterial({ color: KIT[o.corner].shirt, roughness: 0.55 });
    this.gloves = /** @type {any[]} */ ([]);
    root.traverse((/** @type {any} */ b) => { // three's GLTFLoader drops the dot from "DEF-hand.L"
      if (!/^DEF-hand\.?[LR]$/.test(b.name || "")) return;
      const g = new THREE.Mesh(glove(), this.glovemat); g.scale.set(1, 0.9, 1.15); g.position.set(0, 0.06, 0); b.add(g); this.gloves.push(g);
    });
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), new THREE.MeshBasicMaterial({ map: blob(), transparent: true, depthWrite: false }));
    this.shadow.material.userData.look = { soft: true };
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.position.y = 0.015; scene.add(this.shadow);
    // the fist: the FIST clip's first frame, per finger bone, laid over every clip that has no finger tracks
    /** @type {{ bone: any, q: any }[]} */ this.fist = [];
    const fc = assets.clips[FIST_CLIP];
    if (fc) for (const t of fc.tracks) {
      const m = /^(.*)\.quaternion$/.exec(String(t.name)); if (!m) continue;
      const bone = root.getObjectByName(m[1]); if (!bone) continue;
      this.fist.push({ bone, q: new THREE.Quaternion(t.values[0], t.values[1], t.values[2], t.values[3]) });
    }
    this.facing = o.corner === "red" ? 1 : -1;
    this.px = NaN; this.vx = 0; this.yaw = yawOf(this.facing); this.lastState = ""; this.since = 0; this.lastMt = 0; /** @type {number | undefined} */ this.jt = undefined;
    this.jumpFwd = false; this.airX0 = NaN; this.lastY = 0;
    /** what last hit this body, a juggle / wall mark, tag entry / exit ticks, and a throw in progress @type {{ kind: string, combo: number, move: string } | null} */ this.hit = null;
    this.air = false; this.wall = false;
    /** @type {number | undefined} */ this.entryT = undefined;
    /** @type {number | undefined} */ this.exitT = undefined;
    /** @type {{ pose: import("./anim3d.js").Pose, t: number, seconds: number } | null} */ this.pair = null;
    this.pinFrom = { fwd: 0, lat: 0 }; /** @type {any} */ this.pinClip = null; this.origin = hipsDrift(assets.clips.FT_Idle, 0); this.hidden = false; this.partial = /** @type {number | null} */ (null);
    this.diag = { clip: "", state: "", fist: false, visible: true, y: 0 };
    this.shk = 1;
  }

  /** @param {import("./anim3d.js").Pose} pose @param {number} [at] clip time to start from (default: where the sim's tick says we are, less `lead` seconds of clip time:
   * the mixer.update that follows in the same frame advances the action, so the drawn frame ends on the tick's own) @param {number} [lead] */
  play(pose, at, lead = 0) {
    const clip = this.assets.clips[pose.clip];
    if (!clip) return;
    let a = this.acts[pose.clip];
    if (!a) { a = this.acts[pose.clip] = this.mixer.clipAction(clip); if (this.assets.meta[pose.clip]?.additive) a.blendMode = THREE.AdditiveAnimationBlendMode; }
    a.reset(); a.setLoop(pose.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); a.clampWhenFinished = true;
    a.timeScale = pose.speed; const want = at ?? pose.t - lead * pose.speed;
    this.partial = want < 0 && lead > 0 ? Math.max(0, Math.min(1, pose.t / (lead * pose.speed))) : null; // the clip cannot start before its frame 0: this frame's mixer step is shortened to land on pose.t
    a.time = Math.min(clip.duration, Math.max(0, want)); a.enabled = true;
    if (this.cur && this.cur !== a && !pose.additive) { a.fadeIn(pose.fade); this.cur.fadeOut(pose.fade); } else a.setEffectiveWeight(1);
    a.play(); this.cur = a; this.curClip = pose.clip; this.key = pose.key; this.pose = pose;
    // a clip whose root travels (clips.json root "start"): its drift from the standing hips is cancelled in update
    this.pinClip = this.assets.meta[pose.clip]?.root === "start" ? clip : null;
    this.pinFrom = this.pinClip ? this.origin : { fwd: 0, lat: 0 }; // the drift is measured from the standing hips: a clip played from the middle (the throw) is pinned to the sim's spot too
  }

  /** @param {any} f sim fighter @param {{ dt: number, animDt: number, snap: boolean, won?: "win" | "lose" | null, show?: string, cine?: boolean, cineT?: number, shake?: number, hide?: boolean }} o
   * `shake` metres of hit-stop shake on the body (the victim, +-0.03); `hide` a KO'd Tag member whose partner has entered */
  update(f, o) {
    const dt = o.animDt, on = (f.active !== false || f.state === "ko") && !o.hide && Number.isFinite(f.x); // a Tag member KO'd this tick is active:false at once: it stays drawn to fall, until its partner is in
    if (!Number.isFinite(f.y)) f = { ...f, y: 0 };
    this.holder.visible = on; this.shadow.visible = on; this.diag.visible = on;
    if (!on) { this.hidden = true; this.px = NaN; this.entryT = undefined; this.exitT = undefined; return; }
    if (this.hidden) { this.hidden = false; this.key = ""; this.lastState = ""; this.pair = null; this.air = false; this.wall = false; if (this.springs) this.springs.reset(); }
    this.facing = f.facing < 0 ? -1 : 1; this.lastY = f.y ?? 0;
    // facing: turns to the sim's, quickly (sides switch after a cross-up); the first frame and a cut set it
    const yawT = yawOf(this.facing), diff = Math.atan2(Math.sin(yawT - this.yaw), Math.cos(yawT - this.yaw));
    this.yaw = !Number.isFinite(this.px) || o.snap ? yawT : this.yaw + diff * (1 - Math.exp(-dt / 0.05));
    // velocity along the facing for the walk loops
    if (Number.isFinite(this.px) && dt > 0 && !o.snap) this.vx += ((f.x - this.px) / dt - this.vx) * (1 - Math.exp(-dt / 0.08));
    else this.vx = 0;
    this.px = f.x;
    // ticks in the current state (frozen under the cinematic); jt = ticks since leaving the ground; the jump's sideways latch
    const prev = this.lastState;
    if (f.state !== prev) {
      this.lastState = f.state; this.since = 0;
      if (f.state === "prejump") { this.jt = 0; this.jumpFwd = false; this.airX0 = NaN; }
      else if (f.state === "air") { if (this.jt === undefined) this.jumpFwd = false; this.jt = Math.max(this.jt ?? 0, JUMP.pre); this.airX0 = f.x; }
      else this.jt = undefined;
      if (f.state !== "hitstun") { this.wall = false; this.air = false; }
      if (f.state === "idle" || f.state === "walk") this.hit = null;
    } else if (!o.cine) { this.since += dt * FPS; if (this.jt !== undefined) this.jt += dt * FPS; }
    if (f.state === "air" && Number.isFinite(this.airX0) && Math.abs(f.x - this.airX0) > 0.03) this.jumpFwd = true;
    if (this.entryT !== undefined) { this.entryT += dt * FPS; if (this.entryT > ENTRY_TICKS + 30) this.entryT = undefined; }
    if (this.exitT !== undefined) { this.exitT += dt * FPS; if (this.exitT > HOP_TICKS + 30) this.exitT = undefined; }
    if (o.snap) { this.pair = null; this.entryT = undefined; this.exitT = undefined; }

    const view = {
      state: f.state, move: f.move, mt: f.mt, char: this.char, mv: { fwd: this.vx * this.facing }, since: this.since, jt: this.jt, y: f.y ?? 0, jumpFwd: this.jumpFwd,
      hit: this.hit ? { ...this.hit, combo: f.combo ?? 0 } : null, air: this.air, wall: this.wall, entry: this.entryT, exit: this.exitT, cine: !!o.cine, cineT: o.cineT, won: o.won, show: o.show,
    };
    /** @type {import("./anim3d.js").Pose} */ let pose;
    if (this.pair) {
      this.pair.t += dt;
      if (this.pair.t >= this.pair.seconds) { this.pair = null; pose = poseFor(view, this.assets.meta); } else pose = this.pair.pose;
    } else pose = poseFor(view, this.assets.meta);
    if (pose.cel) { const c = `CEL_${this.char}`; if (this.assets.clips[c]) pose = { ...pose, clip: c, key: c, loop: true }; } // the winner's own celebration (celebrate.glb); FT_Win when it did not load
    const strike = f.state === "attack" || f.state === "ult", restarted = strike && f.mt < this.lastMt;
    this.lastMt = f.mt;
    if (pose.key !== this.key || restarted) this.play(pose, this.pair ? pose.t : undefined, dt);
    else if (this.cur) {
      if (pose.loop) this.cur.timeScale = pose.speed;
      else if (!this.pair && strike && Math.abs(this.cur.time - pose.t) > 0.12) this.cur.time = Math.min(this.cur.getClip().duration, Math.max(0, pose.t - dt * pose.speed)); // stay on the sim's tick (the mixer adds this frame's step below)
    }
    this.diag.clip = this.curClip; this.diag.state = f.state; this.diag.y = f.y ?? 0;
    // the mixer, then a held guard, then the fist, then the springs
    if (this.partial !== null && this.cur) this.cur.timeScale = pose.speed * this.partial;
    this.mixer.update(dt);
    if (this.partial !== null && this.cur) this.cur.timeScale = pose.speed;
    this.partial = null;
    if (this.cur && pose.cap !== undefined && this.cur.time > pose.cap) this.cur.time = pose.cap;
    this.diag.fist = !hasFingers(this.cur ? this.cur.getClip() : null);
    if (this.diag.fist) for (const e of this.fist) e.bone.quaternion.copy(e.q);

    // placement: the sim's x, lifted by the jump height; a travelling clip's drift cancelled
    let x = f.x, z = 0; const lift = Math.max(0, f.y ?? 0);
    if (this.pinClip && this.cur) {
      const d = driftAt(this.pinClip, this.cur.time), fwd = d.fwd - this.pinFrom.fwd, lat = d.lat - this.pinFrom.lat, s = Math.sin(this.yaw), c = Math.cos(this.yaw);
      x -= s * fwd + c * lat; z -= c * fwd - s * lat; // facing vec (sin, cos), the fighter's left (c, -s) (the clips' lat = +x)
    }
    if (o.shake) { this.shk = -this.shk; x += this.shk * o.shake; } // the hit-stop shake: the victim jitters side to side, every frame
    this.holder.position.x = x; this.holder.position.y = lift; this.holder.position.z = z; this.holder.rotation.y = this.yaw;
    if (this.springs) { if (o.snap) this.springs.reset(); this.springs.update(dt); }
    this.shadow.position.x = f.x; this.shadow.position.z = 0;
    const sc = 1 / (1 + lift * 0.6); this.shadow.scale.x = sc; this.shadow.scale.y = sc; this.shadow.scale.z = sc;
  }

  /** @param {import("./anim3d.js").Pose} pose @param {number} seconds */
  startPair(pose, seconds) { this.pair = { pose, t: 0, seconds }; }

  /** An additive push over whatever plays (a block): its own action, summed onto the mix. @param {import("./anim3d.js").Pose} pose */
  react(pose) {
    if (this.pair) return;
    const clip = this.assets.clips[pose.clip]; if (!clip) return;
    const a = this.acts[pose.clip] ??= this.mixer.clipAction(clip);
    a.blendMode = THREE.AdditiveAnimationBlendMode; a.reset(); a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = false; a.setEffectiveWeight(1); a.play();
  }

  dispose() {
    this.scene.remove(this.holder); this.scene.remove(this.shadow);
    this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.root);
    for (const m of this.mats) m.dispose();
    this.glovemat.dispose();
    this.root.traverse((/** @type {any} */ n) => { if (n.isSkinnedMesh) n.skeleton?.dispose?.(); }); // the bone texture is per clone
    this.shadow.material.dispose(); this.shadow.geometry.dispose();
  }
}

const MAX_PROPS = 6;
/** Projectile props (docs/34 §7): the dart throws an acorn, the ringo a fish: small original cartoon meshes tinted by the owner's corner, a short spin. Two meshes each, pooled.
 * @param {any} scene */
export function createProps(scene) {
  const group = new THREE.Group(); scene.add(group);
  /** @type {any[]} */ const owned = [];
  const geo = (/** @type {any} */ g) => (owned.push(g), g);
  const geos = {
    nut: geo(new THREE.SphereGeometry(0.11, 10, 8)), cap: geo(new THREE.SphereGeometry(0.12, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)),
    fish: geo(new THREE.SphereGeometry(0.13, 10, 8)), tail: geo(new THREE.ConeGeometry(0.09, 0.15, 6)),
  };
  /** @type {Record<string, any>} */ const mats = {};
  const mat = (/** @type {string} */ k, /** @type {number} */ color) => (mats[k] ??= (() => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.6 }); owned.push(m); return m; })());
  /** @type {{ acorn: any, fish: any, corner: string }[]} */ const slots = [];
  const make = () => {
    const acorn = new THREE.Group(), fish = new THREE.Group();
    const nut = new THREE.Mesh(geos.nut, mat("nut-red", KIT.red.shirt)), cap = new THREE.Mesh(geos.cap, mat("cap", 0x6b4a2b));
    nut.scale.set(1, 1.15, 1); cap.position.y = 0.05; acorn.add(nut, cap);
    const body = new THREE.Mesh(geos.fish, mat("fish-red", KIT.red.shirt)), tail = new THREE.Mesh(geos.tail, mat("fin", 0xf2c14e));
    body.scale.set(1.8, 0.9, 0.6); tail.position.x = -0.27; tail.rotation.z = Math.PI / 2; fish.add(body, tail);
    acorn.visible = false; fish.visible = false; group.add(acorn, fish);
    return { acorn, fish, corner: "red", nut, body };
  };
  for (let i = 0; i < MAX_PROPS; i++) slots.push(/** @type {any} */ (make())); // hidden, but in the scene from the start: the Comic shaders compile in the warm-up
  let spin = 0;
  return {
    group, slots,
    /** @param {any[]} list state.projectiles @param {(owner: string) => { char: string, corner: "red" | "blue" } | null} who @param {number} dt */
    update(list, who, dt) {
      spin += dt * 16;
      const n = Math.min(MAX_PROPS, (list || []).length);
      slots.forEach((s, i) => {
        const p = i < n ? list[i] : null;
        s.acorn.visible = false; s.fish.visible = false;
        if (!p) return;
        const w = who(p.owner), corner = w?.corner ?? "red", kind = w?.char === "ringo" ? "fish" : "acorn";
        const g = s[kind], t = /** @type {any} */ (s);
        if (t.corner !== corner) { t.corner = corner; t.nut.material = mat(`nut-${corner}`, KIT[corner].shirt); t.body.material = mat(`fish-${corner}`, KIT[corner].shirt); }
        g.visible = true; g.position.x = p.x; g.position.y = Number.isFinite(p.y) ? p.y : 1; g.position.z = 0;
        if (kind === "fish") { g.scale.x = p.dir < 0 ? -1 : 1; g.rotation.x = spin * 0.6; g.rotation.z = Math.sin(spin * 0.5) * 0.15; } else g.rotation.z = -(p.dir < 0 ? -1 : 1) * spin;
      });
    },
    dispose() { scene.remove(group); for (const o of owned) o.dispose?.(); group.children.length = 0; slots.length = 0; },
  };
}

/** The fighters on the stage: creates, updates and removes actors to match each state.
 * @param {{ scene: any, assets: Assets }} o */
export function createActors({ scene, assets }) {
  /** @type {Map<string, Actor>} */ const actors = new Map();
  const props = createProps(scene);
  /** @type {Record<string, { char: string, corner: "red" | "blue" }>} */ let who = {};
  return {
    actors, props,
    /** What the cast looks like (id, animal, corner): changes when a match seats a different set, so the screen warms the shaders before the fight. */
    sig() { return [...actors.values()].map((a) => `${a.id}:${a.char}:${a.corner}`).sort().join("|"); },
    /** Bring the actors in line with a state. @param {any} st the broadcast state @param {{ dt: number, animDt?: number, snap?: boolean, show?: Record<string, string>, cine?: boolean, cineT?: number, shake?: Record<string, number> }} ctx
     * `show`: fighter id -> show clip; `cine`: the ult cinematic is running (the victim holds the hit pose, the attacker plays its finisher at `cineT` seconds into the shot, anim3d);
     * `shake`: fighter id -> metres of hit-stop shake (the victim). */
    sync(st, ctx) {
      const seen = new Set(), animDt = ctx.animDt ?? ctx.dt, fs = st.fighters || [];
      const m = st.match || null, over = st.phase === "over" && m && m.result;
      who = {};
      fs.forEach((/** @type {any} */ f, /** @type {number} */ i) => {
        const char = CHARS.includes(f.char) ? f.char : CHARS[i % CHARS.length], corner = cornerFor(f, i);
        who[f.id] = { char, corner };
        let a = actors.get(f.id);
        if (a && (a.char !== char || a.corner !== corner)) { a.dispose(); actors.delete(f.id); a = undefined; } // a new match: this id now fights as another animal / from the other corner
        if (!a) { a = new Actor(f.id, assets, scene, { char, corner }); actors.set(f.id, a); }
        seen.add(f.id);
        const won = over ? (m.result.winner === f.id ? "win" : m.result.winner ? "lose" : null) : null;
        const hide = f.active === false && f.state === "ko" && fs.some((/** @type {any} */ q) => q !== f && q.side === f.side && q.active !== false); // Tag: the KO'd member leaves once its partner is in
        a.update(f, { dt: ctx.dt, animDt, won, show: ctx.show && ctx.show[f.id], snap: !!ctx.snap, cine: !!ctx.cine, cineT: ctx.cineT, shake: ctx.shake && ctx.shake[f.id], hide });
      });
      for (const [id, a] of actors) if (!seen.has(id)) { a.dispose(); actors.delete(id); }
      props.update(st.projectiles || [], (owner) => who[owner] ?? null, animDt);
    },
    /** Server events -> one-shots: what hit a body (its flinch), the wall bounce, a block's push, the throw pair, a tag in / out. @param {any} e */
    onEvent(e) {
      if (!e || typeof e.t !== "string") return;
      const meta = assets.meta;
      const h = hitFor(e);
      if (h) { const a = actors.get(h.id); if (a) { a.hit = h.hit; a.air = a.lastY > 0; } }
      if (e.t === "wall") { const a = actors.get(e.on); if (a) a.wall = true; }
      if (e.t === "tag") { const i = actors.get(e.in), o = actors.get(e.out); if (i) i.entryT = 0; if (o) o.exitT = 0; }
      const p = pairFor(e, meta);
      if (p) {
        const A = actors.get(p.att.id), B = actors.get(p.mate.id);
        if (A && B) { A.startPair(p.att.pose, p.seconds); B.startPair(p.mate.pose, p.seconds); }
        return;
      }
      const r = reactionFor(e, meta);
      if (r) { const a = actors.get(r.id); if (a) a.react(r.pose); }
    },
    /** Per fighter: the clip it plays, the sim state, whether the fist pose is laid over it, whether it is drawn, its lift. */
    diag() { return Object.fromEntries([...actors].map(([id, a]) => [id, a.diag])); },
    /** Milliseconds the spring solvers took in the last sync, all bodies. */
    springMs() { let t = 0; for (const a of actors.values()) t += a.springs ? a.springs.ms : 0; return t; },
    dispose() { for (const a of actors.values()) a.dispose(); actors.clear(); props.dispose(); },
  };
}
