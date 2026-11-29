// @ts-check
// Couch Cup commentary (#217): spoken play-by-play in a street-football voice. Pure parts first
// (line bank, line picking, the priority queue with cooldowns, event → line mapping), then a thin
// speechSynthesis speaker. Family content: playground slang only, no real people, clubs or brands.

export const NAME_CAP = 16;

/** Line bank. {name} = a player's name; lines with {name} are skipped when there is none.
 * {a} {b} = the score. @type {Record<string, string[]>} */
export const LINES = {
  kickoff: [
    "And we are underway in the cage!", "Whistle goes, ball rolls, let's play some street football!",
    "Kickoff! Tight court, big dreams!", "Here we go, everything on the line!",
    "The ball is live, mind the walls!", "Game on! Bring the noise!",
  ],
  golden: [
    "Sudden death! Next goal takes it all!", "Golden goal time! Nobody blink!",
    "It's all level, and the next one wins it!",
  ],
  chain: [
    "Lovely passing, they are playing keep-ball!", "One touch, two touch, that is slick!",
    "They are stringing it together now!", "Pass, pass, pass, they are dancing round them!",
    "That is team play, right there!", "The ball is zipping around the cage!",
  ],
  shot: [
    "He lets fly!", "Oh, that is hit hard!", "Shot! Here it comes!", "Have a go!",
    "{name} swings the boot!", "Powerful strike!", "That one is on its way!",
  ],
  save: [
    "Great save!", "The keeper stands tall!", "Denied! What a stop!", "Safe hands in goal!",
    "Kept out! The glove says no!", "Wall of gloves, nothing gets past!", "Superb stop from the keeper!",
  ],
  goal: [
    "GOAL! What a finish by {name}!", "{name} scores! Unbelievable!", "It's in! {name} buries it!",
    "Goal for {name}! The cage goes wild!", "{name} with the strike! Nets are bulging!",
    "Back of the net! {name} does it!", "Boom! {name} finds the corner!",
    "GOAL! Who needs a keeper anyway!", "What a goal! Stand up and shout!", "That is in! Pure street magic!",
    "GOOOAL! The crowd is on its feet!",
  ],
  siuu: [
    "SIUUU! The whole cage joins in!", "There it is, the SIUU! Arms wide and a big smile!",
    "{name} lets out the SIUUU and the crowd erupts!", "Feet planted, chest out, SIUUU!",
    "Now that is a celebration! SIUUU!",
  ],
  near: [
    "So close! Just wide!", "Oh, that missed by a whisker!", "Inches away from glory!",
    "Wide! He'll be dreaming about that one!", "Off the frame! So unlucky!",
    "Just past the post, what a chance!", "That was begging to go in!",
  ],
  throw: [
    "The keeper rolls it out.", "Quick throw from the keeper, here they go again.",
    "Keeper launches it up the court.", "Hands to the ball, and they start again.",
  ],
  fulltime: [
    "Full time! What a match that was! {a} to {b}!", "That is the final whistle! {a} to {b}, take a bow!",
    "It's all over! The score finishes {a} to {b}!", "Time! A proper battle in the cage, {a} to {b}!",
  ],
  // street flavoured: tricks, skills, walls, Gamebreaker
  stepover: [
    "Step-over! He's twisted him up!", "Oh, the feet on {name}! Step-over!",
    "He shows him the step-over and he's gone!", "Fancy feet! The defender is dizzy!",
    "Scissors, scissors, and away!",
  ],
  rainbow: [
    "Rainbow flick! Over the head!", "{name} lifts it over, that is cheeky!",
    "Ohhh, the rainbow! Straight over the top!", "Flick it up, over he goes! Pure style!",
    "What a rainbow! That is street football!",
  ],
  dragback: [
    "Drag-back! He's left him standing!", "Pulls it back, spins away! So smooth!",
    "{name} drags it back, defender goes the wrong way!", "Stops dead, then turns! Brilliant!",
  ],
  panna: [
    "Panna! He's nutmegged him!", "Through the legs! That is a panna!", "{name} with the panna! Disrespectful, in a fun way!",
    "Ohhh, the nutmeg! The crowd loves it!", "Between the legs! Absolute panna!", "He's done him! Panna!",
  ],
  juggle: [
    "Look at that, he's juggling it!", "{name} keeps it up, keepy-uppy!", "Showboating with the juggle!",
    "Ball on a string, he's playing with it!", "Up, up, and still up, what control!",
  ],
  skinned: [
    "He's been skinned! Left for dead!", "Beaten like a drum! Skinned!", "The defender is skinned, he's in the clear!",
    "Skinned! He's gone past like he wasn't there!", "That man is skinned, and the crowd knows it!",
    "He has gone round him with ease!",
  ],
  wallpass: [
    "Off the wall and away!", "Wall pass! The cage is his team mate!", "One-two with the wall! Clever!",
    "He bounces it off the fence and picks it up! Street smart!", "Using the cage! That is how you do it!",
    "Wall pass, and he's through!",
  ],
  gamebreaker: [
    "GAMEBREAKER! The court is on fire!", "He's got the Gamebreaker, this is going to be wild!",
    "Gamebreaker unlocked! Hold on to your seats!", "It's Gamebreaker time! Everything goes!",
    "Gamebreaker is live, defenders beware!",
  ],
};

/** Categories whose lines are street flavoured (tricks, walls, Gamebreaker). */
export const STREET_CATS = ["stepover", "rainbow", "dragback", "panna", "juggle", "skinned", "wallpass", "gamebreaker"];

/** @returns {{ total: number, street: number }} */
export function countLines() {
  let total = 0, street = 0;
  for (const [k, v] of Object.entries(LINES)) { total += v.length; if (STREET_CATS.includes(k)) street += v.length; }
  return { total, street };
}

/** A player name made safe to speak: control chars out, trimmed, capped at 16. Null if nothing is left.
 * @param {any} n @returns {string | null} */
export function speakName(n) {
  if (typeof n !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const s = n.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, NAME_CAP).trim();
  return s || null;
}

/** Pick a line from a category: never the one spoken last for that category, `{name}` lines only when
 * a name is known. @param {string} cat @param {() => number} rng @param {Map<string, string>} last
 * @param {{ name?: string | null, a?: number, b?: number }} [v] @returns {string | null} */
export function pickLine(cat, rng, last, v = {}) {
  const all = LINES[cat];
  if (!all) return null;
  let pool = v.name ? all : all.filter((l) => !l.includes("{name}"));
  if (!pool.length) pool = all;
  const prev = last.get(cat);
  if (pool.length > 1) pool = pool.filter((l) => l !== prev);
  const raw = pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
  last.set(cat, raw);
  return raw.replace(/\{name\}/g, v.name || "the striker").replace(/\{a\}/g, String(v.a ?? 0)).replace(/\{b\}/g, String(v.b ?? 0));
}

/** Pick a baked clip from a manifest category: never the one played last for that category.
 * @param {Record<string, { id: string, file: string, dur: number }[]> | null | undefined} lines @param {string} cat
 * @param {() => number} rng @param {Map<string, string>} last @returns {{ id: string, file: string, dur: number } | null} */
export function pickClip(lines, cat, rng, last) {
  const all = lines && lines[cat];
  if (!Array.isArray(all) || !all.length) return null;
  const prev = last.get("clip:" + cat);
  let pool = all.length > 1 ? all.filter((c) => c.id !== prev) : all;
  if (!pool.length) pool = all;
  const c = pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
  last.set("clip:" + cat, c.id);
  return c;
}

/** Baked categories with no TTS bank of their own speak this old category when the clip is missing. */
export const TTS_FALLBACK = { equaliser: "goal", fulltime_red: "fulltime", fulltime_blue: "fulltime" };

/** Category defaults: priority (higher first), cooldown (s before the same category may speak again),
 * ttl (s a queued line stays worth saying), hype 0..1 (voice energy). */
export const CATS = {
  kickoff: { pri: 4, cd: 3, ttl: 5, hype: 0.5 }, golden: { pri: 5, cd: 3, ttl: 6, hype: 0.7 },
  chain: { pri: 2, cd: 8, ttl: 2, hype: 0.4 }, shot: { pri: 2, cd: 4, ttl: 1.5, hype: 0.6 },
  save: { pri: 3, cd: 3, ttl: 2.5, hype: 0.7 }, goal: { pri: 6, cd: 1, ttl: 8, hype: 1 },
  near: { pri: 3, cd: 4, ttl: 3, hype: 0.7 }, throw: { pri: 1, cd: 10, ttl: 2, hype: 0.2 },
  fulltime: { pri: 7, cd: 1, ttl: 10, hype: 0.8 },
  equaliser: { pri: 6, cd: 1, ttl: 8, hype: 1 }, fulltime_red: { pri: 7, cd: 1, ttl: 10, hype: 0.8 },
  fulltime_blue: { pri: 7, cd: 1, ttl: 10, hype: 0.8 }, siuu: { pri: 6, cd: 1, ttl: 6, hype: 1 },
  stepover: { pri: 2, cd: 6, ttl: 2.5, hype: 0.6 }, rainbow: { pri: 3, cd: 6, ttl: 3, hype: 0.8 },
  dragback: { pri: 2, cd: 6, ttl: 2.5, hype: 0.6 }, panna: { pri: 3, cd: 6, ttl: 3, hype: 0.9 },
  juggle: { pri: 2, cd: 8, ttl: 3, hype: 0.5 }, skinned: { pri: 3, cd: 6, ttl: 3, hype: 0.8 },
  wallpass: { pri: 3, cd: 6, ttl: 3, hype: 0.7 }, gamebreaker: { pri: 5, cd: 5, ttl: 5, hype: 1 },
};

/** Pacing (FIFA / TV style): big moments always speak (subject to their own cd); every other ("minor") line needs
 * MIN_GAP s of silence since the last line finished AND at most one minor line a MINOR_WINDOW s, then a chance roll. */
export const BIG_CATS = ["goal", "equaliser", "fulltime", "fulltime_red", "fulltime_blue", "siuu", "golden", "gamebreaker", "kickoff"];
export const MIN_GAP = 4, MINOR_WINDOW = 8, SHOT_HOLD = 0.7;
/** Chance a minor event is voiced at all. */
export const CHANCE = { shot: 0.35, stepover: 0.5, rainbow: 0.5, dragback: 0.5, panna: 0.5, juggle: 0.5, skinned: 0.5, wallpass: 0.4, throw: 0.15, near: 1, save: 1, chain: 1 };
/** Tricks and skinned share one group cooldown. */
export const SKILL_CATS = ["stepover", "rainbow", "dragback", "panna", "juggle", "skinned"];
export const SKILL_CD = 15;
export const CHAIN_AT = 6;

/** The queue: priorities, per-category cooldowns, expiry, a hard cap, and one line at a time.
 * Times are seconds from any monotonic clock. */
export function createQueue(max = 3, gap = 0.35) {
  /** @type {{ cat: string, text: string, clip?: string, dur?: number, pri: number, at: number, ttl: number, hype: number }[]} */
  let items = [];
  /** @type {Map<string, number>} */ const spokeAt = new Map();
  let busy = false, free = 0;
  return {
    get size() { return items.length; },
    get busy() { return busy; },
    /** Queue a line unless its category is cooling down. @returns {boolean} accepted */
    push(/** @type {{ cat: string, text: string, clip?: string, dur?: number }} */ line, /** @type {number} */ now) {
      const c = /** @type {any} */ (CATS)[line.cat];
      if (!c) return false;
      const t = spokeAt.get(line.cat);
      if (t !== undefined && now - t < c.cd) return false;
      if (items.some((i) => i.cat === line.cat)) return false; // one pending per category
      items.push({ cat: line.cat, text: line.text, clip: line.clip, dur: line.dur, pri: c.pri, at: now, ttl: c.ttl, hype: c.hype });
      if (items.length > max) { // drop the least valuable (lowest priority, then oldest)
        items.sort((a, b) => b.pri - a.pri || b.at - a.at);
        items.length = max;
      }
      return true;
    },
    /** The next line to speak, or null while busy / empty. Marks it as speaking. */
    take(/** @type {number} */ now) {
      items = items.filter((i) => now - i.at <= i.ttl);
      if (busy || now < free || !items.length) return null;
      items.sort((a, b) => b.pri - a.pri || a.at - b.at);
      const it = /** @type {NonNullable<typeof items[0]>} */ (items.shift());
      busy = true; spokeAt.set(it.cat, now);
      return it;
    },
    /** The line finished (or was abandoned). */
    done(/** @type {number} */ now) { busy = false; free = now + gap; },
    clear() { items = []; busy = false; },
  };
}

/** Rank English voices: Daniel/Samantha-class local voices first. Pure. @param {{ name: string, lang: string, localService?: boolean }[]} voices */
export function pickVoice(voices) {
  const en = (voices || []).filter((v) => v && typeof v.lang === "string" && /^en([-_]|$)/i.test(v.lang));
  if (!en.length) return null;
  const prefer = ["daniel", "samantha", "alex", "karen", "moira", "rishi", "tessa"];
  const score = (/** @type {any} */ v) => {
    const i = prefer.findIndex((p) => String(v.name).toLowerCase().includes(p));
    return (v.localService ? 10 : 0) + (/en[-_](US|GB)/i.test(v.lang) ? 5 : 0) + (i >= 0 ? 8 - i : 0) - (/novelty|whisper|bad|bells|boing|organ|zarvox|trinoids|cellos|jester/i.test(v.name) ? 50 : 0);
  };
  return [...en].sort((a, b) => score(b) - score(a))[0];
}

/** Voice settings for a line: hype raises rate and pitch. @param {number} hype */
export function voiceFor(hype) {
  const h = Math.max(0, Math.min(1, hype));
  return { rate: 1.05 + 0.2 * h, pitch: 1.05 + 0.2 * h, volume: 1 };
}

/** Thin speechSynthesis wrapper; a no-op when the API is absent (tests, other browsers). */
export function createSpeaker() {
  const g = /** @type {any} */ (globalThis);
  const ss = g.speechSynthesis, U = g.SpeechSynthesisUtterance;
  const available = !!(ss && U && typeof ss.speak === "function");
  /** @type {any} */ let voice = null, voiceTried = false;
  return {
    available,
    /** @param {string} text @param {number} hype @param {() => void} onEnd @param {{ rate?: number, pitch?: number }} [opts] */
    speak(text, hype, onEnd, opts = {}) {
      if (!available) { onEnd(); return; }
      try {
        if (!voiceTried || !voice) { voice = pickVoice(ss.getVoices ? ss.getVoices() : []); voiceTried = !!voice; }
        const u = new U(text), v = voiceFor(hype);
        u.rate = opts.rate ?? v.rate; u.pitch = opts.pitch ?? v.pitch; u.volume = v.volume; u.lang = "en-US";
        if (voice) { u.voice = voice; u.lang = voice.lang; }
        u.onend = onEnd; u.onerror = onEnd;
        ss.speak(u);
      } catch { onEnd(); }
    },
    cancel() { try { if (available) ss.cancel(); } catch { /* ignore */ } },
  };
}

/** Event → line mapping around a queue. `speak(text, hype, onEnd)` is injected (tests pass a fake).
 * With `clips()` returning a voice manifest's `lines` (voice.js) and `playClip(id, hype, onEnd)`, baked clips are picked by id
 * and TTS is only the fallback for categories the manifest lacks. `cancel` must silence both.
 * @param {{ rng?: () => number, speak: (text: string, hype: number, onEnd: () => void) => void, cancel?: () => void, now?: () => number,
 *   onSpeaking?: (speaking: boolean) => void, clips?: () => (Record<string, { id: string, file: string, dur: number }[]> | null),
 *   playClip?: (id: string, hype: number, onEnd: () => void) => void }} o */
export function createCommentator(o) {
  const rng = o.rng || Math.random, now = o.now || (() => performance.now() / 1000);
  const q = createQueue();
  /** @type {Map<string, string>} */ const last = new Map();
  /** @type {{ by?: string, team?: string, power: number, t: number } | null} */ let shot = null;
  /** @type {{ by?: string, team?: string } | null} */ let touch = null;
  let chain = { team: /** @type {string | undefined} */ (undefined), n: 0, t: -99 };
  let speakingSince = -1;
  let spoke = 0, gen = 0, limit = 9;
  let lastEnd = -99, lastMinor = -99, lastSkill = -99;
  /** A hard shot waits SHOT_HOLD s so the outcome (save, goal, woodwork, near miss) is called instead.
   * @type {{ name: string | null, t: number } | null} */ let hold = null;

  /** @param {any} st @param {string | undefined} id */
  const player = (st, id) => (st && Array.isArray(st.players) ? st.players.find((/** @type {any} */ p) => p.id === id) : undefined);

  /** @param {string} cat @param {{ name?: string | null, a?: number, b?: number }} [v] */
  function say(cat, v) {
    const t = now();
    const c = /** @type {any} */ (CATS)[cat];
    if (!c) return;
    if (!BIG_CATS.includes(cat)) {
      if (q.busy || q.size || t - lastEnd < MIN_GAP || t - lastMinor < MINOR_WINDOW) return;
      if (SKILL_CATS.includes(cat) && t - lastSkill < SKILL_CD) return;
      if (rng() >= (/** @type {any} */ (CHANCE)[cat] ?? 1)) return;
    }
    const clip = o.playClip ? pickClip(o.clips?.(), cat, rng, last) : null;
    if (clip) { q.push({ cat, text: clip.id, clip: clip.id, dur: clip.dur }, t); return; }
    const text = pickLine(/** @type {any} */ (TTS_FALLBACK)[cat] || cat, rng, last, v);
    if (text) q.push({ cat, text }, t);
  }

  function pump() {
    const t = now();
    if (q.busy && speakingSince >= 0 && t - speakingSince > limit) finish(); // an onend that never came
    const it = q.take(t);
    if (!it) return;
    if (!BIG_CATS.includes(it.cat)) { lastMinor = t; if (SKILL_CATS.includes(it.cat)) lastSkill = t; }
    speakingSince = t; spoke++; limit = it.clip ? Math.max(9, (it.dur || 0) + 3) : 9;
    o.onSpeaking?.(true);
    let ended = false;
    const mine = gen; // a late onend from a cancelled line must not end the next one
    const end = () => { if (!ended && mine === gen) { ended = true; finish(); } };
    if (it.clip && o.playClip) o.playClip(it.clip, it.hype, end); else o.speak(it.text, it.hype, end);
  }
  function release() {
    if (hold && now() - hold.t >= SHOT_HOLD) { const h = hold; hold = null; say("shot", { name: h.name }); }
  }
  function finish() { lastEnd = now(); q.done(lastEnd); speakingSince = -1; o.onSpeaking?.(false); }

  return {
    get spoken() { return spoke; },
    get queued() { return q.size; },
    get speaking() { return q.busy; },
    /** @param {any} e @param {any} [st] latest state, for names and score */
    onEvent(e, st) {
      if (!e || typeof e !== "object") return;
      release();
      const t = now();
      const who = player(st, e.by), name = speakName(who && who.name), team = who && who.side;
      switch (e.t) {
        case "whistle":
          if (e.kind === "kickoff") { chain.n = 0; say("kickoff"); }
          else if (e.kind === "golden") say("golden");
          else if (e.kind === "fulltime") {
            const a = st?.score?.red, b = st?.score?.blue; // red = Red, blue = Blue
            say(typeof a === "number" && typeof b === "number" && a !== b ? (a > b ? "fulltime_red" : "fulltime_blue") : "fulltime", { a, b });
          }
          else if (e.kind === "goalkick" && shot && t - shot.t < 3.5) { hold = null; say("near"); shot = null; }
          break;
        case "kick":
          touch = { by: e.by, team }; chain.n = 0;
          if (e.power >= 800) { shot = { by: e.by, team, power: e.power, t }; hold = { name, t }; }
          break;
        case "pass":
          touch = { by: e.by, team };
          chain = chain.team === team && t - chain.t < 3 ? { team, n: chain.n + 1, t } : { team, n: 1, t };
          if (chain.n === CHAIN_AT) say("chain");
          break;
        case "loft": case "header": touch = { by: e.by, team }; break;
        case "tackle": case "steal": chain.n = 0; break;
        case "save": shot = null; hold = null; chain.n = 0; say("save"); break;
        case "post": case "bar": shot = null; hold = null; say("near"); break;
        case "goal": {
          shot = null; hold = null; chain.n = 0;
          const sc = touch && touch.team === e.team ? speakName(player(st, touch.by)?.name) : null;
          // The goal event leaves the server before the state that holds its score, so a state still in play is one goal behind.
          const s = st?.score, fresh = ["celebrate", "replay", "fulltime"].includes(st?.phase);
          const r = s && s.red + (!fresh && e.team === "red" ? 1 : 0), b = s && s.blue + (!fresh && e.team === "blue" ? 1 : 0);
          say(s && r === b ? "equaliser" : "goal", { name: sc });
          break;
        }
        case "siuu": say("siuu", { name }); break;
        case "throw": say("throw"); break;
        case "trick": if (e.ok !== false && CATS[/** @type {keyof typeof CATS} */ (e.kind)] && STREET_CATS.includes(e.kind)) say(e.kind, { name }); break;
        case "skinned": say("skinned", { name }); break;
        case "wallpass": say("wallpass", { name }); break;
        case "gamebreaker": if (e.on === true) say("gamebreaker"); break;
        default: break;
      }
      pump();
    },
    /** Call every frame: speaks the next queued line when the last one is done. */
    update() { release(); pump(); },
    /** SOUND off or unmount: drop everything and silence the voice. */
    stop() {
      gen++; q.clear(); speakingSince = -1; chain.n = 0; shot = null; hold = null;
      o.cancel?.(); o.onSpeaking?.(false);
    },
  };
}

/** Pure pacing probe: feed a timed event list `[{ t, e }]` (seconds, ascending) through a commentator whose lines
 * each last `dur` s, and count what it says. Returns every line `{ t, cat }`, lines per minute overall and minor only.
 * @param {{ t: number, e: any }[]} events @param {{ rng?: () => number, dur?: number, length?: number, state?: any }} [o] */
export function simulatePacing(events, o = {}) {
  const dur = o.dur ?? 1.8, length = o.length ?? (events.length ? events[events.length - 1].t + 3 : 0);
  const clock = { t: 0 };
  /** @type {{ t: number, cat: string }[]} */ const lines = [];
  let endAt = Infinity, endCb = /** @type {(() => void) | null} */ (null);
  const talk = (/** @type {string} */ cat, /** @type {() => void} */ end) => { lines.push({ t: clock.t, cat }); endAt = clock.t + dur; endCb = end; };
  const mk = (/** @type {string} */ c) => [{ id: c, file: c + ".mp3", dur }];
  const c = createCommentator({
    rng: o.rng, now: () => clock.t, clips: () => Object.fromEntries(Object.keys(LINES).map((k) => [k, mk(k)])),
    speak: (t, _h, end) => talk(t, end), playClip: (id, _h, end) => talk(id, end),
  });
  let i = 0;
  for (; clock.t <= length; clock.t += 1 / 30) {
    if (clock.t >= endAt) { const cb = endCb; endAt = Infinity; cb?.(); }
    while (i < events.length && events[i].t <= clock.t) c.onEvent(events[i++].e, o.state);
    c.update();
  }
  const minor = lines.filter((l) => !BIG_CATS.includes(l.cat)).length, min = length / 60 || 1;
  return { lines, perMin: lines.length / min, minorPerMin: minor / min };
}
