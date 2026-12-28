// @ts-check
// The back alley as a Picture (docs/40 §6): one plain view in, clicks out, drawn by three.js. The page loads this lazily; everything heavy is
// fetched only once WebGL2 is known to be there. What must be read or pressed is also on the page: the code, the players, a button on every poster.

import { arrange } from "../lobby/plain.js";
import { createTags, TAGS_CSS } from "./tags.js";
import { createPace } from "./pace.js";

/** @typedef {import('../lobby/view.js').LobbyView} LobbyView */
/** @typedef {import('../lobby/plain.js').Picture} Picture */

const FONTS = ["400 40px Monoton", "400 40px Bungee", "700 20px Rajdhani"], FONT_MS = 1000;
const MAX_RATIO = 2, MAX_PIXELS = 2560 * 1440;
const RUN_MS = 1200; // a game never waits longer for the last one through the door
const COARSE = 680; // lines: a picture with fewer shows no QR a phone can read, so the page lays the real ones over it
const LONGEST = 0.1; // seconds the clocks go on in one picture: at 10 a second they still keep the time
const LONG_AGO = 1e6; // seconds: the lights were switched off long before the page opened

const CSS = `
  .alley { position:absolute; inset:0; overflow:hidden; background:#0e0a1e; }
  .alley canvas { position:absolute; inset:0; display:block; width:100%; height:100%; }
  ${TAGS_CSS}
  .alley .unseen { position:absolute; width:1px; height:1px; margin:-1px; padding:0; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
  .alley .plainqr { position:absolute; box-sizing:border-box; padding:7px; background:#fff; pointer-events:none; }
  .alley .poster { position:absolute; padding:0; border:0; border-radius:3px; background:none; cursor:pointer; }
  .alley .poster:focus-visible { outline:4px solid #46e3e8; outline-offset:2px; }
  .alley .poster[aria-pressed=true] { box-shadow:0 0 0 4px #fff2dc, 0 0 26px 6px #ffb43b; }
`;

/** @param {string} tag @param {Record<string, any>} [props] @returns {any} */
const make = (tag, props) => Object.assign(document.createElement(tag), props);

/**
 * Resolves once the first frame is drawn. Rejects, with nothing left on the page or the graphics card, without WebGL2, when the context is lost or drawing
 * fails before that, and when `signal` calls it off. It waits as long as `root` has no size or the tab is hidden: `signal` is the way out.
 * @param {HTMLElement} root an empty box; the alley fills it
 * @param {{ reducedMotion: boolean, viewer: boolean, signal?: AbortSignal }} opts the signal counts only until the alley is mounted; after that there is dispose()
 * @returns {Promise<Picture>}
 */
export async function mountAlley(root, { reducedMotion, viewer, signal }) {
  signal?.throwIfAborted();
  const canvas = make("canvas");
  const context = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: true, stencil: false, powerPreference: "high-performance" }); // the Comic look smooths its own picture
  if (!context) throw new Error("the alley needs WebGL2");

  let mounted = false, lost = false, gone = false, frame = 0;
  /** @type {(() => void)[]} */ const undo = []; // how to take away what is there, the newest last
  function dispose() {
    if (gone) return;
    gone = true; rest();
    for (const f of undo.reverse()) f();
  }
  let rested = 0; // since when nothing is drawn
  const rest = () => { cancelAnimationFrame(frame); frame = 0; rested ||= performance.now(); };
  /** @type {Record<string, ((id: string, block?: boolean) => void)[]>} */ const handlers = { game: [], kick: [], lost: [], slow: [] };
  const emit = (/** @type {string} */ ev, /** @type {string} */ id, /** @type {boolean} */ block = false) => { for (const fn of handlers[ev]) fn(id, block); };
  /** @type {(why: any) => void} */ let fail = () => {};
  const failed = /** @type {Promise<never>} */ (new Promise((_, no) => { fail = no; }));
  failed.catch(() => {}); // it may fail while nobody waits for it
  /** It cannot draw any more: before the first frame that is a failed mount, later the page hears of it. @param {any} why */
  function stop(why) {
    if (lost || gone) return;
    lost = true; rest();
    if (mounted) emit("lost", ""); else fail(why);
  }
  const onLost = (/** @type {any} */ e) => { e.preventDefault(); stop(new Error("the graphics context was lost")); };
  const onAbort = () => fail(signal?.reason);
  undo.push(() => context.getExtension("WEBGL_lose_context")?.loseContext());
  canvas.addEventListener("webglcontextlost", onLost); undo.push(() => canvas.removeEventListener("webglcontextlost", onLost));
  signal?.addEventListener("abort", onAbort);
  try {
    const picture = await build();
    mounted = true;
    return picture;
  } catch (err) { dispose(); throw err; } finally { signal?.removeEventListener("abort", onAbort); }

  /** @returns {Promise<Picture>} */
  async function build() {
    let lettered = false;
    const fonts = Promise.all(FONTS.map((f) => document.fonts.load(f))).then(() => { lettered = true; }, () => {});
    const lettering = Promise.race([fonts, new Promise((ok) => setTimeout(ok, FONT_MS))]);
    // three.js alone first: two imports at once that share its top-level await run too early in Safari up to 26.x (WebKit bug 242740)
    await Promise.race([failed, import("./three.js")]);
    const [{ THREE }, { createComic }, { buildScene }, { createCrew }] = await Promise.race([failed, Promise.all([import("./three.js"), import("./comic.js"), import("./scene.js"), import("./crew.js"), lettering])]);
    if (context.isContextLost()) throw new Error("the graphics context was lost");
    const renderer = new THREE.WebGLRenderer({ canvas, context });
    undo.push(() => renderer.dispose());
    renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping; renderer.info.autoReset = false;
    const comic = createComic({ renderer });
    undo.push(() => comic.dispose());
    const alley = buildScene(THREE, { viewer });
    undo.push(() => {
      renderer.properties?.get(alley.wet.material).uniforms?.dfgLUT?.value?.dispose(); // three.js's own table for every renderer: it would hold on to this one
      alley.dispose();
    });
    const crew = createCrew({ kit: alley.kit, comic, place: alley, reduced: reducedMotion, onReady: () => { dirty = true; } });
    undo.push(() => crew.dispose());
    comic.patchScene(alley.scene); alley.wet.sealed();

    // ---------- the page's part ----------
    const box = make("div", { className: "alley" }), style = make("style", { textContent: CSS });
    const codeEl = make("div", { id: "code", className: "unseen" }), posters = make("div"), qrs = make("div"), tags = createTags({ viewer, onKick: (id, block) => emit("kick", id, block) });
    undo.push(() => tags.dispose());
    canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", "A back alley at night. At its end, the Back Alley Arcade.");
    box.style.visibility = "hidden"; // until there is a picture; it has its size all the same
    box.append(canvas, codeEl, qrs, tags.root, posters);
    root.append(style, box); undo.push(() => { style.remove(); box.remove(); });
    /** @type {Map<string, any>} */ const buttons = new Map();
    /** For scripts/alley-shots.js, which asks for it in the address. */
    const diagnostics = /[?&]alley-shots\b/.test(globalThis.location?.search ?? "") ? { alley, renderer, comic, crew, spent: 0, step: 0, hold: false, sharp: 0 } : null;
    if (diagnostics) { /** @type {any} */ (globalThis).__alley = diagnostics; undo.push(() => { delete /** @type {any} */ (globalThis).__alley; }); }
    const standDown = () => { for (const b of buttons.values()) b.setAttribute("aria-pressed", "false"); };

    // ---------- drawing ----------
    let W = 0, H = 0, R = 0, clock = 0, last = 0, asked = 0, sharp = 1, paused = false, on = false, since = LONG_AGO, door = 0;
    let dirty = true, seen = ""; // something changed since the last frame; the last view
    const pace = createPace(), foot = new THREE.Vector3(), rows = alley.spots.map((s) => (s[1] > 3 ? 0 : 1));
    /** @type {(() => void) | null} */ let first = null;
    /** @type {(() => void) | null} */ let left = null; // who waits for everyone to be inside
    function resize() {
      const w = root.clientWidth, h = root.clientHeight;
      if (!w || !h) return;
      const r = Math.min(MAX_RATIO, globalThis.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (w * h))) * sharp;
      if (w === W && h === H && r === R) return;
      W = w; H = h; R = r;
      renderer.setPixelRatio(r); renderer.setSize(w, h, false);
      alley.fit(w, h); alley.wet.resize(Math.floor(w * r), Math.floor(h * r));
      placePosters();
    }
    /** The box in the picture of two corners in the world. @param {any[]} corners @param {any} s its style */
    function over(corners, s) {
      const [a, b] = corners.map((v) => v.clone().project(alley.camera)).map((v) => [(v.x * 0.5 + 0.5) * W, (0.5 - v.y * 0.5) * H]);
      s.left = `${a[0].toFixed(1)}px`; s.top = `${a[1].toFixed(1)}px`; s.width = `${(b[0] - a[0]).toFixed(1)}px`; s.height = `${(b[1] - a[1]).toFixed(1)}px`;
    }
    /** The real QRs, where the drawn ones are too coarse or cannot be drawn. */
    function plainQrs() {
      const want = on && (alley.signs.plain || H * R < COARSE) ? alley.signs.qrs() : [];
      while (qrs.children.length > want.length) qrs.children[qrs.children.length - 1].remove();
      want.forEach(({ url, corners }, i) => {
        const img = qrs.children[i] ?? make("img", { className: "plainqr", alt: "" });
        if (img.src !== url) img.src = url;
        over(corners, img.style);
        if (!qrs.children[i]) qrs.append(img);
      });
    }
    /** Each button over its poster. */
    function placePosters() {
      if (!W || viewer) return;
      alley.scene.updateMatrixWorld(); alley.camera.updateMatrixWorld();
      for (const { id, corners } of alley.posters()) {
        const s = buttons.get(id)?.style;
        if (s) over(corners, s);
      }
    }
    const may = () => !gone && !lost && !paused && !document.hidden;
    /** Where a place on the ground is in the picture. @param {number} x @param {number} z */
    const onScreen = (x, z) => { foot.set(x, 0, z).project(alley.camera); return [(foot.x * 0.5 + 0.5) * W, (0.5 - foot.y * 0.5) * H]; };
    const TOE = 0.6; // metres: a tag begins in front of the feet
    /** The code, the QRs and the games in the picture: the buttons at a name keep off them. */
    const signs = () => Object.values(alley.signs.areas()).map((/** @type {any[]} */ corners) => {
      const at = corners.map((v) => foot.copy(v).project(alley.camera).clone()), x = at.map((v) => (v.x * 0.5 + 0.5) * W), y = at.map((v) => (0.5 - v.y * 0.5) * H);
      return { l: Math.min(...x), r: Math.max(...x), t: Math.min(...y), b: Math.max(...y) };
    });
    /** Names at the spots: under the feet of who stands there, else where they will be. @param {number} dt */
    function names(dt) {
      const bodies = crew.cast.bodies(), away = crew.cast.away();
      tags.place(W, H, alley.spots.map(([x, z]) => onScreen(x, z + TOE)), rows, (id) => {
        const b = bodies.find((q) => q.playerId === id && q.mode === "stand"), seat = crew.cast.seat(id);
        if (seat < 0 || away) return { kind: "none", x: 0, y: 0, seat };
        const [x, y] = b ? onScreen(b.x, b.z + TOE) : onScreen(alley.spots[seat][0], alley.spots[seat][1] + TOE);
        return { kind: "spot", x, y, seat };
      }, dt, signs);
    }
    function wake() {
      if (!may() || frame) return;
      if (rested) { const s = (performance.now() - rested) / 1000; if (s > 1) crew.cast.step(s); } // whoever was on the way is there by now
      rested = last = asked = 0;
      frame = requestAnimationFrame(draw);
    }
    function draw(/** @type {number} */ now) {
      frame = 0;
      if (!may()) return;
      const { skip, ratio, giveUp } = pace.frame(asked ? Math.max(0, now - asked) / 1000 : 0, dirty || since < 3 || !!first || crew.busy());
      asked = now; sharp = diagnostics?.sharp || ratio; dirty = false;
      if (giveUp && mounted) emit("slow", "");
      if (skip) { if (may() && !frame) frame = requestAnimationFrame(draw); return; }
      const dt = last ? Math.min(LONGEST, Math.max(0, (now - last) / 1000)) : 0; // after a rest it goes on where it was
      last = now; clock += dt; since += dt;
      try { paint(dt); } catch (err) {
        stop(err);
        if (mounted) throw err; // the page hears "lost", and the console says why
        return;
      }
      if (may() && !frame) frame = requestAnimationFrame(draw);
    }
    /** Draw once more before the browser shows what is there. */
    function now() { if (may() && frame) { cancelAnimationFrame(frame); draw(last); } }
    function paint(/** @type {number} */ dt) {
      resize(); // here and not in a ResizeObserver: it must also notice another screen's sharpness
      if (!W) return;
      const t0 = performance.now();
      renderer.info.reset();
      const { cast } = crew;
      const live = (/** @type {number} */ s) => { crew.step(s); door += ((cast.open() ? 1 : 0) - door) * (1 - Math.exp(-s * 16)); };
      if (!diagnostics?.hold) live(dt); else for (; diagnostics.step > 1e-3; diagnostics.step -= 1 / 60) { live(1 / 60); names(1 / 60); }
      alley.swing(door < 0.004 ? 0 : door);
      const comer = cast.bodies().find((b) => b.mode === "in" && b.z < 9);
      alley.cat.look(comer ? [comer.x, comer.z] : null);
      alley.tick({ t: clock, since, on, reduced: reducedMotion }, dt);
      crew.light(reducedMotion ? Number(on) : Math.max(0, Math.min(1, on ? since - 0.5 : 1 - since * 5)));
      names(dt); plainQrs();
      alley.wet.draw(renderer, alley.camera, reducedMotion ? 0 : clock);
      comic.begin(); comic.draw(alley.scene, alley.camera); comic.finish(W, H); crew.drawn();
      if (left && cast.inside()) left();
      if (diagnostics) diagnostics.spent += (performance.now() - t0 - diagnostics.spent) * 0.05;
      if (!first) return;
      if (context.isContextLost()) throw new Error("the graphics context was lost"); // it drew nothing, and the event is still to come
      box.style.visibility = "";
      first(); first = null;
    }
    const onHidden = () => { if (document.hidden) { rest(); release(); } else wake(); };
    document.addEventListener("visibilitychange", onHidden); undo.push(() => document.removeEventListener("visibilitychange", onHidden));
    undo.push(() => { buttons.clear(); for (const l of Object.values(handlers)) l.length = 0; });

    /** @param {LobbyView} view */
    function games(view) {
      alley.signs.setGames(view.games, !!view.code);
      if (viewer) return;
      const shown = alley.posters().map(({ id }) => /** @type {any} */ (view.games.find((g) => g.id === id)));
      for (const id of [...buttons.keys()]) if (!shown.some((g) => g.id === id)) buttons.delete(id);
      arrange(posters, shown.map((g) => {
        let b = buttons.get(g.id);
        if (!b) {
          b = make("button", { type: "button", className: "poster" });
          b.setAttribute("aria-pressed", "false");
          const made = b, point = () => alley.signs.point(g.id), away = () => alley.signs.point("");
          b.addEventListener("click", () => { standDown(); made.setAttribute("aria-pressed", "true"); emit("game", g.id); }); // too few players: the server says why it will not start
          b.addEventListener("pointerenter", point); b.addEventListener("focus", point); b.addEventListener("pointerleave", away); b.addEventListener("blur", away);
          buttons.set(g.id, b);
        }
        b.title = g.title;
        b.setAttribute("aria-label", [g.name, g.content === "family" ? "" : g.content, g.players, g.note, g.online ? "online" : ""].filter(Boolean).join(", "));
        return b;
      }));
      placePosters();
    }

    /** Nobody waits for a picture that is not drawn. */
    const release = () => left?.();
    undo.push(release);
    const drawn = new Promise((ok) => { first = () => ok(undefined); });
    wake();
    if (!lettered) void fonts.then(() => { if (!gone && lettered) { alley.signs.redraw(); tags.measure(); } });
    await Promise.race([failed, drawn]);

    return {
      update(view) {
        if (gone) return;
        const now = JSON.stringify(view);
        if (now === seen) return;
        seen = now; dirty = true;
        codeEl.textContent = view.code;
        const { signs } = alley;
        signs.setCode(view.code); signs.setWifi(view.wifiQr, view.ssid); signs.setQr(view.qr);
        games(view);
        tags.update(view.players); crew.update(view.players);
      },
      react(playerId, id) { if (may()) crew.react(playerId, id); }, // while nobody looks nothing piles up
      standDown,
      setLights(want, { instant = false } = {}) {
        if (gone || (want === on && !(instant && since < alley.signs.settle))) return;
        on = want; since = !instant ? 0 : on ? alley.signs.settle : LONG_AGO; dirty = true;
        if (instant) queueMicrotask(now); // the frame that was just drawn is not on the screen yet
      },
      leaveForGame() {
        if (gone) return Promise.resolve();
        crew.leave();
        if (!may() || crew.cast.inside()) return Promise.resolve();
        return new Promise((ok) => {
          const t = setTimeout(() => left?.(), RUN_MS), others = left;
          left = () => { clearTimeout(t); left = null; others?.(); ok(undefined); };
        });
      },
      comeBack() { standDown(); if (!gone) crew.comeBack(); },
      pause() { paused = true; rest(); release(); },
      resume() { paused = false; wake(); },
      dispose,
      on(event, fn) {
        if (gone) return;
        handlers[event].push(fn);
        if (event === "lost" && lost) queueMicrotask(() => { if (!gone) fn(""); }); // it was lost before anyone listened
      },
    };
  }
}
