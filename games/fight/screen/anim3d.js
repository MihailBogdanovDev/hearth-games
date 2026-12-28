// @ts-check
// Bonk Brawl animation choice (docs/34 §7.1): PURE sim state -> clip. No three.js in here; actors3d.js plays what this returns.
// Clips are 30 fps like the sim's tick, so a clip frame and a sim tick are the same length at speed 1.
//
// Strikes: clips.json's `impact` is the frame of full limb extension, often later than the sim's start-up. The clip is started so its impact frame
// lands on the sim's first active tick: speed = min(1.6, max(1, impact / startup)), start frame = max(0, impact - startup * speed). Never faster than 1.6x;
// when even that cannot line up (a long lead-in) the lead-in is skipped by starting later in the clip.
//
// Vertical: the sim's `y` (metres) is the jump height. The `stripY` clips (jumps, air attacks, launch) carry no hips lift of their own, so actors3d.js lifts the actor root by `y`;
// grounded specials (S_FWD, S_UP ...) keep their visual hop in the clip.
//
// Cinematic hold (R28): the server sends `ko` on the ult-hit tick, 75 ticks BEFORE the ult cinematic ends. A fighter view with `cine: true` holds the HIT pose
// (AIR_Hit, frozen) instead of falling/KO: actors3d passes it while `ctx.cine` is set (neon3d `frame({ cine })`). Task 10 raises it for the 2.5 s of the cinematic.

import { MOVES, movesOf } from "../moves.js";
import { CANE_CLIP, CANE_IMPACT, RIPOSTE_TICKS, hasCane } from "./cane.js";
import { CAST } from "../cast.js";
import { JUMP } from "../fighter.js";
import { ULT_IMPACT_S } from "./cam3d.js";

export const FPS = 30;
export const TICK = 1 / FPS;
export const MAX_SPEED = 1.6;
/** The static fist pose, applied after the mixer each frame to every clip without finger tracks. */
export const FIST_CLIP = "FIST";

/** Which clip draws each move and each sim state. A clip may serve several. Keys are MoveIds (upper case) and fighter states (lower case); a test checks both lists are complete. */
export const CLIP_OF = /** @type {Record<string, string>} */ ({
  // moves (moves.js MOVES)
  L1: "FT_Jab", L2: "FT_Cross", L3: "FT_Hook_Rear", H: "FT_Kick_Round", UP: "FT_Upper_Lead", SWEEP: "FT_Kick_Low", AIR_P: "FT_Air_Kick", AIR_K: "FT_Flip_Kick",
  GRAB: "FT_Palm_Push", RUSH: "FT_Flying_Kick", S_OWN: "FT_Kick_Spin", S_FWD: "FT_Flying_Kick", S_UP: "FT_Backflip_Upper", ULT: "FT_Butterfly_Kick",
  // states (fighter.js FState). hitstun picks among the FT_Hit_* by what hit it; knockdown / ko among their falls (see poseFor)
  idle: "FT_Idle", walk: "FT_Step_Fwd", dash: "FT_Run", hop: "FT_Dodge_Back", prejump: "FT_Jump_Up", air: "FT_Fall_Idle", land: "FT_Land", attack: "FT_Jab",
  hitstun: "FT_Hit_Head_F", blockstun: "FT_Block_High", knockdown: "FT_Knockdown", getup: "FT_Get_Up",
  ult: "FT_Butterfly_Kick", crushed: "FT_Dazed_Loop", tech: "FT_Dodge_Back", ko: "FT_KO_Back",
});

/** Where an animal's move in a slot has a body of its own. @type {Record<string, Record<string, string>>} */
export const CHAR_CLIP = { snaps: { S_OWN: "SNP_Tail_Whip", S_FWD: "SNP_Dive", S_UP: "SNP_Chomp" }, dart: { S_OWN: "FT_Throw_Obj" }, riot: { S_OWN: "FT_Palm_Push" }, ringo: { S_OWN: "FT_Throw_Obj" }, silk: { S_OWN: "CTR_Stance" } };

/** The finisher clip of each animal (cast.js ultClip). @param {string} char */
export const ultClipOf = (char) => /** @type {Record<string, any>} */ (CAST)[char]?.ultClip ?? CLIP_OF.ULT;

/** Every clip this module can name, for the load-time check (neon3d loadCrew) and a test against clips.json. */
export const CLIPS_NEEDED = [...new Set([
  ...Object.values(CLIP_OF), ...Object.values(CHAR_CLIP).flatMap((c) => Object.values(c)), ...Object.values(CANE_CLIP), ...Object.values(CAST).map((c) => c.ultClip),
  "FT_Step_Back", "FT_Jump_InPlace", "FT_Fall_Idle", "FT_Run", "FT_Dodge_Back", "FT_Sweep_Fall", "FT_Knockdown", "FT_KO_Front", "FT_Launched", "FT_Juggle_Float",
  "FT_Hit_Head_L", "FT_Hit_Head_R", "FT_Hit_Head_Big_F", "FT_Hit_Body", "FT_Hit_Body_Big", "FT_Hit_Upper", "FT_Block_High",
  "FT_Throw_Pair_A", "FT_Throw_Pair_B", "SNP_Roll_A", "SNP_Roll_B", "SNP_Spin_A", "SNP_Spin_B", "AIR_Hit", "WALL_Splat", "HIT_Block", "HIT_Leg", "FT_Win", "FT_Lose", "FT_Taunt", "FT_Flex", FIST_CLIP,
])];

/** @typedef {{ clip: string, start: number, speed: number, loop: boolean, fade: number, key: string, t: number, additive?: boolean, cel?: boolean, hold?: boolean, cap?: number }} Pose
 * `t` seconds into the clip now; `hold` stay on the last frame once it ends; `cap` never go past this time (a held guard). */
/** What the screen knows of one fighter: the sim's state / move / mt, plus what it tracks itself.
 * `mv` footwork velocity relative to the facing (m/s, fwd > 0 = toward the opponent); `since` ticks in the current state (continuous across prejump -> air: `jt`);
 * `y` jump height (m); `char` the animal (its ult clip); `jumpFwd` the jump travels sideways; `hit` what last hit it ({ kind, combo }); `air` it was hit again while airborne (juggle);
 * `wall` a wall bounce, `wallT` ticks since it (the splat's clock); `entry` / `exit` ticks since a tag in / out; `cine` the ult cinematic is running: hold the hit pose; `won` at the end of the match; `show` a show clip.
 * @typedef {{ state: string, move: string | null, mt: number, char?: string, mv?: { fwd: number }, since?: number, jt?: number, y?: number, jumpFwd?: boolean,
 *   hit?: { kind: string, combo: number, move?: string } | null, air?: boolean, wall?: boolean, wallT?: number, entry?: number, exit?: number, cine?: boolean, cineT?: number, won?: "win" | "lose" | null, show?: string, intro?: boolean, riposte?: number }} FighterView
 * `intro` the walk-on before the bell; `riposte` ticks since Silk's counter caught a hit */

/** @param {number} v @param {number} a @param {number} b */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** The clip of a move for an animal (the ult and some specials are per animal, Silk's cane moves have their own bodies). @param {string} moveId @param {string} [char] */
export const clipOfMove = (moveId, char) => (moveId === "ULT" ? ultClipOf(char ?? "") : (char && hasCane(char) && CANE_CLIP[moveId]) || CHAR_CLIP[char ?? ""]?.[moveId] || CLIP_OF[moveId]);

/** Start frame and speed that put a strike's drawn impact on the sim's first active tick. null when the move has no clip or the clip has no impact frame.
 * @param {string} moveId @param {Record<string, any>} meta clips.json @param {string} [char] @returns {{ start: number, speed: number } | null} start in seconds */
export function strikeTiming(moveId, meta, char) {
  const mv = /** @type {Record<string, any>} */ (movesOf(char ?? ""))[moveId], clip = clipOfMove(moveId, char);
  if (!mv || !clip || !meta[clip]) return null;
  const impact = (char && hasCane(char) ? CANE_IMPACT[moveId] : undefined) ?? meta[clip].impact;
  if (impact === undefined) return { start: 0, speed: 1 };
  const speed = Math.min(MAX_SPEED, Math.max(1, impact / mv.startup));
  return { start: Math.max(0, impact - mv.startup * speed) / FPS, speed };
}

/** @param {string} clip @param {Partial<Pose>} [o] @returns {Pose} */
const pose = (clip, o = {}) => ({ clip, start: 0, speed: 1, loop: false, fade: 0.15, key: clip, t: 0, ...o });

/** Get-up: only the last stretch of FT_Get_Up (hips rise 0.5 -> 0.9 m between 1.0 and 1.7 s) plays, fast, inside the sim's 6 ticks. */
export const GETUP = { start: 1.0, speed: 3.2 };
/** Speeds of the quick reactions: the back-hop and tech push-apart, the flinch, a launch, a fall, the landing. */
export const SPEED = { hop: 1.9, tech: 1.8, flinch: 1.5, launched: 1.3, fall: 1.6, sweep: 2.3, ko: 1.3, land: 1.6, run: 1.5, jumpFwd: 1.3 };
/** Seconds into each fall clip at which the body is flat on the mat (read off the hips height): the fall must reach it inside the sim's 20-tick knockdown (a test checks). */
export const LIE_S = { FT_Knockdown: 0.95, FT_Sweep_Fall: 1.45, FT_KO_Back: 1.65 };
/** The guard raise plays this far, then holds. */
export const GUARD_CAP = 0.7;
/** The air-hit pose time held under the ult cinematic. */
export const CINE_T = 0.1;

/** Footwork loop for the velocity along the facing (m/s), or null when standing still. @param {{ fwd: number } | undefined} v */
function stepFor(v) {
  if (!v || Math.abs(v.fwd) < 0.2) return null;
  return { clip: v.fwd > 0 ? "FT_Step_Fwd" : "FT_Step_Back", speed: clamp(Math.abs(v.fwd) / 1.2, 0.75, 1.5) };
}

/** The jump: FT_Jump_Up (0.4 s) or, for a sideways jump, FT_Jump_InPlace (0.73 s, played faster), then FT_Fall_Idle (loop) for the rest of the air time.
 * @param {FighterView} f @param {Record<string, any>} meta */
function jumpPose(f, meta) {
  const jt = f.jt ?? (f.state === "air" ? JUMP.pre : 0) + (f.since ?? 0), clip = f.jumpFwd ? "FT_Jump_InPlace" : "FT_Jump_Up", speed = f.jumpFwd ? SPEED.jumpFwd : 1;
  const dur = (meta[clip]?.dur ?? 0.4) / speed;
  if (jt * TICK >= dur) return pose("FT_Fall_Idle", { loop: true, fade: 0.12 });
  return pose(clip, { speed, fade: 0.06, key: `${clip}:jump`, t: jt * TICK * speed });
}

/** The flinch clip for what hit the fighter: lights alternate left / right, heavies and specials flinch big. @param {FighterView} f @param {Record<string, any>} meta */
function flinchPose(f, meta) {
  const h = f.hit, kind = h?.kind ?? "light", since = f.since ?? 0;
  const clip = kind === "light" ? ((h?.combo ?? 0) < 2 ? "FT_Hit_Head_F" : (h?.combo ?? 0) % 2 ? "FT_Hit_Head_L" : "FT_Hit_Head_R")
    : kind === "special" || kind === "ult" ? "FT_Hit_Body_Big" : "FT_Hit_Head_Big_F";
  return pose(meta[clip] ? clip : CLIP_OF.hitstun, { speed: SPEED.flinch, fade: 0.04, hold: true, t: since * TICK * SPEED.flinch, key: `${clip}:hit` });
}

/** The clip a fighter should be playing, how to start it, and where in it the clip is now (`t` seconds): the actor starts it (at `start`, `speed`) when `key` changes,
 * or when `mt` goes back (the same move twice in a row), and otherwise just follows. @param {FighterView} f @param {Record<string, any>} meta clips.json @returns {Pose} */
export function poseFor(f, meta) {
  const mv = f.move ? /** @type {Record<string, any>} */ (MOVES)[f.move] : null, since = f.since ?? 0;
  // the ult cinematic (R28): the attacker's finisher plays over the 2.5 s shot, slowed so its impact lands where the camera's push-in does (ULT_IMPACT_S); the screen drives `cineT` off the server's freeze
  if (f.cine && f.state === "ult" && f.cineT !== undefined) {
    const clip = clipOfMove("ULT", f.char), m = meta[clip];
    if (m) { const speed = ((m.impact ?? 15) / FPS) / ULT_IMPACT_S; return pose(clip, { speed, fade: 0.1, key: `${clip}:cine`, t: Math.min(m.dur, f.cineT * speed) }); }
  }
  if (f.riposte !== undefined && f.riposte < RIPOSTE_TICKS && f.state === "attack" && meta.FT_Elbow) { // the counter caught a hit: he cracks back (docs/37)
    const start = 26 / FPS, speed = 1.4;
    return pose("FT_Elbow", { start, speed, fade: 0.04, key: "FT_Elbow:riposte", t: Math.min(meta.FT_Elbow.dur, start + f.riposte * TICK * speed) });
  }
  if (mv && (f.state === "attack" || f.state === "ult")) {
    const id = /** @type {string} */ (f.move), clip = clipOfMove(id, f.char), timing = strikeTiming(id, meta, f.char) ?? { start: 0, speed: 1 };
    const t = Math.min(meta[clip] ? meta[clip].dur : 9, timing.start + (f.mt * timing.speed) / FPS);
    return pose(clip, { start: timing.start, speed: timing.speed, fade: 0.06, key: `${clip}:${id}`, t, loop: !!meta[clip]?.loop });
  }
  // a reaction under the ult cinematic holds the hit pose: the KO fall waits for the cinematic's end (R28)
  if (f.cine && (f.state === "hitstun" || f.state === "knockdown" || f.state === "ko" || f.state === "crushed"))
    return pose("AIR_Hit", { fade: 0.05, hold: true, t: CINE_T, key: "AIR_Hit:cine" });
  // a tag: the incoming fighter runs in, the outgoing one back-hops (only over the footwork states: a hit or a move wins)
  if (f.state === "idle" || f.state === "walk" || f.state === "dash" || f.state === "hop") {
    if (f.entry !== undefined && f.entry < ENTRY_TICKS) return pose("FT_Run", { loop: true, speed: SPEED.run, fade: 0.06, key: "FT_Run:entry" });
    if (f.exit !== undefined && f.exit < HOP_TICKS) return pose("FT_Dodge_Back", { speed: SPEED.hop, fade: 0.05, key: "FT_Dodge_Back:out", t: f.exit * TICK * SPEED.hop });
  }
  switch (f.state) {
    case "walk": { const s = stepFor(f.mv); if (s) return pose(s.clip, { loop: true, speed: s.speed, fade: 0.15 }); break; }
    case "dash": return pose(CLIP_OF.dash, { loop: true, speed: SPEED.run, fade: 0.06, key: "FT_Run:dash" });
    case "hop": return pose(CLIP_OF.hop, { speed: SPEED.hop, fade: 0.05, key: "FT_Dodge_Back:hop", t: since * TICK * SPEED.hop });
    case "prejump": case "air": return jumpPose(f, meta);
    case "land": return pose(CLIP_OF.land, { speed: SPEED.land, fade: 0.05, t: since * TICK * SPEED.land });
    case "hitstun":
      if (f.wall) return pose("WALL_Splat", { fade: 0.04, hold: true, t: (f.wallT ?? since) * TICK, key: "WALL_Splat" });
      if ((f.y ?? 0) > 0) return f.air ? pose("AIR_Hit", { fade: 0.04, hold: true, t: since * TICK, key: "AIR_Hit" }) : pose("FT_Launched", { fade: 0.04, hold: true, speed: SPEED.launched, t: since * TICK * SPEED.launched, key: "FT_Launched" });
      return flinchPose(f, meta);
    case "blockstun": return pose(CLIP_OF.blockstun, { fade: 0.05, hold: true, cap: GUARD_CAP, speed: 1.6, t: Math.min(GUARD_CAP, since * TICK * 1.6), key: "FT_Block_High:guard" });
    case "crushed": return pose(CLIP_OF.crushed, { loop: true, fade: 0.1 });
    case "tech": return pose(CLIP_OF.tech, { speed: SPEED.tech, fade: 0.05, key: "FT_Dodge_Back:tech", t: since * TICK * SPEED.tech });
    case "knockdown": {
      const sweep = f.hit?.move === "SWEEP", clip = sweep ? "FT_Sweep_Fall" : CLIP_OF.knockdown, speed = sweep ? SPEED.sweep : SPEED.fall;
      return pose(clip, { fade: 0.05, hold: true, speed, t: since * TICK * speed, key: `${clip}:fall` });
    }
    case "getup": return pose(CLIP_OF.getup, { fade: 0.08, hold: true, speed: GETUP.speed, t: GETUP.start + since * TICK * GETUP.speed, start: GETUP.start, key: "FT_Get_Up:rise" });
    case "ko": return pose(CLIP_OF.ko, { fade: 0.05, hold: true, speed: SPEED.ko, t: since * TICK * SPEED.ko, key: "FT_KO_Back:ko" });
    default: break;
  }
  if (f.won === "win") return pose("FT_Win", { fade: 0.3, cel: true });
  if (f.won === "lose") return pose("FT_Lose", { fade: 0.3 });
  if (f.intro && f.state === "idle" && hasCane(f.char ?? "")) return pose(CLIP_OF.idle, { loop: true, fade: 0.3, cel: true }); // he waits upright, leaning on the cane
  if (f.show) return pose(f.show, { fade: 0.25, loop: f.show === "FT_Taunt", key: `${f.show}:show` });
  const step = f.state === "walk" ? stepFor(f.mv) : null;
  if (step) return pose(step.clip, { loop: true, speed: step.speed, fade: 0.15 });
  return pose(CLIP_OF.idle, { loop: true, fade: 0.2 });
}

/** A tag: the incoming fighter runs in for this many ticks (FT_Run), the outgoing one back-hops (tag.js HOP_OUT_TICKS). */
export const ENTRY_TICKS = 15, HOP_TICKS = 10;

/** A catch of an animal's own (docs/42 §8), where it is not the throw: the two clips from their first frame, `apart` m between the two in them. The victim's ends lying. */
export const CHAR_PAIR = /** @type {Record<string, Record<string, { att: string, mate: string, apart: number }>>} */ ({ snaps: { S_FWD: { att: "SNP_Roll_A", mate: "SNP_Roll_B", apart: 0.9 } } });

/** The throw pair (docs/34 §5.2): a grab that connects plays FT_Throw_Pair_A on the attacker and _B on the victim, both from the same tick.
 * The pair clips are authored with a 4 m approach; the part that plays is `from`..`to` seconds, at the speed that fits `seconds` (the sim's knockdown, 20 ticks; the get-up is the sim's `getup` state after it).
 * The screen pins each body to its sim spot (the clips' root drift is cancelled, actors3d) and the facings are the sim's: the pair's recorded offset (`meta.pair.fit`) is
 * only the authored approach. A special with a pair of its own (CHAR_PAIR) plays that one, whole, each body for its clip's length. `end`: where in his clip the one caught lies, so a knock-out leaves him there.
 * @param {any} e the server's `grab` event @param {Record<string, any>} meta @param {Record<string, string>} [chars] fighter id -> animal */
export function pairFor(e, meta, chars = {}) {
  if (!e || e.t !== "grab" || typeof e.by !== "string" || typeof e.on !== "string") return null;
  const own = CHAR_PAIR[chars[e.by]]?.[e.move];
  if (own && meta[own.att] && meta[own.mate]) {
    const mk = (/** @type {string} */ id, /** @type {string} */ clip) => ({ id, clip, seconds: meta[clip].dur, pose: pose(clip, { fade: PAIR.fade, key: `${clip}:pair`, hold: true }) });
    return { att: mk(e.by, own.att), mate: { ...mk(e.on, own.mate), end: meta[own.mate].dur }, from: 0, offset: null, apart: own.apart };
  }
  const a = meta.FT_Throw_Pair_A, b = meta.FT_Throw_Pair_B;
  if (!a || !b) return null;
  const mk = (/** @type {string} */ id, /** @type {string} */ clip) => ({ id, clip, seconds: PAIR.seconds, pose: pose(clip, { fade: PAIR.fade, key: `${clip}:pair`, start: PAIR.from, speed: PAIR.speed, t: PAIR.from }) });
  return { att: mk(e.by, "FT_Throw_Pair_A"), mate: { ...mk(e.on, "FT_Throw_Pair_B"), end: PAIR.to }, from: PAIR.from, offset: a.pair?.fit ?? null };
}
/** `fade` the crossfade into a pair clip; `from` / `to` the played stretch (s); `seconds` how long it runs on screen; `speed` = (to - from) / seconds. */
export const PAIR = { fade: 0.08, from: 2.2, to: 3.5, seconds: 0.67, get speed() { return (this.to - this.from) / this.seconds; } };

/** One-shot additive layer put on a fighter by a server event: a push for a block. (Flinches come from the sim's state, `poseFor`.)
 * @param {any} e @param {Record<string, any>} meta @returns {{ id: string, pose: Pose } | null} */
export function reactionFor(e, meta) {
  if (!e || typeof e.t !== "string") return null;
  const r = (/** @type {string} */ id, /** @type {string} */ clip) => (meta[clip] && typeof id === "string" ? { id, pose: pose(clip, { fade: 0.04, additive: true, key: `${clip}:react` }) } : null);
  switch (e.t) {
    case "block": return r(e.on, "HIT_Block");
    case "shove": return r(e.on, "HIT_Block");
    default: return null;
  }
}

/** What a `hit` / `grab` / `counter` event tells the defender's view: the kind of move that landed (light / heavy / special / ult / grab) and its id. @param {any} e @returns {{ id: string, hit: { kind: string, combo: number, move: string } } | null} */
export function hitFor(e) {
  if (!e || (e.t !== "hit" && e.t !== "grab") || typeof e.on !== "string") return null;
  const m = /** @type {Record<string, any>} */ (MOVES)[e.move];
  return m ? { id: e.on, hit: { kind: m.kind, combo: 0, move: e.move } } : null;
}
