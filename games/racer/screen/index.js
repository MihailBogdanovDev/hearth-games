// @ts-check
// Sofa Speedway big screen (docs/29 §7): the three.js split-screen renderer (renderer3d.js, loaded on the first state) under a
// transparent 2D HUD canvas (hud3d.js). Own rAF loop; render() only stores states. 1 driver full screen, 2 side by side, 3–4 a
// 2×2 grid; the pick screen is a 2D card over a slow orbit of the track; results are a 2D table (T7 makes the 3D podium).
// If WebGL or an asset fails: "3D not available on this device" and one console.warn.

import { lerpKarts, kartsOf as karts_of } from "./lerp.js";
import { createBanners, drawViewportHud, drawStandings, drawPick, drawCountdown, drawResults, drawUnavailable, hudPanels, INK } from "./hud3d.js";
import { createSfx, createSkid, countdownBeep } from "./sfx.js";
import { createStingers, phaseCue, eventCue, newSeen } from "./stingers.js";
import { createFlashes, drawSpeedLines, drawSplat, drawFlash, drawPhotoFinish, drawPodiumCaption, photoFinishRect } from "./overlays.js";
import { createPhotoFinish, photoFrame, PHOTO_LEN } from "./photofinish.js";
import { podiumCaption } from "./podium3d.js";
import { drawRallyHud, rallyPanels, createRallyVoice, browserSpeak } from "./rally-hud.js";
import { bakeTrack } from "../track.js";
import { trackById, TRACKS_V2 } from "../tracks/index.js";
import { comicWanted } from "./look.js";
import { crewWanted } from "./crew-pick.js";

const TICK_MS = 1000 / 30;

/** prefers-reduced-motion (docs/29 §1: no shake, no flashes, no stinger clips, no moving speed lines). */
function reducedMotion() {
  try { return !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches; } catch { return false; }
}

/** @param {HTMLElement} root @returns {import('../../../shared/contract.js').GameScreen} */
export function mount(root) {
  root.innerHTML = "";
  const hud = document.createElement("canvas");
  hud.style.cssText = "position:absolute; inset:0; display:block; width:100%; height:100%; pointer-events:none;";
  root.appendChild(hud);
  const g = /** @type {CanvasRenderingContext2D} */ (hud.getContext("2d"));
  /** @type {any} */ let prev = null;
  /** @type {any} */ let latest = null;
  let tLatest = 0, last = performance.now(), clock = 0, raf = 0, W = 0, H = 0, DPR = 1, sizeKey = "";
  /** 0 not asked for, 1 loading, 2 ready, -1 failed ("3D not available").
   * @type {0 | 1 | 2 | -1} */ let load = 0;
  /** @type {Awaited<ReturnType<typeof import('./renderer3d.js').createRenderer3d>> | null} */ let r3 = null;
  const banners = createBanners(), sfx = createSfx(), skid = createSkid();
  /** @type {number | null} */ let beepLeft = null;
  let alive = true;
  // ?perf=1 overlay / ?fpscap=N limiter (perf.js): imported only when asked for, so a normal page loads and runs none of it
  /** @type {ReturnType<typeof import("./perf.js").createPerf> | null} */ let perf = null;
  { const q = new URLSearchParams(globalThis.location?.search || ""); if (q.get("perf") === "1" || q.has("fpscap")) import("./perf.js").then((m) => { if (alive) perf = m.createPerf({ game: "racer", params: m.parseParams(globalThis.location.search), top: "212px" }); }).catch((e) => console.warn("racer: perf.js failed.", e)); }
  // Comic (docs/30 §8) is the default look; ?look=plain turns it off. comic.js is imported only when it is on; with ?look=plain nothing below runs and the game draws as it did before
  const comicOn = comicWanted(globalThis.location?.search);
  /** @type {typeof import("./comic.js") | null} */ let comicMod = null;
  if (comicOn) import("./comic.js").then((m) => { comicMod = m; }).catch((e) => console.warn("racer: comic.js failed.", e));
  // stinger clips (a failure to build them just means no clips: the canvas banners remain), photo finish, hit flashes
  /** @type {ReturnType<typeof createStingers> | null} */ let stingers = null;
  try { stingers = createStingers(root); } catch { stingers = null; }
  const seen = newSeen(), flashes = createFlashes(), photo = createPhotoFinish();
  const voice = createRallyVoice(browserSpeak()); // Co-Driver Rally: a bot co-driver calls the notes out loud
  /** @type {{ rep: NonNullable<ReturnType<typeof photo.finish>>, t0: number, who: { name: string, color: string }[] } | null} */ let replay = null;
  /** @type {{ id: string, track: import('../track.js').Track } | null} */ let baked = null;
  /** @param {string} id */
  function trackFor(id) { if (!baked || baked.id !== id) baked = { id, track: bakeTrack(trackById(id) || TRACKS_V2[0]) }; return baked.track; }
  /** @param {string | null} cue */
  function stinger(cue) { if (cue && stingers) { try { stingers.play(cue); } catch { /* cosmetic */ } } }
  function stingersOff() { if (stingers) { try { stingers.stopAll(); } catch { /* cosmetic */ } } }
  /** The countdown clip already shows 3-2-1-GO; the HUD digit is only the fallback. */
  function clipShowsCountdown() { try { return !!stingers && stingers.playing("countdown"); } catch { return false; } }

  /** @param {unknown} why */
  function giveUp(why) {
    if (load !== -1) console.warn("racer: 3D unavailable.", why instanceof Error ? why.message : why);
    load = -1;
    if (r3) { try { r3.dispose(); } catch { /* already gone */ } r3 = null; }
  }

  function start() {
    load = 1;
    import("./renderer3d.js")
      .then((m) => m.createRenderer3d(root, { base: new URL("../assets/", import.meta.url).href, onLost: () => giveUp("WebGL context lost"), reduced: reducedMotion, comic: comicOn, crew: crewWanted(globalThis.location?.search) }))
      .then((r) => { if (!alive) { r.dispose(); return; } if (load === 1) { r3 = r; load = 2; sizeKey = ""; } else r.dispose(); })
      .catch(giveUp);
  }

  function fit() {
    DPR = Math.min(globalThis.devicePixelRatio || 1, 2);
    const r = root.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (hud.width !== w * DPR || hud.height !== h * DPR) { hud.width = w * DPR; hud.height = h * DPR; }
    W = w; H = h;
    const key = `${w}x${h}@${DPR}`;
    if (r3 && key !== sizeKey) { r3.resize(w, h, DPR); sizeKey = key; }
  }

  /** @param {any} s @param {any[]} karts */
  function sound(s, karts) {
    sfx.engines(s.phase === "results" || s.phase === "podium" ? karts.map((c) => ({ ...c, v: 0 })) : karts);
    const left = s.phase === "countdown" ? s.countdown : null;
    if (left !== null && countdownBeep(beepLeft, left)) sfx.play({ t: "beep" });
    beepLeft = left;
    if (s.phase === "race") for (const c of karts) if (skid.should(c.id, c.drift ? 5 : 0, c.v, clock)) sfx.play({ t: "skid", tier: c.driftTier || 0 });
  }

  /** One frame; draw() wraps it so a thrown error gives up on 3D once instead of freezing the loop. */
  function drawFrame() {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now; clock += dt;
    fit();
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.clearRect(0, 0, W, H);
    if (load === -1) drawUnavailable(g, W, H);
    else if (latest) {
      const karts = lerpKarts(prev, latest, (now - tLatest) / TICK_MS);
      sound(latest, karts);
      voice.step(latest, clock);
      if (perf) { perf.use(r3?.perf); perf.renderBegin(); }
      const frame = r3 ? r3.frame({ st: latest, karts, dt, clock }) : null;
      if (perf) perf.renderEnd();
      if (!frame?.ready) {
        g.fillStyle = "#0a1738"; g.fillRect(0, 0, W, H);
        g.fillStyle = INK; g.font = "600 20px ui-sans-serif, system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText("loading…", W / 2, H / 2);
      } else {
        if (latest.phase === "pick") drawPick(g, W, H, latest, clock);
        else {
          const calm = reducedMotion();
          for (const v of frame.views) {
            const k = v.kart;
            drawFlash(g, v.rect, flashes.alpha(k.id, clock));
            if (comicMod) { if (!calm) comicMod.drawSpeedLines(g, v.rect, comicMod.speedLevel(k), clock, [...hudPanels(v.rect), ...(latest.mode === "rally" ? rallyPanels(v.rect, latest, k) : []), ...(replay ? [photoFinishRect(W, H)] : [])]); } // dark, tapered, stepped at 12 fps, by speed; never under a HUD panel
            else if (!calm && k.boost > 0) drawSpeedLines(g, v.rect, Math.min(1, k.boost / 0.35), clock);
            drawSplat(g, v.rect, k.id, Number.isFinite(k.splat) ? k.splat : 0);
            drawViewportHud(g, v.rect, latest, k, banners.active(k.id, clock), clock);
            if (latest.mode === "rally") drawRallyHud(g, v.rect, latest, k, clock);
          }
          if (frame.minimap) drawStandings(g, frame.minimap, { ...latest, karts });
          if (latest.phase === "countdown" && !clipShowsCountdown()) drawCountdown(g, W, H, latest.countdown);
          if (latest.phase === "results") drawResults(g, W, H, latest);
          if (frame.podium) drawPodiumCaption(g, W, H, podiumCaption(latest), latest.podiumLeft ?? 0);
          if (replay) {
            const el = clock - replay.t0;
            if (el >= PHOTO_LEN || latest.phase !== "race" && latest.phase !== "results") replay = null;
            else drawPhotoFinish(g, W, H, photoFrame(replay.rep, calm ? PHOTO_LEN : el), replay.who, el, calm);
          }
        }
      }
    }
  }

  function draw() {
    try {
      if (!perf) drawFrame();
      else if (perf.gate(performance.now())) { perf.frameStart(performance.now()); drawFrame(); perf.frameEnd(); }
    }
    catch (err) { giveUp(err); }
    finally { if (alive) raf = requestAnimationFrame(draw); } // the loop never dies on an error
  }
  raf = requestAnimationFrame(draw);

  return {
    render(state) {
      prev = latest; latest = state; tLatest = performance.now();
      const cue = phaseCue(prev, state, seen, reducedMotion());
      if (cue) stinger(cue); else if (state?.phase !== prev?.phase) stingersOff(); // nothing leaks across phases
      if (state?.phase === "podium" && prev?.phase !== "podium") sfx.play({ t: "cheer" });
      if (state?.phase === "countdown" && prev?.phase !== "countdown") { photo.reset(); replay = null; }
      photo.push(state);
      if (load === 0) start();
    },
    onEvent(e) {
      banners.push(e, clock); sfx.play(e);
      stinger(eventCue(e, Number.isFinite(latest?.laps) ? latest.laps : 3, seen, reducedMotion(), latest?.phase));
      if (r3) r3.event(e);
      flashes.push(e, clock, reducedMotion());
      if (e?.t === "finish" && latest) {
        const rep = photo.finish(e, trackFor(String(latest.trackId || "")));
        if (rep) {
          const info = (/** @type {string} */ id) => { const k = karts_of(latest).find((c) => c.id === id); return { name: String(k?.name ?? ""), color: String(k?.color || "#fff") }; };
          replay = { rep, t0: clock, who: [info(rep.a.id), info(rep.b.id)] };
        }
      }
    },
    resize() { fit(); },
    unmount() {
      alive = false; cancelAnimationFrame(raf); sfx.stop();
      if (perf) { perf.dispose(); perf = null; }
      if (stingers) { try { stingers.destroy(); } catch { /* cosmetic */ } stingers = null; }
      if (r3) { r3.dispose(); r3 = null; }
      root.innerHTML = "";
    },
  };
}

