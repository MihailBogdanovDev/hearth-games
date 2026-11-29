// The Comic look (docs/30 §8, screen/comic.js) with the real vendored three.js and a fake renderer (Node has no WebGL): every material type patches into a shader whose
// includes all resolve and whose uniforms all exist; the patch is idempotent and survives a material clone; the target, the backdrop and the post pass are drawn the way the
// court needs them; a blackout dims through the REAL lights (the shaders read three.js's own light terms, and the court keeps the same lights counted all match); the night lift,
// the pools, the kit colours, the goal net and name plates, Big Goals, the hit burst, priming and perf.js's view of the post pass. The GLSL itself is compiled by the browser:
// see the PR's headless runs (no compile happens here).
import { test } from "node:test";
import assert from "node:assert/strict";

const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? /** @type {any} */ (t)[k] : k === "measureText" ? () => ({ width: 10 }) : k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: (t, k, v) => { /** @type {any} */ (t)[k] = v; return true; } });
/** @type {any} */ (globalThis).document = { createElement: () => ({ style: {}, width: 0, height: 0, getContext: () => ctx2d, addEventListener() {}, parentNode: null }) };

const { THREE } = await import("../screen/three.js");
const { comicWanted } = await import("../screen/look.js");
const C = await import("../screen/comic.js");
const { fragPars, vertBody, FRAG_OUT, INK_FS, BG_FS } = await import("../screen/comic-glsl.js");
const { createCourt } = await import("../screen/court3d.js");
const { tintKit } = await import("../screen/actors3d.js");
const { KIT } = await import("../screen/street.js");
const { createPerf } = await import("../screen/perf.js");

const DIMS = { w: 1100, h: 700, goal: 180, depth: 50 };
/** A renderer with the calls comic.js makes, recording what it was asked. */
function fakeRenderer(W = 1920, H = 1080, ratio = 1) {
  /** @type {any[][]} */ const calls = [];
  const r = {
    calls, W, H, ratio, autoClear: true, rt: /** @type {any} */ (null),
    getPixelRatio() { return r.ratio; },
    getDrawingBufferSize(/** @type {any} */ v) { return v.set(Math.floor(r.W * r.ratio), Math.floor(r.H * r.ratio)); },
    getRenderTarget() { return r.rt; },
    setRenderTarget(/** @type {any} */ t) { r.rt = t; calls.push(["setRenderTarget", t]); },
    setScissorTest(/** @type {boolean} */ b) { calls.push(["setScissorTest", b]); },
    setViewport(/** @type {number[]} */ ...a) { calls.push(["setViewport", ...a]); },
    setScissor(/** @type {number[]} */ ...a) { calls.push(["setScissor", ...a]); },
    setClearColor(/** @type {any} */ c, /** @type {number} */ a) { calls.push(["setClearColor", c.r, c.g, c.b, a]); },
    clear() { calls.push(["clear"]); },
    render(/** @type {any} */ scene, /** @type {any} */ cam) { calls.push(["render", scene, cam, r.rt, scene.background, r.autoClear]); },
    compileAsync(/** @type {any} */ scene) { calls.push(["compileAsync", scene, r.rt]); return Promise.resolve(); },
  };
  return r;
}
const KINDS = /** @type {const} */ ([
  ["basic", () => new THREE.MeshBasicMaterial({ color: 0xff8800 }), "basic"],
  ["standard", () => new THREE.MeshStandardMaterial({ color: 0x88ff00 }), "standard"],
  ["standard", () => new THREE.MeshPhysicalMaterial({ color: 0x88ff00 }), "physical"],
  ["points", () => new THREE.PointsMaterial({ size: 1 }), "points"],
  ["sprite", () => new THREE.SpriteMaterial({}), "sprite"],
]);
/** Resolve #include <chunk> the way three.js does. @param {string} src */
function resolve(src) {
  const re = /^[ \t]*#include +<([\w./]+)>/gm;
  let s = src;
  for (let i = 0; i < 30 && /#include/.test(s); i++) s = s.replace(re, (_m, n) => { const c = /** @type {any} */ (THREE.ShaderChunk)[n]; if (c === undefined) throw new Error(`no chunk ${n}`); return c; });
  return s;
}
/** The shader three.js would compile for a patched material. @param {any} m @param {string} lib */
function build(m, lib) {
  const L = /** @type {any} */ (THREE.ShaderLib)[lib];
  const shader = { uniforms: THREE.UniformsUtils.clone(L.uniforms), vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(shader, {});
  return shader;
}
const balanced = (/** @type {string} */ s) => s.split("{").length === s.split("}").length && s.split("(").length === s.split(")").length;
const EV = (/** @type {Record<string, any>} */ o = {}) => ({ dark: 0, spots: [], meteors: [], goal: { w: 1, h: 1 }, dt: 1 / 60, rad: 2.3, ...o });
const lights = (/** @type {any} */ scene) => { /** @type {any[]} */ const l = []; scene.traverse((/** @type {any} */ o) => { if (o.isLight) l.push(o); }); return l; };
/** @param {any} scene */
const countsOf = (scene) => { /** @type {Record<string, number>} */ const c = {}; for (const l of lights(scene)) if (l.visible) c[l.type] = (c[l.type] || 0) + 1; return c; };

test("Comic is the default; ?look=plain is the only way out", () => {
  assert.equal(comicWanted(""), true);
  assert.equal(comicWanted(undefined), true);
  assert.equal(comicWanted("?look=comic"), true);
  assert.equal(comicWanted("?perf=1&look=comic&fpscap=60"), true);
  assert.equal(comicWanted("?look=other"), true);
  assert.equal(comicWanted("?look=plain"), false);
  assert.equal(comicWanted("?perf=1&look=plain"), false);
});

test("every material type patches: all includes resolve, every uCm uniform is declared and supplied, one program per kind, two outputs", () => {
  const comic = C.createComic({ renderer: fakeRenderer() });
  const keys = new Set();
  for (const [kind, make, lib] of KINDS) {
    const m = make();
    assert.equal(comic.patchMaterial(m), true, kind);
    assert.equal(m.customProgramCacheKey(), `comic:${kind}`, "materials of a kind share one program");
    keys.add(m.customProgramCacheKey());
    const sh = build(m, lib), fs = resolve(sh.fragmentShader), vs = resolve(sh.vertexShader);
    assert.ok(!/#include/.test(fs + vs), `${kind}: unresolved include`);
    assert.equal((fs.match(/layout\(location = 1\) out highp vec4 oNrm;/g) || []).length, 1, `${kind}: one second output`);
    assert.ok(/oNrm = vec4\(/.test(fs), `${kind}: writes the second target`);
    for (const gone of ["toneMapping( gl_FragColor.rgb )", "linearToOutputTexel( gl_FragColor )", "float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );\n\tgl_FragColor.rgb = mix("]) assert.ok(!fs.includes(gone), `${kind}: the plain output stage is gone (${gone})`);
    assert.ok(/cmFogStep\(/.test(fs), `${kind}: stepped fog`);
    for (const src of [fs, vs]) for (const name of new Set(src.match(/\buCm\w+\b/g) || [])) {
      assert.ok(new RegExp(`uniform [\\w ]+ ${name}(\\[\\d+\\])?;`).test(src), `${kind}: ${name} is used but not declared`);
      assert.ok(name in sh.uniforms, `${kind}: ${name} is declared but nothing supplies it`);
    }
    if (kind === "basic" || kind === "standard") assert.ok(/flat varying float vCmInst;/.test(vs) || /flat out float vCmInst;/.test(vs.replace(/\bvarying\b/g, "out")), `${kind}: per-instance id`);
    if (kind === "standard") assert.ok(fs.indexOf("material.diffuseContribution = vec3(1.0);") > fs.indexOf("PhysicalMaterial material;"), "bands come from the albedo-free light");
  }
  assert.equal(keys.size, 4);
  assert.equal(comic.stats.patched, KINDS.length);
});

test("the pieces the shaders are built from are well formed and carry the spec's numbers", () => {
  for (const kind of /** @type {const} */ (["basic", "standard", "points", "sprite"])) assert.ok(balanced(fragPars(kind) + FRAG_OUT[kind] + vertBody(kind)), kind);
  assert.ok(balanced(INK_FS) && balanced(BG_FS));
  const std = FRAG_OUT.standard;
  assert.ok(std.includes("vec3(0.60, 0.54, 0.86)") && std.includes("vec3(1.02, 0.99, 0.90)"), "violet shadow band x(0.60,0.54,0.86), warm lit band x(1.02,0.99,0.90)");
  assert.deepEqual(C.STYLE.shadow, [0.60, 0.54, 0.86]); assert.deepEqual(C.STYLE.lit, [1.02, 0.99, 0.90]);
  assert.ok(INK_FS.includes("vec3(1.0, 0.955, 0.84)"), "cream paper tint");
  const ink = /vec3 ink = vec3\(([\d.]+), ([\d.]+), ([\d.]+)\);/.exec(INK_FS);
  assert.ok(ink);
  assert.deepEqual([C.INK_HEX >> 16, (C.INK_HEX >> 8) & 255, C.INK_HEX & 255].map((v) => +(v / 255).toFixed(4)), [Number(ink[1]), Number(ink[2]), Number(ink[3])], "ink is #130E1D");
  assert.equal(C.INK_HEX, 0x130e1d);
  assert.ok(INK_FS.includes("cmHash21(floor(gl_FragCoord.xy * 0.5))") && !/uTime|clock/.test(INK_FS), "grain is static (screen position only): it never animates");
  assert.ok(FRAG_OUT.standard.includes("7.0 * uCmPanelH / 1080.0"), "halftone cell: 7 px at 1080p, scaled by the viewport's height");
  assert.equal(C.STYLE.satFlat, 1.38); assert.equal(C.STYLE.satTextured, 1.12);
  assert.ok(fragPars("basic").includes("1.38") && fragPars("basic").includes("1.12"));
  assert.ok(fragPars("basic").includes("cmPoster(c, 7.0)") && /float Lq = pow\(floor\(pow\(max\(L, 0\.0\), 0\.6\) \* n/.test(fragPars("basic")), "colours are posterised on their brightness (hue kept), not per channel");
});

test("a material type with no patch is reported once and counted, never silently left undefined", () => {
  const comic = C.createComic({ renderer: fakeRenderer() });
  const warn = console.warn; /** @type {string[]} */ const w = []; console.warn = (/** @type {any} */ s) => { w.push(String(s)); };
  try {
    assert.equal(comic.patchMaterial(new THREE.MeshLambertMaterial()), false);
    assert.equal(comic.patchMaterial(new THREE.MeshLambertMaterial()), false);
  } finally { console.warn = warn; }
  assert.equal(w.length, 1); assert.equal(comic.stats.unsupported, 2);
});

test("patching is idempotent, a walk patches only what is new, and a clone of a patched material is a new material that gets its own patch", () => {
  const comic = C.createComic({ renderer: fakeRenderer() });
  const scene = new THREE.Scene(), cast = new THREE.Group(), world = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: "floor" }));
  const paint = new THREE.MeshStandardMaterial({ name: "paint" }), body = new THREE.Mesh(new THREE.BoxGeometry(), [paint, new THREE.MeshBasicMaterial()]);
  world.add(floor); cast.add(body); scene.add(world, cast);
  comic.patchScene(scene, [cast]);
  assert.equal(comic.stats.patched, 3);
  const hook = floor.material.onBeforeCompile;
  comic.patchScene(scene, [cast]);
  assert.equal(comic.stats.patched, 3, "nothing is patched twice");
  assert.equal(floor.material.onBeforeCompile, hook, "and nothing is re-wrapped");
  assert.equal(floor.material.userData.comic.dots, 1, "a court surface takes the halftone");
  assert.equal(paint.userData.comic.dots, 0, "the cast (a clean root) takes none");
  assert.deepEqual([...paint.userData.comic.lift], [1, 1, 1], "and no night lift");
  assert.ok(floor.material.userData.comic.lift[2] > 1, "the court does");
  const late = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ transparent: true }));
  scene.add(late); // a pooled object made mid-match
  comic.patchScene(scene, [cast]);
  assert.equal(comic.stats.patched, 4);
  const clone = paint.clone();
  assert.ok(clone.userData.comic, "Material.clone copies userData");
  assert.equal(comic.patchMaterial(clone), true);
  assert.notEqual(clone.onBeforeCompile, THREE.Material.prototype.onBeforeCompile);
  assert.equal(comic.stats.patched, 5, "so a clone is patched on its own");
});

test("what a material looks like to the ink: transparent writes none, glow and the goal frame as asked, the skyline is the sky card", () => {
  const f = (/** @type {any} */ m, /** @type {"basic" | "standard" | "points" | "sprite"} */ k = "standard") => C.flagsOf(m, k);
  assert.equal(f(new THREE.MeshStandardMaterial()).ink, 1);
  assert.equal(f(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3 }), "basic").ink, 0, "blending then leaves the ink target alone (the net, the rings, the shadows)");
  assert.equal(f(new THREE.PointsMaterial(), "points").ink, 0);
  assert.equal(f(new THREE.SpriteMaterial(), "sprite").ink, 0);
  assert.equal(f(new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true }), "basic").glow, 1, "additive things (pools, beams, flashes) stay bright");
  const frame = new THREE.MeshStandardMaterial({ color: 0xffb43b, emissive: 0xffb43b, emissiveIntensity: 0.5 });
  assert.equal(f(frame).glow, 1); assert.equal(f(frame).ink, 1, "a glowing solid, the goal frame, keeps a clean outline");
  frame.emissiveIntensity = 2.6;
  assert.equal(f(frame).glow, 1, "and stays glow however hot Big Goals drive it");
  assert.equal(f(new THREE.MeshStandardMaterial({ emissive: 0xe5512f, emissiveIntensity: 0.5 })).glow, 0, "the blackout's kit glow is a tint on the shirt, not a glowing solid");
  const strip = new THREE.MeshBasicMaterial({ color: 0xff3d8b }); strip.userData.look = { glow: true };
  assert.equal(f(strip, "basic").glow, 1); assert.equal(f(strip, "basic").ink, 0.86);
  const sky = new THREE.MeshBasicMaterial(); sky.userData.look = { sky: true };
  assert.equal(f(sky, "basic").ink, 0.5, "the skyline reads as sky to the ink pass"); assert.equal(f(sky, "basic").dots, 0);
  const ball = new THREE.MeshStandardMaterial({ emissive: 0x9fd8ff, emissiveIntensity: 0 }); ball.userData.look = { emit: 0.45 };
  assert.equal(f(ball).emit, 0.45); assert.equal(f(new THREE.MeshStandardMaterial()).emit, 1);
  const soft = new THREE.MeshBasicMaterial({ transparent: true }); soft.userData.look = { soft: true };
  assert.equal(f(soft, "basic").soft, 1);
});

test("the kit colours are the screen's team colours, from the material's team: red and blue apart, keepers darker, none near the pools", () => {
  const kitOf = (/** @type {"red" | "blue"} */ team, keeper) => { const r = new THREE.Group(), m = new THREE.MeshStandardMaterial({ name: "crew" }); r.add(new THREE.Mesh(new THREE.BoxGeometry(), m)); tintKit(r, team, keeper); return m; };
  const top = kitOf("red", false), pants = new THREE.MeshStandardMaterial({ name: "pants" });
  assert.deepEqual(top.userData.kit, { team: "red", keeper: false, part: "mask" }); assert.equal(pants.userData.kit, undefined);
  const hex = (/** @type {number[] | null} */ c) => "#" + (c || []).map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
  assert.equal(hex(C.kitColorOf(top)), KIT.red.fill, "the shirt is the on-screen RED, not the albedo tuned for ACES");
  assert.equal(C.kitColorOf(pants), null);
  assert.equal(hex(C.kitColorOf(kitOf("blue", false))), KIT.blue.fill);
  assert.equal(hex(C.kitColorOf(kitOf("red", true))), KIT.red.keeper); assert.equal(hex(C.kitColorOf(kitOf("blue", true))), KIT.blue.keeper);
  const flags = C.flagsOf(top, "standard", { clean: true });
  assert.equal(flags.kit, 1); assert.deepEqual(flags.kitCol, C.KIT_COLORS.red.shirt);
  // readable apart at the broadcast distance, and not the pools' rose or aqua
  const d = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const rose = [1, 0.24, 0.55], aqua = [0.27, 0.89, 0.91];
  assert.ok(d(C.KIT_COLORS.red.shirt, C.KIT_COLORS.blue.shirt) > 0.5 && d(C.KIT_COLORS.red.shell, C.KIT_COLORS.blue.shell) > 0.45, "red vs blue, the shirts and the keepers' shells");
  for (const k of [C.KIT_COLORS.red.shirt, C.KIT_COLORS.blue.shirt, C.KIT_COLORS.red.shell, C.KIT_COLORS.blue.shell]) { assert.ok(d(k, aqua) > 0.3, "far from the aqua pool"); assert.ok(d(k, rose) > 0.3, "and the rose pool"); }
  assert.ok(!/uCmKits*>s*0.5s*?/.test(FRAG_OUT.standard), "no whole-material kit branch is left");
});

test("a one-material crew skin: kit by mask (shirt and trim colours, keeper shell), the region joins the ink id", () => {
  const mk = (/** @type {"red" | "blue"} */ team, keeper) => { const r = new THREE.Group(), m = new THREE.MeshStandardMaterial({ name: "crew" }); r.add(new THREE.Mesh(new THREE.BoxGeometry(), m)); tintKit(r, team, keeper); return m; };
  const m = mk("red", false), k = mk("blue", true);
  assert.deepEqual(m.userData.kit, { team: "red", keeper: false, part: "mask" });
  const f = C.flagsOf(m, "standard", { clean: true });
  assert.equal(f.kit, 1); assert.deepEqual(f.kitCol, C.KIT_COLORS.red.shirt); assert.deepEqual(f.kitTrim, C.KIT_COLORS.red.trim);
  const g = C.flagsOf(k, "standard", { clean: true });
  assert.deepEqual(g.kitCol, C.KIT_COLORS.blue.shell); assert.deepEqual(g.kitTrim, C.KIT_COLORS.blue.shellTrim);
  assert.equal(C.kitTrimOf(new THREE.MeshStandardMaterial({ name: "top" })), null);
  assert.ok(FRAG_OUT.standard.includes("crewShirt * uCmKit") && FRAG_OUT.standard.includes("crewTrim * uCmKit"), "the shader mixes the kit by mask");
  assert.ok(FRAG_OUT.standard.includes("fract(uCmId + vCmInst + cmRg)"), "and inks each region apart");
});

test("comic.draw: the whole drawing buffer, one backdrop quad first and gone after, background and autoClear restored, one clear, one post pass", () => {
  const R = fakeRenderer(1920, 1080, 1.5), comic = C.createComic({ renderer: R });
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 240);
  scene.background = new THREE.Color(0x123456); scene.fog = new THREE.Fog(0x08122b, 34, 95);
  R.calls.length = 0;
  comic.begin();
  const T = comic.target;
  assert.ok(T && T.isWebGLRenderTarget); assert.equal(T.textures.length, 2, "two colour attachments"); assert.equal(T.samples, 4, "4x MSAA"); assert.ok(T.depthTexture, "and a depth texture");
  assert.deepEqual([T.width, T.height], [2880, 1620], "sized to the drawing buffer, not the CSS size");
  assert.deepEqual([T.viewport.x, T.viewport.y, T.viewport.z, T.viewport.w, T.scissorTest], [0, 0, 2880, 1620, false]);
  R.autoClear = true;
  let quad = /** @type {any} */ (null), during = /** @type {boolean | null} */ (null);
  const baseRender = R.render; R.render = (/** @type {any} */ s, /** @type {any} */ c) => { quad = s.children.find((/** @type {any} */ x) => x.renderOrder === -1000); during = R.autoClear; baseRender(s, c); };
  comic.draw(scene, cam);
  R.render = baseRender;
  assert.equal(R.calls.find((c) => c[0] === "render")?.[4], null, "no background at the time of the render call (it would clear the ink target with alpha 1)");
  assert.equal(scene.background.getHex(), 0x123456, "restored after");
  assert.ok(quad && quad.frustumCulled === false && quad.material.depthTest === false && quad.material.depthWrite === false, "the backdrop quad: first, no depth");
  assert.equal(scene.children.some((c) => c.renderOrder === -1000), false, "and gone after");
  assert.ok(BG_FS.includes("oNrm = vec4(0.5, 0.5, 0.0, 0.0)"), "it writes the ink target as nothing");
  assert.equal(during, false, "autoClear is off for the draw (begin() cleared once)"); assert.equal(R.autoClear, true, "and back on after");
  assert.deepEqual([comic.post.uniforms.uFog.value.x, comic.post.uniforms.uFog.value.y], [34, 95], "the ink fades with the court's fog");
  assert.deepEqual([comic.post.uniforms.uNF.value.x, comic.post.uniforms.uNF.value.y], [0.1, 240]);
  comic.finish(1920, 1080);
  const names = R.calls.map((c) => c[0]);
  assert.equal(names.filter((n) => n === "clear").length, 1);
  assert.equal(R.calls.filter((c) => c[0] === "setScissor").length, 0);
  const renders = R.calls.filter((c) => c[0] === "render");
  assert.equal(renders.length, 2, "the court and one post pass");
  assert.equal(renders[0][3], T); assert.equal(renders[1][3], null, "the post pass draws to the canvas");
  assert.equal(renders[1][5], false, "and does not clear the picture it covers");
  assert.deepEqual(R.calls.find((c) => c[0] === "setViewport")?.slice(1), [0, 0, 1920, 1080]);
  assert.equal(comic.stats.passes, 1);
  assert.throws(() => comic.draw({ get background() { return null; }, set background(_v) { /* ignored */ }, add() { throw new Error("boom"); } }, cam)); // a throwing draw leaves autoClear alone
  assert.equal(R.autoClear, true);
  comic.dispose();
});

test("a blackout dims through the REAL lights: the court's own lights go down, the shaders read three.js's light terms, and nothing in the look is a darkness switch", () => {
  const R = fakeRenderer(), comic = C.createComic({ renderer: R }), court = createCourt(DIMS, { comic: true }), cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 240);
  comic.patchScene(court.scene);
  comic.begin(); comic.draw(court.scene, cam);
  assert.equal(comic.post.uniforms.uLevel.value, 1, "lights up: the grade is at full");
  const amb = comic.shared.uCmAmb.value;
  const hemi = lights(court.scene).find((l) => l.isHemisphereLight), key = lights(court.scene).find((l) => l.isSpotLight && l.intensity > 1000);
  const hemi0 = hemi.intensity, key0 = key.intensity;
  court.setEvent(EV({ dark: 1 }));
  assert.ok(hemi.intensity < 0.1 * hemi0 && key.intensity < 0.02 * key0, "the court's real lights dim (court3d's own dimmable list)");
  comic.draw(court.scene, cam);
  assert.ok(comic.post.uniforms.uLevel.value < 0.1, `the post pass's lift follows the hemisphere light: ${comic.post.uniforms.uLevel.value.toFixed(3)}`);
  assert.equal(comic.shared.uCmAmb.value, amb, "the reference the shadow band is measured against does not follow the dimming");
  court.setEvent(EV({ dark: 0 }));
  comic.draw(court.scene, cam);
  assert.equal(comic.post.uniforms.uLevel.value, 1, "and it comes back");
  // the shader's terms: direct light for the bands, the hemisphere (indirect) for the shadow band, the point lights for the pools: all three.js's own
  const std = FRAG_OUT.standard;
  for (const term of ["reflectedLight.directDiffuse", "reflectedLight.indirectDiffuse", "getPointLightInfo(pointLights[i]", "NUM_POINT_LIGHTS"]) assert.ok(std.includes(term), term);
  assert.ok(std.includes("uCmT * mix(0.12, 1.0, smoothstep(0.08, 0.5, cmAmbL))"), "in the dark what the ball and the spotlights reach counts as lit sooner");
  for (const k of Object.keys(comic.shared)) assert.ok(!/dark|black/i.test(k), `no darkness uniform: ${k}`);
  assert.ok(!/uniform [^;]*w*(dark|black)w*;/i.test(INK_FS + fragPars("standard")), "nor in the shaders");
  comic.dispose();
});

test("the court keeps the same lights counted all match: spotlights stay visible at intensity 0 and the floor owns its emissive map, so no program is built mid-play", () => {
  const plain = createCourt(DIMS);
  assert.equal(lights(plain.scene).filter((l) => l.isSpotLight && !l.visible).length, 0, "plain: the three blackout spotlights are counted from the start too (blackout-lights.test.js)");
  assert.equal(plain.scene.children.find((c) => c.isMesh && c.material.isMeshStandardMaterial && c.material.map && c.geometry.parameters.width > 30).material.emissiveMap !== null, true, "and so is the floor's emissive map");
  const court = createCourt(DIMS, { comic: true });
  const floor = court.scene.children.find((c) => c.isMesh && c.material.isMeshStandardMaterial && c.material.map && c.geometry.parameters.width > 30);
  assert.equal(floor.material.emissiveMap, floor.material.map, "the floor has its emissive map from the start (black emissive: the same picture)");
  const sp = lights(court.scene).filter((l) => l.isSpotLight && l.intensity === 0);
  assert.equal(sp.length, 3); assert.ok(sp.every((l) => l.visible), "steady: the spotlights are counted, dark");
  const start = JSON.stringify(countsOf(court.scene));
  const seq = [EV(), EV({ dark: 0.55 }), EV({ dark: 1 }), EV({ dark: 1, spots: [{ x: 1, z: 2, a: 1 }] }), EV({ dark: 1, spots: [{ x: 1, z: 2, a: 1 }, { x: -3, z: 0, a: 0.5 }, { x: 4, z: 4, a: 0.2 }] }), EV({ dark: 1 }), EV({ dark: 0.3 }), EV(), EV({ meteors: [{ x: 0, z: 0, u: 0.4 }] }), EV({ goal: { w: 1.6, h: 1.3 } })];
  for (const e of seq) { court.setEvent(e); assert.equal(JSON.stringify(countsOf(court.scene)), start, "the number of lights of each type never changes"); }
  court.setEvent(EV({ dark: 1, spots: [{ x: 1, z: 2, a: 1 }] }));
  assert.ok(lights(court.scene).some((l) => l.isSpotLight && l.intensity === 1700), "a spotlight that is on is the same real light at its real intensity");
  court.setEvent(EV());
  assert.ok(lights(court.scene).filter((l) => l.isSpotLight && l.intensity === 0).length === 3, "and off again: intensity 0, still counted");
  // plain is the same
  plain.setEvent(EV({ dark: 1, spots: [{ x: 1, z: 2, a: 1 }] }));
  assert.equal(lights(plain.scene).filter((l) => l.isSpotLight && !l.visible).length, 0);
  // every lit program variant is primed with the lights as they are: none hides behind a hidden ancestor
  for (const r of C.primeReps(court.scene)) assert.ok(C.primeKey(r).split("|")[1] === "0", `${r.type} has no hidden light ancestor`);
});

test("ball, kit glow, floor rings and spotlights stay readable in a blackout: they are glow or lit-by-real-light, and uninked glow fades with the court", () => {
  const court = createCourt(DIMS, { comic: true }), comic = C.createComic({ renderer: fakeRenderer() });
  comic.patchScene(court.scene, [...court.ballNodes, ...court.fxNodes]);
  const flags = (/** @type {any} */ o) => o.material.userData.comic;
  const [ball, shadow] = court.ballNodes;
  assert.equal(flags(ball).emit, 0.45, "the ball keeps its pattern under the blackout's emissive glow"); assert.equal(flags(ball).glow, 0);
  assert.equal(flags(shadow).soft, 1, "its shadow is a flat blob");
  const pools = court.fxNodes.filter((n) => n.material.blending === THREE.CustomBlending);
  assert.ok(pools.length >= 6, "the spotlight pools and beams, the meteor discs and shock rings are screen-blended glow");
  for (const p of pools) { assert.equal(flags(p).glow, 1); assert.equal(flags(p).screen, 1); assert.equal(flags(p).ink, 0, "they write nothing to the ink target"); }
  // the kit glow is the emissive colour added to the band; the ring is additive glow
  assert.ok(FRAG_OUT.standard.includes("cmC += cmL2S(totalEmissiveRadiance) * uCmEmit"));
  const ring = new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true });
  assert.equal(C.flagsOf(ring, "basic", { clean: true }).screen, 1);
});

test("Night: the court is lifted so ink shows, the pools keep their colour from the real point lights, the cast and fx are not lifted", () => {
  const L = C.PALETTE.lift;
  assert.ok(L[0] > 1.5 && L[1] > 1.5 && L[2] > 1.5, "world surfaces are lifted");
  const world = C.flagsOf(new THREE.MeshStandardMaterial(), "standard"), cast = C.flagsOf(new THREE.MeshStandardMaterial(), "standard", { clean: true });
  assert.deepEqual([...world.lift], [...L]); assert.deepEqual([...cast.lift], [1, 1, 1]);
  assert.ok(world.poolK > cast.poolK, "the pools tint the floor strongly and bodies lightly");
  const std = FRAG_OUT.standard;
  assert.ok(std.includes("for (int i = 0; i < NUM_POINT_LIGHTS; i++)") && std.includes("cmPb = floor(clamp(cmPlL / uCmPool, 0.0, 1.0) * 3.0 + 0.5) / 3.0"), "three hard rings of pool colour, from the point lights");
  assert.ok(std.includes("cmPl / max(max(cmPl.r, max(cmPl.g, cmPl.b)), 1e-4)"), "in the pools' own colour");
  assert.ok(INK_FS.includes("uLift * uLevel") && INK_FS.includes("vec3(0.30, 0.22, 0.46)"), "the post pass's violet lift of the darks, scaled by the light level");
  assert.ok(C.PALETTE.grade > 0 && C.PALETTE.backdrop[2] > C.PALETTE.backdrop[0], "and a violet backdrop");
  assert.ok(fragPars("basic").includes("uCmFogMul") && C.PALETTE.fogMul[0] > 1, "the fog is lifted with the court");
});

test("goal net and name plates stay readable: the net writes no ink, a plate is opaque and hides the ink behind it, Big Goals scale with their ink", () => {
  const court = createCourt(DIMS, { comic: true }), comic = C.createComic({ renderer: fakeRenderer() });
  comic.patchScene(court.scene, [...court.ballNodes, ...court.fxNodes]);
  /** @type {any[]} */ const nets = [], frames = [];
  court.scene.traverse((/** @type {any} */ o) => {
    const m = o.material;
    if (!m || !o.isMesh) return;
    if (m.isMeshBasicMaterial && m.map && m.transparent && m.side === THREE.DoubleSide && m.opacity === 0.7) nets.push(m);
    if (m.isMeshStandardMaterial && m.emissive && m.emissive.getHex() === 0xffb43b) frames.push(m);
  });
  assert.ok(nets.length >= 4 && new Set(nets).size === nets.length, "each goal has its own net panels");
  for (const m of nets) { assert.equal(m.userData.comic.ink, 0, "no ink noise on the net"); assert.equal(m.userData.comic.dots, 1); }
  assert.ok(frames.length >= 1);
  assert.equal(frames[0].userData.comic.glow, 1); assert.equal(frames[0].userData.comic.ink, 1, "the frame has a clean outline");
  // Big Goals: the sim's size eases in, the frame glows hotter, the scene gets no new material and nothing is re-patched
  const before = comic.stats.patched;
  for (let i = 0; i < 40; i++) court.setEvent(EV({ goal: { w: 1.6, h: 1.3 } }));
  const g = court.goalScale();
  assert.ok(g.w > 1.5 && g.h > 1.25, `the goals ease to the sim's size (${g.w.toFixed(2)} x ${g.h.toFixed(2)})`);
  comic.patchScene(court.scene, [...court.ballNodes, ...court.fxNodes]);
  assert.equal(comic.stats.patched, before, "Big Goals creates nothing to patch");
  assert.ok(frames[0].emissiveIntensity > 0.9 && frames[0].userData.comic.glow === 1, "hotter, and still glow");
  // a name plate
  const plate = new THREE.SpriteMaterial({ depthTest: false, transparent: true }); plate.userData.look = { plate: true };
  assert.equal(comic.patchMaterial(plate), true);
  assert.equal(plate.userData.comic.plate, 1); assert.equal(plate.blending, THREE.NoBlending, "opaque where drawn: it overwrites the ink target"); assert.equal(plate.depthWrite, false, "and leaves no depth step");
  const sh = build(plate, "sprite"), fs = resolve(sh.fragmentShader);
  assert.ok(/uCmPlate > 0\.5\) \{[^}]*if \(cmA < 0\.5\) discard;[^}]*oNrm = vec4\(0\.5, 0\.5, uCmId, 0\.86\)/.test(fs), "the shader keeps the plate's pixels and writes them as a surface with no ink of its own");
  const other = new THREE.SpriteMaterial({ transparent: true });
  comic.patchMaterial(other);
  assert.equal(other.userData.comic.plate, 0); assert.equal(other.blending, THREE.NormalBlending); assert.equal(other.depthWrite, false);
});

test("fog: three hard steps, the same function in the shader and in fogStep()", () => {
  assert.deepEqual([0, 0.29, 0.31, 0.61, 0.63, 0.94, 0.96, 1].map(C.fogStep), [0, 0, 1 / 3, 1 / 3, 2 / 3, 2 / 3, 1, 1]);
  assert.ok(/cmFogStep\(float f\) \{ return f < 0\.30 \? 0\.0 : f < 0\.62 \? 0\.3333333 : f < 0\.95 \? 0\.6666667 : 1\.0; \}/.test(fragPars("basic")));
  assert.ok(/min\(cmL2S\(fogColor\) \* uCmFogMul, vec3\(1\.0\)\)/.test(fragPars("standard")), "tinted by the scene's own fog colour: a blackout's near-black fog stays dark");
});

test("the one hit burst: a tackle that took or poked the ball fires at once, a hard kick only when it then heads into a goal; capped, flat, over the finished picture, gone after its life", () => {
  const at = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => ({ x: x / 40, y: z / 40, z: y / 40 });
  assert.equal(C.burstFor({ t: "duel", result: "missed", x: 1, y: 1 }), null);
  assert.deepEqual(C.burstFor({ t: "duel", result: "won", x: 5, y: 6 }), { kind: "tackle", x: 5, y: 6 });
  assert.equal(C.burstFor({ t: "duel", result: "poked", x: 5, y: 6 })?.kind, "tackle");
  assert.equal(C.burstFor({ t: "kick", power: 900, x: 1, y: 1 }), null, "a soft kick is no shot");
  assert.deepEqual(C.burstFor({ t: "kick", power: 1300, x: 1, y: 2 }), { kind: "shot", x: 1, y: 2, pending: true });
  for (const e of [null, undefined, {}, { t: "pass", x: 1, y: 1 }, { t: "tackle", x: 1, y: 1 }, { t: "duel", result: "won" }, { t: "kick", power: 1300 }]) assert.equal(C.burstFor(e), null);
  const pitch = { w: 1100, h: 700, goal: 180 };
  assert.equal(C.headingIntoGoal({ x: 800, y: 350, vx: 900, vy: 20 }, pitch), true, "straight at the right goal");
  assert.equal(C.headingIntoGoal({ x: 300, y: 350, vx: -900, vy: 0 }, pitch), true, "and the left");
  assert.equal(C.headingIntoGoal({ x: 800, y: 100, vx: 900, vy: 0 }, pitch), false, "wide of the post");
  assert.equal(C.headingIntoGoal({ x: 800, y: 350, vx: 100, vy: 900 }, pitch), false, "along the touchline");
  assert.equal(C.headingIntoGoal({ x: 800, y: 350, vx: 0, vy: 0 }, pitch), false);
  let reduced = false;
  const b = C.createBursts({ reduced: () => reduced });
  assert.equal(b.active, false);
  const shown = () => b.pool.filter((p) => p.s.visible).length;
  b.event({ t: "duel", result: "won", x: 400, y: 300 }, at); b.tick(0.02);
  assert.equal(shown(), 1); assert.equal(b.active, true);
  const p = b.pool.find((x) => x.s.visible);
  assert.ok(p && Math.abs(p.s.position.x - 10) < 1e-9 && p.s.position.y > 1, "at the tackle, head high");
  b.event({ t: "kick", power: 1300, x: 100, y: 100 }, at);
  assert.equal(shown(), 1, "a hard kick waits for the next state"); assert.equal(b.pending.length, 1);
  b.state({ x: 900, y: 350, vx: 900, vy: 0, z: 0 }, pitch, at);
  assert.equal(shown(), 2, "heading into the goal: a BOOM over the ball"); assert.equal(b.pending.length, 0);
  b.event({ t: "kick", power: 1300, x: 100, y: 100 }, at); b.state({ x: 100, y: 100, vx: 0, vy: 900, z: 0 }, pitch, at);
  assert.equal(shown(), 2, "a hard kick that is not on target draws nothing");
  for (let i = 0; i < 9; i++) b.event({ t: "duel", result: "won", x: 400 + i, y: 300 }, at);
  assert.ok(shown() <= C.MAX_BURSTS, "never more than the pool");
  for (const q of b.pool) { assert.equal(q.s.material.sizeAttenuation, false, "constant size on screen: it must read from the broadcast camera"); assert.equal(q.s.material.depthTest, false); assert.equal(q.s.material.fog, false); }
  for (let i = 0; i < 40; i++) b.tick(0.02);
  assert.equal(shown(), 0, "gone after its life"); assert.equal(b.active, false, "and the overlay pass stops running");
  reduced = true;
  b.event({ t: "duel", result: "won", x: 400, y: 300 }, at);
  assert.equal(shown(), 0, "no burst under reduced motion");
  assert.equal(C.burstScale(-0.1), 0); assert.equal(C.burstScale(C.BURST_LIFE), 0);
  assert.equal(C.burstScale(0.01), C.burstScale(0.07), "stepped at 12 fps"); assert.notEqual(C.burstScale(0.01), C.burstScale(0.09));
  b.dispose();
});

test("the burst is drawn over the finished picture: its own scene, to the canvas, ink-free, with autoClear off; it is a WebGL sprite, so the 2D HUD canvas is always above it", () => {
  const R = /** @type {any} */ (fakeRenderer(1920, 1080, 1.5)), comic = C.createComic({ renderer: R }), b = C.createBursts({});
  assert.ok(b.scene.isScene && b.group.parent === b.scene, "a scene of its own");
  const sm = b.pool[0].s.material;
  comic.patchMaterial(sm);
  assert.equal(sm.userData.comic.glow, 1, "overlays stay bright"); assert.equal(sm.userData.comic.ink, 0);
  const cam = new THREE.PerspectiveCamera();
  R.autoClear = true;
  comic.begin(); R.calls.length = 0;
  let during = null;
  const render = R.render; R.render = (/** @type {any} */ s, /** @type {any} */ c) => { during = R.autoClear; render(s, c); };
  comic.overlay(b.scene, cam, 1920, 1080);
  const renders = R.calls.filter((c) => c[0] === "render");
  assert.equal(renders.length, 1); assert.ok(renders[0][3] === null && renders[0][1] === b.scene, "to the canvas, the burst scene only");
  assert.equal(during, false, "autoClear is off while drawing it (it must not wipe the picture)"); assert.equal(R.autoClear, true, "and back on after");
  assert.deepEqual(R.calls.find((c) => c[0] === "setViewport")?.slice(1), [0, 0, 1920, 1080]);
  // the warm-up compiles it for the canvas too
  R.calls.length = 0;
  comic.warm(new THREE.Scene(), cam, [b.scene]);
  assert.equal(R.calls.filter((c) => c[0] === "compileAsync" && c[1] === b.scene && c[2] === null).length, 1);
});

test("perf.js counts the post pass and the target: its draw joins the groups and its memory the estimate", () => {
  const R = fakeRenderer(1920, 1080, 1), comic = C.createComic({ renderer: R });
  comic.begin();
  const px = 1920 * 1080, ex = comic.perfExtra();
  assert.equal(ex.bytes, px * (4 * 4 + 4) * 3, "two colour attachments and depth, 4 MSAA samples plus the resolved texture");
  assert.deepEqual(ex.groups.post, { meshes: 1, draws: 1, tris: 1 });
  const scene = new THREE.Scene(); scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  const info = { autoReset: true, render: { calls: 3, triangles: 12, points: 0, lines: 0 }, memory: { geometries: 1, textures: 0 }, programs: [], reset() {} };
  const renderer = { info, getContext() { throw new Error("no gl"); }, getPixelRatio: () => 1, domElement: { width: 1920, height: 1080 } };
  const spec = { names: ["court", "other"], fallback: "other", roots: () => new Map() };
  const withExtra = createPerf({ game: "football", params: { perf: true, fpscap: 0 }, win: null, doc: null, global: {} });
  withExtra.use({ renderer, scene, spec, extra: () => ex });
  withExtra.frameStart(0); withExtra.renderBegin(); withExtra.renderEnd(); withExtra.frameEnd();
  const a = withExtra.snapshot();
  assert.equal(a.groups.post.draws, 1); assert.equal(a.groupsTotal.draws, 2, "the scene's one draw and the post pass");
  assert.ok(a.vram.bytes >= ex.bytes && a.vram.targetBytes === ex.bytes);
  const plain = createPerf({ game: "football", params: { perf: true, fpscap: 0 }, win: null, doc: null, global: {} });
  plain.use({ renderer, scene, spec });
  plain.frameStart(0); plain.renderBegin(); plain.renderEnd(); plain.frameEnd();
  const p = plain.snapshot();
  assert.ok(!("post" in p.groups) && p.vram.targetBytes === undefined, "without a look nothing is added");
  withExtra.dispose(); plain.dispose();
});

test("priming: one drawable per program variant, drawn alone into 1 px (the court into the target, overlays to the canvas), one per frame, lights and visibility untouched", () => {
  const R = fakeRenderer(), comic = C.createComic({ renderer: R }), court = createCourt(DIMS, { comic: true }), cam = new THREE.PerspectiveCamera();
  comic.patchScene(court.scene, [...court.ballNodes, ...court.fxNodes]);
  const reps = C.primeReps(court.scene), keys = reps.map(C.primeKey);
  assert.equal(new Set(keys).size, keys.length, "one drawable per variant");
  assert.ok(reps.length >= 8 && reps.length < 40, `${reps.length} variants`);
  assert.ok(reps.some((o) => !o.visible || (o.parent && o.parent.visible === false)) || court.fxNodes.some((n) => !n.visible), "hidden effects are among them");
  const sprite = reps.find((o) => o.isSprite);
  assert.ok(sprite, "sprites too");
  comic.begin();
  comic.primeStart(court.scene, []);
  assert.ok(comic.priming); assert.equal(comic.stats.primeTotal, reps.length + 1, "every variant and the backdrop quad");
  const vis = new Map(); court.scene.traverse((/** @type {any} */ o) => vis.set(o, o.visible));
  R.calls.length = 0;
  const left = comic.primeStep(cam);
  assert.equal(left, comic.stats.primeTotal - 1, "one a frame");
  assert.equal(R.calls.filter((c) => c[0] === "render").length, 1);
  court.scene.traverse((/** @type {any} */ o) => assert.equal(o.visible, vis.get(o), "every object is as visible as before"));
  assert.ok(R.rt === null || R.rt === comic.target, "the render target is put back");
  while (comic.priming) comic.primeStep(cam);
  assert.equal(comic.stats.primed, comic.stats.primeTotal);
  assert.ok(R.autoClear, "autoClear is back on");
});

test("the court's every material is patched before it is drawn, and the court the flag-off game builds is untouched", () => {
  const plain = createCourt(DIMS);
  plain.scene.traverse((/** @type {any} */ o) => { for (const m of o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []) { assert.equal(m.onBeforeCompile, THREE.Material.prototype.onBeforeCompile); assert.equal(m.userData.comic, undefined); } });
  const comic = C.createComic({ renderer: fakeRenderer() }), court = createCourt(DIMS, { comic: true });
  comic.patchScene(court.scene, [...court.ballNodes, ...court.fxNodes]);
  let n = 0;
  court.scene.traverse((/** @type {any} */ o) => { for (const m of o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []) { n++; assert.ok(m.userData.comic, `${o.type} ${m.type} has a patch`); assert.equal(m.customProgramCacheKey().startsWith("comic:"), true); } });
  assert.ok(n > 40 && comic.stats.unsupported === 0, `${n} materials, none unsupported`);
});
