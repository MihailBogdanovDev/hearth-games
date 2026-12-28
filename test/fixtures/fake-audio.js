// A stand-in AudioContext and <audio> element for the music and sound-switch tests: what is connected, what plays,
// and every automation call on a gain. The clock only moves when a test moves it.
export function fakeAudio({ reject = null } = {}) {
  const elements = [], nodes = [], sources = [];
  const param = (value) => {
    const log = [];
    return { value, log, cancelScheduledValues() { log.length = 0; }, setTargetAtTime(v) { this.value = v; }, setValueAtTime(v, t) { this.value = v; log.push(["set", v, t]); }, linearRampToValueAtTime(v, t) { log.push(["ramp", v, t]); } };
  };
  const node = (extra) => { const n = { to: null, connected: true, connect(d) { this.to = d; this.connected = true; }, disconnect() { this.connected = false; }, ...extra }; nodes.push(n); return n; };
  const ac = {
    currentTime: 0, state: "running", destination: { name: "out" },
    createGain: () => node({ gain: param(1) }),
    createMediaElementSource: (el) => node({ el }),
    createBufferSource: () => { const n = node({ buffer: null, loop: false, loopStart: 0, loopEnd: 0, started: null, stopped: false, start(when, from) { this.started = from; }, stop() { this.stopped = true; } }); sources.push(n); return n; },
    decodeAudioData: (data) => Promise.resolve({ data }),
    resume() { this.state = "running"; return Promise.resolve(); },
    suspend() { this.state = "suspended"; return Promise.resolve(); },
  };
  const state = { reject };
  const makeAudio = () => {
    const el = {
      src: "", paused: true, currentTime: 0, loop: false, preload: "", plays: 0, loads: 0,
      play() {
        this.plays++;
        if (state.reject) return Promise.reject(Object.assign(new Error("no"), { name: state.reject }));
        this.paused = false; this.onplaying?.(); return Promise.resolve();
      },
      pause() { this.paused = true; },
      load() { this.loads++; },
      removeAttribute() { this.src = ""; },
    };
    elements.push(el);
    return el;
  };
  const listeners = new Map();
  const doc = {
    hidden: false,
    addEventListener(ev, fn) { (listeners.get(ev) || listeners.set(ev, new Set()).get(ev)).add(fn); },
    removeEventListener(ev, fn) { listeners.get(ev)?.delete(fn); },
    fire(ev, e = {}) { for (const fn of [...(listeners.get(ev) || [])]) fn(e); },
    count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
  const playing = () => elements.filter((e) => !e.paused);
  return { ac, elements, nodes, sources, makeAudio, doc, playing, state };
}
