// @ts-check
// The track list (docs/29 §2): the playable v2 tracks (height, banking, ramps, boosts, item rows). v2.1 adds four more.
import { downtown } from "./downtown.js";
import { boardwalk } from "./boardwalk.js";
import { sprint } from "./sprint.js";
import { fair } from "./fair.js";

/** @type {import('../track.js').TrackDef[]} */
export const TRACKS_V2 = [sprint, fair, downtown, boardwalk];

/** @param {string} id */
export const trackById = (id) => TRACKS_V2.find((t) => t.id === id) || null;

/** The tracks that ship an assets/tracks/<id>.glb (tools/build-tracks.js builds exactly these); the others get the procedural mesh with no GLB request. */
export const GLB_TRACK_IDS = ["downtown", "boardwalk", "sprint", "fair"];
