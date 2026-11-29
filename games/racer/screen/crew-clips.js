// @ts-check
// The crew animation clips the racer plays (docs/29 §7). tools/build-crew3d.js keeps exactly these in anims.glb.
// Seated driving has no clip: the pose is built in code from the rest pose.
export const CLIPS = {
  idle: "Idle_Loop",            // pre-race / podium waiting
  cheer: "MX_Cheer",            // finish, good place
  victory: "MX_Victory",        // podium dance
  defeated: "MX_Defeated",      // finish, poor place
  throwItem: "MX_Keeper_Throw", // item throw one-shot
  spinOut: "MX_Hit_Legs",       // spin-out / hit one-shot
  trick: "MX_Spin_Move",        // ramp trick one-shot
  fall: "MX_Fallen_Idle",       // wiped out, loops
};
/** Every clip the build script keeps — and the only ones the renderer may ask for. */
export const CLIPS_NEEDED = [...new Set(Object.values(CLIPS))];

/** Items whose use is a throw (docs/29 §4); Nitro and Shield have no arm swing. */
const THROWN = new Set(["oil", "paint", "drone", "boombox"]);

/** The one-shot a race event plays on a driver: `{ id, clip }` (a CLIPS key) or null.
 * @param {any} ev @returns {{ id: string, clip: "throwItem" | "spinOut" | "trick" } | null} */
export function oneShotFor(ev) {
  if (!ev || typeof ev.id !== "string") return null;
  if (ev.t === "use" && THROWN.has(ev.kind)) return { id: ev.id, clip: "throwItem" };
  if (ev.t === "hit" && !ev.blocked) return { id: ev.id, clip: "spinOut" };
  if (ev.t === "trick") return { id: ev.id, clip: "trick" };
  return null;
}

/** The looping clip a driver holds from the state alone (a CLIPS key, or "celebrate": the driver's own CEL_<name>, else MX_Cheer, see crew3d.js)
 * or null for the seated pose: 1st-3rd celebrate once finished (the last place of a field still hangs its head, a lone 1st celebrates),
 * and on the podium 1st-3rd celebrate while the unfinished hang their heads (docs/32 §8).
 * @param {{ phase: string, finished: boolean, pos: number, field: number }} k @returns {"celebrate" | "defeated" | null} */
export function holdFor(k) {
  if (k.phase === "podium") {
    if (!k.finished) return "defeated";
    return k.pos >= 1 && k.pos <= 3 ? "celebrate" : null;
  }
  if ((k.phase === "race" || k.phase === "results") && k.finished) {
    if (k.pos === 1) return "celebrate";
    if (k.field > 1 && k.pos === k.field) return "defeated";
    if (k.pos === 2 || k.pos === 3) return "celebrate";
  }
  return null;
}

const UPPER = /^DEF-(spine|neck|head|shoulder|upper_arm|forearm|hand|f_|thumb)/;
/** Seated drivers keep their legs on the seat: only rotation tracks of the spine, neck, head, arms and hands play. three.js
 * strips the dots from node names (DEF-upper_arm.L → DEF-upper_armL), the glTF file keeps them; both pass.
 * @param {string} trackName e.g. "DEF-upper_armL.quaternion" */
export function isUpperTrack(trackName) {
  const i = String(trackName).lastIndexOf(".");
  if (i < 0 || trackName.slice(i + 1) !== "quaternion") return false;
  return UPPER.test(trackName.slice(0, i).replace(/\./g, ""));
}
