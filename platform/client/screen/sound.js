// @ts-check
// The big screen's one sound switch: it makes and wakes window.__hearthAudio, and Off silences everything the page can play.
// Off suspends that context, sets window.__hearthMuted (every game checks it, spoken voice too) and cuts speech already running.

const KEY = "hearth_sound";

/**
 * @param {{ button: any, onChange: () => void, win?: any, doc?: any }} o onChange: sound was turned on or off
 */
export function createSoundSwitch({ button, onChange, win = globalThis, doc = globalThis.document }) {
  const stored = () => { try { return win.localStorage.getItem(KEY); } catch { return null; } }; // storage may be blocked
  const store = (/** @type {string} */ v) => { try { win.localStorage.setItem(KEY, v); } catch { /* blocked: not remembered */ } };
  let on = false, off = false, muted = false; // muted: the flag is ours to take back (a test's own `true` stays)

  function turnOn() {
    try {
      win.__hearthAudio = win.__hearthAudio || new (win.AudioContext || win.webkitAudioContext)();
      win.__hearthAudio.resume()?.catch?.(() => {});
    } catch { /* no Web Audio: the label, the choice and the mute flag still follow the press */ }
    on = true;
    button.textContent = "🔊 On";
    onChange();
  }
  function turnOff() {
    on = false; off = true;
    if (win.__hearthMuted !== true) { win.__hearthMuted = true; muted = true; }
    try { win.__hearthAudio?.suspend()?.catch?.(() => {}); } catch { /* a closed context is quiet already */ }
    try { win.speechSynthesis?.cancel(); } catch { /* nothing to cut */ }
    button.textContent = "🔇 Off";
    onChange();
  }
  const unmute = () => { off = false; if (muted) { muted = false; win.__hearthMuted = false; } };

  button.addEventListener("click", () => {
    if (on) { store("off"); turnOff(); return; }
    store("on"); unmute(); turnOn();
  });
  const choice = stored();
  if (choice === "off") turnOff();
  const remembered = choice === "on";
  // any click will do for a remembered "on" (the browser wants one before any sound), and to wake a context the system
  // suspended (a Mac asleep) while sound is on
  const wake = (/** @type {any} */ e) => {
    if (off || e?.target === button) return; // the button does its own
    const ac = win.__hearthAudio;
    if (on ? ac && ac.state !== "running" : remembered) turnOn();
  };
  doc.addEventListener("click", wake, true);
  doc.addEventListener("visibilitychange", () => { if (on && !doc.hidden) wake(null); });
  return {
    /** The website's start button: sound on and remembered, unless the player has turned it off. */
    start() { if (!off) { store("on"); turnOn(); } },
  };
}
