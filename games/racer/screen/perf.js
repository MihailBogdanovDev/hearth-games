// @ts-check
// Performance overlay (docs/30 §3, §5 Phase 0). Active only with `?perf=1`: screen/index.js imports this file lazily, so without the
// flag nothing loads, nothing is measured and nothing changes. `?fpscap=N` is a separate opt-in (a rAF limiter, for testing whether a 60 fps
// cap helps when two games share the GPU). Both games carry their own copy of this file (games never import each other); the racer's has one more hook, `extra`, for what a look's render target costs (Comic), which Couch Cup's gets with its own Comic PR.
// Pure logic (series, percentiles, cap, scene walk, memory estimate, GPU query queue, text) is separate from the DOM bits at the end.
//
// Hooks (screen/index.js, only when `perf` is non-null): gate(now) before the frame, frameStart(now), renderBegin()/renderEnd() around the
// renderer's frame(), frameEnd(); use(r3.perf) hands over the renderer (see createPerf's attach for the shape).

const NS_TO_MS = 1e-6;
/** The one thing every number below is NOT: a measurement of the GPU's share on a machine with other programs. Label for the overlay. */
const EST = "est";

// ---------- pure: numbers ----------

/** @param {number[]} sorted ascending @param {number} p 0..100 nearest-rank */
export function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

/** @param {number[]} values any order @returns {{ n: number, sum: number, mean: number, median: number, p95: number, p99: number, min: number, max: number }} */
export function describe(values) {
  const n = values.length;
  if (!n) return { n: 0, sum: 0, mean: 0, median: 0, p95: 0, p99: 0, min: 0, max: 0 };
  const s = values.slice().sort((a, b) => a - b);
  let sum = 0;
  for (const v of s) sum += v;
  const mid = n >> 1;
  return { n, sum, mean: sum / n, median: n % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2, p95: percentile(s, 95), p99: percentile(s, 99), min: s[0], max: s[n - 1] };
}

/** Timestamped samples kept for `windowMs` (Infinity = all, for a recording).
 * @param {number} [windowMs] */
export function createSeries(windowMs = Infinity) {
  /** @type {number[]} */ const ts = [];
  /** @type {number[]} */ const vs = [];
  let head = 0;
  return {
    /** @param {number} v @param {number} t ms */
    push(v, t) {
      ts.push(t); vs.push(v);
      if (windowMs === Infinity) return;
      while (head < ts.length && t - ts[head] > windowMs) head++;
      if (head > 512 && head * 2 > ts.length) { ts.splice(0, head); vs.splice(0, head); head = 0; }
    },
    get size() { return ts.length - head; },
    /** Samples with time >= `since` (default: the whole window). @param {number} [since] */
    values(since = -Infinity) {
      if (since === -Infinity) return vs.slice(head);
      const out = [];
      for (let i = head; i < ts.length; i++) if (ts[i] >= since) out.push(vs[i]);
      return out;
    },
  };
}

/** Rolling frame stats over frame times in ms: fps, median, 95th, 99th, worst in the last `worstMs`, frames over 25 / 50 ms (in the window and since the start).
 * @param {number} [windowMs] @param {number} [worstMs] */
export function createFrameStats(windowMs = 10000, worstMs = 5000) {
  const s = createSeries(windowMs);
  let total = 0, total25 = 0, total50 = 0;
  return {
    /** @param {number} dt frame time in ms @param {number} now ms */
    push(dt, now) { s.push(dt, now); total++; if (dt > 25) total25++; if (dt > 50) total50++; },
    /** @param {number} now ms */
    summary(now) {
      const all = s.values(), d = describe(all), recent = windowMs === Infinity ? all : s.values(now - worstMs);
      let over25 = 0, over50 = 0;
      for (const v of all) { if (v > 25) over25++; if (v > 50) over50++; }
      return {
        n: d.n, fps: d.sum > 0 ? (1000 * d.n) / d.sum : 0, medianMs: d.median, p95Ms: d.p95, p99Ms: d.p99,
        worstMs: recent.length ? Math.max(...recent) : 0, over25, over50, total, totalOver25: total25, totalOver50: total50,
      };
    },
  };
}

// ---------- pure: params and the fps cap ----------

/** `?perf=1` turns the overlay on; `?fpscap=N` (5..1000) caps the render loop. @param {string} search @returns {{ perf: boolean, fpscap: number }} */
export function parseParams(search) {
  const q = new URLSearchParams(search || "");
  const cap = Number.parseInt(q.get("fpscap") || "", 10);
  return { perf: q.get("perf") === "1", fpscap: Number.isFinite(cap) && cap >= 5 && cap <= 1000 ? cap : 0 };
}

/** A rAF limiter: pass(now) says whether this animation frame may draw. Drift-free (the next slot advances by one interval, so 60 on a
 * 144 Hz screen averages 60: frames alternate 3 and 2 refreshes); a long stall resets the schedule instead of bursting. @param {number} hz 0 = no cap */
export function createCap(hz) {
  const iv = hz > 0 ? 1000 / hz : 0;
  let next = -Infinity;
  return {
    /** @param {number} now ms */
    pass(now) {
      if (!iv) return true;
      if (now + 0.5 < next) return false; // half a millisecond of slack: a refresh that lands just early still counts
      next = next === -Infinity || now - next > iv ? now + iv : next + iv;
      return true;
    },
  };
}

// ---------- pure: GPU timer queries ----------

/** Non-blocking EXT_disjoint_timer_query_webgl2 queue: begin()/end() bracket the GPU work, poll() collects results that are ready (never waits).
 * A disjoint event (clock jumped) throws that sample away. `gl`/`ext` are injected, so a fake drives the tests.
 * @param {any} gl @param {any} ext @param {(ms: number) => void} onSample @param {number} [maxPending] */
export function createGpuTimer(gl, ext, onSample, maxPending = 6) {
  /** @type {any[]} */ const pending = [];
  /** @type {any} */ let active = null;
  const t = {
    failed: /** @type {string} */ (""), samples: 0, dropped: 0,
    begin() {
      if (t.failed || active || pending.length >= maxPending) return;
      try { active = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, active); } catch (e) { t.failed = String(e); active = null; }
    },
    end() {
      if (!active) return;
      try { gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push(active); } catch (e) { t.failed = String(e); }
      active = null;
    },
    poll() {
      if (t.failed) return;
      try {
        let disjoint = false;
        if (pending.length) disjoint = !!gl.getParameter(ext.GPU_DISJOINT_EXT);
        while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
          const q = pending.shift();
          if (disjoint) t.dropped++; else { t.samples++; onSample(Number(gl.getQueryParameter(q, gl.QUERY_RESULT)) * NS_TO_MS); }
          gl.deleteQuery(q);
        }
      } catch (e) { t.failed = String(e); }
    },
    get pending() { return pending.length; },
  };
  return t;
}

// ---------- pure: the scene walk ----------

/** Draw calls and triangles one drawable costs: one per material group (an array material draws only its geometry groups), an instanced mesh is one call.
 * @param {any} o @returns {{ draws: number, tris: number }} */
export function drawsOf(o) {
  const g = o.geometry, m = o.material;
  if (!g || !m) return { draws: 0, tris: 0 };
  const pos = g.attributes?.position, total = g.index ? g.index.count : pos ? pos.count : 0;
  const dr = g.drawRange || { start: 0, count: Infinity };
  const span = (/** @type {number} */ start, /** @type {number} */ count) => Math.max(0, Math.min(start + count, dr.start + dr.count, total) - Math.max(start, dr.start));
  const inst = o.isInstancedMesh ? Math.max(0, o.count | 0) : 1, tri = o.isMesh || o.isSprite ? 3 : 0;
  if (Array.isArray(m)) {
    let draws = 0, tris = 0;
    for (const grp of g.groups || []) {
      const mat = m[grp.materialIndex];
      if (!mat || mat.visible === false) continue;
      draws++; tris += tri ? (span(grp.start, grp.count) / tri) * inst : 0;
    }
    return { draws, tris };
  }
  if (m.visible === false) return { draws: 0, tris: 0 };
  return { draws: 1, tris: tri ? (span(0, total) / tri) * inst : 0 };
}

/** @typedef {{ meshes: number, draws: number, tris: number }} GroupCount */
/** @typedef {{ names: string[], fallback: string, roots: () => Map<any, string>, classify?: (mesh: any, group: string) => string | null | undefined }} GroupSpec */

/** Walk what the renderer would draw (visible chain, main camera layer 0) and count drawables by group. A subtree root listed in `spec.roots()` switches
 * the group for everything under it; `spec.classify(mesh, group)` can override per mesh. An estimate: no frustum culling, no sort, no shadows.
 * @param {any} scene @param {GroupSpec} spec */
export function breakdown(scene, spec) {
  /** @type {Record<string, GroupCount>} */ const groups = {};
  for (const n of spec.names) groups[n] = { meshes: 0, draws: 0, tris: 0 };
  const total = { meshes: 0, draws: 0, tris: 0 }, roots = spec.roots();
  /** @param {any} o @param {string} group */
  const walk = (o, group) => {
    if (o.visible === false) return;
    group = roots.get(o) ?? group;
    if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && (!o.layers || (o.layers.mask & 1))) {
      const c = drawsOf(o);
      if (c.draws) {
        const name = spec.classify?.(o, group) || group, gc = (groups[name] ??= { meshes: 0, draws: 0, tris: 0 });
        gc.meshes++; gc.draws += c.draws; gc.tris += c.tris;
        total.meshes++; total.draws += c.draws; total.tris += c.tris;
      }
    }
    for (const ch of o.children || []) walk(ch, group);
  };
  walk(scene, spec.fallback);
  return { groups, total };
}

// ---------- pure: video memory estimate ----------

const MIPMAP_FILTERS = [1004, 1005, 1007, 1008];
/** Bytes one texture occupies on the GPU, roughly: width x height x channels x type size, 4/3 with mipmaps, six faces for a cube, summed mip data for a compressed texture.
 * Render-target and PMREM textures count by their image size. @param {any} t */
export function textureBytes(t) {
  if (!t) return 0;
  const img = t.image;
  if (t.isCompressedTexture) { let b = 0; for (const mip of t.mipmaps || []) b += mip.data?.byteLength || 0; return b; }
  const px = (/** @type {any} */ i) => {
    if (!i) return 0;
    if (i.data?.byteLength) return i.data.byteLength; // DataTexture: the real buffer
    const w = i.width || i.naturalWidth || i.videoWidth || 0, h = i.height || i.naturalHeight || i.videoHeight || 0, d = i.depth || 1;
    const ch = t.format === 1028 ? 1 : t.format === 1030 ? 2 : 4, by = t.type === 1015 ? 4 : t.type === 1016 ? 2 : 1;
    return w * h * d * ch * by;
  };
  let b = Array.isArray(img) ? img.reduce((s, i) => s + px(i), 0) : px(img);
  if (t.generateMipmaps !== false && MIPMAP_FILTERS.includes(t.minFilter)) b *= 4 / 3;
  return Math.round(b);
}

/** Bytes of a geometry's vertex attributes, index and morph targets; a shared buffer counts once (via `seen`). @param {any} g @param {Set<any>} seen */
export function geometryBytes(g, seen) {
  let b = 0;
  /** @param {any} a */
  const add = (a) => {
    const arr = a?.isInterleavedBufferAttribute ? a.data?.array : a?.array;
    if (arr && !seen.has(arr)) { seen.add(arr); b += arr.byteLength || 0; }
  };
  for (const k of Object.keys(g.attributes || {})) add(g.attributes[k]);
  for (const k of Object.keys(g.morphAttributes || {})) for (const a of g.morphAttributes[k]) add(a);
  add(g.index);
  return b;
}

/** Everything reachable from `roots` (visible or not: hidden things still sit in video memory): unique geometries and textures with their byte sizes.
 * An estimate: no framebuffers, no driver padding, no compression the GPU may apply. @param {any[]} roots @param {any[]} [extraTextures] */
export function memoryEstimate(roots, extraTextures = []) {
  const geos = new Set(), texs = new Set(), bufs = new Set();
  let geoB = 0, texB = 0;
  /** @param {any} t */
  const tex = (t) => { if (t && t.isTexture && !texs.has(t)) { texs.add(t); texB += textureBytes(t); } };
  /** @param {any} m */
  const mat = (m) => {
    if (!m) return;
    for (const v of Object.values(m)) if (v && /** @type {any} */ (v).isTexture) tex(v);
    if (m.uniforms) for (const u of Object.values(m.uniforms)) tex(/** @type {any} */ (u)?.value);
  };
  /** @param {any} o */
  const walk = (o) => {
    if (!o) return;
    if (o.geometry && !geos.has(o.geometry)) { geos.add(o.geometry); geoB += geometryBytes(o.geometry, bufs); }
    if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) mat(m);
    if (o.isInstancedMesh) { for (const a of [o.instanceMatrix, o.instanceColor]) if (a?.array && !bufs.has(a.array)) { bufs.add(a.array); geoB += a.array.byteLength; } }
    if (o.skeleton?.boneTexture) tex(o.skeleton.boneTexture);
    tex(o.background); tex(o.environment); // a scene's
    for (const c of o.children || []) walk(c);
  };
  for (const r of roots) walk(r);
  for (const t of extraTextures) tex(t);
  return { geometries: geos.size, textures: texs.size, geometryBytes: geoB, textureBytes: texB, bytes: geoB + texB };
}

// ---------- pure: text ----------

/** @param {number} b */
export function mb(b) { return `${(b / 1048576).toFixed(b >= 1.05e8 ? 0 : 1)}`; }
/** @param {number} n */
function k(n) { return n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(0)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n)); }
/** @param {number} v @param {number} [d] */
function f(v, d = 1) { return Number.isFinite(v) ? v.toFixed(d) : "-"; }

/** The overlay text for one snapshot (see createPerf().snapshot()). @param {any} s @returns {string[]} */
export function formatLines(s) {
  const fr = s.frame, g = s.gpu, i = s.info, v = s.vram;
  const out = [
    `PERF ${s.game}  ${s.canvas.w}x${s.canvas.h} @${f(s.ratio, 2)}${s.cap ? `  cap ${s.cap}` : ""}`,
    `fps ${f(fr.fps)}  med ${f(fr.medianMs)}  p95 ${f(fr.p95Ms)}  p99 ${f(fr.p99Ms)}  worst5s ${f(fr.worstMs)} ms`,
    `>25ms ${fr.over25}  >50ms ${fr.over50}   (total ${fr.totalOver25} / ${fr.totalOver50} of ${fr.total})`,
    `cpu render ${f(s.cpu.renderMs)}  js ${f(s.cpu.jsMs)}  frame ${f(s.cpu.frameMs)} ms`,
    g.ms === null ? `gpu n/a${g.reason ? ` (${g.reason})` : ""}` : `gpu ${f(g.ms)} ms  (${g.samples} samples)`,
    `calls ${i.calls}  tris ${k(i.triangles)}  geo ${i.geometries}  tex ${i.textures}  prog ${i.programs}`,
  ];
  const names = Object.keys(s.groups);
  if (names.length) out.push(`${EST} draws ${names.map((n) => `${n} ${s.groups[n].draws}`).join("  ")}  = ${s.groupsTotal.draws}`);
  out.push(`vram ~${mb(v.bytes)} MB (${EST}: geo ${mb(v.geometryBytes)} + tex ${mb(v.textureBytes)}${v.targetBytes ? ` + look target ${mb(v.targetBytes)}` : ""})  walk ${f(s.walkMs)} ms`);
  out.push(`${s.gl.renderer || "gpu string n/a"}  [P = summary]`);
  return out;
}

// ---------- the monitor ----------

/**
 * @typedef {{ bytes: number, note?: string, groups?: Record<string, GroupCount> }} Extra what a look adds that renderer.info and the scene walk cannot see (the Comic target's memory, its post draw)
 * @typedef {{ renderer: any, scene: any, spec: GroupSpec, extraRoots?: () => any[], extra?: () => Extra | null }} Target what the game's renderer module hands over (r3.perf):
 *   the WebGLRenderer, its scene, how to group drawables, scene roots that are kept in memory but not in the scene (tracks left behind), and optionally `extra`.
 */

/**
 * @param {{ game: string, params?: { perf: boolean, fpscap: number }, now?: () => number, win?: any, doc?: any, global?: any, top?: string, interval?: number, breakEvery?: number }} o
 * `now`/`win`/`doc`/`global` are injectable for tests; `top` is the overlay's CSS top (below the game's HUD).
 */
export function createPerf(o) {
  const now = o.now || (() => performance.now());
  const win = o.win === undefined ? globalThis.window : o.win;
  const doc = o.doc === undefined ? globalThis.document : o.doc;
  const params = o.params || { perf: true, fpscap: 0 };
  const on = params.perf; // false = ?fpscap alone: just the limiter, no measuring, no overlay, no change to the renderer
  const showEvery = o.interval ?? 250, breakEvery = o.breakEvery ?? 1000;
  const cap = createCap(params.fpscap);
  const stats = createFrameStats(), cpuRender = createSeries(5000), cpuJs = createSeries(5000), gpuSeries = createSeries(5000);
  /** @type {Target | null} */ let target = null;
  /** @type {ReturnType<typeof createGpuTimer> | null} */ let gpu = null;
  let gpuReason = "needs a target", lastStart = 0, jsStart = 0, renderStart = 0, lastRender = 0, lastBreak = -Infinity, lastShow = -Infinity, walkMs = 0;
  /** @type {number | null} */ let lastGpu = null;
  let infoNow = { calls: 0, triangles: 0, points: 0, lines: 0, geometries: 0, textures: 0, programs: 0 };
  /** @type {ReturnType<typeof breakdown>} */ let groups = { groups: {}, total: { meshes: 0, draws: 0, tris: 0 } };
  /** @type {{ geometries: number, textures: number, geometryBytes: number, textureBytes: number, bytes: number, targetBytes?: number, targetNote?: string }} */
  let vram = { geometries: 0, textures: 0, geometryBytes: 0, textureBytes: 0, bytes: 0 };
  let glInfo = { renderer: "", vendor: "" }, savedAuto = true;
  /** @type {{ secs: number, t0: number, frames: ReturnType<typeof createFrameStats>, render: ReturnType<typeof createSeries>, js: ReturnType<typeof createSeries>, gpu: ReturnType<typeof createSeries>, calls: ReturnType<typeof createSeries>, tris: ReturnType<typeof createSeries>, brk: ReturnType<typeof breakdown>[], mem0: { geometries: number, textures: number, programs: number }, done: (s: any) => void } | null} */ let rec = null;
  /** @type {any} */ let overlay = null;

  /** Adopt a game's renderer (idempotent; a new target replaces the old). @param {Target | null | undefined} t */
  function use(t) {
    if (!on || !t || t === target) return;
    detach();
    target = t;
    const r = t.renderer;
    savedAuto = r.info.autoReset;
    r.info.autoReset = false; // renderer.render() resets the counters on every call: with split-screen the last viewport alone would show. We reset once per frame instead and sum.
    try {
      const gl = r.getContext(), dbg = gl.getExtension("WEBGL_debug_renderer_info");
      glInfo = dbg ? { renderer: String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)), vendor: String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) } : { renderer: String(gl.getParameter(gl.RENDERER)), vendor: String(gl.getParameter(gl.VENDOR)) };
      const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
      if (ext) { gpu = createGpuTimer(gl, ext, (ms) => { lastGpu = ms; const t0 = now(); gpuSeries.push(ms, t0); rec?.gpu.push(ms, t0); }); gpuReason = ""; }
      else gpuReason = "no EXT_disjoint_timer_query_webgl2";
    } catch (e) { gpuReason = `gl: ${e}`; }
  }
  function detach() {
    if (target) { try { target.renderer.info.autoReset = savedAuto; } catch { /* renderer gone */ } }
    target = null; gpu = null;
  }

  /** @param {number} t */
  function walk(t) {
    lastBreak = t;
    if (!target) return;
    const t0 = now();
    groups = breakdown(target.scene, target.spec);
    vram = memoryEstimate([target.scene, ...(target.extraRoots?.() || [])]);
    const ex = target.extra?.();
    if (ex) { // the render target and post pass of a look (Comic): counted here, so the overlay does not under-report what a look costs
      vram = { ...vram, bytes: vram.bytes + ex.bytes, targetBytes: ex.bytes, targetNote: ex.note || "" };
      for (const [n, c] of Object.entries(ex.groups || {})) { groups.groups[n] = c; groups.total.meshes += c.meshes; groups.total.draws += c.draws; groups.total.tris += c.tris; }
    }
    walkMs = now() - t0;
    rec?.brk.push(groups);
  }

  /** The current numbers, all of them (this is what `__perf` mirrors and the overlay prints). */
  function snapshot() {
    const t = now(), r = target?.renderer, c = r?.domElement;
    const g = gpuSeries.values(), gd = describe(g);
    return {
      game: o.game, t,
      frame: stats.summary(t),
      cpu: { renderMs: describe(cpuRender.values()).median, jsMs: describe(cpuJs.values()).median, frameMs: stats.summary(t).medianMs },
      gpu: { supported: !!gpu && !gpu.failed, ms: g.length ? gd.median : null, lastMs: lastGpu, samples: gpu?.samples ?? 0, dropped: gpu?.dropped ?? 0, reason: gpu?.failed || gpuReason },
      info: { ...infoNow },
      groups: groups.groups, groupsTotal: groups.total, groupsNote: "estimate: visible meshes x material groups, no frustum culling",
      vram: { ...vram, note: "estimate: geometry buffers + texture pixels (mipmaps counted), no framebuffers or driver overhead; includes scenes kept but not shown" },
      gl: { ...glInfo }, canvas: { w: c?.width || 0, h: c?.height || 0 }, ratio: r?.getPixelRatio?.() ?? 1, cap: params.fpscap, walkMs,
    };
  }

  /** The one-line JSON summary of the last ~10 s (what P prints). */
  function summary() {
    const s = snapshot();
    return { game: s.game, url: String(win?.location?.href || ""), when: new Date().toISOString(), gl: s.gl, canvas: s.canvas, ratio: s.ratio, cap: s.cap, ...s.frame, cpuRenderMs: s.cpu.renderMs, cpuJsMs: s.cpu.jsMs, gpuMs: s.gpu.ms, gpuNote: s.gpu.ms === null ? s.gpu.reason : undefined, ...s.info, estDraws: Object.fromEntries(Object.entries(s.groups).map(([n, c]) => [n, c.draws])), estTris: Object.fromEntries(Object.entries(s.groups).map(([n, c]) => [n, Math.round(c.tris)])), vramMB: +mb(s.vram.bytes), vramNote: "estimate" };
  }

  /** Mean of each group over the breakdowns taken during a recording. @param {ReturnType<typeof breakdown>[]} list */
  function meanGroups(list) {
    /** @type {Record<string, { meshes: number, draws: number, tris: number }>} */ const out = {};
    for (const b of list) for (const [n, c] of Object.entries(b.groups)) { const a = (out[n] ??= { meshes: 0, draws: 0, tris: 0 }); a.meshes += c.meshes; a.draws += c.draws; a.tris += c.tris; }
    for (const a of Object.values(out)) { a.meshes = Math.round(a.meshes / list.length); a.draws = Math.round(a.draws / list.length); a.tris = Math.round(a.tris / list.length); }
    return out;
  }

  /** @param {number} t */
  function finishRecording(t) {
    if (!rec) return;
    const r = rec; rec = null;
    const d = (/** @type {ReturnType<typeof createSeries>} */ s) => { const x = describe(s.values()); return { mean: +x.mean.toFixed(3), median: +x.median.toFixed(3), p95: +x.p95.toFixed(3), max: +x.max.toFixed(3) }; };
    const s = snapshot(), fr = r.frames.summary(t), gd = r.gpu.size ? d(r.gpu) : null, brk = r.brk.length ? meanGroups(r.brk) : s.groups;
    const calls = describe(r.calls.values()), tris = describe(r.tris.values());
    r.done({
      game: o.game, url: String(win?.location?.href || ""), when: new Date().toISOString(), seconds: +((t - r.t0) / 1000).toFixed(2),
      gl: s.gl, canvas: s.canvas, ratio: s.ratio, cap: s.cap,
      frames: fr.n, fps: +fr.fps.toFixed(2), frameMs: { median: +fr.medianMs.toFixed(3), p95: +fr.p95Ms.toFixed(3), p99: +fr.p99Ms.toFixed(3), worst: +fr.worstMs.toFixed(3) },
      over25: fr.over25, over50: fr.over50,
      cpuRenderMs: d(r.render), cpuJsMs: d(r.js), gpuMs: gd, gpuNote: gd ? undefined : s.gpu.reason,
      calls: { mean: Math.round(calls.mean), max: calls.max }, triangles: { mean: Math.round(tris.mean), max: tris.max },
      geometries: { start: r.mem0.geometries, end: s.info.geometries }, textures: { start: r.mem0.textures, end: s.info.textures }, programs: { start: r.mem0.programs, end: s.info.programs },
      estDraws: Object.fromEntries(Object.entries(brk).map(([n, c]) => [n, c.draws])), estTris: Object.fromEntries(Object.entries(brk).map(([n, c]) => [n, c.tris])), estMeshes: Object.fromEntries(Object.entries(brk).map(([n, c]) => [n, c.meshes])),
      vramMB: +mb(s.vram.bytes), vramGeometryMB: +mb(s.vram.geometryBytes), vramTextureMB: +mb(s.vram.textureBytes), vramNote: "estimate",
    });
  }

  const api = {
    enabled: true, params,
    get target() { return target; },
    use, snapshot, summary,
    /** May this animation frame draw? (`?fpscap=N`; always true without it.) @param {number} t ms */
    gate(t) { return cap.pass(t); },
    /** First thing in a drawn frame. @param {number} t ms (performance.now()) */
    frameStart(t) {
      if (!on) return;
      if (lastStart) { const dt = t - lastStart; stats.push(dt, t); rec?.frames.push(dt, t); }
      lastStart = t; jsStart = now(); lastRender = 0;
      gpu?.poll();
      target?.renderer.info.reset();
    },
    /** Around the renderer's frame() (all render calls of the frame sit between these). */
    renderBegin() { if (!on) return; renderStart = now(); gpu?.begin(); },
    renderEnd() {
      if (!on) return;
      const t = now();
      lastRender += t - renderStart;
      gpu?.end();
      const r = target?.renderer;
      if (r) { const i = r.info; infoNow = { calls: i.render.calls, triangles: i.render.triangles, points: i.render.points, lines: i.render.lines, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs ? i.programs.length : 0 }; }
    },
    /** Last thing in a drawn frame: records the frame, then (at most once a second) walks the scene and (4 Hz) refreshes the text. */
    frameEnd() {
      if (!on) return;
      const t = now(), js = t - jsStart;
      cpuRender.push(lastRender, t); cpuJs.push(js, t);
      if (rec) {
        rec.render.push(lastRender, t); rec.js.push(js, t); rec.calls.push(infoNow.calls, t); rec.tris.push(infoNow.triangles, t);
        if (t - rec.t0 >= rec.secs * 1000) { if (!rec.brk.length) walk(t); finishRecording(t); }
      }
      if (t - lastBreak >= breakEvery) walk(t);
      if (t - lastShow >= showEvery) { lastShow = t; show(); }
    },
    /** Record `seconds` of frames and resolve with the summary (frame stats, cpu, gpu, calls, mean estimated draws by group, memory). Resolves with what it has if frames stop.
     * @param {number} [seconds] @returns {Promise<any>} */
    record(seconds = 30) {
      return new Promise((resolve) => {
        if (rec) finishRecording(now());
        rec = { secs: seconds, t0: now(), frames: createFrameStats(Infinity), render: createSeries(), js: createSeries(), gpu: createSeries(), calls: createSeries(), tris: createSeries(), brk: [], mem0: { geometries: infoNow.geometries, textures: infoNow.textures, programs: infoNow.programs }, done: resolve };
        const mine = rec;
        setTimeout(() => { if (rec === mine) finishRecording(now()); }, seconds * 1000 + 3000);
      });
    },
    dispose() {
      detach();
      win?.removeEventListener?.("keydown", onKey);
      overlay?.dispose(); overlay = null;
      if (/** @type {any} */ (o.global ?? globalThis).__perf === api) delete /** @type {any} */ (o.global ?? globalThis).__perf;
    },
  };

  function show() {
    const s = snapshot();
    Object.assign(api, { frame: s.frame, cpu: s.cpu, gpu: s.gpu, info: s.info, groups: s.groups, groupsTotal: s.groupsTotal, vram: s.vram, gl: s.gl, canvas: s.canvas, walkMs: s.walkMs });
    overlay?.setText(formatLines(s).join("\n"));
  }

  /** @param {any} e */
  function onKey(e) {
    if ((e.key !== "p" && e.key !== "P") || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = String(e.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea") return;
    const line = JSON.stringify(summary());
    console.log(line);
    overlay?.setSummary(line);
  }

  if (on) {
    if (doc?.body) overlay = createOverlay(doc, o.top || "96px");
    win?.addEventListener?.("keydown", onKey);
    /** @type {any} */ (o.global ?? globalThis).__perf = api;
  }
  return api;
}

// ---------- DOM: the overlay (only built with ?perf=1) ----------

/** A small monospace text box, top-left under the HUD, that never takes the pointer; after a P press a second box holds the summary line
 * (selectable, so it can be copied). @param {any} doc @param {string} top */
export function createOverlay(doc, top) {
  const box = doc.createElement("pre");
  box.style.cssText = `position:fixed; left:8px; top:${top}; margin:0; padding:5px 8px; z-index:2147483000; pointer-events:none; user-select:none; font:11px/1.35 ui-monospace,Consolas,monospace; color:#9dffb0; background:rgba(0,0,0,.62); border-radius:4px; white-space:pre; max-width:calc(100vw - 16px); overflow:hidden;`;
  const line = doc.createElement("pre");
  line.style.cssText = `position:fixed; left:8px; bottom:8px; margin:0; padding:5px 8px; z-index:2147483000; display:none; user-select:all; font:11px/1.35 ui-monospace,Consolas,monospace; color:#fff; background:rgba(0,0,0,.8); border:1px solid #9dffb0; border-radius:4px; white-space:pre-wrap; word-break:break-all; max-width:min(1200px, calc(100vw - 16px));`;
  doc.body.appendChild(box); doc.body.appendChild(line);
  return {
    box, line,
    /** @param {string} s */
    setText(s) { box.textContent = s; },
    /** @param {string} s */
    setSummary(s) { line.textContent = s; line.style.display = "block"; },
    dispose() { box.parentNode?.removeChild(box); line.parentNode?.removeChild(line); },
  };
}
