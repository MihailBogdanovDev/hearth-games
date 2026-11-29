// @ts-check
// GLSL for the Comic look (docs/30 §7, §8), as strings: comic.js patches three.js's own MeshBasic / MeshStandard / Points / Sprite shaders with
// these pieces (onBeforeCompile), draws the sky dome and runs the ink pass. Ported from the look lab's LOOK_A branches (hearth-art/spike-toon/lab/shaders.js),
// but nothing here replaces a material: lights, fog, instancing, skinning, vertex colours and lightmaps are still three.js's.
//
// Colour: the materials write DISPLAY-space (sRGB-encoded) colour into an 8-bit target, so the darks do not band; the post pass grades it and writes
// the canvas as is. The second target holds the ink mask: xy view-space normal, z surface id, w ink mask (1 surface, 0.86 surface without ink
// against other surfaces, 0 nothing: sky, transparent things, glow billboards).

/** Shared helpers, injected into every patched fragment shader and the sky / post shaders. */
export const COMMON = /* glsl */ `
float cmLuma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 cmSat(vec3 c, float s) { return mix(vec3(cmLuma(c)), c, s); }
float cmHash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float cmHash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float cmNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cmHash21(i), cmHash21(i + vec2(1.0, 0.0)), f.x), mix(cmHash21(i + vec2(0.0, 1.0)), cmHash21(i + vec2(1.0, 1.0)), f.x), f.y); }
vec3 cmL2S(vec3 c) { c = max(c, vec3(0.0)); return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, 12.92 * c, 1.0 - step(vec3(0.0031308), c)); }
vec3 cmS2L(vec3 c) { c = max(c, vec3(0.0)); return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, 1.0 - step(vec3(0.04045), c)); }
// posterise the BRIGHTNESS (finer in the darks) and keep the hue: per channel, smooth baked gradients (the night walls) fall into confetti patches of random hue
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
// the tone mappers three.js's plain game used (day: Neutral, night: ACES), without their exposure: a target skips tone mapping, and plain's dusk (exposure 0.22) lives in their toe
vec3 cmNeutral(vec3 color) {
  const float StartCompression = 0.8 - 0.04, Desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < StartCompression) return color;
  float d = 1.0 - StartCompression;
  float newPeak = 1.0 - d * d / (peak + d - StartCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (Desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}
vec3 cmRRT(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
vec3 cmACES(vec3 color) {
  const mat3 In = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 Out = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color *= 1.0 / 0.6;
  return clamp(Out * cmRRT(In * color), 0.0, 1.0);
}
// three hard fog steps, the last starting where docs/30's visibility is read (95 % fog): rally's dusk keeps its ~48 m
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
uniform float uCmPost;
uniform float uCmPanelH;
uniform float uCmExp;
uniform vec3 uCmGain;
uniform float uCmT;
uniform float uCmTone;
uniform float uCmNight;
uniform float uCmScreen;
layout(location = 1) out highp vec4 oNrm;
${mesh ? "flat varying float vCmInst;" : ""}
${kind === "basic" ? "varying vec3 vCmN;\nvarying vec3 vCmP;" : ""}
vec3 cmBase(vec3 c) {
#ifdef USE_MAP
  return cmSat(uCmPost > 0.5 ? cmPoster(c, mix(9.0, 40.0, uCmNight)) : c, 1.12) * uCmTint; // baked night textures: fine steps, or their lightmap gradients turn into hard blotches
#else
  return cmSat(uCmPost > 0.5 ? cmPoster(c, 7.0) : c, 1.38) * uCmTint;
#endif
}
vec3 cmFinish(vec3 c) {
  if (uCmGlow < 0.5 && uCmExp != 1.0) { vec3 l = cmS2L(c) * uCmExp; c = cmL2S(uCmTone > 1.5 ? cmACES(l) : cmNeutral(l)); } // rally's dusk: exposure, then the look's own tone mapper, so the darks fall as in plain
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float cmF = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  #else
    float cmF = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  c = mix(c, cmL2S(fogColor), cmFogStep(cmF));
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
  cmC = uCmGlow > 0.5 ? cmC : cmBase(cmC);
  gl_FragColor = vec4(cmFinish(cmC), diffuseColor.a);
  oNrm = vec4(cmNv.xy * 0.5 + 0.5, fract(uCmId + vCmInst), uCmInk);
  if (uCmScreen > 0.5) { gl_FragColor.rgb *= gl_FragColor.a; oNrm = vec4(0.0); } // glow: screen blend (ONE, ONE_MINUS_SRC_COLOR) keeps what it lights readable
}`,
  standard: /* glsl */ `
{
  // bands from three.js's own direct diffuse light (albedo-free: lights_physical_fragment sets the contribution to 1), so every real light keeps working
  float cmDl = cmLuma(reflectedLight.directDiffuse) * 3.14159265;
#ifdef WORLD_VC
  cmDl = cmLuma(wvDirect) * 3.14159265;            // the live band: from the light before the bake, not the already-shadowed one
#endif
  vec3 cmB = cmBase(cmL2S(diffuseColor.rgb));
  float cmE = fwidth(cmDl) * 0.8 + 0.004;
  float cmLit = smoothstep(uCmT - cmE, uCmT + cmE, cmDl);
#ifdef WORLD_VC
  float cmSe = fwidth(vWv.x) * 0.8 + 0.004;
  cmLit = min(cmLit, smoothstep(0.5 - cmSe, 0.5 + cmSe, vWv.x));   // band = min(live band, baked visibility)
#endif
  vec3 cmLitC = cmB * vec3(1.02, 0.99, 0.90);
  vec3 cmShC = cmB * vec3(0.60, 0.54, 0.86);
#ifdef WORLD_VC
  cmShC *= mix(0.75, 1.0, vWv.y);                  // AO deepens the shadow band only; the lit band stays one flat colour
#endif
  float cmCell = 7.0 * uCmPanelH / 1080.0;
  float cmCov = clamp(0.25 + (uCmT - cmDl) / uCmT * 0.30, 0.0, 1.0);
  float cmDots = cmHalftone(cmCov, cmCell, 0.7854) * uCmDots;
  cmShC = mix(cmShC, cmShC * vec3(0.46, 0.40, 0.70), cmDots);
  vec3 cmC = mix(cmShC, cmLitC, cmLit) * uCmGain;
  float cmEm = max(max(totalEmissiveRadiance.r, totalEmissiveRadiance.g), totalEmissiveRadiance.b);
  if (uCmGlow > 0.5 && cmEm > 0.0) cmC = cmL2S(totalEmissiveRadiance / cmEm * min(cmEm, 1.0)); // neon, windows, kart strips: the emissive hue at full strength (base + emissive would clip to white)
  else cmC += cmL2S(totalEmissiveRadiance);
  gl_FragColor = vec4(cmFinish(cmC), diffuseColor.a);
#ifdef CREW_VC
  float cmRg = vCrewRegion / 64.0;                 // crew skins: one ink id step per region (docs/32 §5), so jacket, tee, jeans and fur get lines between them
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
  gl_FragColor = vec4(cmFinish(cmL2S(outgoingLight)), diffuseColor.a);
  oNrm = vec4(0.5, 0.5, 0.0, 0.0);
}`,
};

/** Rally's dusk has no sky dome, its backdrop is scene.background. three.js clears with that colour times alpha 0 (black), and the MSAA resolve then averages black into every silhouette
 * pixel of the fogged world (a dark hairline round everything): so the backdrop is a full-screen quad, first, with the ink target's "nothing" values. */
export const BG_VS = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }
`;
export const BG_FS = /* glsl */ `
layout(location = 0) out highp vec4 oCol;
layout(location = 1) out highp vec4 oNrm;
uniform vec3 uColor;
void main() { oCol = vec4(uColor, 1.0); oNrm = vec4(0.5, 0.5, 0.0, 0.0); }
`;

/** Replaces <map_particle_fragment> for Points: a hard-edged disc that shrinks as the pool fades the colour toward black (instead of blending to nothing), at full colour. cmPx is the disc's size in pixels. */
export const POINTS_DISC = /* glsl */ `
float cmPx = 1.0 / max(abs(dFdx(gl_PointCoord.x)), 1e-4);
#ifdef USE_COLOR
  float cmMx = max(max(vColor.r, vColor.g), vColor.b);
#else
  float cmMx = 1.0;
#endif
if (length(gl_PointCoord - 0.5) > 0.30 * smoothstep(0.02, 0.30, cmMx)) discard; // the disc is 60 % of the point's quad: the soft sprite's visible core
diffuseColor.rgb = vec3(1.0 / max(cmMx, 0.04));
`;

/** Full-screen triangle. */
export const FS_VS = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** The ink and grade pass (one per frame, every viewport at once). Ink where the surface id or the depth changes, thinner creases from the normals;
 * about 2 px near the camera tapering to 1 px far, scaled by the height of the viewport the pixel is in; then the cream paper tint and a static grain. */
export const INK_FS = /* glsl */ `
${COMMON}
layout(location = 0) out highp vec4 oCol;
uniform sampler2D tCol;
uniform sampler2D tNrm;
uniform sampler2D tDepth;
uniform vec2 uNF;
uniform float uPx;
uniform float uLift;
uniform vec3 uGap;
uniform float uBgOn;
uniform vec2 uFog;
uniform vec4 uRects[4];
uniform float uRectN;
float linZ(float d) { float z = d * 2.0 - 1.0; return 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - z * (uNF.y - uNF.x)); }
vec3 nrmAt(vec4 s) { vec2 xy = s.xy * 2.0 - 1.0; return vec3(xy, sqrt(max(0.0, 1.0 - dot(xy, xy)))); }
void main() {
  ivec2 P = ivec2(gl_FragCoord.xy);
  ivec2 SZ = textureSize(tNrm, 0) - 1;
  vec4 panel = vec4(0.0);
  bool inPanel = false;
  for (int i = 0; i < 4; i++) {
    if (float(i) < uRectN) {
      vec4 r = uRects[i];
      if (gl_FragCoord.x >= r.x && gl_FragCoord.x < r.x + r.z && gl_FragCoord.y >= r.y && gl_FragCoord.y < r.y + r.w) { panel = r; inPanel = true; }
    }
  }
  if (!inPanel) { oCol = vec4(uGap, 1.0); return; }
  float ps = panel.w / 1080.0;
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
    vis[i] = (uBgOn < 0.5 && t.a > 0.3 && t.a < 0.7) ? 1.0 : 1.0 - cmFogStep(smoothstep(uFog.x, uFog.y, zi));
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
  // fog hides ink as it hides everything else: a line whose pixels are all in the last fog step is gone (rally's dusk sees ~48 m; ink would show the city beyond it). The sky dome's features keep theirs.
  bool skyEx = uBgOn < 0.5; // the sky dome's features are exempt from fog; with no dome (rally's dusk) nothing is: the MSAA resolve averages ink alpha at an edge into the sky band, and a far edge would keep its line
  float seen = (skyEx && n0.a > 0.3 && n0.a < 0.7) ? 1.0 : 1.0 - cmFogStep(smoothstep(uFog.x, uFog.y, z0)); // the most visible pixel of the line decides: a near silhouette keeps its ink, even where the other side is fogged away
  for (int i = 0; i < 8; i++) seen = max(seen, vis[i]);
  line *= seen;
  vec3 col = c0.rgb;
  // cream paper grade: warm the whites, lift the blacks a touch (more at night, so the ink still shows), a little static grain
  vec3 paper = vec3(1.0, 0.955, 0.84);
  col = col * paper;
  col = mix(col, paper * 0.96, 0.05 * (1.0 - uBgOn)); // (no black lift in rally's dusk: how dark it is, is a gameplay rule)
  col = mix(col, vec3(0.30, 0.22, 0.46) + col * 0.55, uLift);
  float grain = cmHash21(floor(gl_FragCoord.xy * 0.5)) - 0.5;
  float fib = cmNoise(gl_FragCoord.xy * vec2(0.9, 0.12)) - 0.5;
  col *= 1.0 + grain * 0.045 + fib * 0.03;
  vec3 ink = vec3(0.0745, 0.0549, 0.1137); // #130E1D, never pure black
  col = mix(col, ink, line * thin);
  oCol = vec4(col, 1.0);
}
`;

export const SKY_VS = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** The sky dome: flat colour bands with a halftone gradient, an inked sun, two inked far hill ridges, big inked clouds. Writes the ink target too
 * (ids only, alpha 0.5 = "sky"), so the hills, clouds and sun get their lines from the same pass as everything else. */
export const SKY_FS = /* glsl */ `
${COMMON}
layout(location = 0) out highp vec4 oCol;
layout(location = 1) out highp vec4 oNrm;
uniform vec3 uZen;
uniform vec3 uMid;
uniform vec3 uHor;
uniform vec3 uLdir0;
uniform float uClouds;
uniform float uHills;
uniform float uSun;
uniform float uCmPanelH;
varying vec3 vDir;
const float PI = 3.14159265;
const float NC = 10.0;
float circ(vec2 p, vec2 c, float r) { return length(p - c) - r; }
float cloudD(vec2 p, out vec3 cc, out float cid) {
  float d = 1e3; cc = vec3(0.0); cid = 0.0;
  float cw = 2.0 * PI / NC;
  float ix = floor(p.x / cw);
  for (int k = -1; k <= 1; k++) {
    float cell = ix + float(k);
    float cw_ = mod(cell + NC * 4.0, NC);
    float h1 = cmHash11(cw_ * 7.13 + 1.7), h2 = cmHash11(cw_ * 3.71 + 9.1), h3 = cmHash11(cw_ * 5.37 + 4.4), h4 = cmHash11(cw_ * 2.19 + 3.3);
    if (h1 < 0.12) continue;
    float s = 0.075 + 0.050 * h4;
    vec2 c = vec2((cell + 0.15 + 0.7 * h2) * cw, 0.10 + 0.15 * h3);
    float dc = circ(p, c + vec2(-1.15, 0.0) * s, 0.58 * s);
    dc = min(dc, circ(p, c + vec2(-0.50, 0.30) * s, 0.80 * s));
    dc = min(dc, circ(p, c + vec2(0.28, 0.40) * s, 0.90 * s));
    dc = min(dc, circ(p, c + vec2(1.00, 0.12) * s, 0.66 * s));
    dc = min(dc, circ(p, c + vec2(1.55, -0.02) * s, 0.42 * s));
    dc = max(dc, (c.y - 0.20 * s) - p.y);
    if (dc < d) { d = dc; cc = vec3(c, s); cid = cw_; }
  }
  return d;
}
float ridgeH(float az, float seed, float amp) {
  return amp * (0.5 + 0.30 * sin(az * 2.0 + seed) + 0.18 * sin(az * 5.0 + seed * 2.3) + 0.10 * sin(az * 9.0 + seed * 1.7));
}
void main() {
  vec3 dir = normalize(vDir);
  float el = asin(clamp(dir.y, -1.0, 1.0));
  float az = atan(dir.x, dir.z);
  vec2 p = vec2(az, el);
  float t = clamp(el / 1.25, 0.0, 1.0);
  float id = 0.10;
  float aa = max(fwidth(el) * 1.2, 1e-4);
  float cell = 8.0 * uCmPanelH / 1080.0;
  // flat bands with a halftone gradient between them
  vec3 baseA = mix(uHor, uMid, step(0.16, t));
  float dA = cmHalftone(smoothstep(0.16, 0.95, t), cell, 0.5236);
  vec3 col = mix(baseA, uZen, dA * step(0.16, t));
  // sun
  float sd = dot(dir, normalize(uLdir0));
  float disc = smoothstep(0.9930, 0.9934, sd) * uSun;
  col = mix(col, vec3(1.0, 0.93, 0.45), disc);
  if (disc > 0.5) id = 0.20;
  // far hills (two ridges)
  float h2 = ridgeH(az, 1.3, 0.10) - 0.012;
  float h1 = ridgeH(az, 4.1, 0.065) - 0.018;
  vec3 rc2 = vec3(0.45, 0.52, 0.86), rc1 = vec3(0.30, 0.62, 0.64);
  float m2 = 1.0 - smoothstep(-aa, aa, el - h2);
  float m1 = 1.0 - smoothstep(-aa, aa, el - h1);
  col = mix(col, rc2, m2 * uHills);
  col = mix(col, rc1, m1 * uHills);
  if (m2 * uHills > 0.5) id = 0.30;
  if (m1 * uHills > 0.5) id = 0.40;
  // clouds: cream tops, halftone-dotted violet undersides
  if (uClouds > 0.5 && el > -0.02) {
    vec3 cc; float cid;
    float d = cloudD(p, cc, cid);
    float inside = 1.0 - smoothstep(-aa * 1.3, aa * 1.3, d);
    if (inside > 0.001) {
      float ys = (p.y - cc.y) / cc.z;
      vec3 topC = vec3(1.0, 0.99, 0.95), botC = vec3(0.70, 0.76, 1.0);
      float dots = cmHalftone(smoothstep(0.35, -0.2, ys) * 0.85, cell * 0.9, 0.5236);
      vec3 cl = mix(botC, topC, 1.0 - dots * step(ys, 0.40));
      cl = mix(cl, topC, step(0.40, ys));
      col = mix(col, cl, inside);
      if (inside > 0.5) id = 0.5 + 0.04 * cid;
    }
  }
  oCol = vec4(clamp(col, 0.0, 1.0), 1.0);
  oNrm = vec4(0.5, 0.5, id, 0.5);
}
`;
