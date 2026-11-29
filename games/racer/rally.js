// @ts-check
// Co-Driver Rally (prototype mode): teams of two share one kart. The DRIVER steers / drifts / brakes; the CO-DRIVER reads pace
// notes, aims a turret (stick), fires (DRIFT), uses the team's item (ITEM) and swaps seats with the driver (CAM, both within
// 1 s). Pure logic, no I/O: team pairing, swap rule, turret aim / fire / hitscan, the pace-note generator and the bot co-driver's
// voice queue. The server wires it (server.js); the screen only speaks and draws (screen/rally-hud.js, screen/rally3d.js).

import { pointAt, widthAt, heightAt, rampAt } from "./track.js";

export const MODES = /** @type {const} */ (["race", "rally"]);
export const SWAP_WINDOW = 1;                       // s: both teammates press CAM inside this window to swap seats
// --- turret (family content: a hit is a wobble and a short slow-down, never a spin-out) ------------------------------------
export const TURRET_ARC = (120 * Math.PI) / 180;    // aim is clamped to +-120 deg from the kart's nose (+ = right)
export const TURRET_RANGE = 40;                     // m, hitscan
export const FIRE_INTERVAL = 0.5;                   // s between shots (2 / s) for a human co-driver
export const BOT_FIRE_INTERVAL = 1.2;               // a bot co-driver is slower on the trigger
export const BOT_FIRE_GATE = 3;                     // s: bots hold fire for the first 3 s after GO (like ITEM_GATE)
export const AIM_RATE = 7;                          // rad/s the turret slews toward the stick
export const AIM_DEADZONE = 0.25;                   // stick magnitude below this = aim straight ahead
export const HIT_R0 = 2, HIT_R_PER_M = 0.06;        // forgiving hit radius: 2 m + 6 cm per metre (4.4 m at 40 m)
export const TURRET_IMMUNE = 1;                     // s: a kart just hit by a turret can't be turret-hit again
export const HEIGHT_GAP = 2;                        // m: no hits across a bridge / in the air above a rival
// --- pace notes -----------------------------------------------------------------------------------------------------------
export const SEV_RADIUS = [24, 32, 45, 65, 100];    // min radius (m) up to which severity is 1..5; above = 6 (flat-out kink)
export const NOTE_RADIUS = 200;                     // a bend tighter than this is a note
export const NOTE_MIN_ANGLE = 0.12;                 // rad (~7 deg) of turning for a bend to count
export const NOTE_LOOKAHEAD = 260;                  // m shown on the co-driver's phone
export const NARROW_W = 12.5, NARROW_DROP = 1.5, DONT_CUT_SEV = 2; // "narrow": under 12.5 m AND 1.5 m narrower than the track's widest part; "don't cut": a bend this tight beside a dirt apron
const STEP = 4, WIN = 10, SPLIT_RUN = 3, MIN_LEN = 16;                           // sampling pitch and half-window (m) for curvature
// --- voice (bot co-driver speaking out loud on the TV) ---------------------------------------------------------------------
export const VOICE_GAP = 1.8;                       // s between spoken calls
export const CALL_AHEAD_MIN = 45, CALL_AHEAD_T = 2.6; // call a note when it is within max(45 m, 2.6 s of driving) ahead

const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));
const wrapPi = (/** @type {number} */ a) => Math.atan2(Math.sin(a), Math.cos(a));

// ---------------------------------------------------------------------------------------------------------------------------
// Teams

/** @typedef {{ id: string, driver: string | null, co: string | null }} TeamPlan */
/** Pair humans in join order (1+2, 3+4, ...). An odd human gets a bot partner (`null`). A lone human takes the role `soloRole`
 * ("drive": bot co-driver; "codrive": bot driver). With 2+ humans the first of a pair drives. The kart id is the first human's id.
 * @param {string[]} humans join order @param {"drive" | "codrive"} [soloRole] @returns {TeamPlan[]} */
export function pairTeams(humans, soloRole = "drive") {
  /** @type {TeamPlan[]} */ const out = [];
  if (humans.length === 1) return [soloRole === "codrive" ? { id: humans[0], driver: null, co: humans[0] } : { id: humans[0], driver: humans[0], co: null }];
  for (let i = 0; i < humans.length; i += 2) out.push({ id: humans[i], driver: humans[i], co: humans[i + 1] ?? null });
  return out;
}

/** @param {{ driver: string | null, co: string | null }} team @param {string} pid @returns {"driver" | "co" | null} */
export const roleOf = (team, pid) => (team.driver === pid ? "driver" : team.co === pid ? "co" : null);

/** Swap rule. `team.camAt` holds each human's last CAM press time. Two humans: both inside SWAP_WINDOW. A human with a bot
 * teammate swaps on a single press (the bot always agrees: this is how a solo player tries both seats). Returns true when the
 * roles were exchanged (the caller resets inputs). @param {{ driver: string | null, co: string | null, camAt?: Record<string, number> }} team
 * @param {string} pid @param {number} now */
export function trySwap(team, pid, now) {
  const at = (team.camAt ??= {});
  at[pid] = now;
  const mate = team.driver === pid ? team.co : team.co === pid ? team.driver : undefined;
  if (mate === undefined) return false;                              // not in this team
  if (mate !== null && !(now - (at[mate] ?? -Infinity) <= SWAP_WINDOW)) return false; // the human teammate has not pressed lately
  [team.driver, team.co] = [team.co, team.driver];
  delete at[pid]; if (mate !== null) delete at[mate];
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Turret

/** Stick -> turret angle relative to the kart's nose (+ = right, 0 = ahead). Up on the stick is dy < 0. Junk = straight ahead;
 * the angle is clamped to +-TURRET_ARC (the server clamps; the phone is never trusted). @param {unknown} dx @param {unknown} dy */
export function stickAim(dx, dy) {
  const x = Number.isFinite(dx) ? clamp(/** @type {number} */ (dx), -1, 1) : 0, y = Number.isFinite(dy) ? clamp(/** @type {number} */ (dy), -1, 1) : 0;
  if (Math.hypot(x, y) < AIM_DEADZONE) return 0;
  return clamp(Math.atan2(x, -y), -TURRET_ARC, TURRET_ARC);
}

/** Slew `cur` toward `want` at AIM_RATE. @param {number} cur @param {number} want @param {number} dt */
export function slewAim(cur, want, dt) {
  const d = want - cur, m = AIM_RATE * Math.max(0, dt);
  return clamp(Math.abs(d) <= m ? want : cur + Math.sign(d) * m, -TURRET_ARC, TURRET_ARC);
}

/** Hitscan from the kart along its nose + `aim`. The nearest target inside the (distance-widened) hit radius within range and
 * HEIGHT_GAP wins; the shooter is never in `targets` (callers exclude it, and `from.id` is skipped too).
 * @param {{ id?: string, x: number, y: number, z?: number, h: number }} from @param {number} aim
 * @param {{ id: string, x: number, y: number, z?: number }[]} targets @param {number} [range]
 * @returns {{ id: string, d: number } | null} */
export function traceShot(from, aim, targets, range = TURRET_RANGE) {
  const a = from.h - clamp(Number.isFinite(aim) ? aim : 0, -TURRET_ARC, TURRET_ARC), ux = Math.cos(a), uy = Math.sin(a); // + aim = clockwise = -h
  /** @type {{ id: string, d: number } | null} */ let best = null;
  for (const t of targets) {
    if (t.id === from.id) continue;
    const dx = t.x - from.x, dy = t.y - from.y, along = dx * ux + dy * uy, off = Math.abs(dx * uy - dy * ux);
    if (along <= 0 || along > range || Math.abs((t.z ?? 0) - (from.z ?? 0)) > HEIGHT_GAP) continue;
    if (off > HIT_R0 + HIT_R_PER_M * along) continue;
    if (!best || along < best.d) best = { id: t.id, d: along };
  }
  return best;
}

/** The bot co-driver's aim: the nearest rival inside range and the turret arc, as a relative angle. Null = nothing to shoot.
 * @param {{ x: number, y: number, h: number }} me @param {{ id: string, x: number, y: number }[]} rivals @param {number} [range] */
export function botAim(me, rivals, range = TURRET_RANGE) {
  /** @type {{ aim: number, d: number, id: string } | null} */ let best = null;
  for (const r of rivals) {
    const dx = r.x - me.x, dy = r.y - me.y, d = Math.hypot(dx, dy);
    if (d > range || d < 1) continue;
    const aim = -wrapPi(Math.atan2(dy, dx) - me.h); // + = right = clockwise
    if (Math.abs(aim) > TURRET_ARC) continue;
    if (!best || d < best.d) best = { aim, d, id: r.id };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Pace notes

/** @typedef {{ id: number, s: number, kind: "corner" | "jump" | "crest", dir: "left" | "right" | null, sev: number, len: number, tags: string[] }} Note */
/** Severity 1 (hairpin) .. 6 (flat-out kink) from the tightest radius (m). @param {number} r */
export function severity(r) {
  const i = SEV_RADIUS.findIndex((m) => r <= m);
  return i < 0 ? 6 : i + 1;
}

/** Rally notes for one lap, from the centreline curvature: every bend tighter than NOTE_RADIUS (direction + severity 1-6, 6 =
 * flat-out kink, 1 = hairpin) plus jumps (ramps) and crests, with the tags "narrow" (road under NARROW_W) and "don't cut" (a tight
 * bend beside a dirt apron). Sorted by s; ids are list positions (stable per track).
 * @param {import('./track.js').Track} track @returns {Note[]} */
export function paceNotes(track) {
  const L = track.length, n = Math.floor(L / STEP);
  /** @type {{ s: number, k: number }[]} */ const ks = [];
  for (let i = 0; i < n; i++) { // signed curvature (+ = left) over +-WIN m
    const s = i * STEP, a = pointAt(track, s - WIN, 0).h, b = pointAt(track, s + WIN, 0).h;
    ks.push({ s, k: wrapPi(b - a) / (2 * WIN) });
  }
  /** @typedef {{ s0: number, s1: number, sign: number, kmax: number, angle: number }} Run */
  /** @type {Run[]} */ const runs = [];
  /** @typedef {Run & { ref: number, pend: { s: number, k: number }[] }} OpenRun */
  const st = { cur: /** @type {OpenRun | null} */ (null) };
  /** @param {number} s @param {number} k @param {number} sign @param {number} ref @returns {OpenRun} */
  function open(s, k, sign, ref) { return { s0: s, s1: s, sign, kmax: Math.abs(k), angle: Math.abs(k) * STEP, ref, pend: [] }; }
  for (let i = 0; i < n; i++) {
    const { s, k } = ks[i], on = Math.abs(k) * NOTE_RADIUS > 1, sign = Math.sign(k);
    /** @type {OpenRun | null} */ let run = st.cur;
    if (run && (!on || run.sign !== sign)) { runs.push(run); run = null; }
    if (!on) { st.cur = null; continue; }
    st.cur = run;
    const sv = severity(1 / Math.abs(k));
    if (!run) { st.cur = open(s, k, sign, sv); continue; }
    if (Math.abs(sv - run.ref) < 2) {                    // same class: the bend carries on (any pending samples belonged to it)
      for (const q of run.pend) { run.kmax = Math.max(run.kmax, Math.abs(q.k)); run.angle += Math.abs(q.k) * STEP; }
      run.pend = []; run.s1 = s; run.kmax = Math.max(run.kmax, Math.abs(k)); run.angle += Math.abs(k) * STEP; st.cur = run; continue;
    }
    run.pend.push({ s, k });                              // tighter / looser by 2+ classes: a new note once that holds for SPLIT_RUN samples
    if (run.pend.length < SPLIT_RUN) { st.cur = run; continue; }
    const first = run.pend[0];
    run.s1 = first.s - STEP; run.pend = []; runs.push(run);
    st.cur = open(first.s, first.k, sign, sv);
    st.cur.s1 = s; st.cur.kmax = Math.max(...[first.k, k].map(Math.abs)); st.cur.angle = Math.abs(first.k) * STEP * SPLIT_RUN;
  }
  if (st.cur) runs.push(st.cur);
  for (let i = 0; i < runs.length - 1; i++) { // a sliver (< MIN_LEN) joins the next bend of the same direction
    const a = runs[i], b = runs[i + 1];
    if (a.s1 - a.s0 + STEP < MIN_LEN && a.sign === b.sign && b.s0 - a.s1 <= 2 * STEP) {
      runs[i + 1] = { s0: a.s0, s1: b.s1, sign: b.sign, kmax: Math.max(a.kmax, b.kmax), angle: a.angle + b.angle };
      runs.splice(i, 1); i--;
    }
  }
  // a run that touches the lap seam joins the one at the start (same direction)
  if (runs.length > 1 && runs[0].s0 === 0 && runs[runs.length - 1].s1 >= (n - 1) * STEP && runs[0].sign === runs[runs.length - 1].sign) {
    const tail = /** @type {typeof runs[number]} */ (runs.pop());
    runs[0] = { s0: tail.s0 - L, s1: runs[0].s1, sign: tail.sign, kmax: Math.max(tail.kmax, runs[0].kmax), angle: tail.angle + runs[0].angle };
  }
  /** @type {Omit<Note, "id">[]} */ const raw = [];
  const aprons = track.aprons || [];
  let wMax = 0;
  for (let d = 0; d < L; d += STEP) wMax = Math.max(wMax, widthAt(track, d));
  for (const r of runs) {
    if (r.angle < NOTE_MIN_ANGLE) continue;
    const sev = severity(1 / r.kmax), s = (r.s0 + L) % L, len = r.s1 - r.s0 + STEP, tags = /** @type {string[]} */ ([]);
    const mid = (s + len / 2) % L;
    if (aprons.some((a) => ((((mid - a.s) % L) + L) % L) <= a.len) && sev <= DONT_CUT_SEV) tags.push("don't cut");
    let narrow = false;
    for (let d = 0; d <= len; d += STEP) if (widthAt(track, s + d) < Math.min(NARROW_W, wMax - NARROW_DROP)) narrow = true;
    if (narrow) tags.push("narrow");
    raw.push({ s, kind: "corner", dir: r.sign > 0 ? "left" : "right", sev, len, tags });
  }
  for (const rp of track.ramps) raw.push({ s: rp.s, kind: "jump", dir: null, sev: 0, len: rp.len, tags: [] });
  // crests: a summit where the road climbs then falls
  for (let s = 0; s < L; s += 8) {
    const z0 = heightAt(track, s - 24), z1 = heightAt(track, s), z2 = heightAt(track, s + 24);
    const up = z1 - z0, down = z1 - z2;
    if (up > 1.2 && down > 1.2 && heightAt(track, s - 8) <= z1 + 1e-6 && heightAt(track, s + 8) <= z1 + 1e-6 && !rampAt(track, s)
      && !raw.some((q) => q.kind === "crest" && Math.abs((((q.s - s) % L) + L + L / 2) % L - L / 2) < 60)) raw.push({ s, kind: "crest", dir: null, sev: 0, len: 0, tags: [] });
  }
  return raw.sort((a, b) => a.s - b.s).map((q, id) => ({ id, ...q }));
}

const SAY_SEV = ["", "hairpin", "two", "three", "four", "five", "flat"];
/** Display text of a note, e.g. "LEFT 3", "RIGHT 1 DON'T CUT", "JUMP", "CREST". @param {Note} n */
export function noteText(n) {
  if (n.kind === "jump") return "JUMP";
  if (n.kind === "crest") return "CREST";
  return [`${(n.dir ?? "").toUpperCase()} ${n.sev}`, ...n.tags.map((t) => t.toUpperCase())].join(" ");
}
/** What the bot co-driver says, short: "left three", "hairpin right, don't cut", "jump", "crest". @param {Note} n */
export function noteSay(n) {
  if (n.kind === "jump") return "jump";
  if (n.kind === "crest") return "crest";
  const core = n.sev === 1 ? `hairpin ${n.dir}` : n.sev === 6 ? `${n.dir} flat` : `${n.dir} ${SAY_SEV[n.sev]}`;
  return [core, ...n.tags].join(", ");
}

/** The next `count` notes ahead of s within `ahead` m (wrapping the lap), nearest first, with their distance.
 * @param {Note[]} notes @param {number} L track length @param {number} s @param {number} [count] @param {number} [ahead] */
export function upcoming(notes, L, s, count = 2, ahead = NOTE_LOOKAHEAD) {
  return notes.map((note) => ({ note, d: (((note.s - s) % L) + L) % L })).filter((e) => e.d <= ahead).sort((a, b) => a.d - b.d).slice(0, count);
}

/** "left 3 · 80" (distance rounded to 10 m). @param {Note} n @param {number} d */
export const callLine = (n, d) => `${noteText(n).toLowerCase()} · ${Math.max(0, Math.round(d / 10) * 10)}`;

// ---------------------------------------------------------------------------------------------------------------------------
// Phone readout (the only private channel): one string for readout field `mode`

/** The phone strip is narrow, so the full controls line shows before GO and for INTRO_T s of the race; after that the co-driver's
 * strip is just the next notes. @param {"driver" | "co"} role @param {{ note: Note, d: number }[]} next the co-driver's next notes
 * @param {boolean} [intro] */
export function modeLine(role, next, intro = true) {
  if (intro) return role === "driver" ? "DRIVER · stick steers · BRAKE brakes · CAM=swap" : "CO-DRIVER · stick aims · DRIFT=fire · ITEM=item · CAM=swap";
  if (role === "driver") return "DRIVER · listen to your co-driver";
  return `CO ${next.length ? next.map((e) => callLine(e.note, e.d)).join(" → ") : "straight"}`;
}
export const INTRO_T = 8;

// ---------------------------------------------------------------------------------------------------------------------------
// Voice queue (bot co-driver speaking on the TV). Pure: the screen feeds it the next notes and speaks what it returns.

/** @typedef {{ spoken: Set<string>, last: number }} Voice */
/** @returns {Voice} */
export const createVoice = () => ({ spoken: new Set(), last: -Infinity });

/** Should this note be called now? @param {number} d m ahead @param {number} v m/s */
export const callDue = (d, v) => d <= Math.max(CALL_AHEAD_MIN, CALL_AHEAD_T * Math.max(0, v));

/** The phrase to speak now, or null. Each note is called once per lap, nearest due note first, no faster than one call per
 * VOICE_GAP seconds. @param {Voice} voice @param {{ id: number, d: number, say: string }[]} notes @param {number} lap @param {number} v @param {number} now */
export function nextCall(voice, notes, lap, v, now) {
  if (now - voice.last < VOICE_GAP) return null;
  for (const n of [...notes].sort((a, b) => a.d - b.d)) {
    const key = `${n.id}@${lap}`;
    if (voice.spoken.has(key) || !callDue(n.d, v)) continue;
    voice.spoken.add(key); voice.last = now;
    if (voice.spoken.size > 64) voice.spoken.delete(/** @type {string} */ (voice.spoken.values().next().value));
    return n.say;
  }
  return null;
}
