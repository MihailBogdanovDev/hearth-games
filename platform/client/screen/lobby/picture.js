// @ts-check
// Which picture the lobby shows (docs/40 §4 "No 3D", §6). The plain lobby is mounted whenever no alley stands, so that both know the room; while the
// alley loads it stays out of sight for a moment, then shows. It is itself a Picture, so the page treats it like any other. It knows no socket.

/** @typedef {import('./view.js').LobbyView} LobbyView */
/** @typedef {import('./plain.js').Picture} Picture */

const WAIT_MS = 1500; // the longest the code and the QR are out of sight once there is a room
const FADE_MS = 300;
const LEAVE_MS = 1200;

/**
 * @param {{ root: HTMLElement, plain: () => Picture, alley: (box: HTMLElement, signal: AbortSignal) => Promise<Picture>, prefer: "alley" | "plain",
 *   reducedMotion?: boolean, onShow?: (kind: "dark" | "plain" | "alley") => void, onFallback?: (why: "failed" | "slow") => void }} o
 *   root: where the alley's boxes go; plain: mounts the plain lobby; onShow: what is to be on view; onFallback: it went plain by itself
 * @returns {Picture & { showAlley: () => void }}
 */
export function createPicture({ root, plain, alley, prefer, reducedMotion = false, onShow = () => {}, onFallback = () => {} }) {
  let mode = prefer;
  /** @type {Picture | null} */ let flat = null;
  /** @type {Picture | null} */ let scene = null;
  /** @type {HTMLElement | null} */ let box = null;
  /** @type {AbortController | null} */ let loading = null;
  /** @type {LobbyView | null} */ let view = null;
  let lights = false, away = false, paused = false, gone = false, returned = false, losses = 0, shown = "";
  let seen = false; // this room's code has been lit on the screen: a picture that comes now is lit from its first frame (docs/40 §3)
  let left = WAIT_MS, since = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */ let waiting;
  /** @type {ReturnType<typeof setTimeout> | undefined} */ let fading;
  /** @type {Record<string, ((id: string, block?: boolean) => void)[]>} */ const handlers = { game: [], kick: [] };

  const wire = (/** @type {Picture} */ p) => { for (const ev of /** @type {const} */ (["game", "kick"])) p.on(ev, (id, block) => { for (const fn of handlers[ev]) fn(id, block); }); };
  const feed = (/** @type {Picture} */ p) => { if (view) p.update(view); p.setLights(lights, { instant: seen }); };
  const mark = () => { if (lights && !away && (shown === "plain" || shown === "alley")) seen = true; };
  function mountPlain() {
    clearTimeout(fading); fading = undefined;
    if (flat) return;
    flat = plain();
    wire(flat); feed(flat);
  }
  function dropPlain() { clearTimeout(fading); fading = undefined; flat?.dispose(); flat = null; }

  /** The wait for the alley counts only while the tab is looked at. */
  function hold() {
    if (waiting === undefined) return;
    clearTimeout(waiting); waiting = undefined;
    left = Math.max(0, left - (Date.now() - since));
  }
  function wait() {
    if (waiting !== undefined || !view?.code || document.hidden || paused || away) return;
    since = Date.now();
    waiting = setTimeout(() => { waiting = undefined; left = 0; settle(); }, left);
  }
  const onHidden = () => { if (document.hidden) hold(); else settle(); };
  document.addEventListener("visibilitychange", onHidden);

  /** Put on view what should be there now. */
  function settle() {
    if (gone || paused) return;
    let kind = /** @type {"dark" | "plain" | "alley"} */ ("plain");
    if (scene) {
      kind = "alley";
      hold();
      if (flat && fading === undefined) { if (reducedMotion) dropPlain(); else fading = setTimeout(dropPlain, FADE_MS); }
    } else {
      mountPlain();
      if (mode === "alley" && (!view?.code || left > 0)) { kind = "dark"; wait(); }
    }
    if (kind !== shown) onShow(/** @type {"dark" | "plain" | "alley"} */ (shown = kind));
    mark();
  }

  /** Take the alley down, or call off the one on its way. */
  function release() {
    loading?.abort(); loading = null;
    scene?.dispose(); scene = null;
    box?.remove(); box = null;
  }
  /** @param {"failed" | "slow"} why */
  function fall(why) {
    release(); hold();
    mode = "plain";
    settle();
    onFallback(why);
  }

  function load() {
    if (gone || paused || away || scene || loading || mode !== "alley") return;
    const call = loading = new AbortController();
    const el = document.createElement("div");
    el.className = "alleybox";
    root.append(el);
    alley(el, call.signal).then((made) => {
      if (loading !== call) { made.dispose(); el.remove(); return; } // called off, and it came all the same
      loading = null; scene = made; box = el;
      wire(made);
      made.on("lost", () => {
        if (scene !== made) return;
        release();
        if (++losses > 1) return fall("failed");
        left = WAIT_MS;
        settle(); load();
      });
      made.on("slow", () => { if (scene === made) fall("slow"); });
      feed(made);
      if (returned) made.comeBack();
      returned = false;
      settle();
    }, (err) => {
      el.remove();
      if (loading !== call) return;
      loading = null;
      console.warn("the alley would not load:", err);
      fall("failed");
    });
  }

  settle(); load();

  const each = (/** @type {(p: Picture) => void} */ fn) => { if (flat) fn(flat); if (scene) fn(scene); };
  return {
    update(next) { if (gone) return; view = next; each((p) => p.update(next)); settle(); },
    react(playerId, id) { each((p) => p.react(playerId, id)); },
    setLights(on) {
      lights = on;
      if (!on) seen = false; // a shut room: the next one stutters on again
      each((p) => p.setLights(on));
      mark();
    },
    leaveForGame() {
      away = true; hold();
      const there = scene;
      if (!there) { // still on its way: it will be built again for the lobby. The page must not stay dark while the game loads
        release(); left = 0; settle();
        return Promise.resolve();
      }
      /** @type {ReturnType<typeof setTimeout> | undefined} */ let timer;
      const late = new Promise((ok) => { timer = setTimeout(ok, LEAVE_MS); });
      return Promise.race([there.leaveForGame().catch(() => {}), late]).then(() => { clearTimeout(timer); });
    },
    comeBack() {
      if (gone) return;
      away = false;
      if (!scene) returned = true;
      each((p) => p.comeBack());
      load(); settle();
    },
    standDown() { each((p) => p.standDown?.()); },
    // a game is running: the scene is taken down and its memory freed (docs/40 §6)
    pause() {
      if (gone) return;
      paused = true; hold(); release(); flat?.pause();
      if (lights) seen = true; // back from a game the alley is lit already
      if (shown !== "dark") onShow(/** @type {"dark"} */ (shown = "dark")); // nothing of the alley is left to call it "alley"
    },
    resume() {
      if (gone) return;
      if (paused) left = WAIT_MS; // after a game; after one that never showed, what was on view stays
      paused = false; flat?.resume(); load(); settle();
    },
    showAlley() { if (gone) return; mode = "alley"; losses = 0; left = 0; load(); },
    dispose() {
      if (gone) return;
      gone = true; hold(); release(); dropPlain();
      document.removeEventListener("visibilitychange", onHidden);
      handlers.game.length = handlers.kick.length = 0;
    },
    on(event, fn) { handlers[event].push(fn); },
  };
}
