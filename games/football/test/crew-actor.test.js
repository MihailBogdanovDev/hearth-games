// @ts-check
// The crew skins on the court (docs/32 section 5) with the real vendored three.js (no WebGL): a one-material skin takes the team kit by its `_kit` mask (uniforms, no material
// colour change), the blackout glows the kit only, every skin is a one-material crew skin and tints, an Actor keeps its character, and removing an actor frees
// every skeleton. The GLSL itself is compiled by the browser; the shader text is covered by crew-glsl.test.js (racer) and comic.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? /** @type {any} */ (t)[k] : k === "measureText" ? () => ({ width: 10 }) : k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: (t, k, v) => { /** @type {any} */ (t)[k] = v; return true; } });
/** @type {any} */ (globalThis).document = { createElement: () => ({ style: {}, width: 0, height: 0, getContext: () => ctx2d, addEventListener() {}, parentNode: null }) };

const { THREE } = await import("../screen/three.js");
const { createActors, V2_HAND, tintKit, KITS, CHARS, charFor } = await import("../screen/actors3d.js");
const { crewKitOf } = await import("../screen/crew-glsl.js");
const { createComic } = await import("../screen/comic.js");

const dir = fileURLToPath(new URL("../assets/crew3d/", import.meta.url));
/** @param {string} id */
async function skin(id) {
  const buf = readFileSync(`${dir}${id}_skin.glb`);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return /** @type {Promise<any>} */ (new Promise((res, rej) => new THREE.GLTFLoader().parse(ab, "", res, rej)));
}
/** @param {any} root @returns {any[]} */
function materials(root) { const out = /** @type {Set<any>} */ (new Set()); root.traverse((/** @type {any} */ o) => { if (o.isMesh) for (const m of [o.material].flat()) out.add(m); }); return [...out]; }
/** @param {number} hex @returns {number[]} linear */
const lin = (hex) => new THREE.Color(hex).toArray();
const near = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
const riot = await skin("riot");
const dims = { w: 1100, h: 700, goal: 180, depth: 50 };
/** @param {string} [id] */
function state(id = "a") {
  return { phase: "play", pitch: dims, clock: 90, score: { red: 0, blue: 0 }, ball: { x: 500, y: 300, z: 40, vx: 0, vy: 0, vz: 0, owner: null },
    players: [{ id, body: id, name: "A", side: "red", ai: false, color: "#ff0", x: 300, y: 300, fx: 1, fy: 0, charge: 0, tackling: false }],
    keepers: [{ team: "red", x: 20, y: 350, holding: false }] };
}
const ctx = () => ({ dims, dt: 1 / 60, animDt: 1 / 60, clock: 1, snap: false, safeName: (/** @type {unknown} */ n) => String(n).slice(0, 12) });
const fakeRenderer = () => /** @type {any} */ ({ getPixelRatio: () => 1, getDrawingBufferSize: (/** @type {any} */ v) => v.set(1920, 1080), getRenderTarget: () => null, setRenderTarget() {}, setScissorTest() {}, setViewport() {}, setScissor() {}, setClearColor() {}, clear() {}, render() {}, compileAsync: () => Promise.resolve() });
const cast = () => createActors({ scene: new THREE.Scene(), assets: { skins: Object.fromEntries(CHARS.map((c) => [c, riot])), clips: {} }, blob: new THREE.Texture() });

test("tintKit by mask: shirt and trim uniforms, no material colour change", () => {
  const root = THREE.cloneSkinned(riot.scene);
  root.traverse((/** @type {any} */ o) => { if (o.isMesh) o.material = o.material.clone(); }); // our own copies, as an Actor has: not the cached skin's
  const crew = materials(root).filter((m) => m.name === "crew");
  assert.ok(crew.length >= 1);
  const before = crew.map((m) => m.color.getHex());
  tintKit(root, "red", false);
  for (const m of crew) {
    const k = crewKitOf(m);
    assert.equal(k.on, 1);
    assert.ok(near(k.shirt, lin(KITS.red.shirt)) && near(k.trim, lin(KITS.red.trim)));
    assert.deepEqual(m.userData.kit, { team: "red", keeper: false, part: "mask" });
  }
  tintKit(root, "blue", true);
  for (const m of crew) {
    const k = crewKitOf(m);
    assert.ok(near(k.shirt, lin(KITS.blue.shell)) && near(k.trim, lin(KITS.blue.shellTrim)));
    assert.deepEqual(m.userData.kit, { team: "blue", keeper: true, part: "mask" });
  }
  assert.deepEqual(crew.map((m) => m.color.getHex()), before, "the body colour is untouched");
});

test("blackout glows the kit only", () => {
  const c = cast();
  try {
    c.sync(state(), ctx());
    const crew = (c.actors.get("a")?.mats || []).filter((/** @type {any} */ m) => m.name === "crew");
    assert.ok(crew.length >= 1);
    const ei = crew.map((/** @type {any} */ m) => m.emissiveIntensity), em = crew.map((/** @type {any} */ m) => m.emissive.getHex());
    c.setDark(0.8);
    for (const m of crew) assert.ok(near(crewKitOf(m).glow, lin(0xE5512F).map((v) => v * 0.8)), "glow = linear team colour x d");
    assert.deepEqual(crew.map((/** @type {any} */ m) => m.emissiveIntensity), ei);
    assert.deepEqual(crew.map((/** @type {any} */ m) => m.emissive.getHex()), em);
    c.setDark(0);
    for (const m of crew) assert.ok(near(crewKitOf(m).glow, [0, 0, 0]));
  } finally { c.dispose(); }
});

test("every skin is crew: all six tint, get Comic on three's real shader, and share one program key", async () => {
  const skins = Object.fromEntries(await Promise.all(CHARS.map(async (ch) => [ch, await skin(ch)])));
  const scene = new THREE.Scene(), c = createActors({ scene, assets: { skins, clips: {} }, blob: new THREE.Texture() });
  try {
    const pick = (/** @type {string} */ ch) => { for (let i = 0; ; i++) if (charFor(`m${i}`) === ch) return `m${i}`; };
    const st = state(pick(CHARS[0]));
    CHARS.slice(1).forEach((ch, i) => st.players.push({ ...st.players[0], id: pick(ch), body: pick(ch), x: 400 + i * 40 }));
    c.sync(st, ctx());
    createComic({ renderer: fakeRenderer() }).patchScene(scene);
    assert.deepEqual([...new Set([...c.actors.values()].map((a) => a.char))].sort(), [...CHARS].sort(), "every character is on the pitch");
    const mats = [...c.actors.values()].flatMap((a) => { const out = /** @type {any[]} */ ([]); a.root.traverse((/** @type {any} */ o) => { if (o.isSkinnedMesh) out.push(...[o.material].flat()); }); return out; }); // the skinned bodies only (the floor ring and blob are not skins)
    assert.ok(mats.length >= CHARS.length && mats.every((m) => m.name === "crew"), "every skin material is the crew material");
    const L = /** @type {any} */ (THREE.ShaderLib).standard;
    const build = (/** @type {any} */ m) => {
      const sh = { uniforms: THREE.UniformsUtils.clone(L.uniforms), vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
      m.onBeforeCompile(sh, {});
      const res = (/** @type {string} */ src) => { let t = src; for (let i = 0; i < 30 && /#include/.test(t); i++) t = t.replace(/^[ \t]*#include +<([\w./]+)>/gm, (_m, n) => /** @type {any} */ (THREE.ShaderChunk)[n]); return t; };
      return { vs: res(sh.vertexShader), fs: res(sh.fragmentShader), u: sh.uniforms };
    };
    const count = (/** @type {string} */ s, /** @type {string} */ t) => s.split(t).length - 1;
    for (const m of mats) {
      const { vs, fs, u } = build(m);
      assert.ok(!/#include/.test(vs + fs), "every include resolves: " + (vs + fs).split("\n").filter((l) => /#include/.test(l)).slice(0, 3).join(" / "));
      assert.equal(m.defines.CREW_VC, ""); assert.equal(m.userData.comic.kit, 1);
      assert.equal(count(fs, "float crewShirt ="), 1, "the crew edit appears once"); assert.equal(count(fs, "uniform vec3 uKitShirt"), 1);
      assert.ok(fs.indexOf("float crewShirt =") < fs.indexOf("crewShirt * uCmKit"), "the mask is declared before Comic uses it");
      assert.ok(fs.indexOf("flat varying float vCrewRegion") < fs.indexOf("vCrewRegion / 64.0") && vs.includes("vCrewRegion = _region"));
      for (const n of ["uKitShirt", "uKitTrim", "uKitOn", "uKitGlow", "uCmKit", "uCmKitCol", "uCmKitTrim", "uCmId"]) assert.ok(n in u, n);
      assert.equal(m.customProgramCacheKey(), mats[0].customProgramCacheKey());
    }
  } finally { c.dispose(); }
});

test("the CEL pose plays CEL_<char> when celebrate.glb loaded it, else MX_Victory", () => {
  const goal = (/** @type {string} */ id) => ({ ...state(id), phase: "celebrate", lastGoal: { team: "red", scorer: id }, celebrate: { by: id, team: "red", siuu: false } });
  const make = (/** @type {string[]} */ names) => createActors({ scene: new THREE.Scene(), assets: { skins: Object.fromEntries(CHARS.map((c) => [c, riot])), clips: Object.fromEntries(names.map((n) => [n, new THREE.AnimationClip(n, 1, [])])) }, blob: new THREE.Texture() });
  let id = "a"; for (let i = 0; charFor(id) !== "riot"; i++) id = `x${i}`;
  const withCel = make(["MX_Victory", "CEL_riot"]); withCel.sync(goal(id), ctx());
  assert.equal(withCel.actors.get(id)?.curClip, "CEL_riot");
  withCel.dispose();
  const without = make(["MX_Victory"]); without.sync(goal(id), ctx());
  assert.equal(without.actors.get(id)?.curClip, "MX_Victory");
  without.dispose();
});

test("the same looping CEL keeps its time when a SIUU shot starts over the win mood and when it hands back", () => {
  const make = () => createActors({ scene: new THREE.Scene(), assets: { skins: Object.fromEntries(CHARS.map((c) => [c, riot])), clips: { MX_Victory: new THREE.AnimationClip("MX_Victory", 1, []), CEL_riot: new THREE.AnimationClip("CEL_riot", 3, [new THREE.NumberKeyframeTrack("DEF-head.position[x]", [0, 3], [0, 1])]) } }, blob: new THREE.Texture() });
  let id = "a"; for (let i = 0; charFor(id) !== "riot"; i++) id = `x${i}`;
  const c = make(), st = { ...state(id), phase: "celebrate", lastGoal: { team: "red", scorer: id }, celebrate: { by: id, team: "red", siuu: false } };
  c.sync(st, ctx());
  const a = /** @type {any} */ (c.actors.get(id)); const act = a.cur;
  for (let i = 0; i < 30; i++) c.sync(st, ctx());
  const t0 = act.time; assert.ok(t0 > 0.3, "the win-mood loop advanced");
  c.cue([{ body: id, kind: "celebrate" }]); c.sync(st, ctx());
  assert.equal(a.cur, act); assert.ok(act.time >= t0, "the shot over the same loop did not restart it");
  let prev = act.time, handedBack = false;
  for (let i = 0; i < 160; i++) { c.sync(st, ctx()); if (a.key === "L:CEL") handedBack = true; assert.ok(act.time >= prev - 1e-9 || prev > 2.8, "no pop back to 0 at frame " + i); prev = act.time; }
  assert.ok(handedBack, "the shot ended and handed back to the win loop");
  c.dispose();
});

test("Actor keeps char", () => {
  const c = cast();
  let id = "a"; for (let i = 0; charFor(id) !== "riot"; i++) id = `x${i}`;
  c.sync(state(id), ctx());
  assert.equal(c.actors.get(id)?.char, "riot");
  assert.equal(c.actors.get("keeper:red")?.char, "riot");
  c.dispose();
});

test("dispose frees every skeleton", () => {
  const c = cast();
  c.sync(state(), ctx());
  let skinned = 0, freed = 0;
  for (const a of c.actors.values()) a.root.traverse((/** @type {any} */ n) => { if (!n.isSkinnedMesh) return; skinned++; n.skeleton.computeBoneTexture(); n.skeleton.boneTexture.addEventListener("dispose", () => freed++); });
  assert.ok(skinned >= 2);
  c.sync({ ...state(), players: [], keepers: [] }, ctx());
  assert.equal(c.actors.size, 0);
  assert.equal(freed, skinned);
});

test("Silk's springs: 2 chains, snap resets them, animDt 0 leaves them alone, springMs is finite, dispose still frees the skeletons", async () => {
  const silk = await skin("silk");
  const c = createActors({ scene: new THREE.Scene(), assets: { skins: Object.fromEntries(CHARS.map((k) => [k, k === "silk" ? silk : riot])), clips: {} }, blob: new THREE.Texture() });
  try {
    let id = "a"; for (let i = 0; charFor(id) !== "silk"; i++) id = `s${i}`;
    const st = (/** @type {number} */ x) => { const s = state(id); s.players[0].x = x; return s; };
    for (let f = 0; f < 30; f++) c.sync(st(300 + f * 6 + (f > 15 ? (f - 15) * 8 : 0)), { ...ctx(), clock: f / 60 });   // run, then speed up: the chains swing
    const a = c.actors.get(id), sp = a?.springs;
    assert.ok(sp && sp.chains.length === 2, "neck and tail");
    assert.deepEqual(sp.chains.map((/** @type {any} */ ch) => ch.joints.length), [5, 10]);
    const kp = c.actors.get("keeper:red")?.springs;   // riot (Task 13): a tail chain of 4 and no neck
    assert.ok(kp && kp.chains.length === 1 && kp.chains[0].joints.length === 4, "riot: tail only, 4 joints");
    assert.ok(Number.isFinite(c.springMs()) && c.springMs() >= 0);
    // snap: every joint goes back to its animated rest (the 0.3 m knock is gone; the neck is back within 3 mm; the tail rests partly below the floor and the ground collider lifts it, so 10 cm there (the knock was 30 cm))
    for (const ch of sp.chains) for (const j of ch.joints) j.cur.x += 0.3;
    c.sync(st(560), { ...ctx(), snap: true });
    for (const ch of sp.chains) ch.joints.forEach((/** @type {any} */ j, /** @type {number} */ i) => assert.ok(j.cur.distanceTo(ch.rt[i]) < (ch === sp.chains[0] ? 3e-3 : 0.1), `snap: joint ${i} is ${j.cur.distanceTo(ch.rt[i])} from its rest`));
    // animDt 0 (a frozen replay): nothing moves
    c.sync(st(600), { ...ctx(), clock: 1 }); c.sync(st(600), { ...ctx(), clock: 1.02 });
    const before = sp.chains.map((/** @type {any} */ ch) => ch.joints.map((/** @type {any} */ j) => j.cur.clone()));
    c.sync(st(600), { ...ctx(), animDt: 0 });
    sp.chains.forEach((/** @type {any} */ ch, /** @type {number} */ k) => ch.joints.forEach((/** @type {any} */ j, /** @type {number} */ i) => assert.ok(j.cur.distanceTo(before[k][i]) < 1e-9, `animDt 0 moved joint ${i}`)));
    // dispose frees the skeletons of every actor
    let skinned = 0, freed = 0;
    for (const x of c.actors.values()) x.root.traverse((/** @type {any} */ n) => { if (!n.isSkinnedMesh) return; skinned++; n.skeleton.computeBoneTexture(); n.skeleton.boneTexture.addEventListener("dispose", () => freed++); });
    c.sync({ ...state(), players: [], keepers: [] }, ctx());
    assert.equal(c.actors.size, 0); assert.equal(freed, skinned);
  } finally { c.dispose(); }
});

test("Dart has no SPR_ bones: its actor gets springs === null (the permanent no-spring path)", async () => {
  const dart = await skin("dart");
  const c = createActors({ scene: new THREE.Scene(), assets: { skins: Object.fromEntries(CHARS.map((k) => [k, k === "dart" ? dart : riot])), clips: {} }, blob: new THREE.Texture() });
  let id = "a"; for (let i = 0; charFor(id) !== "dart"; i++) id = `d${i}`;
  c.sync(state(id), ctx());
  const a = c.actors.get(id);
  assert.ok(a && a.char === "dart", "a dart actor");
  assert.equal(a.springs, null);
  c.sync({ ...state(), players: [], keepers: [] }, ctx());
});

test("v2 keeper hands: shrunk finger roots under a bigger neon glove toward the cuff; outfield players and v1 keepers are untouched (docs/36)", () => {
  /** @param {Set<string>} [v2] */
  const look = (v2) => {
    const c = createActors({ scene: new THREE.Scene(), assets: { skins: Object.fromEntries(CHARS.map((id) => [id, riot])), clips: {}, v2 }, blob: new THREE.Texture() });
    c.sync(state(), ctx());
    const read = (/** @type {string} */ id) => {
      const roots = /** @type {number[]} */ ([]), gloves = /** @type {number[][]} */ ([]);
      /** @type {any} */ (c.actors.get(id)).root.traverse((/** @type {any} */ n) => {
        if (/^DEF-(f_(index|middle|ring|pinky)|thumb)01[LR]$/.test(n.name)) roots.push(n.scale.x);
        if (n.isMesh && n.geometry.type === "SphereGeometry") gloves.push([n.scale.x, n.position.y]);
      });
      return { roots, gloves };
    };
    return { keeper: read("keeper:red"), outfield: read("a") };
  };
  const plain = look(), v2 = look(new Set(["riot"]));
  assert.equal(v2.keeper.roots.length, 10);
  assert.ok(v2.keeper.roots.every((s) => s === V2_HAND.finger));
  assert.deepEqual(v2.keeper.gloves, Array(2).fill([V2_HAND.glove, V2_HAND.y]));
  assert.deepEqual(plain.keeper.gloves, Array(2).fill([1, 0]));
  for (const hands of [plain.keeper, plain.outfield, v2.outfield]) assert.ok(hands.roots.every((s) => Math.abs(s - 1) < 1e-5), String(hands.roots));
  assert.equal(v2.outfield.gloves.length, 0);
});

test("v2 keeper fingers stay small while a clip with finger scale tracks plays (anims.glb has them)", () => {
  const track = new THREE.VectorKeyframeTrack("DEF-f_index01L.scale", [0, 1], [1, 1, 1, 1, 1, 1]);
  const names = ["MX_Idle", "MX_Keeper_Idle"], clips = Object.fromEntries(names.map((n) => [n, new THREE.AnimationClip(n, 1, [track])]));
  const c = createActors({ scene: new THREE.Scene(), assets: { skins: Object.fromEntries(CHARS.map((id) => [id, riot])), clips, v2: new Set(["riot"]) }, blob: new THREE.Texture() });
  for (let i = 0; i < 30; i++) c.sync(state(), ctx());
  const k = /** @type {any} */ (c.actors.get("keeper:red"));
  assert.ok(names.includes(k.diag.clip), `keeper plays ${k.diag.clip}`);
  assert.equal(k.root.getObjectByName("DEF-f_index01L").scale.x, V2_HAND.finger);
});

// docs/40 §7: `look` (server.js) picks the skin; the actor stays the body's
const looked = (/** @type {unknown} */ look, id = "a") => { const s = state(id); Object.assign(s.players[0], { look }); return s; };

test("look picks the skin; null or unknown keep the body's own; the keeper keeps its own", () => {
  for (const [look, want] of /** @type {const} */ ([["silk", "silk"], [null, charFor("a")], [undefined, charFor("a")], ["nobody", charFor("a")], ["toString", charFor("a")]])) {
    const c = cast();
    c.sync(looked(look), ctx());
    assert.equal(c.actors.get("a")?.char, want, String(look));
    assert.equal(c.actors.get("keeper:red")?.char, "riot");
    c.dispose();
  }
});

test("a changed look replaces the body once and frees the old one; a switch (the state id moves, the body stays) does not", () => {
  const scene = new THREE.Scene(), c = createActors({ scene, assets: { skins: Object.fromEntries(CHARS.map((k) => [k, riot])), clips: {} }, blob: new THREE.Texture() });
  c.sync(looked("silk"), ctx());
  const first = /** @type {any} */ (c.actors.get("a")), children = scene.children.length;
  const steered = looked("silk"); Object.assign(steered.players[0], { id: "p1", ai: false });
  c.sync(steered, ctx());
  const free = looked("silk"); Object.assign(free.players[0], { ai: true });
  c.sync(free, ctx());
  assert.equal(c.actors.get("a"), first, "no rebuild on a switch");
  let skinned = 0, freed = 0;
  first.root.traverse((/** @type {any} */ n) => { if (!n.isSkinnedMesh) return; skinned++; n.skeleton.computeBoneTexture(); n.skeleton.boneTexture.addEventListener("dispose", () => freed++); });
  c.sync(looked("dart"), ctx());
  const second = c.actors.get("a");
  assert.notEqual(second, first); assert.equal(second?.char, "dart");
  assert.ok(skinned >= 1 && freed === skinned, "the old skeletons are freed");
  assert.equal(first.holder.parent, null);
  assert.equal(scene.children.length, children, "nothing left behind");
  c.sync(looked("dart"), ctx());
  assert.equal(c.actors.get("a"), second, "once");
  c.dispose();
});

test("a body replaced while celebrating or lying after a meteor keeps doing it", () => {
  const names = ["MX_Idle", "MX_Victory", "MX_Keeper_Idle"];
  const clips = Object.fromEntries(names.map((n) => [n, new THREE.AnimationClip(n, 1, [])]));
  const c = createActors({ scene: new THREE.Scene(), assets: { skins: Object.fromEntries(CHARS.map((k) => [k, riot])), clips }, blob: new THREE.Texture() });
  const goal = (/** @type {string} */ look) => ({ ...looked(look), phase: "celebrate", lastGoal: { team: "red", scorer: "a" }, celebrate: { by: "a", team: "red", siuu: false } });
  c.sync(goal("silk"), ctx()); c.sync(goal("dart"), ctx());
  assert.equal(c.actors.get("a")?.curClip, "MX_Victory");
  c.cue([{ body: "a", kind: "blast" }]); c.sync(looked("dart"), ctx());
  const lying = /** @type {any} */ (c.actors.get("a")).machine.shot;
  assert.equal(lying?.kind, "blast");
  c.sync(looked("ringo"), ctx());
  assert.equal(/** @type {any} */ (c.actors.get("a")).machine.shot, lying, "still down");
  c.dispose();
});
