// @ts-check
// The one-material crew skin's shader hook (docs/32 §5): a skin has a single material `crew` whose per-vertex `_kit` (0 own, 1 shirt, 2 trim) and `_region`
// attributes drive the team kit colour, the blackout glow and the Comic ink id, with no material per part. crewMaterial() patches three.js's own MeshStandard shader
// (onBeforeCompile, re-emitting every include it anchors on, so Comic's patch chains on top in either order) and keeps its uniforms in a module WeakMap
// (Material.clone JSON-copies userData, which would turn Colors into plain objects). defines.CREW_VC keys the program: an old multi-material skin never shares it.
// Byte-identical in games/racer/screen and games/football/screen (test/crew-copies.test.js): do not edit one copy.
import { THREE } from "./three.js";

export const CREW_MAT = "crew";
export const KIT = { own: 0, shirt: 1, trim: 2 };
/** Blackout glow strength per kit part (today's setDark strengths for top / top_trim). */
export const GLOW_W = { shirt: 0.5, trim: 0.3 };
/** Comic ink id per region: ids are 8-bit and the ink threshold is 1.2/255, so one step is 1/64. */
export const REGION_STEP = 1 / 64;

/** @typedef {{ uKitShirt: { value: any }, uKitTrim: { value: any }, uKitOn: { value: number }, uKitGlow: { value: any } }} CrewState */
/** @type {WeakMap<any, CrewState>} */
const STATE = new WeakMap();

/** @param {any} m */
export function isCrewMaterial(m) { return !!m && m.name === CREW_MAT; }

/** @param {any} m @returns {CrewState} */
function stateOf(m) {
  const s = STATE.get(m);
  if (!s) throw new Error("crew: material has no crewMaterial() hook");
  return s;
}

/** Insert `add` after the first `#include <name>`; throws `crew: no #include <name>` when it is not there.
 * @param {string} src @param {string} name @param {string} add */
function after(src, name, add) {
  const tag = `#include <${name}>`;
  if (!src.includes(tag)) throw new Error(`crew: no ${tag}`);
  return src.replace(tag, () => `${tag}\n${add}`);
}

/** A float literal for GLSL (`1` would be an int there). @param {number} n */
const glf = (n) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/** The GLSL edits. @param {{ vertexShader: string, fragmentShader: string, uniforms: any }} shader */
export function patchCrewShader(shader) {
  let v = shader.vertexShader, f = shader.fragmentShader;
  v = after(v, "common", "attribute float _kit;\nattribute float _region;\nflat varying float vCrewKit;\nflat varying float vCrewRegion;");
  v = after(v, "begin_vertex", "vCrewKit = _kit; vCrewRegion = _region;");
  f = after(f, "common", "uniform vec3 uKitShirt; uniform vec3 uKitTrim; uniform float uKitOn; uniform vec3 uKitGlow;\nflat varying float vCrewKit;\nflat varying float vCrewRegion;");
  f = after(f, "color_fragment", [
    `float crewShirt = step(${glf(KIT.shirt - 0.5)}, vCrewKit) * (1.0 - step(${glf(KIT.trim - 0.5)}, vCrewKit));`,
    `float crewTrim = step(${glf(KIT.trim - 0.5)}, vCrewKit);`,
    "diffuseColor.rgb = mix(diffuseColor.rgb, uKitShirt, crewShirt * uKitOn);",
    "diffuseColor.rgb = mix(diffuseColor.rgb, uKitTrim, crewTrim * uKitOn);"].join("\n"));
  f = after(f, "emissivemap_fragment", `totalEmissiveRadiance += uKitGlow * (crewShirt * ${glf(GLOW_W.shirt)} + crewTrim * ${glf(GLOW_W.trim)});`);
  shader.vertexShader = v; shader.fragmentShader = f;
}

/** Idempotent. defines.CREW_VC = ""; uniforms in a WeakMap; chains a prior onBeforeCompile (calls it first). @param {any} m @returns the same material */
export function crewMaterial(m) {
  if (STATE.has(m)) return m;
  /** @type {CrewState} */
  const st = { uKitShirt: { value: new THREE.Color(1, 1, 1) }, uKitTrim: { value: new THREE.Color(1, 1, 1) }, uKitOn: { value: 0 }, uKitGlow: { value: new THREE.Color(0, 0, 0) } };
  STATE.set(m, st);
  m.defines = { ...(m.defines || {}), CREW_VC: "" };
  const prev = typeof m.onBeforeCompile === "function" ? m.onBeforeCompile : null;
  m.onBeforeCompile = (/** @type {any} */ shader, /** @type {any} */ r) => {
    prev?.call(m, shader, r);
    Object.assign(shader.uniforms, st);
    patchCrewShader(shader);
  };
  m.needsUpdate = true;
  return m;
}

/** sRGB hex numbers for both parts, or null, null for "own colours" (kit off). Exactly one null throws a TypeError: the single `uKitOn` cannot express a per-part "own" colour, so the caller must say what it means.
 * @param {any} m @param {number | null} shirt @param {number | null} trim */
export function setCrewKit(m, shirt, trim) {
  const st = stateOf(m);
  if ((shirt == null) !== (trim == null)) throw new TypeError("crew: setCrewKit needs both colours or neither (null, null = own colours)");
  if (shirt == null || trim == null) { st.uKitOn.value = 0; return; }
  st.uKitShirt.value.set(shirt); st.uKitTrim.value.set(trim);
  st.uKitOn.value = 1;
}

/** uKitGlow = linear(hex) * d. @param {any} m @param {number} hex @param {number} d */
export function setCrewGlow(m, hex, d) {
  stateOf(m).uKitGlow.value.set(hex).multiplyScalar(d);
}

/** @param {any} m @returns {{ on: number, shirt: number[], trim: number[], glow: number[] }} linear */
export function crewKitOf(m) {
  const st = stateOf(m);
  return { on: st.uKitOn.value, shirt: st.uKitShirt.value.toArray(), trim: st.uKitTrim.value.toArray(), glow: st.uKitGlow.value.toArray() };
}
