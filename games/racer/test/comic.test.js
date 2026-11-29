// The Comic look (docs/30 §8, screen/comic.js) with the real vendored three.js and a fake renderer (Node has no WebGL): every material type patches into a
// shader whose includes all resolve and whose uniforms all exist; the patch is idempotent and survives a material clone; split-screen rects land in the
// render target the way the racer's viewport() puts them on the canvas; the background / exposure / minimap traps; dusk visibility; speed lines, the hit burst
// and perf.js's view of the post pass. The GLSL itself is compiled by the browser: see the PR's headless runs (no compile happens here).
import { test } from "node:test";
import assert from "node:assert/strict";
import { THREE } from "../screen/three.js";
import { LOOKS, comicWanted } from "../screen/look.js";
import { viewportPlan } from "../screen/layout3d.js";
import * as C from "../screen/comic.js";
import { fragPars, vertBody, FRAG_OUT, INK_FS, SKY_FS, BG_FS } from "../screen/comic-glsl.js";
import { createRally3d, DUSK, visibility } from "../screen/rally3d.js";
import { createSky } from "../screen/sky3d.js";
import { createPerf } from "../screen/perf.js";
import { REGION_STEP } from "../screen/crew-glsl.js";

/** A renderer with the calls comic.js makes, recording what it was asked. */
function fakeRenderer(W = 1920, H = 1080, ratio = 1) {
  /** @type {any[][]} */ const calls = [];
  const r = {
    calls, W, H, ratio, toneMappingExposure: 1, rt: /** @type {any} */ (null),
    getPixelRatio() { return r.ratio; },
    getDrawingBufferSize(/** @type {any} */ v) { return v.set(Math.floor(r.W * r.ratio), Math.floor(r.H * r.ratio)); },
    getRenderTarget() { return r.rt; },
    setRenderTarget(/** @type {any} */ t) { r.rt = t; calls.push(["setRenderTarget", t]); },
    setScissorTest(/** @type {boolean} */ b) { calls.push(["setScissorTest", b]); },
    setViewport(/** @type {number[]} */ ...a) { calls.push(["setViewport", ...a]); },
    setScissor(/** @type {number[]} */ ...a) { calls.push(["setScissor", ...a]); },
    setClearColor(/** @type {any} */ c, /** @type {number} */ a) { calls.push(["setClearColor", c.r, c.g, c.b, a]); },
    clear() { calls.push(["clear"]); },
    render(/** @type {any} */ scene, /** @type {any} */ cam) { calls.push(["render", scene, cam, r.rt, scene.background]); },
    compileAsync(/** @type {any} */ scene) { calls.push(["compileAsync", scene, r.rt]); return Promise.resolve(); },
  };
  return r;
}
const KINDS = /** @type {const} */ ([
  ["basic", () => new THREE.MeshBasicMaterial({ color: 0xff8800 }), "basic"],
  ["standard", () => new THREE.MeshStandardMaterial({ color: 0x88ff00 }), "physical"],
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
    if (kind === "basic" || kind === "standard") assert.ok(/flat out float vCmInst;/.test(vs.replace(/\bvarying\b/g, "out")) || /flat varying float vCmInst;/.test(vs), `${kind}: per-instance id`);
    if (kind === "standard") assert.ok(fs.indexOf("material.diffuseContribution = vec3(1.0);") > fs.indexOf("PhysicalMaterial material;"), "bands come from the albedo-free light");
  }
  assert.equal(keys.size, 4);
  assert.equal(comic.stats.patched, KINDS.length);
});

test("the pieces the shaders are built from are well formed and carry the spec's numbers", () => {
  for (const kind of /** @type {const} */ (["basic", "standard", "points", "sprite"])) assert.ok(balanced(fragPars(kind) + FRAG_OUT[kind] + vertBody(kind)), kind);
  assert.ok(balanced(INK_FS) && balanced(SKY_FS));
  const std = FRAG_OUT.standard;
  assert.ok(std.includes("vec3(0.60, 0.54, 0.86)") && std.includes("vec3(1.02, 0.99, 0.90)"), "violet shadow band x(0.60,0.54,0.86), warm lit band x(1.02,0.99,0.90)");
  assert.deepEqual(C.STYLE.shadow, [0.60, 0.54, 0.86]); assert.deepEqual(C.STYLE.lit, [1.02, 0.99, 0.90]);
  assert.ok(std.includes("vCrewRegion / 64.0") && std.includes("fract(uCmId + vCmInst + cmRg)"), "crew skins: a region term in the standard id");
  assert.equal(REGION_STEP, 1 / 64);
  assert.ok(INK_FS.includes("vec3(1.0, 0.955, 0.84)"), "cream paper tint");
  const ink = /vec3 ink = vec3\(([\d.]+), ([\d.]+), ([\d.]+)\);/.exec(INK_FS);
  assert.ok(ink);
  assert.deepEqual([C.INK_HEX >> 16, (C.INK_HEX >> 8) & 255, C.INK_HEX & 255].map((v) => +(v / 255).toFixed(4)), [Number(ink[1]), Number(ink[2]), Number(ink[3])], "ink is #130E1D");
  assert.equal(C.INK_HEX, 0x130e1d);
  assert.ok(INK_FS.includes("cmHash21(floor(gl_FragCoord.xy * 0.5))") && !/uTime|clock/.test(INK_FS), "grain is static (screen position only): it never animates");
  assert.ok(FRAG_OUT.standard.includes("7.0 * uCmPanelH / 1080.0"), "halftone cell: 7 px at 1080p, scaled by the viewport's height");
  assert.equal(C.STYLE.satFlat, 1.38); assert.equal(C.STYLE.satTextured, 1.12);
  assert.ok(fragPars("basic").includes("1.38") && fragPars("basic").includes("1.12"));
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
  const scene = new THREE.Scene(), kartRoot = new THREE.Group(), world = new THREE.Group();
  const ground = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: "world_lit" }));
  const paint = new THREE.MeshStandardMaterial({ name: "paint" }), body = new THREE.Mesh(new THREE.BoxGeometry(), [paint, new THREE.MeshBasicMaterial()]);
  world.add(ground); kartRoot.add(body); scene.add(world, kartRoot);
  comic.patchScene(scene, [kartRoot]);
  assert.equal(comic.stats.patched, 3);
  const hook = ground.material.onBeforeCompile;
  comic.patchScene(scene, [kartRoot]);
  assert.equal(comic.stats.patched, 3, "nothing is patched twice");
  assert.equal(ground.material.onBeforeCompile, hook, "and nothing is re-wrapped");
  assert.equal(ground.material.userData.comic.dots, 1, "a world surface takes the halftone");
  assert.equal(paint.userData.comic.dots, 0, "karts and drivers (a clean root) take none");
  const late = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ transparent: true }));
  scene.add(late); // a tracer, created mid-race
  comic.patchScene(scene, [kartRoot]);
  assert.equal(comic.stats.patched, 4);
  const clone = paint.clone();
  assert.ok(clone.userData.comic, "Material.clone copies userData");
  assert.equal(comic.patchMaterial(clone), true);
  assert.notEqual(clone.onBeforeCompile, THREE.Material.prototype.onBeforeCompile);
  assert.equal(comic.stats.patched, 5, "so a clone is patched on its own");
});

test("what a material looks like to the ink: transparent writes none, glow and decals no ink, the ground is one surface", () => {
  const f = (/** @type {any} */ m, /** @type {"basic" | "standard" | "points" | "sprite"} */ k = "standard") => C.flagsOf(m, k);
  assert.equal(f(new THREE.MeshStandardMaterial()).ink, 1);
  assert.equal(f(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3 }), "basic").ink, 0, "blending then leaves the ink target alone");
  assert.equal(f(new THREE.PointsMaterial(), "points").ink, 0);
  assert.equal(f(new THREE.SpriteMaterial(), "sprite").ink, 0);
  const neon = new THREE.MeshStandardMaterial({ emissive: 0x46e3e8, emissiveIntensity: 2 });
  assert.equal(f(neon).glow, 1); assert.equal(f(neon).ink, 0.86);
  assert.equal(f(new THREE.MeshStandardMaterial({ emissive: 0xff3d8b, emissiveIntensity: 0.3 })).glow, 0, "a night kart's paint is not glow");
  assert.equal(f(new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true }), "basic").glow, 1, "additive things (beams, tracers) stay bright");
  assert.equal(f(new THREE.MeshStandardMaterial({ name: "marking_white" })).ink, 0.86);
  assert.equal(f(new THREE.MeshStandardMaterial({ name: "check_dark" })).ink, 0.86);
  const baked = new THREE.MeshBasicMaterial({ name: "baked" }), ground = new THREE.MeshStandardMaterial({ name: "ground" }), ground0 = new THREE.MeshStandardMaterial({ name: "ground_0" });
  assert.equal(f(baked, "basic").id, f(ground).id); assert.equal(f(ground).id, f(ground0).id);
  assert.notEqual(f(new THREE.MeshStandardMaterial({ name: "barrier" })).id === f(ground).id && f(new THREE.MeshStandardMaterial({ name: "kerb_red" })).id === f(ground).id, true);
  const road = f(new THREE.MeshBasicMaterial({ name: "baked_road_lm" }), "basic");
  assert.equal(road.post, 0, "the road is not posterised"); assert.ok(road.tint[2] > road.tint[0], "and reads cool");
  for (const [n, id] of [["a", C.idOf("a")], ["b", C.idOf("b")]]) assert.ok(typeof n === "string" && id >= 1 / 64 && id <= 60 / 64);
});

test("viewport rects: target rects are the racer's viewport() flip times the pixel ratio, inside the buffer, apart by the gap", () => {
  for (const n of [1, 2, 3, 4]) for (const [W, H, ratio] of [[1920, 1080, 1], [1440, 900, 1.5], [1280, 720, 2]]) {
    const plan = viewportPlan(n, W, H, 4), size = { w: Math.floor(W * ratio), h: Math.floor(H * ratio) };
    const t = plan.rects.map((r) => C.targetRect(r, H, ratio, size));
    plan.rects.forEach((r, i) => {
      const y = H - (r.y + r.h); // the racer's viewport(): setViewport(r.x, y, r.w, r.h)
      assert.ok(Math.abs(t[i].x - r.x * ratio) <= 1 && Math.abs(t[i].y - y * ratio) <= 1 && Math.abs(t[i].w - r.w * ratio) <= 1 && Math.abs(t[i].h - r.h * ratio) <= 1, `${n} drivers ${W}x${H}@${ratio} rect ${i}`);
      assert.ok(t[i].x >= 0 && t[i].y >= 0 && t[i].x + t[i].w <= size.w && t[i].y + t[i].h <= size.h, "inside the drawing buffer");
    });
    for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) {
      const a = t[i], b = t[j], overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      assert.ok(!overlap, `${n} drivers: rects ${i} and ${j} overlap`);
    }
    if (n >= 3) assert.ok(t[0].y > t[2].y && t[0].x === 0, "the top row has the larger bottom-up y (Y is flipped)");
  }
});

test("comic.draw: the target takes viewport, scissor and scissorTest; renderer.setViewport / setScissor are never used; one post pass per frame", () => {
  const R = fakeRenderer(1920, 1080, 1.5), comic = C.createComic({ renderer: R });
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.25, 600);
  const plan = viewportPlan(4, 1920, 1080, 4);
  R.calls.length = 0;
  comic.begin();
  const T = comic.target;
  assert.ok(T && T.isWebGLRenderTarget); assert.equal(T.textures.length, 2, "two colour attachments"); assert.equal(T.samples, 4, "4x MSAA"); assert.ok(T.depthTexture, "and a depth texture");
  assert.deepEqual([T.width, T.height], [2880, 1620], "sized to the drawing buffer, not the CSS size");
  const seen = [];
  for (const r of plan.rects) {
    comic.draw(scene, cam, r, 1080);
    seen.push([T.viewport.x, T.viewport.y, T.viewport.z, T.viewport.w, T.scissor.x, T.scissor.y, T.scissor.z, T.scissor.w, T.scissorTest]);
  }
  plan.rects.forEach((r, i) => { const t = C.targetRect(r, 1080, 1.5, { w: 2880, h: 1620 }); assert.deepEqual(seen[i], [t.x, t.y, t.w, t.h, t.x, t.y, t.w, t.h, true]); });
  comic.finish(1920, 1080);
  const names = R.calls.map((c) => c[0]);
  assert.ok(!names.includes("setViewport") || names.indexOf("setViewport") > names.lastIndexOf("render") - 1 || R.calls.filter((c) => c[0] === "setViewport").length === 1, "the only setViewport is the post pass's, on the canvas");
  assert.equal(R.calls.filter((c) => c[0] === "setScissor").length, 0);
  const renders = R.calls.filter((c) => c[0] === "render");
  assert.equal(renders.length, 5, "four viewports and one post pass");
  assert.ok(renders.slice(0, 4).every((c) => c[3] === T), "the viewports draw into the target");
  assert.equal(renders[4][3], null, "the post pass draws to the canvas");
  assert.equal(comic.post.uniforms.uRectN.value, 4);
  assert.equal(comic.stats.passes, 1);
  comic.dispose();
});

test("backdrops: scene.background is taken off while drawing (it would clear the ink target with alpha 1), restored after, and its colour is drawn as a first full-screen quad that is removed again", () => {
  const R = fakeRenderer(), comic = C.createComic({ renderer: R });
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.25, 600), bg = new THREE.Color(DUSK.fog);
  scene.background = bg;
  comic.begin();
  R.calls.length = 0;
  let inScene = false, quad = /** @type {any} */ (null);
  const baseRender = R.render; R.render = (/** @type {any} */ s, /** @type {any} */ c) => { quad = s.children.find((/** @type {any} */ x) => x.renderOrder === -1000); inScene = !!quad; baseRender(s, c); };
  comic.draw(scene, cam, { x: 0, y: 0, w: 1920, h: 1080 }, 1080);
  R.render = baseRender;
  const render = R.calls.find((c) => c[0] === "render");
  assert.equal(render?.[4], null, "no background at the time of the render call");
  assert.equal(scene.background, bg, "restored after");
  const clear = R.calls.find((c) => c[0] === "setClearColor");
  assert.equal(clear?.[4], 0, "cleared with alpha 0");
  assert.equal(comic.post.uniforms.uBgOn.value, 1);
  assert.equal(inScene, true, "the backdrop quad is in the scene for that render"); assert.equal(scene.children.some((c) => c.renderOrder === -1000), false, "and gone after");
  assert.equal(quad.frustumCulled, false); assert.equal(quad.material.depthTest, false); assert.equal(quad.material.depthWrite, false);
  const want = new THREE.Color(); bg.getRGB(want, THREE.SRGBColorSpace);
  assert.ok(Math.abs(quad.material.uniforms.uColor.value.z - want.b) < 1e-6, "the backdrop colour, sRGB: three.js would clear with it times alpha 0, i.e. black, and the MSAA resolve would average that into every silhouette");
  assert.ok(BG_FS.includes("oNrm = vec4(0.5, 0.5, 0.0, 0.0)"), "and it writes the ink target as nothing");
  scene.background = null;
  comic.draw(scene, cam, { x: 0, y: 0, w: 1920, h: 1080 }, 1080);
  assert.equal(comic.post.uniforms.uBgOn.value, 0);
  assert.throws(() => { comic.draw({ get background() { return null; }, set background(_v) { /* ignored */ } }, null, { x: 0, y: 0, w: 1, h: 1 }, 1); }); // a throwing render still restores (try/finally)
  assert.equal(scene.background, null);
});

test("exposure: rendering to a target skips tone mapping, so rally's dusk 0.22 reaches the materials as a uniform; a look's own exposure does not dim", () => {
  assert.equal(C.exposureFor(DUSK.exposure, "day"), 0.22); assert.equal(C.exposureFor(DUSK.exposure, "night"), 0.22);
  assert.equal(C.exposureFor(LOOKS.day.exposure, "day"), 1); assert.equal(C.exposureFor(LOOKS.night.exposure, "night"), 1);
  const R = fakeRenderer(), comic = C.createComic({ renderer: R }), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera();
  comic.begin();
  R.toneMappingExposure = DUSK.exposure;
  comic.draw(scene, cam, { x: 0, y: 0, w: 100, h: 100 }, 100);
  assert.equal(comic.shared.uCmExp.value, 0.22);
  R.toneMappingExposure = LOOKS.day.exposure;
  comic.draw(scene, cam, { x: 0, y: 0, w: 100, h: 100 }, 100);
  assert.equal(comic.shared.uCmExp.value, 1);
  // glow is not dimmed by it: beams, tracers and the laser stay bright in the dusk
  assert.ok(fragPars("basic").includes("uCmGlow < 0.5 && uCmExp != 1.0"));
});

test("dusk visibility is unchanged: rally3d's numbers, and the stepped fog is fully fogged exactly where the plain smooth fog is 95 % fogged", () => {
  assert.deepEqual({ ...DUSK }, { fog: 0x0b0818, near: 4, far: 50, exposure: 0.22 });
  assert.ok(Math.abs(visibility() - (DUSK.near + (DUSK.far - DUSK.near) * 0.95)) < 1e-9 && visibility() > 47 && visibility() < 49, "about 48 m");
  const ss = (/** @type {number} */ x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
  const f = (/** @type {number} */ d) => ss((d - DUSK.near) / (DUSK.far - DUSK.near));
  let plain95 = 0, step1 = 0;
  for (let d = DUSK.near; d <= 80; d += 0.01) { if (!plain95 && f(d) >= 0.95) plain95 = d; if (!step1 && C.fogStep(f(d)) === 1) step1 = d; }
  assert.ok(plain95 > 38 && plain95 < 46, `plain fog is 95% at ${plain95.toFixed(1)} m`);
  assert.ok(Math.abs(step1 - plain95) < 0.05, `the last step starts at ${step1.toFixed(2)} m, plain 95% at ${plain95.toFixed(2)} m`);
  for (let d = 0; d < 80; d += 0.5) { assert.ok(C.fogStep(f(d)) >= 0 && C.fogStep(f(d)) <= 1); assert.ok(C.fogStep(f(d + 0.5)) >= C.fogStep(f(d)), "fog only gets thicker with distance"); }
  assert.deepEqual([0, 0.29, 0.31, 0.61, 0.63, 0.94, 0.96, 1].map(C.fogStep), [0, 0, 1 / 3, 1 / 3, 2 / 3, 2 / 3, 1, 1]);
  assert.ok(FRAG_OUT.standard.includes("cmFinish(") && fragPars("standard").includes("cmFogStep(cmF)"));
  assert.ok(INK_FS.length > 0 && /cmFogStep\(float f\) \{ return f < 0\.30 \? 0\.0 : f < 0\.62 \? 0\.3333333 : f < 0\.95 \? 0\.6666667 : 1\.0; \}/.test(fragPars("basic")), "the shader and fogStep() are the same function");
  // rally3d itself still swaps the scene to dusk and back under Comic (it sets a background colour, exposure and fog, restored by dayAgain)
  const scene = new THREE.Scene(), renderer = { toneMappingExposure: 1.15 };
  scene.fog = new THREE.Fog(0xcdebff, 230, 620); scene.background = new THREE.Color(0xcdebff);
  const rally = createRally3d({ scene, sky: { show() {} }, renderer });
  rally.dusk();
  { // the ink fades with that fog: nothing past the last step keeps an outline, so the dusk's ~48 m is what the player sees
    const R2 = fakeRenderer(), c2 = C.createComic({ renderer: R2 });
    c2.begin(); c2.draw(scene, new THREE.PerspectiveCamera(), { x: 0, y: 0, w: 100, h: 100 }, 100);
    assert.deepEqual([c2.post.uniforms.uFog.value.x, c2.post.uniforms.uFog.value.y], [DUSK.near, DUSK.far]);
    assert.ok(INK_FS.includes("cmFogStep(smoothstep(uFog.x, uFog.y, zi))") && INK_FS.includes("line *= seen;"), "a line with only fully fogged pixels has no ink; the sky dome's features keep theirs");
    c2.dispose();
  }
  assert.equal(scene.fog.near, 4); assert.equal(scene.fog.far, 50); assert.equal(renderer.toneMappingExposure, 0.22); assert.equal(scene.background.getHex(), DUSK.fog);
  rally.dayAgain();
  assert.equal(scene.fog.near, 230); assert.equal(renderer.toneMappingExposure, 1.15);
  rally.dispose();
});

test("the Comic look's own fog distances and palette: three steps tinted to the sky, night lifted so the ink shows", () => {
  assert.deepEqual(C.fogOf("day"), { near: 100, far: 520 }); assert.ok(C.fogOf("night").far < LOOKS.night.fogFar);
  const R = fakeRenderer(), comic = C.createComic({ renderer: R }), scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xcdebff, 230, 620);
  comic.setLook(scene, "night");
  const back = new THREE.Color(); scene.fog.color.getRGB(back, THREE.SRGBColorSpace);
  assert.ok(Math.abs(back.r - C.PALETTE.night.fog[0]) < 1e-3 && Math.abs(back.b - C.PALETTE.night.fog[2]) < 1e-3, "fog is the palette's, authored in sRGB");
  assert.ok(C.PALETTE.night.lift > 0 && C.PALETTE.day.lift === 0);
  assert.ok(comic.shared.uCmGain.value.x < 1, "night props are dimmer than day ones");
  comic.setLook(scene, "day");
  assert.equal(comic.shared.uCmGain.value.x, 1);
});

test("speed lines: dark and tapered, stepped at 12 fps, scaled by speed, none when slow", () => {
  assert.deepEqual(C.speedLines(0, 5), []); assert.deepEqual(C.speedLines(0.04, 5), []);
  const a = C.speedLines(0.8, 3.00), b = C.speedLines(0.8, 3.03), c = C.speedLines(0.8, 3.09);
  assert.deepEqual(a, b, "the same drawing within a 1/12 s step");
  assert.notDeepEqual(a, c, "a new drawing on the next step");
  assert.ok(C.speedLines(1, 3).length > C.speedLines(0.3, 3).length, "more lines with speed");
  assert.ok(C.speedLines(1, 3).every((l) => l.r1 > l.r0 && l.w > 0 && l.alpha > 0 && l.alpha <= 1 && l.r0 >= 0.55), "tapered wedges that stay out of the middle");
  assert.equal(C.speedLevel({ v: 0 }), 0); assert.equal(C.speedLevel({ v: 9 }), 0); assert.equal(C.speedLevel({ v: 40.5, boost: 1 }), 1);
  assert.ok(C.speedLevel({ v: 30 }) > C.speedLevel({ v: 20 }) && C.speedLevel({ v: 20, boost: 0.5 }) > C.speedLevel({ v: 20 }));
  // drawn on the 2D HUD canvas in the ink colour
  /** @type {string[]} */ const fills = []; let paths = 0;
  const g = /** @type {any} */ ({ save() {}, restore() {}, beginPath() { paths++; }, rect() {}, clip() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, set fillStyle(/** @type {string} */ v) { fills.push(v); }, set globalAlpha(_v) {} });
  C.drawSpeedLines(g, { x: 0, y: 0, w: 960, h: 540 }, 0.9, 1);
  assert.ok(fills.every((s) => s.toLowerCase() === "#130e1d") && paths > 10);
  paths = 0; C.drawSpeedLines(g, { x: 0, y: 0, w: 960, h: 540 }, 0, 1);
  assert.equal(paths, 0);
});

test("the one hit burst: a pooled sprite over the victim for an unblocked hit, none for a blocked hit or under reduced motion, capped, gone after its life", () => {
  let reduced = false;
  const b = C.createBursts({ reduced: () => reduced });
  assert.equal(b.active, false);
  const byId = new Map([["k1", { x: 10, y: 5, z: 1 }], ["k2", { x: 0, y: 0, z: 0 }]]);
  const shown = () => b.pool.filter((p) => p.s.visible).length;
  b.event({ t: "hit", id: "k1", kind: "boombox" }, byId); b.tick(0.02);
  assert.equal(shown(), 1); assert.equal(b.active, true);
  const p = b.pool.find((x) => x.s.visible);
  assert.ok(p && Math.abs(p.s.position.x - 10) < 1e-9 && p.s.position.y > 1, "above the kart");
  b.event({ t: "hit", id: "k2", blocked: true }, byId); b.event({ t: "land", id: "k2" }, byId); b.event({ t: "hit", id: "nobody" }, byId); b.event(null, byId);
  assert.equal(shown(), 1, "a blocked hit (the shield pop), other events and unknown karts draw nothing");
  for (let i = 0; i < 9; i++) b.event({ t: "hit", id: "k1" }, byId);
  assert.ok(shown() <= C.MAX_BURSTS, "never more than the pool");
  b.event({ t: "hit", id: "k2", kind: "turret" }, byId);
  assert.ok(b.pool.some((x) => x.s.userData.size < 3), "a rally turret hit is the small one");
  for (let i = 0; i < 40; i++) b.tick(0.02);
  assert.equal(shown(), 0, "gone after its life"); assert.equal(b.active, false, "and the overlay pass stops running");
  reduced = true;
  b.event({ t: "hit", id: "k1" }, byId);
  assert.equal(shown(), 0, "no burst under reduced motion");
  assert.equal(C.burstScale(-0.1), 0); assert.equal(C.burstScale(C.BURST_LIFE), 0);
  assert.equal(C.burstScale(0.01), C.burstScale(0.07), "stepped at 12 fps"); assert.notEqual(C.burstScale(0.01), C.burstScale(0.09));
  b.dispose();
  const sprite = new THREE.SpriteMaterial();
  assert.equal(C.createComic({ renderer: fakeRenderer() }).patchMaterial(sprite), true, "a sprite material is one of the four patched types");
});

test("the Comic sky replaces the gradient dome and the mountain card and follows the camera", () => {
  const comic = C.createComic({ renderer: fakeRenderer() }), scene = new THREE.Scene();
  const sky = createSky({ scene, comic });
  const [dome, ring, cdome] = sky.group.children;
  assert.equal(dome.visible, false, "the plain dome is off"); assert.ok(cdome?.material.isShaderMaterial);
  sky.setLook("day", true);
  assert.equal(cdome.material.uniforms.uHills.value, 1); assert.equal(cdome.material.uniforms.uClouds.value, 1);
  sky.setLook("night", false);
  assert.equal(cdome.material.uniforms.uClouds.value, 0); assert.equal(cdome.material.uniforms.uSun.value, 0); assert.equal(ring.visible, false, "the plain card never shows");
  sky.follow({ x: 3, y: 9, z: 4 });
  assert.equal(cdome.position.y, 9);
  sky.dispose();
  const plain = createSky({ scene: new THREE.Scene() });
  assert.equal(plain.group.children.length, 2, "without the flag the sky is exactly what it was");
  assert.equal(plain.group.children[0].visible, true);
});

test("perf.js counts the post pass and the target: its draw joins the groups and its memory the estimate", () => {
  const R = fakeRenderer(1920, 1080, 1), comic = C.createComic({ renderer: R });
  comic.begin();
  const px = 1920 * 1080, ex = comic.perfExtra();
  assert.equal(ex.bytes, px * (4 * 4 + 4) * 3, "two colour attachments and depth, 4 MSAA samples plus the resolved texture");
  assert.ok(ex.bytes / 1048576 > 100, `the target is ${(ex.bytes / 1048576).toFixed(0)} MB`);
  assert.deepEqual(ex.groups.post, { meshes: 1, draws: 1, tris: 1 });
  const scene = new THREE.Scene(); scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  const info = { autoReset: true, render: { calls: 3, triangles: 12, points: 0, lines: 0 }, memory: { geometries: 1, textures: 0 }, programs: [], reset() {} };
  const renderer = { info, getContext() { throw new Error("no gl"); }, getPixelRatio: () => 1, domElement: { width: 1920, height: 1080 } };
  const spec = { names: ["world", "other"], fallback: "other", roots: () => new Map() };
  const withExtra = createPerf({ game: "racer", params: { perf: true, fpscap: 0 }, win: null, doc: null, global: {} });
  withExtra.use({ renderer, scene, spec, extra: () => ex });
  withExtra.frameStart(0); withExtra.renderBegin(); withExtra.renderEnd(); withExtra.frameEnd();
  const a = withExtra.snapshot();
  assert.equal(a.groups.post.draws, 1); assert.equal(a.groupsTotal.draws, 2, "the scene's one draw and the post pass");
  assert.ok(a.vram.bytes >= ex.bytes && a.vram.targetBytes === ex.bytes);
  const plain = createPerf({ game: "racer", params: { perf: true, fpscap: 0 }, win: null, doc: null, global: {} });
  plain.use({ renderer, scene, spec });
  plain.frameStart(0); plain.renderBegin(); plain.renderEnd(); plain.frameEnd();
  const p = plain.snapshot();
  assert.ok(!("post" in p.groups) && p.vram.targetBytes === undefined, "without a look nothing is added");
  assert.equal(p.groupsTotal.draws, 1);
  withExtra.dispose(); plain.dispose();
});

test("the burst is drawn over the finished picture: its own scene, to the canvas, per viewport, ink-free, with autoClear off; sprites are glow (no dusk dimming)", () => {
  const R = /** @type {any} */ (fakeRenderer(1920, 1080, 1.5)), comic = C.createComic({ renderer: R }), b = C.createBursts({});
  assert.ok(b.scene.isScene && b.scene !== new THREE.Scene(), "a scene of its own");
  assert.ok(b.group.parent === b.scene);
  const sm = b.pool[0].s.material;
  comic.patchMaterial(sm);
  assert.equal(sm.userData.comic.glow, 1, "overlays stay bright at dusk"); assert.equal(sm.userData.comic.ink, 0);
  const plan = viewportPlan(2, 1920, 1080, 4), cam = new THREE.PerspectiveCamera();
  R.autoClear = true;
  comic.begin(); R.calls.length = 0;
  let during = null;
  const render = R.render; R.render = (/** @type {any} */ s, /** @type {any} */ c) => { during = R.autoClear; render(s, c); };
  plan.rects.forEach((r) => comic.overlay(b.scene, cam, r, 1080));
  const renders = R.calls.filter((c) => c[0] === "render");
  assert.equal(renders.length, 2); assert.ok(renders.every((c) => c[3] === null && c[1] === b.scene), "to the canvas, the burst scene only");
  assert.equal(during, false, "autoClear is off while drawing it (it must not wipe the picture)"); assert.equal(R.autoClear, true, "and back on after");
  const vps = R.calls.filter((c) => c[0] === "setViewport");
  assert.deepEqual(vps.map((c) => c.slice(1)), plan.rects.map((r) => [r.x, 1080 - (r.y + r.h), r.w, r.h]), "the racer's own viewport() flip, in CSS px (the renderer multiplies by the pixel ratio)");
  assert.deepEqual(R.calls.filter((c) => c[0] === "setScissorTest").map((c) => c[1]), [true, false, true, false]);
  // the warm-up compiles it for the canvas too
  R.calls.length = 0;
  comic.warm(new THREE.Scene(), cam, [b.scene]);
  assert.equal(R.calls.filter((c) => c[0] === "compileAsync" && c[1] === b.scene && c[2] === null).length, 1);
});

// ---------- review round: rally brightness, particles, HUD vs speed lines, night walls ----------
import { hudPanels, drawViewportHud } from "../screen/hud3d.js";
import { rallyPanels, drawRallyHud } from "../screen/rally-hud.js";
import { photoFinishRect, drawPhotoFinish } from "../screen/overlays.js";
import { POINTS_DISC } from "../screen/comic-glsl.js";

/** A 2D context that records every roundRect / clip, and swallows the rest. */
function recorder() {
  /** @type {{ x: number, y: number, w: number, h: number, r: number }[]} */ const rr = [];
  /** @type {string[]} */ const clips = [];
  const g = /** @type {any} */ (new Proxy({}, { get: (t, k) => (k in t ? /** @type {any} */ (t)[k] : k === "measureText" ? (/** @type {string} */ s) => ({ width: String(s).length * 8 })
    : k === "roundRect" ? (/** @type {number[]} */ ...a) => { rr.push({ x: a[0], y: a[1], w: a[2], h: a[3], r: a[4] }); }
      : k === "clip" ? (/** @type {string} */ f) => { clips.push(String(f)); } : () => {}), set: (t, k, v) => { /** @type {any} */ (t)[k] = v; return true; } }));
  return { g, rr, clips };
}
const near = (/** @type {any} */ a, /** @type {any} */ b) => ["x", "y", "w", "h", "r"].every((k) => Math.abs(a[k] - b[k]) < 1e-6);

test("rally's dusk is as dark as plain: the look's own tone mapper (exposure first, then Neutral by day / ACES by night) runs in the materials, with three's own constants", () => {
  const src = fragPars("standard"), chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
  assert.ok(src.includes("uCmTone > 1.5 ? cmACES(l) : cmNeutral(l)") && src.includes("l = cmS2L(c) * uCmExp"), "exposure then tone map, only when exposure is not 1");
  // the mappers are copies of three.js's: every constant of the originals is in ours
  for (const k of ["0.8 - 0.04", "6.25", "0.08", "0.59719", "0.35458", "0.83777", "1.60475", "1.10813", "1.07602", "0.0245786", "0.000090537", "0.983729", "0.4329510", "0.238081"]) {
    assert.ok(chunk.includes(k), `three has ${k}`);
    assert.ok(src.includes(k), `ours has ${k}`);
  }
  assert.ok(src.includes("color *= 1.0 / 0.6"), "ACES takes three's /0.6 (exposure itself is applied by the caller)");
  // look wiring: night = ACES, day = Neutral; night props use fine posterising
  const R = fakeRenderer(), comic = C.createComic({ renderer: R }), scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xcdebff, 230, 620);
  comic.setLook(scene, "night");
  assert.equal(comic.shared.uCmTone.value, 2); assert.equal(comic.shared.uCmNight.value, 1);
  const bg = new THREE.Color(DUSK.fog), cam = new THREE.PerspectiveCamera();
  scene.background = bg;
  comic.begin(); comic.draw(scene, cam, { x: 0, y: 0, w: 100, h: 100 }, 100); comic.finish(100, 100);
  assert.equal(comic.post.uniforms.uLift.value, 0, "no night lift in the dusk (how dark it is, is a gameplay rule)");
  assert.ok(INK_FS.includes("0.05 * (1.0 - uBgOn)"), "nor the paper grade's black lift");
  scene.background = null;
  comic.draw(scene, cam, { x: 0, y: 0, w: 100, h: 100 }, 100); comic.finish(100, 100);
  assert.equal(comic.post.uniforms.uLift.value, C.PALETTE.night.lift, "and the lift is back outside it");
  comic.setLook(scene, "day");
  assert.equal(comic.shared.uCmTone.value, 1); assert.equal(comic.shared.uCmNight.value, 0);
  assert.ok(src.includes("mix(9.0, 40.0, uCmNight)"), "baked night textures: 40 steps, not 9, or their lightmap gradients become hard blotches");
});

test("glow (beams, tracers, laser, flames) is screen-blended so what it lights keeps its colour; it writes nothing to the ink target", () => {
  const comic = C.createComic({ renderer: fakeRenderer() });
  const beam = new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), plainBasic = new THREE.MeshBasicMaterial({ transparent: true });
  comic.patchMaterial(beam); comic.patchMaterial(plainBasic);
  assert.equal(beam.blending, THREE.CustomBlending); assert.equal(beam.blendSrc, THREE.OneFactor); assert.equal(beam.blendDst, THREE.OneMinusSrcColorFactor); assert.equal(beam.blendEquation, THREE.AddEquation);
  assert.equal(plainBasic.blending, THREE.NormalBlending, "other transparents are left alone");
  assert.equal(beam.userData.comic.screen, 1); assert.equal(plainBasic.userData.comic.screen, 0);
  assert.ok(FRAG_OUT.basic.includes("gl_FragColor.rgb *= gl_FragColor.a; oNrm = vec4(0.0);"), "premultiplied for (ONE, ONE_MINUS_SRC_COLOR), and zero rgb / alpha leave the ink target as it was");
  assert.equal(beam.userData.comic.glow, 1, "and it is not dimmed by the dusk's exposure");
  assert.ok("uCmScreen" in build(beam, "basic").uniforms);
});

test("particles are flat hard-edged discs that write the ink target: opaque, depth-tested, shrinking as they fade, outlined only when big", () => {
  const comic = C.createComic({ renderer: fakeRenderer() });
  const m = new THREE.PointsMaterial({ size: 0.5, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, map: new THREE.Texture() });
  comic.patchMaterial(m);
  assert.equal(m.transparent, false); assert.equal(m.depthWrite, true); assert.equal(m.blending, THREE.NormalBlending);
  const fs = resolve(build(m, "points").fragmentShader);
  assert.ok(!fs.includes("texture2D( map") && fs.includes("gl_PointCoord - 0.5") && fs.includes("discard;"), "the soft sprite texture is replaced by a hard disc");
  assert.ok(fs.indexOf("float cmPx") < fs.indexOf("if (length(gl_PointCoord"), "derivatives are taken before the discard");
  assert.ok(/oNrm = vec4\(0\.5, 0\.5, uCmId, cmPx > 24\.0 \? 1\.0 : 0\.86\);/.test(fs), "it is a surface to the ink pass (the world's lines behind it are gone); sparks too small for an outline have none");
  assert.ok(POINTS_DISC.includes("smoothstep(0.02, 0.30, cmMx)"), "the disc shrinks as the pool fades its colour toward black");
  assert.ok(POINTS_DISC.includes("#ifdef USE_COLOR"), "and a points material without vertex colours still compiles");
  assert.equal(comic.stats.unsupported, 0);
  assert.equal(m.userData.comic.glow, 0, "the dusk dims it like any surface");
});

test("the ink fades with the stepped fog and, with no sky dome (rally's dusk), has no sky exemption: the MSAA-averaged edge alpha cannot keep a far line alive", () => {
  assert.ok(INK_FS.includes("bool skyEx = uBgOn < 0.5;") && INK_FS.includes("(skyEx && n0.a > 0.3 && n0.a < 0.7) ? 1.0 :"));
  assert.ok(INK_FS.includes("(uBgOn < 0.5 && t.a > 0.3 && t.a < 0.7) ? 1.0 :"), "neighbours too");
  assert.ok(INK_FS.includes("for (int i = 0; i < 8; i++) seen = max(seen, vis[i]);") && INK_FS.includes("line *= seen;"));
  assert.equal(C.fogStep(0.95), 1, "from 95 % fog (the dusk's ~48 m) there is no ink at all");
  assert.ok(!INK_FS.includes("uBg;") && !/c0\.rgb = uBg/.test(INK_FS), "the backdrop is a quad, not a clear colour (a clear is black times alpha 0, and the resolve averages that into every silhouette pixel)");
});

test("speed lines are clipped around the HUD: the panels are cut out of the clip (evenodd), so a line never shows through a translucent panel", () => {
  const { g, rr, clips } = recorder();
  const v = { x: 0, y: 0, w: 960, h: 540 }, avoid = hudPanels(v);
  C.drawSpeedLines(g, v, 0.9, 1, avoid);
  assert.deepEqual(clips, ["evenodd"], "one clip, even-odd, viewport minus panels");
  assert.equal(rr.length, avoid.length, "every panel is in it");
  avoid.forEach((a, i) => assert.ok(near(rr[i], a), `panel ${i}`));
  const none = recorder(); C.drawSpeedLines(none.g, v, 0.9, 1);
  assert.equal(none.rr.length, 0, "without panels it is the plain viewport clip");
});

test("hudPanels / rallyPanels / photoFinishRect are exactly what the HUD paints: every panel drawn is in the list and the list is all panels", () => {
  const st = { phase: "race", laps: 3, karts: [] }, kart = { id: "k", name: "Ada", color: "#e8663a", pos: 1, lap: 0, v: 20, item: "nitro", driftTier: 2, boost: 0, human: true };
  for (const v of [{ x: 0, y: 0, w: 1920, h: 1080 }, { x: 962, y: 542, w: 958, h: 538 }, { x: 0, y: 0, w: 640, h: 360 }, { x: 100, y: 50, w: 900, h: 300 }]) {
    const { g, rr } = recorder();
    drawViewportHud(g, v, /** @type {any} */ (st), kart, null, 0);
    const want = hudPanels(v);
    for (const w of want) assert.ok(rr.some((p) => near(p, w)), `${JSON.stringify(v)}: a panel at ${w.x.toFixed(1)},${w.y.toFixed(1)} is drawn`);
    for (const p of rr) assert.ok(want.some((w) => near(p, w)), `${JSON.stringify(v)}: a drawn panel (${p.x.toFixed(1)},${p.y.toFixed(1)} ${p.w.toFixed(1)}x${p.h.toFixed(1)}) is in the list`);
    assert.equal(want.length, 6, "item slot, place + lap, three drift bars, speedometer");
  }
  const rkart = { ...kart, team: { driver: "ADA", co: "BOT", driverBot: false, coBot: true, aim: 0, notes: [{ id: 1, d: 60, text: "LEFT 3", say: "left three" }] } };
  for (const [phase, t] of /** @type {[string, number][]} */ ([["race", 2], ["race", 20], ["countdown", 0]])) {
    const v = { x: 0, y: 0, w: 1920, h: 1080 }, rs = { phase, mode: "rally", raceTime: t, laps: 3, karts: [] };
    const { g, rr } = recorder();
    drawRallyHud(g, v, rs, rkart, 0);
    const want = rallyPanels(v, rs, rkart);
    for (const p of rr) assert.ok(want.some((w) => near(p, w)), `${phase} ${t}s: a drawn rally panel is in the list`);
    for (const w of want) assert.ok(rr.some((p) => near(p, w)), `${phase} ${t}s: a listed rally panel is drawn`);
  }
  assert.deepEqual(rallyPanels({ x: 0, y: 0, w: 100, h: 100 }, { phase: "race" }, { id: "x" }), [], "no team, no panels");
  const f = { a: { lat: 0, d: 2 }, b: { lat: 1, d: 1 }, frozen: true, winner: "a", gap: 0.1 };
  const { g, rr } = recorder();
  drawPhotoFinish(g, 1920, 1080, /** @type {any} */ (f), [{ name: "A", color: "#fff" }, { name: "B", color: "#fff" }], 1, false);
  assert.ok(near(rr[0], photoFinishRect(1920, 1080)), "the photo-finish panel is the first thing it draws");
});

// ---------- frame spikes: the first draw of every program variant happens in the countdown, not in the race ----------

/** Is `o` drawn by a render now: itself and every parent visible. @param {any} o */
const shown = (o) => { for (let p = o; p; p = p.parent) if (p.visible === false) return false; return true; };

/** A scene shaped like the game's: track, karts (a skinned-like mesh is not needed), fx points, a hidden flame, and a hidden podium group with 2 lights of its own. */
function primeWorld() {
  const scene = new THREE.Scene(), track = new THREE.Group(), stage = new THREE.Group(), flameHolder = new THREE.Group();
  const std = (/** @type {any} */ o = {}) => new THREE.MeshStandardMaterial(o), geo = new THREE.BoxGeometry();
  const ground = new THREE.Mesh(geo, std({ name: "ground" })), ground2 = new THREE.Mesh(geo, std({ name: "ground" })); // same variant twice
  const road = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ name: "baked_road_lm" }));
  const inst = new THREE.InstancedMesh(geo, std({ vertexColors: true }), 3);
  const pts = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 1, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending }));
  const flame = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending })); flame.visible = false; flameHolder.add(flame);
  track.add(ground, ground2, road, inst); scene.add(track, pts, flameHolder);
  const stageMesh = new THREE.Mesh(geo, std({ name: "step" })); stage.add(stageMesh, new THREE.DirectionalLight(0xffffff, 3), new THREE.DirectionalLight(0xffffff, 1)); stage.visible = false;
  scene.add(new THREE.DirectionalLight(0xffffff, 2), stage);
  const overlay = new THREE.Scene(), sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true })); sprite.visible = false; overlay.add(sprite);
  return { scene, track, stage, flame, flameHolder, inst, pts, ground, ground2, road, stageMesh, overlay, sprite };
}

test("warm(): the podium stage is compiled shown and detached (its 2 lights counted once, not twice: 5 directional lights is a program nobody draws), target only; canvas variants of the scene only for a minimap", () => {
  const w = primeWorld(), R = /** @type {any} */ (fakeRenderer()), comic = C.createComic({ renderer: R }), cam = new THREE.PerspectiveCamera();
  /** @type {any[]} */ const calls = [];
  R.compileAsync = (/** @type {any} */ a, /** @type {any} */ c, /** @type {any} */ h) => { calls.push({ a, h, rt: R.rt, visible: a.visible, parent: a.parent, children: [...(h?.children || [])] }); return Promise.resolve(); };
  const kids = [...w.scene.children];
  comic.patchScene(w.scene);
  comic.warm(w.scene, cam, [w.overlay], [w.stage], false);
  const target = comic.target;
  const stageCalls = calls.filter((c) => c.a === w.stage);
  assert.equal(stageCalls.length, 1, "once, not also to the canvas");
  assert.equal(stageCalls[0].rt, target); assert.equal(stageCalls[0].h, w.scene, "against the scene's lights");
  assert.equal(stageCalls[0].visible, true, "shown, so its lights count");
  assert.equal(stageCalls[0].parent, null, "and detached from the scene during the call, or compile() sees its lights twice (as scene lights and as group lights)");
  assert.ok(!stageCalls[0].children.includes(w.stage));
  assert.deepEqual(w.scene.children, kids, "the scene is as it was, in the same order"); assert.equal(w.stage.visible, false); assert.equal(w.stage.parent, w.scene);
  assert.ok(calls.some((c) => c.a === w.scene && c.rt === target), "the scene for viewport draws");
  assert.ok(!calls.some((c) => c.a === w.scene && c.rt === null), "but not for the canvas: no minimap");
  assert.ok(calls.some((c) => c.a === w.overlay && c.rt === null), "the burst overlay is always a canvas draw");
  calls.length = 0;
  comic.warm(w.scene, cam, [], [], true);
  assert.ok(calls.some((c) => c.a === w.scene && c.rt === null), "with a minimap the scene's canvas variants are compiled too");
});

test("priming: one drawable per program variant, drawn alone into 1 px (scene into the target, overlays to the canvas), one per frame, everything restored", () => {
  const w = primeWorld(), R = /** @type {any} */ (fakeRenderer()), comic = C.createComic({ renderer: R }), cam = new THREE.PerspectiveCamera();
  comic.patchScene(w.scene); comic.patchScene(w.overlay);
  const reps = C.primeReps(w.scene);
  assert.ok(reps.includes(w.ground) && !reps.includes(w.ground2), "two drawables of one variant are one group");
  for (const o of [w.road, w.inst, w.pts, w.flame, w.stageMesh]) assert.ok(reps.includes(o), "each other variant has its own, hidden ones too");
  assert.notEqual(C.primeKey(w.ground), C.primeKey(w.inst)); assert.notEqual(C.primeKey(w.road), C.primeKey(w.flame));
  const before = new Map(), all = /** @type {any[]} */ ([]);
  for (const r of [w.scene, w.overlay]) r.traverse((/** @type {any} */ o) => { if (o.isMesh || o.isPoints || o.isSprite) all.push(o); });
  for (const o of [...all, w.stage, w.flameHolder, w.track]) before.set(o, [o.visible, o.frustumCulled]);
  /** @type {{ root: any, rt: any, shown: any[], culled: boolean[], vp: number[], scissor: boolean, lightsShown: number }[]} */ const draws = [];
  const base = R.render; let last = /** @type {any} */ (null);
  R.render = (/** @type {any} */ s, /** @type {any} */ c) => {
    /** @type {any[]} */ const dr = []; s.traverse((/** @type {any} */ o) => { if ((o.isMesh || o.isPoints || o.isSprite) && shown(o)) dr.push(o); }); // what is drawn at this moment (the backdrop quad is adopted just for its draw)
    const d = { root: s, rt: R.rt, shown: dr, culled: dr.map((o) => o.frustumCulled), vp: R.rt ? [R.rt.viewport.x, R.rt.viewport.y, R.rt.viewport.z, R.rt.viewport.w] : (last ? last.slice() : []), scissor: R.rt ? R.rt.scissorTest : true, lightsShown: 0 };
    s.traverse((/** @type {any} */ o) => { if (o.isLight && shown(o)) d.lightsShown++; });
    draws.push(d); base(s, c);
  };
  const sv = R.setViewport; R.setViewport = (/** @type {number[]} */ ...a) => { last = a; sv(...a); };
  comic.primeStart(w.scene, [w.overlay]);
  assert.equal(comic.stats.primeTotal, reps.length + 1 + 1, "every scene group, the backdrop quad, and the overlay's sprite");
  assert.equal(comic.priming, true);
  let frames = 0;
  while (comic.priming) { const n = draws.length; comic.primeStep(cam); frames++; assert.equal(draws.length - n, 1, "one draw a frame: no frame pays for two new programs"); assert.ok(frames < 100); }
  assert.equal(draws.length, comic.stats.primeTotal); assert.equal(comic.stats.primed, comic.stats.primeTotal);
  for (const d of draws) {
    assert.equal(d.shown.length, 1, "alone: exactly one drawable is shown in each draw");
    assert.equal(d.culled[0], false, "and not culled, at the moment of the draw");
  }
  const sceneDraws = draws.filter((d) => d.root === w.scene), overlayDraws = draws.filter((d) => d.root === w.overlay);
  assert.equal(sceneDraws.length, reps.length + 1); assert.ok(sceneDraws.every((d) => d.rt === comic.target), "viewport variants go into the target");
  assert.ok(sceneDraws.every((d) => d.vp.join() === "0,0,1,1" && d.scissor), "in 1 px: nothing visible, the next begin() clears it");
  assert.ok(overlayDraws.length === 1 && overlayDraws[0].rt === null && overlayDraws[0].vp.join() === "0,0,1,1", "the overlay is a canvas draw, 1 px, overdrawn by the post pass");
  const stageDraw = sceneDraws.find((d) => d.shown[0] === w.stageMesh);
  assert.ok(stageDraw && stageDraw.lightsShown === 3, "the stage is drawn with its lights shown: 3 directional lights, the count the podium will have");
  const quad = sceneDraws.find((d) => d.shown[0].renderOrder === -1000);
  assert.ok(quad, "the backdrop quad is primed too (rally's dusk)"); assert.equal(w.scene.children.includes(quad.shown[0]), false, "and it does not stay in the scene");
  for (const [o, [v, c]] of before) { assert.equal(o.visible, v, "visibility restored"); assert.equal(o.frustumCulled, c, "culling restored"); }
  assert.equal(R.getRenderTarget(), null);
});

test("priming is the whole point: the renderer primes after the warm-up resolves, before begin() of a frame, and flag-off never does", async () => {
  // through the real renderer module with the stubbed three.js: see comic-wire.test.js (drains the priming frames); here: the pure contract
  const src = (await import("node:fs")).readFileSync(new URL("../screen/renderer3d.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const i = src.indexOf("if (primePending)"), j = src.indexOf("comic.begin();", i);
  assert.ok(i > 0 && j > i, "priming is before comic.begin() in the frame (begin clears the target)");
  assert.ok(/comic\.warm\([^\n]*\)\.then\(\(\) => \{ primePending = true; \}\)/.test(src), "and only after the compile has finished");
  assert.ok(/if \(!pick\) warm\(`\$\{c\.id\}:\$\{c\.look\}`, !!plan\.minimap\);/.test(src), "the warm-up knows whether a minimap will be drawn");
  const code = src.split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n"), branch = /if \(comic\) \{[\s\S]*?comic\.begin\(\);\n\s*\}/;
  assert.ok(branch.test(code) && /primeStart/.test(code.match(branch)?.[0] ?? ""), "priming sits in the `if (comic)` branch of the frame");
  assert.ok(!/primeStart|primeStep/.test(code.replace(branch, "")), "and nowhere else: flag-off has none of it");
});

import { createItems3d } from "../screen/items3d.js";

test("probes: materials of things made mid-race are compiled in the warm-up and first-drawn in the countdown, deduplicated, clean (no halftone), and never left in the scene", () => {
  const w = primeWorld(), R = /** @type {any} */ (fakeRenderer()), comic = C.createComic({ renderer: R }), cam = new THREE.PerspectiveCamera();
  const oil = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.88 }), splat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85 });   // one variant
  const ball = new THREE.MeshBasicMaterial({ color: 0xff3d8b }), drone = new THREE.MeshStandardMaterial({ emissive: 0xb07cff, emissiveIntensity: 0.7 }), pulse = new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  comic.setProbes([oil, splat, ball, drone, pulse, null]);
  for (const m of [oil, ball, drone, pulse]) assert.equal(m.userData.comic.dots, 0, "items, tracers: a clean root, no halftone");
  assert.equal(pulse.blending, THREE.CustomBlending, "and they are patched (screen blend) before their first draw");
  /** @type {any[]} */ const inScene = [];
  R.compileAsync = (/** @type {any} */ s) => { if (s === w.scene) inScene.push(...s.children.filter((/** @type {any} */ c) => c.isMesh && c.geometry.type === "BoxGeometry" && c.scale.x === 1 && [oil, splat, ball, drone, pulse].includes(c.material))); return Promise.resolve(); };
  const kids = [...w.scene.children];
  comic.patchScene(w.scene);
  comic.warm(w.scene, cam, [], [], false);
  assert.equal(new Set(inScene.map((m) => m.material)).size, 4, "the warm-up compile sees one mesh per variant (oil and splat share one)");
  assert.deepEqual(w.scene.children, kids, "and they are gone from the scene again");
  comic.primeStart(w.scene, []);
  const n0 = comic.stats.primeTotal;
  /** @type {any[]} */ const drawn = [];
  const base = R.render; R.render = (/** @type {any} */ s, /** @type {any} */ c) => { s.traverse((/** @type {any} */ o) => { if (o.isMesh && [oil, splat, ball, drone, pulse].includes(o.material) && shown(o)) drawn.push(o.material); }); base(s, c); };
  while (comic.priming) comic.primeStep(cam);
  assert.equal(new Set(drawn).size, 4, "each probe variant is first-drawn once, into the target");
  assert.deepEqual(w.scene.children, kids);
  assert.ok(n0 >= C.primeReps(w.scene).length + 1 + 4);
});

test("items3d and rally3d hand over probes that have the program key of what they draw later (a probe of another variant would prime the wrong program)", () => {
  const scene = new THREE.Scene(), comic = C.createComic({ renderer: fakeRenderer() });
  const fx = { burst() {}, trail() {} }, items = createItems3d({ scene, fx, roadZ: () => 0 });
  const probes = items.probeMaterials();
  assert.equal(probes.length, 7, "oil, sheen, splat, paint ball, drone, rotor, boombox ring");
  assert.equal(items.probeMaterials()[6], probes[6], "the ring probe is made once");
  // the ring: a use event makes the real mesh with a new material
  items.event({ t: "use", kind: "boombox", id: "k" }, new Map([["k", { x: 0, y: 0, z: 0 }]]));
  const ring = items.group.children.at(-1);
  comic.patchMaterial(ring.material, { clean: true }); comic.patchMaterial(probes[6], { clean: true });
  const probeMesh = new THREE.Mesh(ring.geometry, probes[6]);
  assert.equal(C.primeKey(probeMesh), C.primeKey(ring), "the ring probe is the ring's variant");
  assert.notEqual(probes[6], ring.material);
  for (const m of probes) assert.equal(comic.patchMaterial(m, { clean: true }), true, "every probe is a patchable type");
  const rally = createRally3d({ scene, sky: { show() {} }, renderer: { toneMappingExposure: 1 } });
  const tp = rally.probeMaterials();
  assert.equal(tp.length, 1); assert.equal(rally.probeMaterials()[0], tp[0]);
  rally.sync([{ id: "k", team: { aim: 0 }, x: 0, y: 0, z: 0, h: 0 }], true);
  rally.event({ t: "shot", id: "k", aim: 0, d: 20 }, new Map([["k", { x: 0, y: 0, z: 0, h: 0, team: { aim: 0 } }]]));
  const tracer = rally.group.children.at(-1);
  comic.patchMaterial(tracer.material, { clean: true }); comic.patchMaterial(tp[0], { clean: true });
  assert.equal(C.primeKey(new THREE.Mesh(tracer.geometry, tp[0])), C.primeKey(tracer), "the tracer probe is a tracer's variant");
  rally.dispose(); items.dispose?.();
});

// ---- the generated world's materials under Comic (docs/31 §4.4) ----
/** The two world materials as fromGlb builds them (probe fixture). */
async function worldMats() {
  const { loadFile } = await import("./glb-node.js"), { fromGlb } = await import("../screen/track3d.js");
  const built = fromGlb(await loadFile(new URL("./fixtures/world-probe.glb", import.meta.url)), { night: false });
  /** @type {any[]} */ const meshes = [];
  built.group.traverse((/** @type {any} */ o) => { if (o.isMesh) meshes.push(o); });
  const of = (/** @type {string} */ n) => meshes.find((m) => m.material.name === n);
  return { vc: of("world_vc"), fol: of("world_vc_foliage"), built };
}

test("a world material under Comic: world chunks first, the band is min(live, baked), AO only in shadow", async () => {
  const comic = C.createComic({ renderer: fakeRenderer() }), { vc, fol } = await worldMats();
  for (const mesh of [vc, fol]) {
    const m = mesh.material;
    assert.equal(comic.patchMaterial(m), true);
    const sh = build(m, "physical"), fs = resolve(sh.fragmentShader), vs = resolve(sh.vertexShader);
    assert.ok(!/#include/.test(fs + vs), "every include resolves");
    const w = fs.indexOf("vec3 wvDirect = reflectedLight.directDiffuse;"), d = fs.indexOf("cmDl = cmLuma(wvDirect)");
    assert.ok(w > 0 && d > w, "the live term is kept first, the band reads it");
    assert.ok(fs.includes("cmLit = min(cmLit, smoothstep(0.5 - cmSe, 0.5 + cmSe, vWv.x));"), "band = min(live band, baked visibility)");
    assert.ok(fs.includes("cmShC *= mix(0.75, 1.0, vWv.y);"), "AO deepens the shadow band only");
    assert.ok(fs.indexOf("cmShC *= mix(0.75") > fs.indexOf("vec3 cmShC = cmB"), "after the shadow colour exists");
    assert.ok(fs.indexOf("cmLit = min(cmLit") > fs.indexOf("float cmLit = smoothstep"), "after the live band");
    assert.ok(fs.includes("reflectedLight.directDiffuse *= vWv.x;") && fs.includes("reflectedLight.indirectDiffuse *= vWv.y;"));
    for (const gone of ["toneMapping( gl_FragColor.rgb )", "linearToOutputTexel( gl_FragColor )"]) assert.ok(!fs.includes(gone), `the plain output stage is gone (${gone})`);
    for (const src of [fs, vs]) for (const name of new Set(src.match(/\b(uCm|uWv)\w+\b/g) || [])) {
      assert.ok(new RegExp(`uniform [\\w ]+ ${name}(\\[\\d+\\])?;`).test(src), `${name} is used but not declared`);
      assert.ok(name in sh.uniforms, `${name} is declared but nothing supplies it`);
    }
    assert.ok(/layout\(location = 1\) out highp vec4 oNrm;/.test(fs));
  }
});

test("primeKey separates world_vc from world_vc_foliage", async () => {
  const { vc, fol } = await worldMats();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3)); geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(9), 3)); geo.setAttribute("color_1", new THREE.BufferAttribute(new Float32Array(12), 4));
  const a = new THREE.Mesh(geo, vc.material), b = new THREE.Mesh(geo, fol.material), c = new THREE.Mesh(geo, vc.material);
  assert.notEqual(C.primeKey(a), C.primeKey(b), "two program variants, two priming draws");
  assert.equal(C.primeKey(a), C.primeKey(c));
  const plain = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true }));
  assert.notEqual(C.primeKey(plain), C.primeKey(a));
});

test("foliage takes no halftone", async () => {
  const { vc, fol } = await worldMats();
  assert.equal(C.flagsOf(fol.material, "standard").dots, 0);
  assert.equal(C.flagsOf(vc.material, "standard").dots, 1);
  assert.equal(C.flagsOf(vc.material, "standard", { clean: true }).dots, 0);
});
