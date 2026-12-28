// A stand-in AudioContext and document for the music tests: what is connected, what plays, and every automation call on a
// gain. The clock only moves when a test moves it.
export function fakeAudio() {
  const nodes = [], sources = [];
  const param = (value) => {
    const log = [];
    return { value, log, cancelScheduledValues() { log.length = 0; }, setTargetAtTime(v) { this.value = v; }, setValueAtTime(v, t) { this.value = v; log.push(["set", v, t]); }, linearRampToValueAtTime(v, t) { log.push(["ramp", v, t]); } };
  };
  const node = (extra) => { const n = { to: null, connected: true, connect(d) { this.to = d; this.connected = true; }, disconnect() { this.connected = false; }, ...extra }; nodes.push(n); return n; };
  const ac = {
    currentTime: 0, state: "running", destination: { name: "out" }, resumed: 0,
    createGain: () => node({ gain: param(1) }),
    createBufferSource: () => { const n = node({ buffer: null, loop: false, loopStart: 0, loopEnd: 0, at: null, offset: null, stopped: false, start(when, from) { this.at = when; this.offset = from; }, stop() { this.stopped = true; } }); sources.push(n); return n; },
    decodeAudioData: (data) => Promise.resolve({ data }),
    resume() { this.resumed++; return Promise.resolve(); },
  };
  const listeners = new Set();
  const doc = {
    hidden: false,
    addEventListener(_ev, fn) { listeners.add(fn); },
    removeEventListener(_ev, fn) { listeners.delete(fn); },
    hide(hidden) { this.hidden = hidden; for (const fn of listeners) fn(); },
    count: () => listeners.size,
  };
  return { ac, nodes, sources, doc };
}
