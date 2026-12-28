// @ts-check
// The people in the alley (docs/40 §3): one figure for each body of the cast (walk.js), a clone of its character's skin with materials of its own. Skins come
// when first needed, the rest when the browser has time. Shadows, rings and bursts are a sheet each: one draw for everybody.

import { createCast, CLIPS } from "./walk.js";
import { withLegs, calmed } from "./dance.js";
import { createSprings } from "./spring.js";
import { isCrewMaterial, crewMaterial } from "./crew-glsl.js";
import { MIRROR } from "./kit.js";
import { CREW_IDS } from "../../../../shared/crew.js";

/** @typedef {import('./walk.js').Body} Body */
/** @typedef {import('./kit.js').Kit} Kit */
/** @typedef {{ id: string, char: string | null | undefined, connected: boolean, color: string }} Person */

const BEHIND = -0.85; // who runs in is gone before the wall at the end of the hall
const SLOTS = 24, BURSTS = 8, BITS = 9, BURST_S = 0.7;
const RETRY_MS = 2500, BACK_MS = 2500; // a skin that failed is asked for once more; coming back from a game waits this long for skins
const FADE = 0.2;
/** How much quieter a head is than its clip has it, for the cheer and the dance: thrown back, a snout shows nothing but its throat.
 * @type {Record<string, [number, number]>} */
const CALM = { snaps: [0.8, 0.3], dart: [0.7, 0], riot: [0.8, 0.8], silk: [0.5, 0.5] }, CALMER = [0.5, 0];
// The look draws light in steps, so more light would not show: the dark colours of a head are lifted instead, the light ones hardly change.
const HEADS = "0.75";
const FLAT = { rx: -Math.PI / 2 };

/** What a skin does here and in no game: it can go grey (0..1), and light from the front falls on faces that hats, brows and the high lamps leave in the dark.
 * @param {any} m @param {{ value: number }} grey @param {{ value: number }} front */
function alleySkin(m, grey, front) {
  const was = m.onBeforeCompile, tag = "#include <roughnessmap_fragment>", lit = "#include <lights_fragment_end>";
  m.defines = { ...(m.defines || {}), ALLEY_CREW: "" }; // a program of its own
  m.onBeforeCompile = (/** @type {any} */ s, /** @type {any} */ r) => {
    was?.call(m, s, r);
    s.uniforms.uGrey = grey; s.uniforms.uFront = front;
    for (const t of [tag, lit]) if (!s.fragmentShader.includes(t)) throw new Error(`alley: no ${t}`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uGrey; uniform float uFront;")
      .replace(lit, `${lit}\nreflectedLight.directDiffuse += vec3(2.7, 2.5, 2.2) * uFront * smoothstep(0.3, 0.75, normal.z);`)
      .replace(tag, `float alleyUp = cameraPosition.y - dot(viewMatrix[1].xyz, vViewPosition); // metres above the ground
diffuseColor.rgb = mix(diffuseColor.rgb, pow(diffuseColor.rgb, vec3(${HEADS})), uFront * smoothstep(1.25, 1.5, alleyUp));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15)) * 0.8 + 0.03), uGrey);\n${tag}`);
  };
}

/** One body to look at.
 * @param {any} THREE @param {any} comic @param {any} skin the loaded file @param {string} char @param {Record<string, any>} clips
 * @param {{ value: number }} front */
function createFigure(THREE, comic, skin, char, clips, front) {
  const root = THREE.cloneSkinned(skin.scene), holder = new THREE.Group(), grey = { value: 0 };
  root.updateMatrixWorld(true);
  /** @type {Map<any, any>} */ const mats = new Map();
  root.traverse((/** @type {any} */ o) => {
    if (o.isSkinnedMesh) o.bind(o.skeleton, o.matrixWorld); // Dart's rig is scaled and its bones expect that; for the others this changes nothing
    if (!o.isMesh) return;
    o.frustumCulled = false;
    if (o.name === "tail_kart") { o.visible = false; return; } // the racer's
    o.layers.enable(MIRROR);
    let m = mats.get(o.material);
    if (!m) {
      mats.set(o.material, m = o.material.clone());
      if (isCrewMaterial(m)) crewMaterial(m);
      alleySkin(m, grey, front); comic.patchMaterial(m, { clean: true });
    }
    o.material = m;
  });
  const springs = createSprings(root, char, { tails: true, ground: 0 }); // before the first clip: it reads how the bones are at rest
  holder.rotation.order = "YXZ"; holder.add(root);
  const mixer = new THREE.AnimationMixer(root), head = root.getObjectByName("DEF-head"), neck = root.getObjectByName("DEF-neck");
  const turned = [[neck, 0.35], [head, 0.65]].map(([bone, k]) => ({ bone, k, was: bone.quaternion.clone() }));
  const [up, q, turn, back] = [0, 1, 2, 3].map(() => new THREE.Quaternion()), e = new THREE.Euler(0, 0, 0, "YXZ");
  /** What plays, the newest last: it covers those below as it comes in. @type {{ clip: string, action: any, k: number, speed: number }[]} */ let layers = [];
  /** @type {Map<string, any[]>} */ const actions = new Map();
  let run = -1, height = 0, squash = 0, lean = 0;

  /** An action for a clip that is not playing yet: a wave over a wave needs two. @param {string} name */
  function actionFor(name) {
    const all = actions.get(name) ?? [];
    actions.set(name, all);
    let a = all.find((x) => !layers.some((l) => l.action === x));
    if (!a) { a = mixer.clipAction(all.length ? clips[name].clone() : clips[name]); all.push(a); }
    a.reset(); a.play();
    return a;
  }
  return {
    holder, char,
    /** @param {Body} b @param {number} dt */
    pose(b, dt) {
      if (b.run !== run) {
        run = b.run;
        layers.push({ clip: b.clip, action: actionFor(b.clip), k: layers.length ? 0 : 1, speed: b.speed });
      }
      for (const t of turned) t.bone.quaternion.copy(t.was); // three.js writes a bone only when its clip moved it
      let rest = 1;
      for (let i = layers.length - 1; i >= 0; i--) {
        const l = layers[i], top = i === layers.length - 1;
        if (top) l.action.time = Math.min(b.clipT, l.action.getClip().duration - 1e-4);
        else l.action.time = /Loop/.test(l.clip) ? (l.action.time + dt * l.speed) % CLIPS[l.clip] : Math.min(CLIPS[l.clip] - 1e-4, l.action.time + dt);
        if (top) l.speed = b.speed;
        if (l.k < 1) l.k = Math.min(1, l.k + dt / FADE);
        const w = rest * (i ? l.k * l.k * (3 - 2 * l.k) : 1);
        l.action.setEffectiveWeight(w); rest -= w;
        if (l.k === 1 && i) { for (const o of layers.splice(0, i)) o.action.stop(); break; }
      }
      mixer.update(0);
      if (height > 0.03 && b.y <= 0.001 && b.mode === "stand") squash = 1; // landed
      height = b.y; squash = Math.max(0, squash - dt / 0.2);
      const s = Math.sin(squash * Math.PI) * 0.09, tilt = b.clip === "Jog_Fwd_Loop" ? 0.1 : 0;
      lean += (tilt - lean) * Math.min(1, dt * 8);
      holder.position.set(b.x, b.y, b.z); holder.rotation.set(lean, b.heading, 0); holder.scale.set(1 + s * 0.6, 1 - s, 1 + s * 0.6);
      holder.updateMatrixWorld(true);
      for (const t of turned) { // the head's turn, in the body's axes, on top of the clip
        t.was.copy(t.bone.quaternion);
        if (Math.abs(b.look) + Math.abs(b.nod) < 1e-3) continue;
        t.bone.parent.getWorldQuaternion(up);
        turn.setFromEuler(e.set(b.nod * t.k, b.look * t.k, 0)); back.copy(holder.quaternion).invert();
        q.copy(holder.quaternion).multiply(turn).multiply(back);
        t.bone.quaternion.premultiply(up.clone().invert().multiply(q).multiply(up)); t.bone.updateWorldMatrix(false, true);
      }
      springs?.update(dt);
      grey.value += ((b.grey ? 1 : 0) - grey.value) * Math.min(1, dt * 5);
    },
    dispose() {
      holder.removeFromParent();
      mixer.stopAllAction(); mixer.uncacheRoot(root);
      for (const m of mats.values()) m.dispose();
      root.traverse((/** @type {any} */ o) => { if (o.isSkinnedMesh) o.skeleton.dispose(); });
    },
  };
}
/** @typedef {ReturnType<typeof createFigure>} Figure */

/**
 * Call it before the scene's materials are patched: its sheets are part of the scene.
 * @param {{ kit: Kit, comic: any, place: { spots: number[][], entry: number[][], door: number[], blocks: number[][], lanes: number[][] },
 *   reduced: boolean, onReady?: () => void }} o onReady: someone's skin has come
 */
export function createCrew({ kit: K, comic, place, reduced, onReady }) {
  const { THREE, scene } = K, cast = createCast({ ...place, reduced }), stop = new AbortController();
  /** @type {Person[]} */ let people = [];
  /** @type {Map<string, Figure>} */ const figures = new Map();
  /** @type {Map<string, any>} */ const skins = new Map(); // what has come; "no" for one that will not
  /** @type {Map<string, Record<string, any>>} */ const moves = new Map(); // the clips as each character plays them
  /** @type {Set<string>} */ const asked = new Set();
  /** @type {Set<any>} */ const timers = new Set();
  /** A figure of each new skin is drawn once under the ground, so nobody's first step waits for the graphics card; the first stays, unseen, and keeps
   * the shader. @type {Figure[]} */ let warming = [];
  /** @type {Figure | null} */ let keeper = null;
  /** @type {any} */ let rig = null;
  /** @type {Record<string, any>} */ let clips = {};
  const front = { value: 0 };
  let gone = false, back = false, colors = new Map(), clock = 0;
  /** @type {any} */ let patience = null; // the timer of comeBack()
  /** @type {WeakSet<any>} */ const said = new WeakSet(); // errors the console has heard of

  // ---------- on the ground and in the air ----------
  const disc = K.picture(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 6, 64, 64, 62);
    r.addColorStop(0, "rgba(0,0,0,.8)"); r.addColorStop(0.6, "rgba(0,0,0,.6)"); r.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  });
  const hoop = K.picture(256, 256, (g) => {
    for (const [w, c] of /** @type {[number, string][]} */ ([[26, "#0c0818"], [15, "#fff"]])) {
      g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(128, 128, 112, 0, 7); g.stroke();
    }
  });
  const star = K.picture(512, 256, (g) => { // left: a comic burst; right: one of its bits
    const spiky = (/** @type {number} */ x, /** @type {number} */ n, /** @type {number} */ r, /** @type {number} */ dent) => {
      g.beginPath();
      for (let i = 0; i < n * 2; i++) {
        const a = (i * Math.PI) / n - Math.PI / 2, l = i % 2 ? r * dent : r * (n > 5 && i % 4 ? 0.82 : 1);
        g.lineTo(x + Math.cos(a) * l, 128 + Math.sin(a) * l);
      }
      g.closePath();
    };
    g.lineJoin = "round"; g.strokeStyle = "#0c0818"; g.fillStyle = "#fff"; g.lineWidth = 12;
    spiky(128, 13, 116, 0.68); g.stroke(); g.fill(); g.lineWidth = 34; spiky(384, 5, 92, 0.46); g.stroke(); g.fill();
  });
  const shadows = K.sheet(SLOTS, { map: disc, see: true, order: 1, look: { soft: true } });
  const rings = K.sheet(SLOTS, { map: hoop, see: true, order: 1 }), sparks = K.sheet(BURSTS * (BITS + 1), { map: star, see: true, order: 3 });
  for (const [i, s] of [shadows, rings, sparks].entries()) for (let k = 0; k < [SLOTS, SLOTS, BURSTS * (BITS + 1)][i]; k++) s.set(k, null);
  /** @type {{ t: number, x: number, y: number, z: number, c: number[], n: number }[]} */ const bursts = [];
  const ink = new THREE.Color();
  const rgb = (/** @type {string} */ hex) => { ink.set(hex); return [ink.r, ink.g, ink.b]; };
  let shaded = 0, ringed = 0, sparked = 0;

  /** One for everybody at their spot: under the feet of who stands there, empty for who is still choosing or on the way in. @param {Body[]} bodies */
  function drawRings(bodies) {
    let n = 0;
    if (!cast.away()) for (const p of people) {
      const spot = place.spots[cast.seat(p.id)], b = bodies.find((q) => q.playerId === p.id && q.mode === "stand");
      if (!spot || n === SLOTS) continue;
      const [x, z] = b ? [b.x, b.z] : spot, c = colors.get(p.id) ?? [0.4, 0.4, 0.4], k = p.connected === false ? 0.35 : 1;
      const wide = 1.16 * (b || reduced ? 1 : 1 + 0.05 * Math.sin(clock * 3)); // an empty one breathes
      rings.set(n, null, { ...FLAT, x, y: 0.036, z, w: wide, h: wide }); rings.paint(n++, c[0] * k, c[1] * k, c[2] * k);
    }
    for (let k = n; k < ringed; k++) rings.set(k, null);
    ringed = n;
  }

  /** @param {number} dt */
  function drawBursts(dt) {
    let n = 0;
    for (const b of bursts) {
      b.t += dt;
      const u = Math.min(1, b.t / BURST_S), out = 1 - (1 - u) ** 3, size = 1.75 * Math.min(1, b.t / 0.1) * (u > 0.45 ? 1 - ((u - 0.45) / 0.55) ** 2 : 1);
      const burst = { w: size, h: size, x: b.x, y: b.y, z: b.z - 0.5, rz: b.n + u * 0.25, uv: [0, 0, 0.5, 1] };
      sparks.set(n, null, size > 0.02 ? burst : undefined); sparks.paint(n++, b.c[0], b.c[1], b.c[2]);
      for (let i = 0; i < BITS; i++) { // bits fly out behind the shoulders and fall
        const a = (i / BITS) * Math.PI * 2 + b.n, far = 0.35 + (0.55 + (i % 3) * 0.14) * out, s = 0.2 * (1 - u) ** 0.6;
        const x = b.x + Math.cos(a) * far, y = b.y + Math.sin(a) * far * 0.8 - u * u * 0.35;
        sparks.set(n, null, u < 1 ? { w: s, h: s, x, y, z: b.z - 0.3, rz: a + u * 5, uv: [0.5, 0, 1, 1] } : undefined);
        const w = i % 3 === 0 ? 1 : 0; sparks.paint(n++, b.c[0] + (1 - b.c[0]) * w, b.c[1] + (0.95 - b.c[1]) * w, b.c[2] + (0.85 - b.c[2]) * w);
      }
    }
    for (let k = n; k < sparked; k++) sparks.set(k, null);
    sparked = n;
    while (bursts.length && bursts[0].t >= BURST_S) bursts.shift();
  }

  // ---------- files ----------
  const later = (/** @type {() => void} */ f, /** @type {number} */ ms) => {
    const t = setTimeout(() => { timers.delete(t); if (!gone) f(); }, ms);
    timers.add(t);
    return t;
  };
  const wait = (/** @type {number} */ ms) => new Promise((ok) => later(() => ok(undefined), ms));
  /** Once for each error. @param {string} what @param {any} err */
  function warn(what, err) {
    if (err && said.has(err)) return;
    if (err) said.add(err);
    console.warn(`the alley goes on without ${what}: ${err?.message ?? err}`);
  }
  /** @param {string} path @returns {Promise<any>} */
  async function load(path) {
    for (let n = 0; ; n++) {
      try {
        const r = await fetch(new URL(`./assets/${path}`, import.meta.url), { signal: stop.signal });
        if (!r.ok) throw new Error(`${r.status}`);
        return await new THREE.GLTFLoader().parseAsync(await r.arrayBuffer(), "");
      } catch (err) {
        if (gone) throw err;
        if (n) { warn(path, err); throw err; }
        await wait(RETRY_MS);
      }
    }
  }
  const free = (/** @type {any} */ skin) => skin.scene.traverse((/** @type {any} */ o) => {
    if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); }
    if (o.isSkinnedMesh) o.skeleton.dispose();
  });
  const motion = load("anims.glb").then((f) => { rig = f.scene; clips = Object.fromEntries(f.animations.map((/** @type {any} */ c) => [c.name, c])); });
  motion.catch(() => {});
  /** @param {string} char */
  function want(char) {
    if (asked.has(char) || !CREW_IDS.includes(char)) return;
    asked.add(char);
    Promise.all([load(`crew/${char}_skin.glb`), motion]).then(([skin]) => {
      if (gone) return free(skin);
      const dance = `CEL_${char}`, [cheer, calm] = CALM[char] ?? CALMER;
      /** @type {Record<string, any>} */ const own = { ...clips, MX_Cheer: calmed(THREE, clips.MX_Cheer, cheer) };
      if (char !== "dart") own[dance] = withLegs(THREE, rig, clips[dance], clips.Idle_Loop, calm); // the squirrel's dance has legs, and jumps
      moves.set(char, own);
      const f = createFigure(THREE, comic, skin, char, own, front);
      f.holder.position.y = -30; scene.add(f.holder); warming.push(f);
      skins.set(char, skin);
    }).catch((err) => {
      if (gone) return;
      skins.set(char, "no"); warn(`crew/${char}`, err);
    }).finally(() => { if (!gone) { tell(); onReady?.(); next(); } });
  }
  /** The ones nobody has yet, one by one, when there is time. */
  function next() {
    const char = CREW_IDS.find((c) => !asked.has(c));
    if (!char || [...asked].some((c) => !skins.has(c))) return;
    const idle = /** @type {any} */ (globalThis).requestIdleCallback;
    if (idle) idle(() => { if (!gone) want(char); }, { timeout: 4000 }); else later(() => want(char), 300);
  }

  const has = (/** @type {string | null} */ char) => !!char && skins.has(char) && skins.get(char) !== "no";
  /** Tell the cast who has a body to show. */
  function tell() {
    if (gone) return;
    cast.set(people.map((p) => (has(p.char ?? null) ? p : { ...p, char: null })));
    if (back && people.every((p) => !p.char || skins.has(p.char) || !CREW_IDS.includes(p.char))) { back = false; cast.fromDoor(); }
  }

  return {
    cast,
    /** Who is here. @param {Person[]} players */
    update(players) {
      people = players; colors = new Map(players.map((p) => [p.id, rgb(p.color)]));
      for (const p of players) if (p.char) want(p.char);
      tell(); next();
    },
    /** @param {string} id @param {string} reaction */
    react(id, reaction) {
      if (!cast.react(id, reaction)) return;
      const b = cast.bodies().find((x) => x.playerId === id && x.mode !== "off");
      if (!b || reduced) return;
      if (bursts.length === BURSTS) bursts.shift();
      bursts.push({ t: 0, x: b.x, y: 1.15, z: b.z, c: colors.get(id) ?? [1, 1, 1], n: clock * 7 });
    },
    leave() { back = false; clearTimeout(patience); cast.toDoor(); },
    /** Out of the door again, as soon as the skins are there. */
    comeBack() {
      cast.toDoor(); back = true; tell();
      clearTimeout(patience);
      patience = later(() => { if (back) { back = false; cast.fromDoor(); } }, BACK_MS);
    },
    /** How much light comes from the front: 0 while the arcade is closed. @param {number} k */
    light(k) { front.value = k; },
    /** One frame. @param {number} dt */
    step(dt) {
      clock += dt;
      cast.step(dt);
      const bodies = cast.bodies(), seen = new Set();
      let n = 0;
      for (const b of bodies) {
        let f = figures.get(b.key);
        if (!f) {
          f = createFigure(THREE, comic, skins.get(b.char), b.char, moves.get(b.char) ?? clips, front);
          figures.set(b.key, f); scene.add(f.holder);
        }
        seen.add(b.key); f.pose(b, dt); f.holder.visible = b.mode !== "run" || b.z > BEHIND;
        if (n >= SLOTS || b.z < -0.1) continue;
        const wide = 1.25 / (1 + b.y * 1.5);
        shadows.set(n, null, { ...FLAT, x: b.x, y: 0.03, z: b.z, w: wide, h: wide }); shadows.paint(n++, 1, 1, 1, 0.75);
      }
      for (let k = n; k < shaded; k++) shadows.set(k, null);
      shaded = n;
      drawRings(bodies);
      for (const [key, f] of figures) if (!seen.has(key)) { f.dispose(); figures.delete(key); }
      if (bursts.length || sparked) drawBursts(dt);
    },
    /** After a frame was drawn: what was only warming up can go. */
    drawn() {
      for (const f of warming) if (keeper) f.dispose(); else { keeper = f; f.holder.visible = false; }
      warming = [];
    },
    /** Must every frame be drawn? */
    busy: () => cast.busy() || !!bursts.length || !!warming.length || back,
    /** Is there a file still to come? */
    loading: () => CREW_IDS.some((c) => !skins.has(c)),
    dispose() {
      gone = true; stop.abort();
      for (const t of timers) clearTimeout(t);
      for (const f of [...figures.values(), ...warming, ...(keeper ? [keeper] : [])]) f.dispose();
      for (const s of skins.values()) if (s !== "no") free(s);
      figures.clear(); skins.clear(); warming = []; keeper = null;
    },
  };
}
/** @typedef {ReturnType<typeof createCrew>} Crew */
