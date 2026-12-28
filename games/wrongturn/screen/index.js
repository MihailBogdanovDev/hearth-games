// @ts-check
// Wrong Turn big screen (docs/41 §7): the three.js split screen (renderer.js, loaded on the first state) under a
// transparent 2D canvas that writes on it (hud.js). Own rAF loop; render() only stores states. No sound in this version.
// If WebGL or an asset fails: "3D not available on this device" and one console.warn.

import { lerpKarts } from "./lerp.js";
import { hudFor, noteTrapSet, drawHud, drawStandings, drawCountdown, drawReady, drawResults, drawNotice } from "./hud.js";

const TICK_MS = 1000 / 30;
const KEEP_W = 260, KEEP_H = 60; // the shell's SOUND and LOBBY buttons, over the top right of the page

/** @param {HTMLElement} root @returns {import('../../../shared/contract.js').GameScreen} */
export function mount(root) {
  root.innerHTML = "";
  const hud = document.createElement("canvas");
  hud.style.cssText = "position:absolute; inset:0; display:block; width:100%; height:100%; pointer-events:none;";
  root.appendChild(hud);
  const g = /** @type {CanvasRenderingContext2D} */ (hud.getContext("2d"));
  /** @type {any} */ let prev = null;
  /** @type {any} */ let latest = null;
  let tLatest = 0, last = performance.now(), clock = 0, raf = 0, W = 0, H = 0, DPR = 1, sizeKey = "", alive = true;
  /** @type {Map<string, number>} */ const trapSetAt = new Map();
  /** 0 not asked for, 1 loading, 2 ready, -1 failed. @type {0 | 1 | 2 | -1} */ let load = 0;
  /** @type {Awaited<ReturnType<typeof import('./renderer.js').createRenderer>> | null} */ let r3 = null;

  /** @param {unknown} why */
  function giveUp(why) {
    if (load !== -1) console.warn("wrongturn: 3D unavailable.", why instanceof Error ? why.message : why);
    load = -1;
    if (r3) { try { r3.dispose(); } catch { /* already gone */ } r3 = null; }
  }

  function start() {
    load = 1;
    import("./renderer.js")
      .then((m) => m.createRenderer(root, { base: new URL("../assets/", import.meta.url).href, onLost: () => giveUp("WebGL context lost") }))
      .then((r) => { if (!alive || load !== 1) { r.dispose(); return; } r3 = r; load = 2; sizeKey = ""; })
      .catch(giveUp);
  }

  function fit() {
    DPR = Math.min(globalThis.devicePixelRatio || 1, 2);
    const r = root.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    if (hud.width !== W * DPR || hud.height !== H * DPR) { hud.width = W * DPR; hud.height = H * DPR; }
    const key = `${W}x${H}@${DPR}`;
    if (r3 && key !== sizeKey) { r3.resize(W, H, DPR); sizeKey = key; }
  }

  function drawFrame() {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now; clock += dt;
    fit();
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.clearRect(0, 0, W, H);
    if (load === -1) { drawNotice(g, W, H, "3D not available on this device"); return; }
    if (!latest) return;
    const st = latest, karts = lerpKarts(prev, st, (now - tLatest) / TICK_MS);
    const frame = r3 ? r3.frame({ st, karts, dt, clock }) : null;
    if (!frame) { drawNotice(g, W, H, "loading…"); return; }
    if (st.phase === "ready") { drawReady(g, W, H, st, frame.marks); return; }
    if (st.phase === "results") { drawResults(g, W, H, st); return; } // nothing shows through the table
    for (const v of frame.views) {
      const r = v.rect, buttons = r.y < KEEP_H && r.x + r.w > W - KEEP_W;
      drawHud(g, r, hudFor(st, v.kart.id, trapSetAt.get(v.kart.id)), buttons ? W - KEEP_W : r.x + r.w, KEEP_H);
    }
    if (frame.standings) drawStandings(g, frame.standings, st);
    if (st.phase === "countdown") drawCountdown(g, W, H, st.countdown);
  }

  function draw() {
    try { drawFrame(); }
    catch (err) { giveUp(err); }
    finally { if (alive) raf = requestAnimationFrame(draw); } // the loop never dies on an error
  }
  raf = requestAnimationFrame(draw);

  return {
    render(state) {
      noteTrapSet(trapSetAt, latest, state);
      prev = latest; latest = state; tLatest = performance.now();
      if (load === 0) start();
    },
    onEvent() {},
    resize() { fit(); },
    unmount() {
      alive = false; cancelAnimationFrame(raf);
      if (r3) { r3.dispose(); r3 = null; }
      root.innerHTML = "";
    },
  };
}
