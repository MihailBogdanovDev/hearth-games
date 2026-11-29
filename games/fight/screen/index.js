// @ts-check
// The big-screen renderer (docs/34 §7). Default: the three.js 3D view (neon3d.js, Comic look; ?look=plain turns the look off). ?debug=1 keeps the Canvas 2D debug view.
// The shell owns the socket + lobby; this only draws. See docs/07 §"The screen-side contract". WebGL or an asset failing shows "3D not available on this device": no 2D fallback.
// The world (arena, fighters, projectiles, camera) is neon3d.js, the KO replay is replay.js; the HUD, juice and sound are hud.js / fx.js / sfx.js, drawn and played from here.
// The server's `freeze` (state) drives the hit-stop (the bodies stop, the victim shakes) and the ult cinematic (cine.js): the shot, the finisher, the held KO and the held HP drop all end
// on the state that resumes the sim, never on a timer.

import { drawDebug } from "./debug2d.js";
import { createReplay } from "./replay.js";
import { drawHud, capText, heldState } from "./hud.js";
import { ULT_IMPACT_S } from "./cam3d.js";
import { createFx } from "./fx.js";
import { createSfx, cheerLevel } from "./sfx.js";
import { freezeOf, cineOn, cineSeconds, ultShot, victimsOf, createHold } from "./cine.js";

const NOT_AVAILABLE = "3D not available on this device";
/** The victim's hit-stop shake, metres (docs/34 §7). */
const HITSTOP_SHAKE_M = 0.03;
const isKo = (/** @type {any} */ e) => e && e.t === "ko";

/** @param {HTMLElement} root @returns {import('../../../shared/contract.js').GameScreen} */
export function mount(root) {
  const params = new URLSearchParams(location.search);
  if (params.get("debug") === "1") return mountDebug(root);
  return mount3d(root, params.get("look") === "plain" ? "plain" : "comic");
}

/** @param {HTMLElement} root @param {"comic" | "plain"} look */
function mount3d(root, look) {
  const note = document.createElement("div");
  note.style.cssText = "position:absolute;inset:0;display:none;align-items:center;justify-content:center;color:#ece2d1;font:28px system-ui,sans-serif;background:#0a0b10";
  root.appendChild(note);
  // the 2D HUD: its own canvas over the WebGL one, outside the Comic post pass (docs/33 §9); never takes a click. Made once the 3D view is up (a failure mounts no canvas at all).
  /** @type {HTMLCanvasElement | null} */ let hudCanvas = null;
  /** @type {CanvasRenderingContext2D | null} */ let hud = null;
  const motion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null; // one list, read live (.matches follows the OS setting)
  const reduced = () => !!(motion && motion.matches);
  const fx = createFx({ reduced }), sfx = createSfx();
  const query = new URLSearchParams(globalThis.location?.search || ""), perfOn = query.get("perf") === "1", probe = perfOn || query.get("probe") === "1", noHud = query.get("nohud") === "1"; // ?nohud=1: the 3D view alone (the lobby thumbnail)
  /** @type {number[]} */ const frameMs = [];
  let failed = false;
  /** One warning, the message once, and the frame loop stops: a lost context must not spam every frame. @param {unknown} why */
  const fail = (why) => {
    if (failed) return;
    failed = true; cancelAnimationFrame(raf);
    console.warn("bonk brawl: 3D failed:", why instanceof Error ? why.message : why);
    note.textContent = NOT_AVAILABLE; note.style.display = "flex"; if (hudCanvas) hudCanvas.remove(); hudCanvas = null; hud = null; sfx.stop();
    if (r3) { try { r3.dispose(); } catch { /* the context is gone anyway */ } r3 = null; }
  };
  /** @type {null | Awaited<ReturnType<typeof import("./neon3d.js").createNeon3d>>} */ let r3 = null;
  /** @type {any} */ let latest = null;
  /** @type {Record<string, string>} */ let names = {};
  const replay = createReplay({ reduced });
  let impacted = false, gone = false, raf = 0, last = 0, clock = 0, koOn = "", wasReplay = false, booting = false, shaken = false, hudW = 0, hudH = 0, stateAt = 0;
  /** the last state before the cinematic (the HUD holds its bars) and the events held until it ends @type {any} */ let preCine = null;
  const hold = createHold();
  /** who is on the receiving end of the current hit-stop @type {Set<string>} */ const victims = new Set();

  async function boot() {
    booting = true;
    try {
      const m = await import("./neon3d.js");
      if (gone) return;
      const r = await m.createNeon3d(root, { base: new URL("../assets/", import.meta.url).href, comic: look === "comic", onLost: () => fail("WebGL context lost") });
      if (gone) { r.dispose(); return; }
      r3 = r;
      hudCanvas = document.createElement("canvas");
      hudCanvas.style.cssText = `position:absolute;inset:0;width:100%;height:100%;display:${noHud ? "none" : "block"};pointer-events:none`;
      root.appendChild(hudCanvas);
      hud = /** @type {CanvasRenderingContext2D} */ (hudCanvas.getContext("2d"));
    } catch (err) { fail(err); }
  }
  /** Keep the HUD canvas at the screen's pixel size. @param {number} w CSS px @param {number} h */
  function fitHud(w, h) {
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1), pw = Math.max(1, Math.round(w * dpr)), ph = Math.max(1, Math.round(h * dpr));
    if (hudCanvas && (pw !== hudW || ph !== hudH)) { hudW = pw; hudH = ph; hudCanvas.width = pw; hudCanvas.height = ph; }
  }
  function loop(/** @type {number} */ now) {
    if (gone || failed) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now; clock += dt;
    if (perfOn && dt > 0) { frameMs.push(dt * 1000); if (frameMs.length > 600) frameMs.shift(); perfReport(); }
    if (!r3 || !hudCanvas || !hud) return;
    if (!r3.ok) { fail("WebGL context lost"); return; }
    const rect = root.getBoundingClientRect();
    r3.resize(Math.max(1, rect.width), Math.max(1, rect.height), globalThis.devicePixelRatio || 1);
    fitHud(Math.max(1, rect.width), Math.max(1, rect.height));
    fx.step(dt);
    const cheer = cheerLevel(latest && latest.crowd && latest.crowd.meters);
    sfx.setCrowd(0.15 + cheer * 0.85);
    if (!latest) { r3.frame({ st: { fighters: [] }, dt, clock }); return; }
    const fz = freezeOf(latest), cineNow = cineOn(latest);
    for (const e of hold.frame(cineNow, clock)) deliver(e); // events held for the cinematic play the frame it ends (the sim resumed): the KO callout, PERFECT, the fall and the slow-mo
    if (!cineNow) impacted = false;
    else if (!impacted && cineSeconds(latest, clock - stateAt) >= ULT_IMPACT_S) { impacted = true; fx.onEvent({ t: "ultImpact" }); sfx.play({ t: "ultHit", impact: true }); } // the shot reaches the blow: shake, then the boom
    const step = replay.step(dt), since = clock - stateAt, shot = !step && cineNow ? ultShot(latest, since) : null;
    if (!fz) victims.clear();
    const stopped = !!fz && fz.kind !== "cine"; // hit-stop and the ult's flash: nothing moves, the victim shakes
    /** @type {Record<string, number>} */ const shake = {};
    if (stopped && !reduced()) for (const id of victims) shake[id] = HITSTOP_SHAKE_M;
    if (step) {
      for (const e of step.events) r3.onEvent(e);
      const loser = (step.state.fighters || []).find((/** @type {any} */ x) => x.id === koOn);
      r3.frame({ st: step.state, dt, animDt: step.animDt, clock, snap: step.snap, zoom: reduced() ? 0 : step.zoom, at: loser ? { x: loser.x, y: loser.y } : undefined, cheer });
    } else { r3.frame({ st: latest, dt, animDt: stopped ? 0 : undefined, clock, snap: wasReplay, cine: cineNow, ult: shot, shake, cheer }); }
    wasReplay = !!step;
    // screen shake (heavies and above): the WebGL canvas moves a few px (a hair of scale keeps the edge covered); the HUD stays put
    const sh = fx.shake(), moving = sh.x !== 0 || sh.y !== 0;
    if (moving || shaken) { r3.canvas.style.transform = moving ? `translate(${sh.x.toFixed(2)}px, ${sh.y.toFixed(2)}px) scale(1.015)` : ""; shaken = moving; }
    if (!noHud) drawHud(hud, hudCanvas.width, hudCanvas.height, cineNow && preCine ? heldState(latest, preCine) : latest, {
      clock, names, popups: fx.popups, bursts: fx.bursts, flash: fx.flash(), cine: !step && cineNow ? { t: cineSeconds(latest, since) } : null, reduced: reduced(),
      replay: step ? step.ko : null, project: (p) => (r3 ? r3.project(p) : null),
    });
  }
  /** A live event: the hit-stop victims, callouts, burst, shake and sound, the actors' one-shots; a KO starts its freeze and slow-mo replay. @param {any} e */
  function deliver(e) {
    if (!replay.active) for (const id of victimsOf(e)) victims.add(id);
    fx.onEvent(e); sfx.play(e);
    if (replay.active) return; // the actors are showing old frames: the replay fires its own buffered copy of this
    r3?.onEvent(e);
    if (isKo(e)) startKo(e);
  }
  /** @param {any} e a `ko` event */
  function startKo(e) { koOn = e.on === "both" ? "" : String(e.on ?? ""); replay.start(); }
  /** ?perf=1: frame times of the last 600 frames on window.__brawlPerf (fps, p95, worst, frames over 25 ms) and a small readout. */
  function perfReport() {
    if (!hud || !hudCanvas || frameMs.length < 30 || frameMs.length % 30) return;
    const s = frameMs.slice().sort((a, b) => a - b), mean = s.reduce((x, y) => x + y, 0) / s.length;
    const out = { fps: Math.round(1000 / mean), p95: s[Math.floor(s.length * 0.95)], max: s[s.length - 1], over25: s.filter((x) => x > 25).length, frames: s.length, draws: /** @type {any} */ (globalThis).__brawl3d?.draws ?? 0 };
    /** @type {any} */ (globalThis).__brawlPerf = out;
    hud.save(); hud.setTransform(1, 0, 0, 1, 0, 0); hud.fillStyle = "rgba(0,0,0,.7)"; hud.fillRect(6, hudCanvas.height - 30, 420, 24);
    hud.fillStyle = "#7ee06a"; hud.font = "14px monospace"; hud.fillText(`${out.fps} fps  p95 ${out.p95.toFixed(1)} ms  max ${out.max.toFixed(1)} ms  >25ms: ${out.over25}  draws ${out.draws}`, 12, hudCanvas.height - 13); hud.restore();
  }

  /** @type {import('../../../shared/contract.js').GameScreen} */
  const screen = {
    render(state) {
      const was = latest; latest = state; stateAt = clock;
      if (cineOn(state) && !cineOn(was)) preCine = was; // the HUD holds the bars as they were before the hit
      if (probe) /** @type {any} */ (globalThis).__brawlState = state; // diagnostics only (?perf=1 / ?probe=1): the capture script reads the live state
      if (failed) return;
      if (state && Array.isArray(state.players)) { names = {}; for (const p of state.players) if (p && typeof p.id === "string" && p.name) names[p.id] = capText(p.name, 12); }
      if (!r3 && !booting) { boot(); last = performance.now(); raf = requestAnimationFrame(loop); }
      if (replay.active && state && (state.phase !== "match" || !state.match || state.match.phase === "intro" || state.match.phase === "fight")) replay.cancel(); // the next round / match: the replay is over
      replay.push(clock, state); // a no-op while a replay runs: the buffer stays frozen
    },
    onEvent(e) {
      if (!e) return;
      replay.event(e);
      if (!replay.active && hold.event(e, clock)) return; // R23 / R28: the KO, PERFECT, the knockdown and the combo wait for the end of the shot (decided next frame, with the whole tick's batch in)
      deliver(e);
    },
    resize() {},
    unmount() { gone = true; cancelAnimationFrame(raf); sfx.stop(); if (r3) { r3.dispose(); r3 = null; } note.remove(); if (hudCanvas) hudCanvas.remove(); },
  };
  return screen;
}

/** The old Canvas 2D debug view (?debug=1). @param {HTMLElement} root @returns {import('../../../shared/contract.js').GameScreen} */
function mountDebug(root) {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "width:100%;height:100%;display:block";
  root.appendChild(canvas);
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  /** @type {any} */ let last = null;
  function fit() {
    const r = root.getBoundingClientRect();
    canvas.width = Math.max(1, r.width) * devicePixelRatio;
    canvas.height = Math.max(1, r.height) * devicePixelRatio;
  }
  fit();
  return {
    render(state) { last = state; drawDebug(g, canvas.width, canvas.height, state); },
    resize() { fit(); if (last) drawDebug(g, canvas.width, canvas.height, last); },
    unmount() { canvas.remove(); },
  };
}
