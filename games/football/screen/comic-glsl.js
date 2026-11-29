// @ts-check
// GLSL for the Comic look (docs/30 §7, §8), as strings: comic.js patches three.js's own MeshBasic / MeshStandard / Points / Sprite shaders with
// these pieces (onBeforeCompile) and runs the ink pass. Ported from the racer's module (which came from the look lab's LOOK_A branches); nothing here
// replaces a material: lights, fog, skinning, vertex colours and maps are still three.js's, so blackout, spotlights, the blast flash and the pink / aqua
// pools keep working through the real lights.
//
// Colour: the materials write DISPLAY-space (sRGB-encoded) colour into an 8-bit target, so the darks do not band; the post pass grades it and writes
// the canvas as is. The second target holds the ink mask: xy view-space normal, z surface id, w ink mask (1 surface, 0.86 surface without ink
// against other surfaces, 0.5 sky card, 0 nothing: transparent things, glow billboards).
//
// What is Couch Cup's own (the night court):
//  - the lit band's colour keeps the HUE of the light that falls on it (stepped in three bands): the rose and aqua rim pools stay on the floor;
//  - the shadow band is scaled by the scene's real ambient light (the hemisphere), so a blackout that dims the lights dims the court, with no flag of its own;
//  - world surfaces carry a night lift (uCmLift) so ink shows on them; characters, the ball and fx do not.

/** Shared helpers, injected into every patched fragment shader and the post shader. */
export const COMMON = /* glsl */ `
float cmLuma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 cmSat(vec3 c, float s) { return mix(vec3(cmLuma(c)), c, s); }
float cmHash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float cmNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cmHash21(i), cmHash21(i + vec2(1.0, 0.0)), f.x), mix(cmHash21(i + vec2(0.0, 1.0)), cmHash21(i + vec2(1.0, 1.0)), f.x), f.y); }
vec3 cmL2S(vec3 c) { c = max(c, vec3(0.0)); return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, 12.92 * c, 1.0 - step(vec3(0.0031308), c)); }
// posterise the BRIGHTNESS (finer in the darks) and keep the hue: per channel, smooth baked gradients (the night court's glow) fall into confetti patches of random hue
vec3 cmPoster(vec3 c, float n) {
  float L = cmLuma(c);
  float Lq = pow(floor(pow(max(L, 0.0), 0.6) * n + 0.5) / n, 1.0 / 0.6);
  return c * (Lq / max(L, 0.004));
}
// Ben-Day dots on the screen grid (cell in px, rotated); coverage 0..1 -> 1 inside a dot
float cmHalftone(float cov, float cellPx, float ang) {
  vec2 p = gl_FragCoord.xy / cellPx;
  float c = cos(ang), s = sin(ang);
  p = mat2(c, -s, s, c) * p;
  vec2 f = fract(p) - 0.5;
  float r = sqrt(clamp(cov, 0.0, 1.0)) * 0.80;
  float aa = 0.9 / cellPx;
  return 1.0 - smoothstep(r - aa, r + aa, length(f));
}
// three hard fog steps
float cmFogStep(float f) { return f < 0.30 ? 0.0 : f < 0.62 ? 0.3333333 : f < 0.95 ? 0.6666667 : 1.0; }
`;

/** Fragment declarations. @param {"basic" | "standard" | "points" | "sprite"} kind */
export function fragPars(kind) {
  const mesh = kind === "basic" || kind === "standard";
  return /* glsl */ `
${COMMON}
uniform float uCmId;
uniform float uCmInk;
uniform float uCmDots;
uniform float uCmGlow;
uniform vec3 uCmTint;
uniform vec3 uCmLift;
uniform float uCmPost;
uniform float uCmEmit;
uniform float uCmKit;
uniform vec3 uCmKitCol;
uniform vec3 uCmKitTrim;
uniform float uCmSoft;
uniform float uCmHard;
uniform float uCmPlate;
uniform float uCmPanelH;
uniform float uCmT;
uniform float uCmNight;
uniform float uCmScreen;
uniform float uCmAmb;
uniform float uCmPool;
uniform float uCmPoolK;
uniform float uCmDbg;
uniform vec3 uCmFogMul;
layout(location = 1) out highp vec4 oNrm;
${mesh ? "flat varying float vCmInst;" : ""}
${kind === "basic" ? "varying vec3 vCmN;\nvarying vec3 vCmP;" : ""}
vec3 cmBase(vec3 c) {
#ifdef USE_MAP
  return cmSat(uCmPost > 0.5 ? cmPoster(c, mix(9.0, 40.0, uCmNight)) : c, 1.12) * uCmTint; // baked night textures: fine steps, or their glow gradients turn into hard blotches
#else
  return cmSat(uCmPost > 0.5 ? cmPoster(c, 7.0) : c, 1.38) * uCmTint;
#endif
}
vec3 cmFinish(vec3 c) {
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float cmF = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  #else
    float cmF = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  c = mix(c, min(cmL2S(fogColor) * uCmFogMul, vec3(1.0)), cmFogStep(cmF)); // the night fog is lifted with the court; a blackout's near-black fog stays dark
#endif
  return clamp(c, 0.0, 1.0);
}
`;
}

/** Vertex declarations and the lines after project_vertex. @param {"basic" | "standard" | "points" | "sprite"} kind */
export function vertPars(kind) {
  const mesh = kind === "basic" || kind === "standard";
  return mesh ? `flat varying float vCmInst;\n${kind === "basic" ? "varying vec3 vCmN;\nvarying vec3 vCmP;" : ""}` : "";
}
/** @param {"basic" | "standard" | "points" | "sprite"} kind */
export function vertBody(kind) {
  if (kind === "points" || kind === "sprite") return "";
  return /* glsl */ `
#ifdef USE_INSTANCING
  vCmInst = fract(float(gl_InstanceID) * 0.6180339) * 0.6;
#else
  vCmInst = 0.0;
#endif
${kind === "basic" ? /* glsl */ `
  { // MeshBasic has no normal of its own: a view-space one for the ink (zero length = none, the fragment falls back to the face normal)
    vec3 cmN = normal;
    #ifdef USE_INSTANCING
      mat3 cmIm = mat3(instanceMatrix);
      cmN = cmIm * (cmN / vec3(dot(cmIm[0], cmIm[0]), dot(cmIm[1], cmIm[1]), dot(cmIm[2], cmIm[2])));
    #endif
    vCmN = normalMatrix * cmN;
    vCmP = mvPosition.xyz;
  }` : ""}
`;
}

/** What replaces opaque_fragment / tonemapping / colorspace / fog in each kind (those chunks are blanked: the colour is already display space and fogged here). */
export const FRAG_OUT = {
  basic: /* glsl */ `
{
  vec3 cmNv = normalize(vCmN);
  if (dot(vCmN, vCmN) < 0.01) cmNv = normalize(cross(dFdx(vCmP), dFdy(vCmP)));
  #ifdef DOUBLE_SIDED
    if (!gl_FrontFacing) cmNv = -cmNv;
  #endif
  vec3 cmC = cmL2S(outgoingLight);
  cmC = uCmGlow > 0.5 ? cmC : clamp(cmBase(cmC) * uCmLift, 0.0, 1.0);
  float cmA = diffuseColor.a;
  if (uCmSoft > 0.5) { cmA = step(0.42, cmA) * 0.55; cmC = vec3(0.10, 0.05, 0.22); } // a soft blob shadow becomes a flat, hard-edged violet one
  gl_FragColor = vec4(cmFinish(cmC), cmA);
  oNrm = vec4(cmNv.xy * 0.5 + 0.5, fract(uCmId + vCmInst), uCmInk);
  if (uCmScreen > 0.5) { gl_FragColor.rgb *= gl_FragColor.a; oNrm = vec4(0.0); } // glow: screen blend (ONE, ONE_MINUS_SRC_COLOR) keeps what it lights readable
}`,
  standard: /* glsl */ `
{
  // The bands come from three.js's own lights: directDiffuse is albedo-free (lights_physical_fragment sets the contribution to 1), so it is light colour x irradiance.
  vec3 cmDD = reflectedLight.directDiffuse * 3.14159265;
  float cmDl = cmLuma(cmDD);
  float cmAmbL = clamp(cmLuma(reflectedLight.indirectDiffuse) * 3.14159265 / uCmAmb, 0.05, 1.0); // the hemisphere light, relative to its normal level: a blackout dims it
  vec3 cmB = cmBase(cmL2S(diffuseColor.rgb));
#ifdef CREW_VC
  cmB = mix(cmB, uCmKitCol, crewShirt * uCmKit);   // a one-material crew skin: the kit only where the mask says so (the body keeps its own colours)
  cmB = mix(cmB, uCmKitTrim, crewTrim * uCmKit);
#endif
  cmB = clamp(cmB * uCmLift, 0.0, 1.0);
  float cmTh = uCmT * mix(0.12, 1.0, smoothstep(0.08, 0.5, cmAmbL)); // in a blackout almost nothing is lit: what the ball and the spotlights reach counts as lit sooner
  float cmE = fwidth(cmDl) * 0.8 + 0.004;
  float cmLit = smoothstep(cmTh - cmE, cmTh + cmE, cmDl);
  // The pools: the point lights (the rose and aqua rims, the ball light, the blast flash) summed on their own, from three.js's own light uniforms. Their colour tints the band in three hard rings.
  vec3 cmPl = vec3(0.0);
  #if NUM_POINT_LIGHTS > 0
  for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
    IncidentLight cmIl;
    getPointLightInfo(pointLights[i], geometryPosition, cmIl);
    cmPl += cmIl.color * saturate(dot(geometryNormal, cmIl.direction));
  }
  #endif
  float cmPlL = max(cmPl.r, max(cmPl.g, cmPl.b)); // (the strongest channel: a rose light has little luma but is as strong a pool as an aqua one)
  float cmPb = floor(clamp(cmPlL / uCmPool, 0.0, 1.0) * 3.0 + 0.5) / 3.0;
  vec3 cmPc = cmL2S(cmPl / max(max(cmPl.r, max(cmPl.g, cmPl.b)), 1e-4)); // the pools' own colour, at full strength
  vec3 cmLitC = cmB * vec3(1.02, 0.99, 0.90);
  vec3 cmShC = cmB * vec3(0.60, 0.54, 0.86) * cmAmbL;
  cmLitC = mix(cmLitC, cmLitC * (1.0 - uCmPoolK) + cmPc * uCmPoolK, cmPb);
  cmShC = mix(cmShC, cmShC * (1.0 - uCmPoolK * 0.8) + cmPc * uCmPoolK * 0.8 * cmAmbL, cmPb);
  float cmCell = 7.0 * uCmPanelH / 1080.0;
  float cmCov = clamp(0.25 + (cmTh - cmDl) / cmTh * 0.30, 0.0, 1.0);
  float cmDots = cmHalftone(cmCov, cmCell, 0.7854) * uCmDots;
  cmShC = mix(cmShC, cmShC * vec3(0.46, 0.40, 0.70), cmDots);
  vec3 cmC = mix(cmShC, cmLitC, cmLit);
  float cmEm = max(max(totalEmissiveRadiance.r, totalEmissiveRadiance.g), totalEmissiveRadiance.b);
  if (uCmGlow > 0.5 && cmEm > 0.0) cmC = cmL2S(totalEmissiveRadiance / cmEm * min(cmEm, 1.0)); // goals, neon: the emissive hue at full strength (base + emissive would clip to white)
  else cmC += cmL2S(totalEmissiveRadiance) * uCmEmit;
  if (uCmDbg > 0.5) cmC = uCmDbg < 1.5 ? vec3(clamp(cmDl / 20.0, 0.0, 1.0)) : uCmDbg < 2.5 ? vec3(clamp(cmPlL / 4.0, 0.0, 1.0)) : uCmDbg < 3.5 ? cmB : uCmDbg < 4.5 ? cmLitC : cmShC;
  gl_FragColor = vec4(cmFinish(cmC), diffuseColor.a);
#ifdef CREW_VC
  float cmRg = vCrewRegion / 64.0;                 // crew skins: one ink id step per region (docs/32 section 5), so jacket, tee, jeans and fur get lines between them
#else
  float cmRg = 0.0;
#endif
  oNrm = vec4(normal.xy * 0.5 + 0.5, fract(uCmId + vCmInst + cmRg), uCmInk);
}`,
  points: /* glsl */ `
{
  // a flat hard-edged disc that writes the ink target like any surface (so the world's lines behind it are gone and a big one gets its own outline); a small one (sparks) has none
  gl_FragColor = vec4(cmFinish(cmL2S(outgoingLight)), 1.0);
  oNrm = vec4(0.5, 0.5, uCmId, cmPx > 24.0 ? 1.0 : 0.86);
}`,
  sprite: /* glsl */ `
{
  float cmA = diffuseColor.a;
  if (uCmPlate > 0.5) { // a name plate: opaque where it is drawn, and it hides the ink behind it (a surface with no ink of its own), so no line runs through a name
    if (cmA < 0.5) discard;
    gl_FragColor = vec4(cmFinish(cmL2S(outgoingLight)), 1.0);
    oNrm = vec4(0.5, 0.5, uCmId, 0.86);
  } else {
    if (uCmHard > 0.5) cmA = max(step(0.5, cmA) * 0.95, cmA * 0.32); // a glow: a hard-edged core with a faint halo (docs/30 §7)
    gl_FragColor = vec4(cmFinish(cmL2S(outgoingLight)), cmA);
    oNrm = vec4(0.5, 0.5, 0.0, 0.0);
  }
}`,
};

/** The backdrop is a full-screen quad, drawn first, with the ink target's "nothing" values: three.js clears the target with alpha 0 (black), and the MSAA resolve
 * would average that black into every silhouette pixel (a dark hairline round everything). */
export const BG_VS = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }
`;
export const BG_FS = /* glsl */ `
layout(location = 0) out highp vec4 oCol;
layout(location = 1) out highp vec4 oNrm;
uniform vec3 uColor;
void main() { oCol = vec4(uColor, 1.0); oNrm = vec4(0.5, 0.5, 0.0, 0.0); }
`;

/** Replaces <map_particle_fragment> for Points: a hard-edged disc at full colour (the court has none of its own; kept so every material type has a patch). */
export const POINTS_DISC = /* glsl */ `
float cmPx = 1.0 / max(abs(dFdx(gl_PointCoord.x)), 1e-4);
#ifdef USE_COLOR
  float cmMx = max(max(vColor.r, vColor.g), vColor.b);
#else
  float cmMx = 1.0;
#endif
if (length(gl_PointCoord - 0.5) > 0.30 * smoothstep(0.02, 0.30, cmMx)) discard;
diffuseColor.rgb = vec3(1.0 / max(cmMx, 0.04));
`;

/** Full-screen triangle. */
export const FS_VS = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** The ink and grade pass (one per frame): ink where the surface id or the depth changes, thinner creases from the normals; about 2 px near the camera tapering
 * to 1 px far away, scaled by the viewport's height; then the cream paper tint, the night lift (scaled by the scene's light level, so a blackout stays dark) and a static grain. */
export const INK_FS = /* glsl */ `
${COMMON}
layout(location = 0) out highp vec4 oCol;
uniform sampler2D tCol;
uniform sampler2D tNrm;
uniform sampler2D tDepth;
uniform vec2 uNF;
uniform float uPx;
uniform float uLift;
uniform float uLevel;
uniform vec2 uFog;
float linZ(float d) { float z = d * 2.0 - 1.0; return 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - z * (uNF.y - uNF.x)); }
vec3 nrmAt(vec4 s) { vec2 xy = s.xy * 2.0 - 1.0; return vec3(xy, sqrt(max(0.0, 1.0 - dot(xy, xy)))); }
void main() {
  ivec2 P = ivec2(gl_FragCoord.xy);
  ivec2 SZ = textureSize(tNrm, 0) - 1;
  float ps = float(SZ.y + 1) / 1080.0;
  vec4 c0 = texelFetch(tCol, P, 0);
  vec4 n0 = texelFetch(tNrm, P, 0);
  float z0 = linZ(texelFetch(tDepth, P, 0).r);
  float w0 = 1.0 / z0;
  bool isSky = n0.a < 0.7;
  bool noInk0 = n0.a > 0.8 && n0.a < 0.93;
  float want = uPx * ps * (isSky ? 1.0 : clamp(0.35 + 90.0 / max(z0, 1.0) * 0.65, 0.5, 1.0));
  float R = max(1.0, want);
  float thin = clamp(want / R, 0.4, 1.0);  // a line wanted thinner than a pixel is one pixel, lighter
  vec2 d8[8] = vec2[8](vec2(1.0, 0.0), vec2(0.7071, 0.7071), vec2(0.0, 1.0), vec2(-0.7071, 0.7071), vec2(-1.0, 0.0), vec2(-0.7071, -0.7071), vec2(0.0, -1.0), vec2(0.7071, -0.7071));
  float ids[8]; float ws[8]; float skip[8]; float sk[8]; float vis[8];
  for (int i = 0; i < 8; i++) {
    ivec2 Q = clamp(P + ivec2(floor(d8[i] * R + 0.5 * sign(d8[i]))), ivec2(0), SZ);
    vec4 t = texelFetch(tNrm, Q, 0);
    ids[i] = t.b;
    skip[i] = (t.a > 0.8 && t.a < 0.93) ? 1.0 : 0.0;
    sk[i] = t.a < 0.7 ? 1.0 : 0.0;
    float zi = linZ(texelFetch(tDepth, Q, 0).r);
    ws[i] = 1.0 / zi;
    vis[i] = (t.a > 0.3 && t.a < 0.7) ? 1.0 : 1.0 - cmFogStep(smoothstep(uFog.x, uFog.y, zi));
  }
  float cov = 0.0;
  for (int i = 0; i < 4; i++) {
    float anySky = max(max(sk[i], sk[i + 4]), isSky ? 1.0 : 0.0);
    float ok = 1.0 - max(max(skip[i], skip[i + 4]), noInk0 ? 1.0 : 0.0) * (1.0 - anySky);
    float idd = max(abs(ids[i] - n0.b), abs(ids[i + 4] - n0.b));
    float idE = step(1.2 / 255.0, idd);
    float lap = abs(ws[i] + ws[i + 4] - 2.0 * w0) / w0;
    float dE = smoothstep(0.045, 0.10, lap);
    cov += max(idE, dE) * 0.25 * ok;
  }
  float line = smoothstep(0.0, 0.5, cov);
  if (!isSky && !noInk0) { // thinner crease lines from the normals
    vec3 N0 = nrmAt(n0);
    float crease = 0.0;
    for (int i = 0; i < 4; i++) {
      vec4 a = texelFetch(tNrm, clamp(P + ivec2(floor(d8[i * 2] + 0.5 * sign(d8[i * 2]))), ivec2(0), SZ), 0);
      if (a.a < 0.7 || (a.a > 0.8 && a.a < 0.93)) continue;
      crease = max(crease, smoothstep(0.80, 0.55, dot(N0, nrmAt(a))));
    }
    line = max(line, crease * 0.9 * min(1.0, ps + 0.35));
  }
  // fog hides ink as it hides everything else; the sky card's features keep theirs
  float seen = (n0.a > 0.3 && n0.a < 0.7) ? 1.0 : 1.0 - cmFogStep(smoothstep(uFog.x, uFog.y, z0));
  for (int i = 0; i < 8; i++) seen = max(seen, vis[i]);
  line *= seen;
  vec3 col = c0.rgb;
  // cream paper grade: warm the whites, lift the blacks a touch and tint the darks violet (the night lift: ink must show), a little static grain.
  // Both lifts follow the scene's light level, so a blackout stays dark.
  vec3 paper = vec3(1.0, 0.955, 0.84);
  col = col * paper;
  col = mix(col, paper * 0.96, 0.05 * uLevel);
  col = mix(col, vec3(0.30, 0.22, 0.46) + col * 0.55, uLift * uLevel);
  float grain = cmHash21(floor(gl_FragCoord.xy * 0.5)) - 0.5;
  float fib = cmNoise(gl_FragCoord.xy * vec2(0.9, 0.12)) - 0.5;
  col *= 1.0 + grain * 0.045 + fib * 0.03;
  vec3 ink = vec3(0.0745, 0.0549, 0.1137); // #130E1D, never pure black
  col = mix(col, ink, line * thin);
  oCol = vec4(col, 1.0);
}
`;
