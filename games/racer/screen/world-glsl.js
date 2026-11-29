// @ts-check
// GLSL patch for the generated world's vertex-coloured material (docs/31 §4.2, §4.4): three.js's own MeshStandard shader, with the baked channel
// (sun visibility, AO, wind weight: the glTF second colour set, `color_1` in three.js) read as a vertex attribute. Lighting is never multiplied into the
// albedo (`COLOR_0`): the live sun term is scaled by the baked sun visibility and the ambient term by the AO, and foliage sways by its wind weight.
// `#include` lines are kept, so the Comic look's later replacements (comic.js `patchShader`) still find them. Used by the probe now and by
// `screen/track3d.js` `fromGlb` (material contract `world_vc` / `world_vc_foliage`) later.

/** The three.js name of the baked channel: glTF `COLOR_1` is `color_1` (Task 1 proved the exporter and the loader keep it; `_bake` is the fallback). */
export const WORLD_ATTR = "color_1";
/** Peak sway of a wind weight of 1 (m): a few centimetres at the crown. Start value, tuned on screenshots. */
export const WIND_AMP = 0.06;

/** WIND_AMP as a GLSL float literal at full precision (a literal that is a whole number still needs its ".0"). */
const GLSL_AMP = (() => { const t = String(WIND_AMP); return t.includes(".") || /e/i.test(t) ? t : `${t}.0`; })();

/** Add the baked-channel stages to a MeshStandard shader. Returns false (and leaves the shader as it was) when an include this relies on is missing,
 * so a three.js bump fails loudly in a test. @param {{ vertexShader: string, fragmentShader: string }} shader @param {{ attr?: string }} [o] */
export function patchWorld(shader, { attr = WORLD_ATTR } = {}) {
  const need = (/** @type {string} */ src, /** @type {string} */ inc, /** @type {string} */ add) => {
    if (!src.includes(inc)) throw new Error(`world: shader has no ${inc}`);
    return src.replace(inc, () => `${inc}\n${add}`);
  };
  try {
    let v = shader.vertexShader, f = shader.fragmentShader;
    v = need(v, "#include <common>", /* glsl */ `
attribute vec4 ${attr};
varying vec2 vWv;
#ifdef WORLD_WIND
uniform float uWvTime;
#endif`);
    v = need(v, "#include <begin_vertex>", /* glsl */ `
vWv = ${attr}.xy;
#ifdef WORLD_WIND
{
  #ifdef USE_INSTANCING
    vec3 wvO = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  #else
    vec3 wvO = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  #endif
  float wvPh = dot(wvO.xz, vec2(0.11, 0.07)) + position.y * 0.35;
  float wvW = ${attr}.z * ${GLSL_AMP};
  transformed.x += wvW * sin(uWvTime * 1.7 + wvPh);
  transformed.z += wvW * 0.6 * sin(uWvTime * 1.3 + wvPh * 1.7);
}
#endif`);
    f = need(f, "#include <common>", "varying vec2 vWv;");
    f = need(f, "#include <lights_fragment_end>", /* glsl */ `
vec3 wvDirect = reflectedLight.directDiffuse;
reflectedLight.directDiffuse *= vWv.x;
reflectedLight.directSpecular *= vWv.x;
reflectedLight.indirectDiffuse *= vWv.y;`);
    shader.vertexShader = v; shader.fragmentShader = f;
    return true;
  } catch (e) { console.warn(String(e instanceof Error ? e.message : e)); return false; }
}
