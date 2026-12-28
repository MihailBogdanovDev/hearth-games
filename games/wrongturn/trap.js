// @ts-check
// One fork's trap (docs/41): the trapper picks a road, the first other kart there is caught, and after that it is debris
// over half the road. Also who gets the job. Pure: the server says when to open, lock and close, and does the slowing.
// Side: +1 = the left road, −1 = the right one, 0 = not known. `lateral` is positive to the left.

import { TRAP_S, DEBRIS_LEN } from "./tuning.js";

/** @typedef {0 | 1 | -1} Side */
/** `side` = the trapped road, `debris` = the half of it the debris covers, `hit` = who was caught or clipped.
 * @typedef {{ fork: number, phase: "idle" | "choosing" | "armed" | "sprung" | "gone", trapper: string | null, side: Side, debris: Side, hit: Set<string> }} Trap */

/** @param {number} fork @returns {Trap} */
export const createTrap = (fork) => ({ fork, phase: "idle", trapper: null, side: 0, debris: 0, hit: new Set() });

/** Who sets the next trap: the last person, or, with only one person still racing, whoever is last, bot or not. Of two
 * level with each other, the one later in the list. @param {{ id: string, bot: boolean, progress: number, finished: boolean }[]} racers */
export function trapperOf(racers) {
  const racing = racers.filter((r) => !r.finished), people = racing.filter((r) => !r.bot);
  if (racing.length < 2 || !people.length) return null;
  return (people.length > 1 ? people : racing).reduce((last, r) => (r.progress <= last.progress ? r : last)).id;
}

/** @param {Trap} trap @param {string} id */
export function openTrap(trap, id) {
  if (trap.phase !== "idle") return false;
  trap.phase = "choosing"; trap.trapper = id;
  return true;
}

/** The first choice counts. @param {Trap} trap @param {string} id @param {number} side */
export function chooseSide(trap, id, side) {
  if (trap.phase !== "choosing" || id !== trap.trapper || trap.side !== 0 || (side !== 1 && side !== -1)) return false;
  trap.side = side;
  return true;
}

/** No choice by now (or the trapper has left): a random road. @param {Trap} trap @param {() => number} rng */
export function lockTrap(trap, rng) {
  if (trap.phase !== "choosing") return false;
  trap.phase = "armed"; trap.side ||= rng() < 0.5 ? 1 : -1;
  return true;
}

/** A kart on this fork's `side` road moved from `s0` to `s1`. Both are on this road: being handed to it or put back on
 * it is not a movement. Call in race order: the first one over an armed trap is caught. @param {Trap} trap @param {{ id: string, side: Side, s0: number, s1: number, lateral: number }} move
 * @returns {"caught" | "clipped" | null} */
export function passTrap(trap, { id, side, s0, s1, lateral }) {
  if (side !== trap.side || id === trap.trapper || trap.hit.has(id)) return null;
  const half = lateral < 0 ? -1 : 1;
  if (trap.phase === "armed" && s0 < TRAP_S && s1 >= TRAP_S) {
    trap.phase = "sprung"; trap.debris = half; trap.hit.add(id);
    return "caught";
  }
  if (trap.phase !== "sprung" || half !== trap.debris || Math.max(s0, s1) < TRAP_S || Math.min(s0, s1) > TRAP_S + DEBRIS_LEN) return null;
  trap.hit.add(id);
  return "clipped";
}

/** The fork is behind everyone, whether or not the trap went off. @param {Trap} trap */
export function closeTrap(trap) {
  if (trap.phase === "gone") return false;
  trap.phase = "gone";
  return true;
}
