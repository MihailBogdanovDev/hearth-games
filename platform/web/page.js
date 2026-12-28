// @ts-check
// What the big-screen page does only on the website (docs/38 §4-§6): its socket to the tab host, the start screen
// and room messages (#start in the page), the ask before leaving, and the "Hearth was updated" note.

import { tabSocket, shouldWarnLeave, deployed } from "./socket.js";
import { HOST } from "./events.js";

/** state -> [heading, text, button]; only `error` shows the host's own message instead */
const SCREENS = /** @type {Record<string, [string, string, string]>} */ ({
  idle: ["", "Party games for one big screen. Your phones are the controllers.", "Start a room"],
  opening: ["", "Opening your room…", ""],
  error: ["", "", "Try again"],
  asleep: ["Room asleep", "Nobody was playing, so the room went to sleep.", "Wake it up"],
  taken: ["", "This room is open in another tab", "Use this tab"],
});
const UPDATED = "Back Alley Arcade was updated. Reload to get it; your room stays.";

export const pageSocket = () => tabSocket({
  makeWorker: () => /** @type {import('./socket.js').HostWorker} */ (/** @type {unknown} */ (new Worker("/platform/web/worker.js", { type: "module" }))),
  // wrapped, not passed: with storage blocked, merely reading window.sessionStorage throws
  storage: { getItem: (k) => sessionStorage.getItem(k), setItem: (k, v) => sessionStorage.setItem(k, v) },
});

/** The deployed site's hash, or null. */
const siteHash = () => fetch("/build.json", { cache: "no-store" })
  .then((r) => (r.ok ? r.json() : null)).then((j) => (typeof j?.site === "string" ? j.site : null)).catch(() => null);

/**
 * @param {{ socket: ReturnType<typeof tabSocket>, MSG: Record<string, string>,
 *   players: () => { connected?: boolean, bot?: boolean }[], startSound: () => void, shut: (state: string) => void }} o shut: the start panel is up, showing `state`
 */
export function mountTabPage({ socket, MSG, players, startSound, shut }) {
  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const panel = $("start"), btn = $("startBtn");

  let shown = "idle";
  /** @param {string} state @param {string} [message] */
  function show(state, message) {
    shown = state;
    const [head, text, action] = SCREENS[state];
    $("startHead").textContent = head;
    $("startMsg").textContent = (state === "error" && message) || text;
    btn.textContent = action;
    btn.hidden = !action;
    $("startHow").hidden = state !== "idle";
    panel.classList.remove("done");
    const box = $("startState"); // words too long for the sign get a slab of its inside to scroll in
    box.classList.remove("long");
    box.classList.toggle("long", box.scrollHeight > box.clientHeight + 1);
    shut(state);
    if (action) btn.focus();
  }

  socket.on(HOST.STATE, ({ state, message }) => { if (SCREENS[state]) show(state, message); }); // "open": ROOM closes the panel
  socket.on(MSG.ROOM, () => panel.classList.add("done"));
  const loaded = siteHash();
  btn.addEventListener("click", async () => {
    startSound();
    if (shown === "asleep") {
      show("opening"); // no second click while we look
      // a tab that slept may run an old worker: nobody is in the room, and the kept key reopens it after the reload
      if (await deployed(loaded, siteHash, 2000) && socket.hasRoom) return location.reload();
    }
    socket.start();
  });
  btn.addEventListener("keydown", (e) => { if (e.repeat) e.preventDefault(); }); // a held Enter must not repeat "Try again"
  addEventListener("beforeunload", (e) => {
    if (!socket.connected || !shouldWarnLeave(players())) return;
    e.preventDefault();
    e.returnValue = true; // older browsers ask only for this
  });

  socket.on(MSG.GAME_OVER, async () => {
    const [was, now] = await Promise.all([loaded, siteHash()]);
    if (was && now && was !== now) $("verBanner").textContent = UPDATED;
  });

  if (socket.hasRoom) socket.start(); else show("idle");
}
