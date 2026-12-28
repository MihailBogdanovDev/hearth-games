// @ts-check
// Who is where in the alley (docs/40 §3): walks in from the dark, turns, waves, stands, reacts, walks off, runs in through the door and comes out again.
// Pure: no three.js, no page. crew.js draws what bodies() says, so this file alone decides what a body does and every rule in it runs in Node.

/** Seconds of each clip in assets/anims.glb. @type {Record<string, number>} */
export const CLIPS = { Idle_Loop: 2.5, Walk_Loop: 4 / 3, Jog_Fwd_Loop: 14 / 15, Wave: 1.7, MX_Cheer: 2.875, FT_Taunt: 49 / 30,
  CEL_snaps: 2.4, CEL_dart: 2, CEL_riot: 2.4, CEL_ringo: 2, CEL_silk: 2.5, CEL_christy: 3 };
/** Metres a second the feet push back at in each clip; Dart's rig is 1.12 times as long (measured on the skins). */
export const STRIDE = { Walk_Loop: 1.05, Jog_Fwd_Loop: 5.36 }, LONG = /** @type {Record<string, number>} */ ({ dart: 1.12 });

const WALK = 1.7, JOG = 3.6, SPRINT = 5.8, SWITCH = 2.6, GAIN = 14; // m/s, and how fast it may change
const ARRIVE = 3.2;               // seconds from the pick to the spot, and from leaving to being out of the picture; the limit for both is 4
const RUN = 1.08;                // everyone is through the door by then; the limit is 1.2
const CLEAR = 0.7;               // from the middle of one who walks to the middle of one who stands
const SLIDE = 1.2;               // m/s: how fast a step aside is given up, so that nobody jumps back into line
const DOOR_Z = 0.35, BEHIND = -1.7; // in line with the door from here on; out of sight behind it
const STEP = 1 / 60, LONG_STEP = 1; // a longer step is no frame but an absence: everything is simply finished

/** @typedef {{ id: string, char: string | null | undefined, connected?: boolean }} Player */
/**
 * @typedef {{ key: string, playerId: string, char: string, x: number, z: number, heading: number, clip: string, clipT: number, speed: number, grey: boolean,
 *   y: number, run: number, look: number, nod: number, mode: "in" | "stand" | "off" | "run" }} Body
 *   heading: 0 looks at the camera; clipT: the clip's own time; speed: how fast the clip plays; run: counts up each time a clip starts;
 *   y: height of a hop; look, nod: the head
 */
/** @typedef {{ t: number, d: number, h: number, from: number, turn: number, ax: number, az: number, bx: number, bz: number }} Hop */
/** @typedef {Body & { n: number, seat: number, age: number, v: number, path: number[][], s: number, len: number, wait: number, hop: Hop | null,
 *   next: string, until: number, side: number, ox: number, oz: number,
 *   away: number[] | null, ends: number }} Walker */

const wrap = (/** @type {number} */ a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => Math.max(a, Math.min(b, v));
const hash = (/** @type {number} */ n) => { const x = Math.sin(n * 91.7 + 3.1) * 43758.5453; return x - Math.floor(x); };

/** Distance from a point to a stretch. @param {number[]} p @param {number[]} a @param {number[]} b */
export function distance(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz, t = l ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l, 0, 1) : 0;
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
}

/** The shortest way from a to b past some circles [x, z, radius]; circles that a or b is in do not count there.
 * @param {number[]} a @param {number[]} b @param {number[][]} rounds @returns {number[][]} */
export function findPath(a, b, rounds) {
  const near = rounds.map(([x, z, r]) => {
    const most = Math.min(Math.hypot(x - a[0], z - a[1]), Math.hypot(x - b[0], z - b[1])) - 0.01;
    return /** @type {number[]} */ ([x, z, Math.min(r, most)]);
  });
  const free = (/** @type {number[]} */ p, /** @type {number[]} */ q) => near.every((c) => distance(c, p, q) >= c[2]);
  if (free(a, b)) return [a, b];
  const nodes = [a, b];
  for (const [x, z, r] of near) if (r > 0) for (let i = 0; i < 8; i++) { // eight corners round each circle, far enough out for the lines between them
    const p = [x + Math.cos((i * Math.PI) / 4) * r * 1.09, z + Math.sin((i * Math.PI) / 4) * r * 1.09];
    if (near.every((c) => Math.hypot(p[0] - c[0], p[1] - c[1]) >= c[2])) nodes.push(p);
  }
  const best = nodes.map((_, i) => (i ? Infinity : 0)), from = nodes.map(() => -1), done = nodes.map(() => false);
  for (;;) {
    let i = -1;
    for (let k = 0; k < nodes.length; k++) if (!done[k] && best[k] < Infinity && (i < 0 || best[k] < best[i])) i = k;
    if (i < 0) return [a, b]; // walled in: straight on
    if (i === 1) break;
    done[i] = true;
    for (let k = 1; k < nodes.length; k++) {
      const d = best[i] + Math.hypot(nodes[k][0] - nodes[i][0], nodes[k][1] - nodes[i][1]);
      if (!done[k] && d < best[k] && free(nodes[i], nodes[k])) { best[k] = d; from[k] = i; }
    }
  }
  const way = [];
  for (let i = 1; i >= 0; i = from[i]) way.unshift(nodes[i]);
  return way;
}
/** Corners cut off, so that nobody turns on a point. @param {number[][]} p */
function rounded(p) {
  const part = (/** @type {number[]} */ a, /** @type {number[]} */ b, /** @type {number} */ t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  for (let k = 0; k < 2 && p.length > 2; k++) {
    const cut = p.slice(1).flatMap((q, i) => [part(p[i], q, 0.25), part(p[i], q, 0.75)]);
    p = [p[0], ...cut, p[p.length - 1]];
  }
  return p;
}
const lengthOf = (/** @type {number[][]} */ p) => p.slice(1).reduce((l, q, i) => l + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0);
/** Where one is after `s` metres, and which way that goes. @param {number[][]} p @param {number} s */
function along(p, s) {
  for (let i = 1; ; i++) {
    const dx = p[i][0] - p[i - 1][0], dz = p[i][1] - p[i - 1][1], l = Math.hypot(dx, dz);
    if (s <= l || i === p.length - 1) {
      const t = l ? Math.min(1, s / l) : 1;
      return { x: p[i - 1][0] + dx * t, z: p[i - 1][1] + dz * t, to: Math.atan2(dx, dz) };
    }
    s -= l;
  }
}

/**
 * @param {{ spots: number[][], entry: number[][], door: number[], reduced?: boolean, blocks?: number[][], lanes?: number[][] }} o places on the ground [x, z]
 *   blocks: what stands in the way, [x, z, radius]; lanes: where one passes between an entry and the spots, one for each entry
 */
export function createCast({ spots, entry, door, reduced = false, blocks = [], lanes = [] }) {
  /** @type {Map<string, number>} */ const seats = new Map(); // player -> spot; kept for as long as the player is here
  /** @type {Player[]} */ let players = [];
  /** @type {Walker[]} */ let walkers = [];
  let made = 0, clock = 0, away = false, news = /** @type {{ key: string, until: number } | null} */ (null);
  const walls = blocks.map(([x, z, r]) => [x, z, r + 0.38]);

  const facing = (/** @type {number} */ seat) => Math.atan2(-spots[seat][0], 10) * 0.7;
  const clipOf = (/** @type {Walker} */ w) => CLIPS[w.clip];
  /** One clock, eight places in it: never two in step. @param {number} seat */
  const idleT = (seat) => (clock + ((seat * 0.618) % 1) * CLIPS.Idle_Loop) % CLIPS.Idle_Loop;
  const own = (/** @type {string} */ id) => walkers.find((w) => w.playerId === id && w.mode !== "off");

  /** @param {Walker} w @param {string} clip @param {number} [t] */
  function play(w, clip, t = 0) { w.clip = clip; w.clipT = t; w.speed = 1; w.run++; }
  /** @param {Walker} w */
  function stand(w) {
    const [x, z] = spots[w.seat];
    Object.assign(w, { mode: "stand", x, z, y: 0, heading: facing(w.seat), wait: 0, until: 0, hop: null, next: "", v: 0, path: [], ox: 0, oz: 0, away: null });
    play(w, "Idle_Loop", idleT(w.seat));
  }
  /** Leave the ground for a moment: nobody sees feet slide that do not touch it.
   * @param {Walker} w @param {number} d seconds @param {number} h @param {number} turn @param {number[]} [to] */
  function hop(w, d, h, turn, to = [w.x, w.z]) { w.hop = { t: 0, d, h, from: w.heading, turn, ax: w.x, az: w.z, bx: to[0], bz: to[1] }; }

  /** @param {Walker} w @param {number[]} to @param {boolean} past walk round those who stand */
  function route(w, to, past) {
    const place = (/** @type {Walker} */ o) => (o.clip === "CEL_dart" && o.away ? o.away : spots[o.seat]);
    const others = past ? walkers.filter((o) => o !== w && o.mode !== "off" && o.seat !== w.seat).map((o) => [...place(o), CLEAR]) : [];
    const from = [w.x, w.z], doorway = [clamp(w.x, -0.5, 0.5), DOOR_Z];
    const lane = lanes[w.side], rounds = [...others, ...walls];
    const out = lane && w.mode === "off" && w.z < lane[1], into = lane && w.mode === "in" && w.z > lane[1];
    const way = w.z < DOOR_Z ? [from, ...findPath(doorway, to, rounds)] : out ? [...findPath(from, lane, rounds), to]
      : into ? [from, ...findPath(lane, to, rounds)] : findPath(from, to, rounds);
    w.path = rounded(way); w.s = 0; w.len = lengthOf(w.path); w.ox = w.oz = 0;
  }

  /** @param {Player} p @param {number[] | null} [from] where from, if not the dark */
  function enter(p, from = null, wait = 0) {
    const seat = /** @type {number} */ (seats.get(p.id)), side = spots[seat][0] < 0 ? 0 : 1, [x, z] = from ?? entry[side % entry.length], n = ++made;
    /** @type {Walker} */ const w = {
      key: `${p.id}#${n}`, playerId: p.id, char: /** @type {string} */ (p.char), grey: p.connected === false, mode: "in",
      x, z, y: 0, heading: from ? 0 : Math.PI, clip: "", clipT: 0, speed: 1, run: 0, look: 0, nod: 0,
      n, seat, side, wait, age: 0, v: JOG, path: [], s: 0, len: 0, ox: 0, oz: 0,
      hop: null, next: "", until: 0, away: null, ends: from ? 1.7 : ARRIVE,
    };
    walkers.push(w);
    if (reduced) return stand(w);
    route(w, spots[seat], true);
    play(w, "Jog_Fwd_Loop", hash(n) * CLIPS.Jog_Fwd_Loop);
  }
  /** @param {Walker} w */
  function leave(w) {
    if (reduced || w.wait || (w.mode === "in" && w.s < 1.2)) { walkers = walkers.filter((o) => o !== w); return; } // nobody has seen it yet
    w.hop = null; w.y = 0; w.mode = "off"; w.age = 0; w.ends = ARRIVE; w.away = null;
    route(w, entry[w.side % entry.length], true);
    if (w.v < WALK) w.v = WALK * 0.6;
    if (w.clip !== "Jog_Fwd_Loop" && w.clip !== "Walk_Loop") play(w, "Walk_Loop");
  }

  /** Feet that match the ground. @param {Walker} w */
  function gait(w) {
    const clip = w.v > SWITCH ? "Jog_Fwd_Loop" : "Walk_Loop";
    const walked = w.clip === "Walk_Loop" || w.clip === "Jog_Fwd_Loop";
    if (w.clip !== clip) play(w, clip, walked ? (w.clipT / clipOf(w)) * CLIPS[clip] : 0); // the same foot in front
    w.speed = w.v / (STRIDE[clip] * (LONG[w.char] ?? 1));
  }

  /** Two on their way who would run into each other: each a little to their own right. @param {Walker} w @param {number} dt @param {number} to */
  function makeWay(w, dt, to) {
    let push = 0;
    for (const o of walkers) {
      if (o === w || o.wait || o.mode === "stand" || o.mode === "run" || w.mode === "run") continue;
      const dx = o.x - w.x, dz = o.z - w.z, fwd = dx * Math.sin(to) + dz * Math.cos(to), side = -dx * Math.cos(to) + dz * Math.sin(to); // side: to the right
      if (fwd > -0.3 && fwd < 3 && Math.abs(side) < 0.95 && Math.cos(o.heading - to) < 0.2) push = 1;
    }
    const had = Math.hypot(w.ox, w.oz), rest = Math.min(1, (w.len - w.s) / 0.8), rx = -Math.cos(to), rz = Math.sin(to), was = Math.exp(-dt * 1.6);
    w.ox = w.ox * was + push * rx * 1.7 * dt; w.oz = w.oz * was + push * rz * 1.7 * dt;
    const l = Math.hypot(w.ox, w.oz), most = 0.5 * rest, all = l > most ? most / l : 1, slow = l ? Math.min(all, (had - SLIDE * dt) / l) : 0;
    let k = room(w, all);
    if (k < slow) { // give it up slowly; only as fast as needed not to step on who stands
      let low = k, high = slow;
      if (onToes(w, high)) for (let i = 0; i < 7; i++) { const mid = (low + high) / 2; if (onToes(w, mid)) high = mid; else low = mid; }
      else low = high;
      k = low;
    }
    w.ox *= k; w.oz *= k;
  }
  /** With this much of the step aside, too close to somebody who stands, or in something built, and closer than on the planned way?
   * @param {Walker} w @param {number} k */
  function onToes(w, k) {
    const at = along(w.path, w.s);
    const near = (/** @type {number} */ x, /** @type {number} */ z, /** @type {number} */ r) => {
      const far = Math.hypot(at.x + w.ox * k - x, at.z + w.oz * k - z);
      return far < r && far < Math.hypot(at.x - x, at.z - z) - 1e-6;
    };
    return walls.some(([x, z, r]) => near(x, z, r)) || walkers.some((o) => o !== w && o.mode === "stand" && near(o.x, o.z, CLEAR - 0.04));
  }
  /** How much of a step aside, up to `most`, there is room for, here and in the next half metre: nobody who stands and nothing that is built comes closer
   * than on the planned way. @param {Walker} w @param {number} most */
  function room(w, most) {
    if (Math.hypot(w.ox, w.oz) < 1e-3) return most;
    const round = [...walls];
    for (const o of walkers) {
      if (o === w || o.seat === w.seat || (o.mode !== "stand" && o.mode !== "in")) continue;
      round.push([...spots[o.seat], CLEAR]); // who is on the way there has the spot already
      if (o.mode === "stand") round.push([o.x, o.z, CLEAR]);
    }
    let k = most;
    for (const d of [0, 0.15, 0.3, 0.45]) {
      const at = along(w.path, Math.min(w.len, w.s + d)), most = k + d * 1.2; // further on it may still shrink
      const free = (/** @type {number} */ k) => round.every(([x, z, r]) => {
        const far = Math.hypot(at.x + w.ox * k - x, at.z + w.oz * k - z);
        return far >= r || far >= Math.hypot(at.x - x, at.z - z) - 1e-6;
      });
      if (free(most)) continue;
      let low = 0, high = most;
      for (let i = 0; i < 7; i++) { const mid = (low + high) / 2; if (free(mid)) low = mid; else high = mid; }
      k = Math.min(k, low + d * 1.2);
    }
    return k;
  }

  /** @param {Walker} w @param {number} dt */
  function travel(w, dt) {
    const rest = w.len - w.s, left = w.ends - w.age;
    let want = WALK;
    if (w.mode === "run") want = clamp(rest / Math.max(0.05, left), 4.6, 9);
    else if (w.mode === "off") want = (rest - WALK * 0.3) / SPRINT < left - 0.9 && w.z < 5.4 ? WALK : SPRINT * 0.85; // off without a hurry while one sees it
    else if (rest / WALK > left) want = clamp((rest - 1.5) / Math.max(0.05, left - 1.5 / WALK), JOG, SPRINT); // in a hurry until the last stretch can be walked
    w.v += clamp(want - w.v, -GAIN * dt, GAIN * dt * (w.mode === "run" ? 4 : 1));
    w.s = Math.min(w.len, w.s + w.v * dt);
    const p = along(w.path, w.s), ahead = along(w.path, Math.min(w.len, w.s + 0.25)).to;
    makeWay(w, dt, p.to);
    w.x = p.x + w.ox; w.z = p.z + w.oz;
    if (!w.hop) w.heading += clamp(wrap(ahead - w.heading), -11 * dt, 11 * dt);
    gait(w);
    if (w.z < 0.75 && Math.abs(w.x) < 1.5) w.y = 0.1 * clamp((0.75 - w.z) / 0.2, 0, 1); else if (!w.hop) w.y = 0; // the step at the door
    if (w.s < w.len - 1e-6) return;
    if (w.mode === "in") {
      const to = facing(w.seat), turn = wrap(to - w.heading), far = Math.abs(turn) > 1.2, dir = spots[w.seat][0] < 0 ? 1 : -1; // towards the middle
      w.mode = "stand"; w.x = spots[w.seat][0]; w.z = spots[w.seat][1]; w.v = 0; w.next = w.ends === ARRIVE ? "Wave" : "";
      const round = (turn * dir < 0 ? turn + dir * 2 * Math.PI : turn) + (w.char === "dart" ? dir * 2 * Math.PI : 0); // the squirrel goes round once more
      if (far) hop(w, 0.42, 0.2, round); else hop(w, 0.2, 0.05, turn); // a jump round to the room
      play(w, "Idle_Loop", idleT(w.seat));
    } else w.until = -1; // off, or behind the door
  }

  /** @param {Walker} w */
  function react(w, /** @type {string} */ clip) {
    const feet = (/** @type {string} */ c) => c === "MX_Cheer" || c === "CEL_dart"; // these stand elsewhere than the others: cross over in the air
    if (feet(clip) !== feet(w.clip) && !w.hop) {
      const home = spots[w.seat], most = 3.24 - 0.35 * home[1]; // the squirrel's arms reach a metre: further out they would lie on a sign
      const inner = [clamp(home[0], -most, most), home[1]];
      if (clip === "CEL_dart") w.away = inner[0] !== home[0] && gap(inner[0], inner[1]) > 0.9 ? inner : null;
      else if (w.away && gap(home[0], home[1]) > 0.8) w.away = null; // else home later, see shuffle()
      hop(w, 0.26, 0.09, 0, w.away ?? home);
    }
    play(w, clip, clip === "Idle_Loop" ? idleT(w.seat) : 0);
    w.until = clip === "Idle_Loop" ? 0 : clock + CLIPS[clip] * (/^CEL_/.test(clip) && CLIPS[clip] < 2.6 ? 2 : 1); // a dance is worth a second round
    if (clip !== "Idle_Loop") news = { key: w.key, until: clock + 1.6 };
  }

  /** How close those who walk will come to a place in the next metres. @param {number} x @param {number} z */
  function gap(x, z) {
    let near = 9;
    for (const o of walkers) if (!o.wait && (o.mode === "in" || o.mode === "off") && Math.hypot(o.x - x, o.z - z) < 4) {
      for (let d = 0; d <= 3.6; d += 0.2) { const p = along(o.path, Math.min(o.len, o.s + d)); near = Math.min(near, Math.hypot(p.x - x, p.z - z)); }
    }
    return near;
  }
  /** Someone squeezes past: a small jump aside, and back afterwards. @param {Walker} w */
  function shuffle(w) {
    if (w.hop || w.clip !== "Idle_Loop") return;
    const [x, z] = spots[w.seat], home = gap(x, z);
    const wild = walkers.find((o) => o.clip === "CEL_dart" && o !== w && Math.abs(o.z - z) < 0.5 && Math.abs(o.x - x) < 1.6); // the squirrel spreads its arms
    if (w.away) {
      if (wild || (home < 0.95 && gap(w.away[0], z) > home)) return;
      w.away = null; hop(w, 0.24, 0.05, 0, [x, z]);
      return;
    }
    let s = 0;
    if (wild) s = Math.sign(x - wild.x) * 0.2;
    else if (home < 0.95) s = gap(x + 0.17, z) > gap(x - 0.17, z) ? 0.17 : -0.17;
    if (s && (wild || gap(x + s, z) > home + 0.05)) { w.away = [x + s, z]; hop(w, 0.2, 0.08, 0, w.away); }
  }

  /** Where the head turns: to who is coming, to who is showing off, else now and then somewhere. @param {Walker} w @param {number} dt */
  function gaze(w, dt) {
    let look = 0, nod = 0;
    if (w.mode === "stand" && w.clip === "Idle_Loop" && !w.hop) {
      const slot = Math.floor(clock / 2.7 + hash(w.seat) * 9), r = hash(slot * 7 + w.seat * 31);
      const star = news && news.until > clock && news.key !== w.key ? walkers.find((o) => o.key === news?.key)
        : walkers.find((o) => o.mode === "in" && !o.wait && o.z < 8 && o.z > DOOR_Z);
      if (w.grey) nod = 0.55;
      else if (star) {
        const near = Math.hypot(star.x - w.x, star.z - w.z) < 1.7 ? 0.35 : w.char === "snaps" ? 0.7 : 1.05; // a snout in a passing face is too much
        look = clamp(wrap(Math.atan2(star.x - w.x, star.z - w.z) - w.heading), -near, near);
      }
      else if (r < 0.34) { look = (r / 0.34 - 0.5) * 2; nod = (hash(slot + w.seat) - 0.6) * 0.35; }
    }
    const k = 1 - Math.exp(-dt * 7);
    w.look += (look - w.look) * k; w.nod += (nod - w.nod) * k;
  }

  /** @param {number} dt */
  function tick(dt) {
    clock += dt;
    for (const w of walkers) {
      w.age += dt;
      if (w.wait) { // one after the other out of the dark or the door
        w.wait -= dt;
        const [x, z] = w.path[0];
        const inWay = () => walkers.some((o) => o.n < w.n && !o.wait && o.mode === "in" && Math.hypot(o.x - x, o.z - z) < 1);
        if (w.wait > 0 || (w.age < 0.7 && inWay())) { w.wait = Math.max(w.wait, 1e-3); continue; }
        w.wait = 0;
      }
      w.clipT += dt * w.speed;
      if (/_Loop$/.test(w.clip) || /^CEL_/.test(w.clip)) w.clipT %= clipOf(w); else w.clipT = Math.min(w.clipT, clipOf(w));
      if (w.hop) {
        const h = w.hop, u = Math.min(1, (h.t += dt) / h.d);
        w.y = h.h * 4 * u * (1 - u); w.heading = h.from + h.turn * u;
        if (w.mode === "stand") { w.x = h.ax + (h.bx - h.ax) * u; w.z = h.az + (h.bz - h.az) * u; }
        if (u === 1) { w.hop = null; w.y = 0; w.heading = wrap(w.heading); }
      }
      if (w.mode !== "stand") travel(w, dt);
      else if (w.next && !w.hop) { const c = w.next; w.next = ""; react(w, c); }
      else if (w.until && clock >= w.until) react(w, "Idle_Loop");
      else shuffle(w);
      gaze(w, dt);
    }
    walkers = walkers.filter((w) => w.until !== -1);
  }

  /** Behind the door: who is not at home has no body. */
  function homeless() { return players.filter((p) => p.char && seats.has(p.id)); }

  const api = {
    /** Who is here. @param {Player[]} list */
    set(list) {
      players = list.map((p) => ({ ...p }));
      for (const id of [...seats.keys()]) if (!players.some((p) => p.id === id)) seats.delete(id);
      const gone = walkers.filter((w) => w.mode !== "off" && !players.some((p) => p.id === w.playerId && p.char === w.char));
      if (!away) for (const w of gone) leave(w); // when they are off to a game, nobody turns round in the doorway
      for (const p of players) {
        if (!seats.has(p.id)) { const taken = new Set(seats.values()), free = spots.findIndex((_, i) => !taken.has(i)); if (free >= 0) seats.set(p.id, free); }
        const w = own(p.id);
        if (w) w.grey = p.connected === false;
        else if (!away && p.char && seats.has(p.id)) enter(p, null, 1e-3);
      }
    },
    /** @param {string} id @param {string} reaction @returns {boolean} whether there is a body to show it */
    react(id, reaction) {
      const w = own(id), clip = w && { wave: "Wave", cheer: "MX_Cheer", dance: `CEL_${w.char}`, taunt: "FT_Taunt" }[reaction];
      if (!w || !clip || !CLIPS[clip] || w.wait || away) return false;
      if (w.mode !== "stand") return true; // on the way: the burst shows it, the legs are busy
      if (w.next) w.next = clip; else react(w, clip);
      return true;
    },
    /** Everyone turns and runs in. */
    toDoor() {
      if (away) return;
      away = true;
      walkers = walkers.filter((w) => !w.wait && (!reduced || w.mode === "off"));
      const run = walkers.filter((w) => w.mode !== "off").sort((a, b) => a.z - b.z || a.x - b.x);
      for (let i = 0; i < run.length; i += 4) { // rows of four, side by side in the doorway
        run.slice(i, i + 4).sort((a, b) => a.x - b.x).forEach((w, k, row) => {
          const x = (k - (row.length - 1) / 2) * 0.5, turn = wrap(Math.atan2(x - w.x, DOOR_Z - w.z) - w.heading);
          const ahead = (i ? 0 : 0.12) + (k === 1 || k === 2 ? 0.13 : 0); // the first row, and the middle two of each
          Object.assign(w, { mode: "run", age: 0, away: null, next: "", until: 0, y: 0, ends: RUN + (BEHIND - door[1]) / -5.5 - ahead });
          w.path = [...rounded([...findPath([w.x, w.z], [x, DOOR_Z], walls), [x, door[1]]]), [x, BEHIND]]; w.s = 0; w.len = lengthOf(w.path); w.ox = w.oz = 0;
          hop(w, 0.2, 0.1, turn);
          w.v = Math.max(w.v, 2.7); play(w, "Jog_Fwd_Loop", hash(w.n) * CLIPS.Jog_Fwd_Loop);
        });
      }
    },
    /** Everyone comes out again, those with the longest way first. */
    fromDoor() {
      away = false;
      walkers = walkers.filter((w) => w.mode === "off");
      const list = homeless().sort((a, b) => spots[/** @type {number} */ (seats.get(b.id))][1] - spots[/** @type {number} */ (seats.get(a.id))][1]);
      list.forEach((p, i) => enter(p, [spots[/** @type {number} */ (seats.get(p.id))][0] < 0 ? -0.4 : 0.4, BEHIND], 0.12 + i * 0.13));
      for (const w of walkers) if (w.mode === "in" && w.wait) w.ends += w.wait;
    },
    /** @param {number} dt */
    step(dt) {
      if (!(dt > 0)) return;
      if (dt > LONG_STEP) {
        clock += dt; news = null;
        walkers = walkers.filter((w) => w.mode !== "off" && w.mode !== "run");
        for (const w of walkers) { stand(w); w.look = w.nod = 0; }
        return;
      }
      for (let n = Math.max(1, Math.round(dt / STEP)), i = 0; i < n; i++) tick(dt / n);
    },
    /** @returns {Body[]} */
    bodies: () => walkers.filter((w) => !w.wait).map((w) => {
      const { key, playerId, char, x, z, heading, clip, clipT, speed, grey, y, run, look, nod, mode } = w;
      return { key, playerId, char, x, z, heading, clip, clipT, speed, grey, y, run, look, nod, mode };
    }),
    /** Has everybody run in? */
    inside: () => away && walkers.every((w) => w.mode === "off" || (w.mode === "run" && w.z <= door[1])),
    /** Should the door stand open? */
    open: () => walkers.some((w) => w.mode === "run" || (w.mode === "in" && !w.wait && w.z < 1)),
    /** Is anything going on that must be drawn smoothly? */
    busy: () => walkers.some((w) => w.mode !== "stand" || w.hop || w.clip !== "Idle_Loop"),
    /** The spot a player has, or -1. @param {string} id */
    seat: (id) => seats.get(id) ?? -1,
    /** Off to a game, or in it. */
    away: () => away,
  };
  return api;
}
