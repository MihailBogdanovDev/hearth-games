// @ts-check
// Couch Cup big-screen renderer. The world is Neon 3D (neon3d.js, docs/26): three.js on a WebGL canvas under this
// 2D canvas, which is transparent and carries the HUD, popups, minimap, team pick, banners and replay chrome. If WebGL or
// the assets fail it says so ("3D not available on this device"); there is no flat fallback. Like Tug: own rAF loop,
// re-measures every frame; render(state) only stores states. Juice and sound are driven by server events; pure maths
// lives in fx.js.

import { createSfx, nearGoal, audioOn } from "./sfx.js";
import { createCommentator, createSpeaker } from "./commentary.js";
import { loadManifest, createClipSpeaker, loadSiuu, createSiuuPlayer } from "./voice.js";
import { createMatchMusic } from "./music.js";
import { lerpState, createParticles, createShake, canvasSize, frameAlpha, roundRectPath, hudScale, edgeArrow } from "./fx.js";
import { createStingers, phaseCue } from "./stingers.js";
import { createBuffer, replayPlan, replayAt, clipAt, ANGLE_LABEL, celebration } from "./replay.js";
import { LABEL as EV_LABEL } from "../events.js";
import { KIT, RADAR, teamName, safeName, courtDims, crowdIntensity, popupFromEvent, createPopups, popupLook, meterOf, meterFill } from "./street.js";
import { comicWanted } from "./look.js";
import { crewWanted } from "./crew-pick.js";
import { waitMs, WAIT_MS } from "./pace.js";

// Team colours (street.js KIT): red is RED, blue is BLUE, both clear of the neon stadium palette.
/** @type {Record<string, string>} */
const TEAM = { red: KIT.red.fill, blue: KIT.blue.fill };
/** Burst colours. @type {Record<string, string>} */
const TEAM_FX = { red: KIT.red.fx, blue: KIT.blue.fx };
/** Edge-glow colours for a Gamebreaker. @type {Record<string, string>} */
const GLOW = { red: KIT.red.glow, blue: KIT.blue.glow };
/** A keeper wears the darker shade of the team colour (minimap dot). @type {Record<string, string>} */
const KEEPER_KIT = { red: KIT.red.keeper, blue: KIT.blue.keeper };
const INK = "#f4efe6", DIM = "#b9b2a4", BG = "#070910", GOLD = "#ffd84a";
const FONT = "ui-sans-serif, system-ui, sans-serif", MONO = "ui-monospace, monospace", STREET = "Impact, 'Arial Black', ui-sans-serif, system-ui, sans-serif";
const RIPPLE_LEN = 1.2, FLASH_LEN = 0.18, BANNER_IN = 0.35, TICK_HZ = 30; // game.json tickRate
const SWELL_GAP = 4;
/** Street Events banner colour + one-line explainer per kind (events.js). */
const EVENT_LOOK = {
  blackout: { color: "#8fd0ff", line: "LIGHTS OUT. Follow the glowing ball." },
  meteor: { color: "#ff7a2a", line: "Watch the rings: a meteor lands inside them in a second." },
  biggoal: { color: "#ffd84a", line: "Both goals grow. Shoot from anywhere." },
};

/** @param {HTMLElement} root @param {{ createNeon3d?: typeof import("./neon3d.js").createNeon3d }} [deps] a stand-in 3D renderer (tests: node has no WebGL)
 * @returns {import('../../../shared/contract.js').GameScreen} */
export function mount(root, deps = {}) {
  root.innerHTML = "";
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute; inset:0; display:block; width:100%; height:100%;";
  root.appendChild(canvas);
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));

  /** Neon 3D renderer (neon3d.js, loaded on the first state): 0 not asked for, 1 loading, 2 ready, -1 failed ("3D not available").
   * @type {Awaited<ReturnType<typeof import("./neon3d.js").createNeon3d>> | null} */
  let r3 = null;
  let r3Load = 0, gone = false, use3d = false;
  /** @type {any} */ let prev = null;
  /** @type {any} */ let latest = null;
  let tLatest = 0, last = performance.now(), clock = 0;
  let raf = 0, W = 0, H = 0, DPR = 1;
  const parts = createParticles(), shake = createShake(), pops = createPopups();
  /** Replay (replay.js): the rolling buffer of recent play, the clip frozen at a goal and its timeline. @type {ReturnType<typeof createBuffer>} */
  const buffer = createBuffer();
  /** @type {import('./replay.js').Clip | null} */ let clip = null;
  /** @type {ReturnType<typeof replayPlan> | null} */ let plan = null;
  let phaseAt = 0, siuuT = 0, confetti = false;
  /** @type {{ pass: number, angle: string, tc: number, local: number, slow: boolean, done: boolean } | null} */ let rp = null;
  /** @type {ReturnType<typeof celebration>} */ let celeb = null;
  /** @type {{ side: "left" | "right", t: number } | null} */ let ripple = null;
  let flash = 0, goalT = 0, pickMax = 0, cheer = 0, crowd = 0;
  const sfx = createSfx();
  const speaker = createSpeaker();
  const music = createMatchMusic();
  /** Baked ElevenLabs clips (assets/voice/manifest.json): absent or unreadable = speechSynthesis commentary. */
  /** @type {ReturnType<typeof createClipSpeaker> | null} */ let clipSpeaker = null;
  /** @type {Record<string, { id: string, file: string, dur: number }[]> | null} */ let clipLines = null;
  const voiceBase = new URL("../assets/voice/", import.meta.url).href;
  loadManifest(voiceBase).then((m) => { if (m) { clipSpeaker = createClipSpeaker(m, voiceBase); clipLines = m.lines; } });
  /** The SIUU shout: local/siuu.mp3 (this machine only, gitignored: a clip we hold no licence for), else the shipped
   * assets/fx/siuu.mp3; neither = the synthesized vowel / speechSynthesis "Siiiuuuu" below.
   * @type {ReturnType<typeof createSiuuPlayer> | null} */ let siuuClip = null;
  let siuuPlaying = false;
  loadSiuu(new URL("../local/siuu.mp3", import.meta.url).href)
    .then((d) => d || loadSiuu(new URL("../assets/fx/siuu.mp3", import.meta.url).href))
    .then((d) => { if (d) siuuClip = createSiuuPlayer(d); });
  const commentary = createCommentator({
    speak: (t, h, end) => speaker.speak(t, h, end),
    cancel: () => { speaker.cancel(); clipSpeaker?.stop(); },
    clips: () => clipLines,
    playClip: (id, h, end) => { if (clipSpeaker) clipSpeaker.play(id, end); else end(); },
    onSpeaking: (s) => music.duck("line", s),
  });
  const stingers = createStingers(root); // HyperFrames clips over the canvas; banners below are the fallback
  // ?perf=1 overlay / ?fpscap=N limiter (perf.js): imported only when asked for, so a normal page loads and runs none of it
  /** @type {ReturnType<typeof import("./perf.js").createPerf> | null} */ let perf = null;
  { const q = new URLSearchParams(globalThis.location?.search || ""); if (q.get("perf") === "1" || q.has("fpscap")) import("./perf.js").then((m) => { if (!gone) perf = m.createPerf({ game: "football", params: m.parseParams(globalThis.location.search), top: "112px" }); }).catch((e) => console.warn("couch cup: perf.js failed.", e)); }
  let swellAt = -SWELL_GAP;
  /** @type {Set<string>} */ const heard = new Set();
  /** @type {number | null} */ let ballPrevX = null;
  const view = { W: 1, H: 1 };
  /** Neon 3D's camera projects a state point to the screen (px per state unit); with no renderer nothing is on screen.
   * @param {number} x @param {number} y @param {number} [z] */
  const P = (x, y, z = 0) => (use3d && r3 ? r3.project(x, y, z) : { x: 0, y: 0, d: -1, s: 1 });
  const reduced = () => typeof matchMedia === "function" && !!matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** @param {number} n */
  const kick = (n) => { if (!reduced()) shake.kick(n); };

  function fit() {
    DPR = Math.min(devicePixelRatio || 1, 2);
    const r = root.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    const { cw, ch } = canvasSize(w, h, DPR);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    W = w; H = h; view.W = w; view.H = h;
    if (r3 && use3d) r3.resize(w, h, DPR);
  }

  /** Start fetching the Neon 3D renderer on the first state (during team pick, so it is ready by kick-off). @param {{ w: number, h: number, goal: number, depth: number }} dims */
  function load3d(dims) {
    if (r3Load !== 0) return;
    r3Load = 1;
    (deps.createNeon3d ? Promise.resolve(deps.createNeon3d) : import("./neon3d.js").then((m) => m.createNeon3d))
      .then((make) => make(root, dims, { base: new URL("../assets/crew3d/", import.meta.url).href, safeName, onLost: () => fail3d("WebGL context lost"), comic: comicWanted(globalThis.location?.search), crew: crewWanted(globalThis.location?.search), reduced }))
      .then((r) => { if (gone) { r.dispose(); return; } r3 = r; r3Load = 2; })
      .catch((err) => { if (!gone) fail3d(err); });
  }
  /** Give up on Neon 3D for this mount: log once, drop what loaded, show the "not available" message. @param {unknown} why */
  function fail3d(why) {
    if (r3Load !== -1) console.warn("couch cup: Neon 3D unavailable.", why instanceof Error ? why.message : why);
    r3Load = -1; use3d = false;
    if (r3) { try { r3.dispose(); } catch { /* the context is already gone */ } r3 = null; }
  }

  function draw() {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now; clock += dt;
    if (latest && r3Load === 0) load3d(courtDims(latest));
    use3d = !!r3 && r3.ok;
    if (r3) r3.show(use3d);
    fit();
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.globalAlpha = 1; g.lineCap = "butt"; g.globalCompositeOperation = "source-over"; // a frame that threw mid-draw can't leak into this one
    if (use3d) g.clearRect(0, 0, W, H); // the WebGL canvas shows through
    else { g.fillStyle = BG; g.fillRect(0, 0, W, H); }
    if (r3Load === -1) { unavailable(); return; }
    if (!latest) return;

    const alpha = frameAlpha(now, tLatest, TICK_HZ);
    let st = lerpState(prev, latest, alpha);
    // replay: the world is the frozen clip at the timeline's time; celebrate: the live (frozen) state with the team celebrating
    rp = null; celeb = null;
    if (st.phase === "replay" && clip) {
      plan = plan || replayPlan(clip, reduced(), "low"); // two real angles: broadcast, then behind the goal
      rp = replayAt(plan, clock - phaseAt);
      const cs = clipAt(clip, rp.tc);
      if (cs) st = { ...st, ball: cs.ball, players: cs.players, keepers: cs.keepers, pitch: cs.pitch };
      else rp = null;
    } else if (st.phase === "celebrate") {
      const cb = st.celebrate || {}, lg = st.lastGoal || {};
      celeb = celebration(st, cb.by ?? lg.scorer, cb.team ?? lg.team, clock - phaseAt);
      if (celeb) st = { ...st, players: celeb.players };
    }
    const dims = courtDims(st);
    parts.step(dt);
    if (ripple && (ripple.t -= dt) <= 0) ripple = null;
    flash = Math.max(0, flash - dt); cheer = Math.max(0, cheer - dt); siuuT = Math.max(0, siuuT - dt);
    pops.step(dt);
    const hype = Math.max(crowdIntensity(st.ball.x, dims.w, Math.min(1, cheer)), st.gamebreaker ? 0.8 : 0);
    crowd += (hype - crowd) * Math.min(1, dt * 3);
    if (celeb) celebrate(st, celeb);
    if ((st.phase === "play" || st.phase === "golden") && nearGoal(ballPrevX, st.ball.x, st.pitch.w) && clock - swellAt > SWELL_GAP) { swellAt = clock; sfx.play({ t: "swell" }); }
    ballPrevX = st.ball.x;
    const on = audioOn();
    music.update(on, crowd);
    if (on) { if (music.crowd) sfx.stop(); else sfx.setCrowd(crowd); if (!siuuPlaying) commentary.update(); }
    else { commentary.stop(); sfx.stop(); if (siuuPlaying) { siuuClip?.stop(); siuuPlaying = false; music.duck("siuu", false); } } // SOUND off (or not yet on)
    goalT += dt;

    const sh = shake.step(Math.random, dt);
    g.setTransform(DPR, 0, 0, DPR, DPR * sh.x, DPR * sh.y);
    if (use3d && r3) {
      let focus3 = null;
      if (celeb) focus3 = celeb.focus;
      else if (st.phase === "celebrate" && st.lastGoal) focus3 = st.players.find((/** @type {any} */ p) => p.id === st.lastGoal.scorer) || null;
      if (perf) { perf.use(r3.perf); perf.renderBegin(); }
      try {
        r3.look(rp ? 0.7 : st.gamebreaker ? 0.45 : 1);
        r3.frame({ st, dims, dt, clock, rp, clip: rp ? clip : null, focus: focus3, shake: sh, ripple, camSnap: false });
      } catch (err) { fail3d(err); }
      if (perf) perf.renderEnd();
    }
    if (use3d) { drawPassPreview(st); drawCharge3d(st); }
    for (const p of parts.list) {
      const q = P(p.x, p.y, 10);
      if (q.d <= 0) continue;
      g.globalAlpha = Math.max(0, p.life / p.max); g.fillStyle = p.color;
      g.beginPath(); g.arc(q.x, q.y, Math.max(1.5, 1.6 * q.s), 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    if (!rp) drawPopups();
    if (st.gamebreaker) gamebreakerLook(st.gamebreaker);
    if (rp) replayLook();
    else edgeArrows(st, hudScale(W, H));

    // HUD in screen space, scaled to the screen (W/H are the scaled logical size while drawing it)
    const k = hudScale(W, H), W0 = W, H0 = H;
    g.setTransform(DPR * k, 0, 0, DPR * k, 0, 0);
    W = W0 / k; H = H0 / k;
    pickMax = st.phase === "pick" ? Math.max(pickMax, st.pickLeft) : 0;
    scoreboard(st);
    if (st.gamebreaker) gamebreakerBanner(st.gamebreaker);
    if (!rp) eventHud(st);
    if (st.phase !== "pick" && st.phase !== "fulltime" && !rp) radar(st);
    if (st.phase === "pick") pickOverlay(st);
    else if (st.phase === "kickoff" && !stingers.playing("kickoff")) banner(st.golden ? "GOLDEN GOAL" : "KICK OFF", st.golden ? GOLD : INK, 1);
    else if (st.phase === "celebrate") goalBanner(st);
    if (rp) replayBug(rp);
    if (siuuT > 0) siuuBanner();
    else if (st.phase === "fulltime") fulltimeCard(st);
    if (st.toast) toast(String(st.toast));
    if (flash > 0) { g.fillStyle = `rgba(255,255,255,${(flash / FLASH_LEN) * 0.25})`; g.fillRect(0, 0, W, H); }
    W = W0; H = H0;
  }

  /** WebGL (or the 3D assets) failed: say so instead of drawing anything else. */
  function unavailable() {
    g.fillStyle = BG; g.fillRect(0, 0, W, H);
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillStyle = INK; g.font = `900 ${Math.round(Math.max(24, Math.min(52, W / 22)))}px ${FONT}`;
    g.fillText("3D not available on this device", W / 2, H * 0.45);
    g.fillStyle = DIM; g.font = `600 ${Math.round(Math.max(14, Math.min(22, W / 60)))}px ${MONO}`;
    g.fillText("Couch Cup needs WebGL. Try Chrome or Safari, or update the graphics driver.", W / 2, H * 0.45 + Math.max(36, W / 24));
    g.textBaseline = "alphabetic";
  }

  // ---------- goal celebration + instant replay (replay.js) ----------

  /** The scorer's SIUU: a banner, a punch, a burst, and the voice — speechSynthesis "Siiiuuuu" said slowly when the
   * browser has it (cutting the commentary off), else the synthesized vowel that sfx.js already played. */
  function siuu() {
    siuuT = 1.6; flash = FLASH_LEN; kick(10); cheer = 3;
    const c = celeb;
    if (c) parts.burst(c.corner.x, c.corner.y, GOLD, 30, 420, 1.2, Math.random);
    if (audioOn() && siuuClip && siuuClip.available) { // the recording: silence commentary while it plays
      commentary.stop(); speaker.cancel(); clipSpeaker?.stop();
      siuuPlaying = true;
      music.duck("siuu", true);
      siuuClip.play(() => { siuuPlaying = false; music.duck("siuu", false); });
    } else if (audioOn() && speaker.available) {
      speaker.cancel();
      music.duck("siuu", true);
      setTimeout(() => { // some browsers drop a speak() right after cancel()
        if (!gone && audioOn()) speaker.speak("Siiiuuuu", 1, () => music.duck("siuu", false), { rate: 0.45, pitch: 0.6 });
        else music.duck("siuu", false);
      }, 60);
    }
  }

  /** Confetti when the scorer reaches the pile. @param {any} st @param {NonNullable<typeof celeb>} c */
  function celebrate(st, c) {
    if (c.jump[c.scorerId] && !confetti) {
      confetti = true;
      const team = st.celebrate?.team || st.lastGoal?.team;
      parts.burst(c.corner.x, c.corner.y, TEAM_FX[team] || INK, 36, 380, 1.4, Math.random);
      parts.burst(c.corner.x, c.corner.y, GOLD, 24, 320, 1.4, Math.random);
      kick(6);
    }
  }

  /** Replays read as archive footage: a little desaturated, darker at the edges. */
  function replayLook() {
    // (Neon 3D desaturates its WebGL canvas with a CSS filter: a blend over a transparent canvas would just grey it)
    g.globalCompositeOperation = "source-over";
    const v = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.78);
    v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,.5)");
    g.fillStyle = v; g.fillRect(0, 0, W, H);
  }

  /** The REPLAY bug, top-right, in the street tape style (cream plate, dark ink, hazard-stripe edge), with the
   * angle and a SLOW-MO tag. @param {NonNullable<typeof rp>} r */
  function replayBug(r) {
    const total = plan ? plan.passes.length : 1;
    const label = "REPLAY", name = ANGLE_LABEL[/** @type {keyof typeof ANGLE_LABEL} */ (r.angle)] || "BROADCAST", sub = total > 1 ? `${name} · ${r.pass + 1}/${total}` : name;
    g.font = `italic 900 30px ${STREET}`; g.textAlign = "left";
    const w = g.measureText(label).width + 70, x = W - 16 - w, y = 66; // below the shell's SOUND / LOBBY buttons
    g.save(); g.translate(x + w / 2, y + 22); g.rotate(0.03); g.translate(-(x + w / 2), -(y + 22));
    g.fillStyle = "#e9dc9a"; g.fillRect(x, y, w, 44);
    g.fillStyle = "rgba(20,20,20,.55)"; // hazard stripes along the lower edge
    for (let sx = x - 8; sx < x + w; sx += 14) { g.beginPath(); g.moveTo(sx, y + 44); g.lineTo(sx + 8, y + 44); g.lineTo(sx + 14, y + 38); g.lineTo(sx + 6, y + 38); g.closePath(); g.fill(); }
    const blink = reduced() || Math.sin(clock * 7) > -0.2;
    if (blink) { g.fillStyle = "#e0341f"; g.beginPath(); g.arc(x + 20, y + 20, 8, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = "#16161a"; g.textBaseline = "middle"; g.fillText(label, x + 38, y + 21);
    g.restore();
    g.font = `800 13px ${MONO}`; g.textAlign = "right"; g.textBaseline = "alphabetic"; g.fillStyle = INK;
    g.lineJoin = "round"; g.lineWidth = 4; g.strokeStyle = "rgba(0,0,0,.7)"; g.strokeText(sub, W - 20, y + 66); g.fillText(sub, W - 20, y + 66);
    if (r.slow) {
      g.fillStyle = GOLD; g.strokeText("SLOW-MO 0.4x", W - 20, y + 84); g.fillText("SLOW-MO 0.4x", W - 20, y + 84);
    }
  }

  /** A big "SIUUU!" across the upper screen for a moment after the scorer's double-tap. */
  function siuuBanner() {
    const p = 1 - siuuT / 1.6, pop = reduced() ? 1 : 1 + 0.25 * Math.max(0, 1 - p * 5), a = Math.min(1, siuuT / 0.5);
    g.save(); g.globalAlpha = a; g.translate(W / 2, H * 0.3); g.rotate(-0.06); g.scale(pop, pop);
    const size = 110;
    g.font = `italic 900 ${size}px ${STREET}`; g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
    g.lineWidth = size * 0.26; g.strokeStyle = "#0a0a10"; g.strokeText("SIUUU!", 4, 5);
    g.lineWidth = size * 0.14; g.strokeStyle = "#fff"; g.strokeText("SIUUU!", 0, 0);
    g.fillStyle = "#ffe83e"; g.fillText("SIUUU!", 0, 0);
    g.restore(); g.textBaseline = "alphabetic";
  }

  // ---------- world (everything goes through the camera) ----------

  /** Where each human carrier's pass would go: a dashed line on the grass and a ring on the receiver
   * (or a short arrow along the aim when no teammate is in the cone). @param {any} st */
  function drawPassPreview(st) {
    for (const p of st.players) {
      const t = p.passTo;
      if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
      const a = P(st.ball.x, st.ball.y, 0), b = P(t.x, t.y, 0);
      if (a.d <= 0 || b.d <= 0) continue;
      g.strokeStyle = t.mate ? (p.color || INK) : "rgba(255,255,255,.45)"; g.lineWidth = Math.max(1.5, 3 * b.s);
      g.globalAlpha = 0.8; g.setLineDash([8, 7]); g.lineDashOffset = -clock * 30;
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); g.setLineDash([]);
      if (t.mate) { g.beginPath(); g.ellipse(b.x, b.y, 24 * b.s, 9 * b.s, 0, 0, Math.PI * 2); g.stroke(); }
      g.globalAlpha = 1;
    }
  }

  /** Neon 3D: the charge bar over a charging human (the rest of a body is drawn in 3D). @param {any} st */
  function drawCharge3d(st) {
    for (const p of st.players) {
      if (!(p.charge > 0)) continue;
      const top = P(p.x, p.y, 98), s = top.s;
      if (top.d <= 0) continue;
      g.fillStyle = "rgba(0,0,0,.5)"; g.fillRect(top.x - 22 * s, top.y + 10 * s, 44 * s, 5 * s);
      g.fillStyle = p.charge >= 1 ? GOLD : "#ff8a3d"; g.fillRect(top.x - 22 * s, top.y + 10 * s, 44 * s * p.charge, 5 * s);
    }
  }

  /** Arrows on the screen edge pointing at phones' players who are off-camera, kept clear of the scoreboard.
   * @param {any} st @param {number} k HUD scale */
  function edgeArrows(st, k) {
    const hud = [{ x0: 0, y0: 0, x1: (16 + 300 + 8) * k, y1: (12 + 44 + 24 + 8) * k }];
    for (const p of st.players) {
      if (p.ai) continue;
      const q = P(p.x, p.y, 40);
      if (q.d <= 0) continue;
      const a = edgeArrow(q, view, 26, hud);
      if (!a) continue;
      g.save(); g.translate(a.x, a.y); g.rotate(a.angle);
      g.fillStyle = p.color || INK; g.beginPath(); g.moveTo(14, 0); g.lineTo(-8, -10); g.lineTo(-8, 10); g.closePath(); g.fill();
      g.restore();
      g.fillStyle = INK; g.font = `700 12px ${FONT}`; g.textAlign = "center";
      g.fillText(safeName(p.name, 8), a.x - Math.cos(a.angle) * 22, a.y - Math.sin(a.angle) * 22 + 4);
    }
  }

  /** Minimap bottom-centre: the whole pitch, everyone, the ball and the camera's view box. @param {any} st */
  function radar(st) {
    const w = 150, h = 94, x0 = W / 2 - w / 2, y0 = H - h - 14;
    const Pt = st.pitch, sx = w / Pt.w, sy = h / Pt.h;
    g.fillStyle = RADAR.bg; g.beginPath(); roundRectPath(g, x0 - 6, y0 - 6, w + 12, h + 12, 8); g.fill();
    g.strokeStyle = RADAR.line; g.lineWidth = 1; g.strokeRect(x0, y0, w, h);
    g.beginPath(); g.moveTo(x0 + w / 2, y0); g.lineTo(x0 + w / 2, y0 + h); g.stroke();
    const [vx0, vx1] = r3 ? r3.visibleX() : [0, Pt.w];
    g.fillStyle = RADAR.view;
    g.fillRect(x0 + Math.max(0, vx0) * sx, y0, (Math.min(Pt.w, vx1) - Math.max(0, vx0)) * sx, h);
    for (const p of st.players) {
      g.fillStyle = TEAM[p.side] || INK; g.beginPath(); g.arc(x0 + p.x * sx, y0 + p.y * sy, p.ai ? 2.5 : 3.5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = (KIT[p.side] || KIT.red).edge; g.lineWidth = 1; g.stroke(); // thin contrasting outline
      if (!p.ai && p.color) { g.strokeStyle = p.color; g.lineWidth = 1.5; g.stroke(); }
    }
    for (const kp of st.keepers || []) { g.fillStyle = KEEPER_KIT[kp.team]; g.beginPath(); g.arc(x0 + kp.x * sx, y0 + kp.y * sy, 2.5, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = "#fff"; g.beginPath(); g.arc(x0 + st.ball.x * sx, y0 + st.ball.y * sy, 2.2, 0, Math.PI * 2); g.fill();
  }

  // ---------- HUD (screen space) ----------

  /** Scoreboard pill, top-left (broadcast style). @param {any} st */
  function scoreboard(st) {
    const w = 300, x = 16, y = 12, mid = x + w / 2;
    pill(x, y, w, 44, "rgba(0,0,0,.6)");
    g.textAlign = "center"; g.textBaseline = "middle"; g.font = `800 20px ${FONT}`;
    teamText(`${teamName("red")} ${st.score.red}`, mid - 100, y + 23, "red");
    teamText(`${st.score.blue} ${teamName("blue")}`, mid + 100, y + 23, "blue");
    const mr = meterOf(st.style, "red"), mb = meterOf(st.style, "blue");
    if (mr !== null) styleBar(x + 8, y + 50, 128, mr, "red", false);
    if (mb !== null) styleBar(x + w - 8 - 128, y + 50, 128, mb, "blue", true);
    const golden = st.golden;
    g.font = `700 ${golden ? 14 : 18}px ${MONO}`;
    g.fillStyle = golden ? `rgba(255,216,74,${0.6 + 0.4 * Math.sin(clock * 6)})` : INK;
    g.fillText(golden ? "GOLDEN" : fmtClock(st.clock), mid, y + 24);
    g.textBaseline = "alphabetic";
  }

  /** Team text in its kit colour with a thin contrasting outline (dark rim for the dark HUD).
   * @param {string} text @param {number} x @param {number} y @param {string} team */
  function teamText(text, x, y, team) {
    const k = KIT[team];
    if (!k) { g.fillStyle = INK; g.fillText(text, x, y); return; }
    g.lineJoin = "round"; g.lineWidth = 3; g.strokeStyle = k.edge; g.strokeText(text, x, y);
    g.fillStyle = k.fill; g.fillText(text, x, y);
  }

  /** A style meter as a strip of street tape: a dark track, masking tape filled to the meter with hazard
   * stripes, torn ends. @param {number} x @param {number} y @param {number} w @param {number} v 0–100
   * @param {string} team @param {boolean} rtl fills from the right */
  function styleBar(x, y, w, v, team, rtl) {
    const h = 12, f = meterFill(v) * w, full = v >= 100;
    g.save();
    g.fillStyle = "rgba(0,0,0,.6)"; g.beginPath(); roundRectPath(g, x - 2, y - 2, w + 4, h + 4, 3); g.fill();
    if (f > 0.5) {
      const fx = rtl ? x + w - f : x;
      g.beginPath(); g.rect(fx, y, f, h); g.clip();
      g.fillStyle = full ? "#ffe83e" : "#e9dc9a"; g.fillRect(fx, y, f, h);
      g.strokeStyle = "rgba(20,20,20,.55)"; g.lineWidth = 3;
      for (let sx = fx - h; sx < fx + f + h; sx += 10) { g.beginPath(); g.moveTo(sx, y + h); g.lineTo(sx + h, y); g.stroke(); }
      g.fillStyle = (KIT[team] || KIT.red).fill; // kit-colour end cap
      g.fillRect(rtl ? x + w - 4 : fx, y, 4, h);
    }
    g.restore();
    g.font = `800 9px ${MONO}`; g.textAlign = rtl ? "right" : "left"; g.fillStyle = INK;
    g.fillText("STYLE", rtl ? x + w : x, y + h + 11);
  }

  /** Gamebreaker: a desaturated look and a pulsing edge glow in the team's colour (slow, no hard flashes).
   * @param {{ team: string }} gb */
  function gamebreakerLook(gb) {
    const w = W, h = H;
    g.globalCompositeOperation = "source-over";
    const pulse = reduced() ? 0.45 : 0.45 + 0.15 * Math.sin(clock * 3);
    const edge = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.38, w / 2, h / 2, Math.max(w, h) * 0.75);
    const c = GLOW[gb.team] || "#ffffff";
    edge.addColorStop(0, "rgba(0,0,0,0)"); edge.addColorStop(1, hexA(c, pulse));
    g.fillStyle = edge; g.fillRect(0, 0, w, h);
  }

  /** @param {string} hex #rrggbb @param {number} a */
  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  /** GAMEBREAKER plate with the time left, top centre. @param {{ team: string, left: number }} gb */
  function gamebreakerBanner(gb) {
    const left = Math.max(0, Number(gb.left) || 0), label = `GAMEBREAKER  ${left.toFixed(1)}s`;
    g.font = `900 24px ${STREET}`; g.textAlign = "center";
    const w = g.measureText(label).width + 44, x = W / 2 - w / 2, y = 12;
    g.save(); g.translate(W / 2, y + 20); g.rotate(-0.03); g.translate(-W / 2, -(y + 20));
    g.fillStyle = "#e9dc9a"; g.fillRect(x, y, w, 40);
    g.fillStyle = hexA(GLOW[gb.team] || "#ffffff", 0.9); g.fillRect(x, y + 36, w, 4);
    g.fillStyle = "#16161a"; g.textBaseline = "middle"; g.fillText(label, W / 2, y + 19); g.textBaseline = "alphabetic";
    g.restore();
  }

  /** Street-type pop-ups at world positions, fading over about a second. */
  function drawPopups() {
    const k = hudScale(W, H), rm = reduced();
    for (const p of pops.list) {
      const q = P(p.x, p.y, 70);
      if (q.d <= 0) continue;
      const look = popupLook(p), size = 46 * p.size * k;
      g.save();
      g.globalAlpha = look.alpha;
      g.translate(q.x, q.y - (rm ? 0 : look.rise) - 30 * k + p.dy * k);
      g.rotate(p.angle); const sc = rm ? 1 : look.scale; g.scale(sc, sc);
      g.font = `italic 900 ${size}px ${STREET}`; g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
      g.lineWidth = size * 0.28; g.strokeStyle = "#0a0a10"; g.strokeText(p.text, 3, 4);
      g.lineWidth = size * 0.16; g.strokeStyle = "#fff"; g.strokeText(p.text, 0, 0);
      g.fillStyle = p.color; g.fillText(p.text, 0, 0);
      g.restore();
    }
    g.globalAlpha = 1; g.textBaseline = "alphabetic";
  }

  /** Street Events pre-match: the mode switch and its one-line explainer (TRICK on a phone flips it). @param {any} st */
  function modePanel(st) {
    const street = st.mode === "street", y = H * 0.8;
    g.textAlign = "center"; g.textBaseline = "middle";
    const pills = [["CLASSIC", !street, INK], ["STREET EVENTS", street, "#ff9a3d"]];
    g.font = `900 24px ${STREET}`;
    const widths = pills.map((p) => g.measureText(String(p[0])).width + 44), gap = 16, total = widths.reduce((a, b) => a + b, 0) + gap;
    let x = W / 2 - total / 2;
    pills.forEach((p, i) => {
      const on = p[1];
      pill(x, y - 20, widths[i], 40, on ? String(p[2]) : "rgba(255,255,255,.08)");
      g.fillStyle = on ? "#10121a" : DIM; g.fillText(String(p[0]), x + widths[i] / 2, y + 1);
      x += widths[i] + gap;
    });
    g.fillStyle = street ? INK : DIM; g.font = `700 17px ${FONT}`;
    g.fillText(street ? "Every ~45 s an EVENT hits the arena: BLACKOUT · METEOR SHOWER · BIG GOALS" : "Plain Couch Cup: no events.", W / 2, y + 40);
    g.fillStyle = DIM; g.font = `600 14px ${MONO}`;
    g.fillText("press TRICK on a phone to change the mode", W / 2, y + 64);
    g.textBaseline = "alphabetic";
  }

  /** Street Events on the TV: the 3-2-1 announcement banner, then a plate with the time left. @param {any} st */
  function eventHud(st) {
    const ev = st.ev, live = st.phase === "play" || st.phase === "golden";
    if (st.mode === "street" && !ev && live && !st.gamebreaker) { // idle: a small tag so the mode is always on the TV
      g.font = `800 13px ${MONO}`; g.textAlign = "center"; g.fillStyle = "rgba(255,154,61,.8)"; g.fillText("STREET EVENTS", W / 2, 28);
    }
    if (!ev || !live) return;
    const look = EVENT_LOOK[/** @type {keyof typeof EVENT_LOOK} */ (ev.kind)] || EVENT_LOOK.blackout, name = EV_LABEL[/** @type {keyof typeof EV_LABEL} */ (ev.kind)] || String(ev.kind).toUpperCase();
    if (ev.stage === "warn") {
      const left = Math.max(0, Number(ev.left) || 0), t = Math.min(1, (3 - left) / 0.25);
      const pulse = reduced() ? 1 : 1 + 0.04 * Math.sin(clock * 14);
      banner(`${name}!`, look.color, (0.7 + 0.3 * t) * pulse, "#10121a", H * 0.3);
      g.textAlign = "center"; g.font = `900 70px ${STREET}`; g.fillStyle = INK;
      g.fillText(String(Math.max(1, Math.ceil(left))), W / 2, H * 0.3 + 86);
      g.font = `700 22px ${FONT}`; g.fillStyle = INK; g.fillText(look.line, W / 2, H * 0.3 + 124);
      return;
    }
    const left = Math.max(0, Number(ev.left) || 0), label = `${name}  ${Math.ceil(left)}s`, y = st.gamebreaker ? 62 : 12;
    g.font = `900 22px ${STREET}`; g.textAlign = "center";
    const w = g.measureText(label).width + 40, x = W / 2 - w / 2;
    g.fillStyle = "rgba(10,12,20,.82)"; g.fillRect(x, y, w, 34);
    g.fillStyle = look.color; g.fillRect(x, y + 31, w * Math.max(0, Math.min(1, left / (ev.dur || 20))), 3);
    g.fillStyle = look.color; g.textBaseline = "middle"; g.fillText(label, W / 2, y + 16); g.textBaseline = "alphabetic";
  }

  /** @param {any} st */
  function pickOverlay(st) {
    g.fillStyle = "rgba(6,12,7,.8)"; g.fillRect(0, 0, W, H);
    g.textAlign = "center"; g.fillStyle = INK; g.font = `900 44px ${FONT}`;
    g.fillText("PICK YOUR TEAM", W / 2, H * 0.22);
    g.fillStyle = DIM; g.font = `600 18px ${MONO}`;
    g.fillText(`stick ◀ ${teamName("red")}  ·  ${teamName("blue")} ▶     tap any other button when ready`, W / 2, H * 0.22 + 40);
    // countdown ring
    const cx = W / 2, cy = H * 0.5, left = Math.max(0, st.pickLeft);
    g.strokeStyle = "rgba(255,255,255,.15)"; g.lineWidth = 8; g.beginPath(); g.arc(cx, cy, 44, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = GOLD; g.beginPath(); g.arc(cx, cy, 44, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, left / Math.max(1, pickMax))); g.stroke();
    g.fillStyle = INK; g.font = `800 30px ${FONT}`; g.textBaseline = "middle"; g.fillText(String(Math.ceil(left)), cx, cy + 1);
    g.textBaseline = "alphabetic";
    roster(st, "red", W * 0.25);
    roster(st, "blue", W * 0.75);
    modePanel(st);
  }

  /** @param {any} st @param {"red" | "blue"} side @param {number} x */
  function roster(st, side, x) {
    const y0 = H * 0.42;
    g.textAlign = "center"; g.font = `900 32px ${FONT}`;
    teamText(teamName(side), x, y0, side);
    g.font = `600 22px ${FONT}`;
    const humans = st.players.filter((/** @type {any} */ p) => p.side === side && !p.ai);
    humans.forEach((/** @type {any} */ p, /** @type {number} */ i) => {
      g.fillStyle = p.ready ? INK : DIM;
      g.fillText(`${p.ready ? "✓ " : ""}${safeName(p.name, 12)}`, x, y0 + 44 + i * 34);
    });
    // lobby bots (docs/16 §3): team members with no body, always ready
    (st.bots || []).filter((/** @type {any} */ b) => b.side === side).forEach((/** @type {any} */ b, /** @type {number} */ i) => {
      g.fillStyle = INK;
      g.fillText(`✓ ${safeName(b.name, 12)} · BOT`, x, y0 + 44 + (humans.length + i) * 34);
    });
  }

  /** @param {string} text @param {string} color @param {number} scale @param {string} [edge] contrasting outline @param {number} [y] */
  function banner(text, color, scale, edge, y = H / 2) {
    g.save(); g.translate(W / 2, y); g.scale(scale, scale);
    g.textAlign = "center"; g.font = `900 80px ${FONT}`;
    g.fillStyle = "rgba(0,0,0,.45)"; g.fillText(text, 4, 4);
    if (edge) { g.lineJoin = "round"; g.lineWidth = 7; g.strokeStyle = edge; g.strokeText(text, 0, 0); }
    g.fillStyle = color; g.fillText(text, 0, 0);
    g.restore();
  }

  /** GOAL! (unless the stinger clip is playing), the scorer's name, and the SIUU prompt for a human scorer. @param {any} st */
  function goalBanner(st) {
    const lg = st.lastGoal;
    const clip = stingers.playing("goal");
    if (!clip) banner("GOAL!", TEAM[lg && lg.team] || INK, Math.min(1, 0.5 + goalT / BANNER_IN * 0.5), (KIT[lg && lg.team] || KIT.red).edge, H * 0.2);
    const who = lg && st.players.find((/** @type {any} */ p) => p.id === lg.scorer);
    if (!who) return;
    const y = clip ? H * 0.78 : H * 0.2 + 52; // under the clip's band
    g.textAlign = "center"; g.fillStyle = INK; g.font = `700 28px ${FONT}`;
    const label = who.ai ? `#${who.number}` : safeName(who.name, 12);
    g.fillText(`${label}${who.side !== lg.team ? " (own goal)" : ""}`, W / 2, y);
    if (!who.ai && who.side === lg.team && st.celebrate && !st.celebrate.siuu && siuuT <= 0) { // the scorer's phone says it too
      g.font = `800 20px ${MONO}`; g.fillStyle = GOLD;
      g.fillText("DOUBLE-TAP PASS: SIUU!", W / 2, y + 34);
    }
  }

  /** @param {any} st */
  function fulltimeCard(st) {
    const r = st.result || { winner: "draw", red: st.score.red, blue: st.score.blue };
    g.fillStyle = "rgba(6,12,7,.8)"; g.fillRect(0, 0, W, H);
    g.textAlign = "center"; g.fillStyle = DIM; g.font = `700 18px ${MONO}`; g.fillText("FULL TIME", W / 2, H / 2 - 90);
    banner(r.winner === "draw" ? "DRAW" : `${teamName(r.winner)} WINS`, TEAM[r.winner] || INK, 1, (KIT[r.winner] || KIT.red).edge);
    g.textAlign = "center"; g.fillStyle = INK; g.font = `800 40px ${FONT}`;
    g.fillText(`${r.red} – ${r.blue}`, W / 2, H / 2 + 60);
    g.fillStyle = DIM; g.font = `600 15px ${MONO}`; g.fillText("returning to lobby…", W / 2, H / 2 + 96);
  }

  /** @param {string} text */
  function toast(text) {
    text = text.slice(0, 40); // measure what is drawn
    g.font = `700 20px ${FONT}`; g.textAlign = "center";
    const w = Math.min(W - 32, g.measureText(text).width + 40);
    pill(W / 2 - w / 2, H - 166, w, 42, "rgba(0,0,0,.65)"); // above the radar
    g.fillStyle = INK; g.fillText(text, W / 2, H - 138);
  }

  // ---------- primitives ----------

  /** @param {number} x @param {number} y @param {number} w @param {number} h @param {string} fill */
  function pill(x, y, w, h, fill) {
    g.fillStyle = fill; g.beginPath(); roundRectPath(g, x, y, w, h, h / 2); g.fill();
  }
  /** @param {number} sec */
  function fmtClock(sec) { const t = Math.ceil(sec); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; }

  let warned = false;
  /** Before a frame that will draw: while the GPU still has MAX_IN_FLIGHT of our frames queued, give it a moment instead of queueing one more (pace.js). */
  function pace() { if (use3d && r3 && r3.gpuBehind?.(performance.now())) waitMs(WAIT_MS, () => performance.now()); }
  function frame() {
    raf = requestAnimationFrame(frame); // re-arm first: one bad frame must not freeze the screen
    try {
      if (!perf) { pace(); draw(); }
      else if (perf.gate(performance.now())) { pace(); perf.frameStart(performance.now()); draw(); perf.frameEnd(); } // a frame the cap skips never waits
    } catch (err) { if (!warned) { warned = true; console.error("couch cup render", err); } }
  }
  raf = requestAnimationFrame(frame);

  return {
    render(s) {
      if (!s || !s.pitch) return;
      const cue = phaseCue(latest, s);
      if (cue) stingers.play(cue);
      if (!latest || latest.phase !== s.phase) { // a new phase: time it, and feed / freeze / drop the replay clip
        phaseAt = clock; confetti = false;
        if (s.phase === "celebrate") { // the goal: the buffer plus this first state (ball in the net) becomes the clip
          buffer.push(s, performance.now() / 1000);
          clip = buffer.freeze(s.celebrate?.team || s.lastGoal?.team || "red"); plan = null;
        } else if (s.phase === "kickoff" || s.phase === "pick") { buffer.clear(); clip = null; plan = null; }
      }
      if (s.phase === "play" || s.phase === "golden") buffer.push(s, performance.now() / 1000);
      if (s.ev && s.ev.m) { // a fresh meteor in the sky: one falling whistle
        for (const m of s.ev.m) { const key = `${m.x},${m.y}`; if (!heard.has(key)) { heard.add(key); if (heard.size > 24) heard.delete(/** @type {string} */ (heard.values().next().value)); sfx.play({ t: "meteorfall" }); } }
      }
      if (use3d && r3 && latest && (s.phase === "play" || s.phase === "golden" || s.phase === "kickoff")) r3.onState(latest, s); // lunges, receives, catches
      prev = latest; latest = s;
      tLatest = performance.now();
    },
    onEvent(e) {
      if (!e || typeof e !== "object") return;
      sfx.play(e.t === "siuu" ? { ...e, spoken: speaker.available || !!siuuClip } : e);
      if (audioOn() && !(siuuPlaying || (siuuClip && e.t === "siuu"))) commentary.onEvent(e, latest);
      if (use3d && r3 && latest) r3.onEvent(e, latest);
      const pp = popupFromEvent(e, latest);
      if (pp) pops.add(pp);
      const P = courtDims(latest);
      if (e.t === "kick") parts.burst(e.x, e.y, "#fff", 6 + Math.round(e.power / 100), 180, 0.4, Math.random);
      else if (e.t === "pass") parts.burst(e.x, e.y, "#fff", 4, 120, 0.3, Math.random);
      else if (e.t === "tackle") parts.burst(e.x, e.y, "#c9b98a", 6, 140, 0.35, Math.random);
      else if (e.t === "steal") { kick(3); parts.burst(e.x, e.y, "#fff", 8, 200, 0.4, Math.random); }
      else if (e.t === "siuu") siuu();
      else if (e.t === "meteor") { // Street Events: a blast (the 3D flash / ring / scorch is neon3d's)
        kick(7);
        parts.burst(e.x, e.y, "#ffb347", 26, 360, 0.75, Math.random); parts.burst(e.x, e.y, "#ff5a1a", 16, 220, 0.9, Math.random); parts.burst(e.x, e.y, "#fff3c4", 8, 480, 0.4, Math.random);
      }
      else if (e.t === "gamebreaker") { if (e.on === true) stingers.play("gamebreaker"); }
      else if (e.t === "post") { kick(7); parts.burst(e.x, e.y, GOLD, 10, 260, 0.45, Math.random); }
      else if (e.t === "save") { kick(5); parts.burst(e.x, e.y, TEAM_FX[e.team] || INK, 12, 220, 0.5, Math.random); }
      else if (e.t === "goal") {
        kick(14); goalT = 0; cheer = 2.5;
        stingers.play("goal");
        ripple = { side: e.team === "red" ? "right" : "left", t: RIPPLE_LEN };
        parts.burst(e.team === "red" ? P.w - 10 : 10, P.h / 2, TEAM_FX[e.team] || INK, 40, 420, 1.1, Math.random);
        parts.burst(e.team === "red" ? P.w - 10 : 10, P.h / 2, GOLD, 20, 360, 1.1, Math.random);
      } else if (e.t === "whistle") flash = FLASH_LEN;
    },
    resize() { fit(); },
    unmount() { gone = true; if (perf) { perf.dispose(); perf = null; } if (r3) { r3.dispose(); r3 = null; } use3d = false; cancelAnimationFrame(raf); siuuClip?.stop(); commentary.stop(); sfx.stop(); music.dispose(); stingers.destroy(); if (canvas.parentNode) canvas.parentNode.removeChild(canvas); },
  };
}
