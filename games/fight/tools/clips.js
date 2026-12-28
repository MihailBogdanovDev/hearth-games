// @ts-check
// The Bonk Brawl Mixamo clip list (docs/34 §7.1), copied from the research table (mixamo-clips.md §5 Must + Should, §6 Bonk Brawl additions): out name, Mixamo product id,
// the root mode the retarget uses, and the per-clip build flags. The raw FBX (X Bot, FBX, without skin, 30 fps, keyframe reduction none, downloaded in place
// where Mixamo offers the option; the build removes the drift itself for `root: "inplace"`) live outside the repo in ~/hearth-mixamo/fight/<name>.fbx and never get committed.
//
//   root        "inplace" (hips xy minus the linear start-to-end drift) | "start" (hips xy relative to the first frame; the travel is recorded)
//   loop        the clip is a loop: a last frame that repeats the first is dropped
//   impact      the striking limb ("hand" | "foot" | "knee" | "elbow"): clips.json gets the tick of full extension
//   keepFingers keep the 30 finger tracks (open hands: taunts, win); every other clip drops them (the game poses one static fist)
//   pair        the mate clip of a paired takedown / throw: clips.json gets { mate, dx, dz, dyaw } from the frame-0 hips of the two source clips
//   file        "show" goes to show.glb (lazy-loaded); the default is anims.glb (gameplay)
//   trim        [from, to] source frames (30 fps, inclusive) kept; default the whole clip
//   stripY      remove the hips' VERTICAL translation (rotation stays): the clip plays while the sim lifts the actor by f.y (jumps, air kicks, launched, juggle), so the clip must
//               not lift him a second time. The hips Y becomes the standing height (frame 0 of FT_Idle, else the rest pose); x / z keep the root mode. clips.json gets `stripY: true`.
//               Grounded specials (hurricane, flying kick, spins, butterfly, backflip, combos) do not set it: they keep their visual hop.

/** @typedef {{ name: string, id: string, root: "inplace" | "start", loop?: boolean, impact?: "hand" | "foot" | "knee" | "elbow",
 *   keepFingers?: boolean, pair?: string, file?: "show", trim?: [number, number], stripY?: boolean }} ClipDef */

/** @type {ClipDef[]} */
export const CLIPS = [
  { name: "FT_Idle", id: "c9ca582c-b96c-11e4-a802-0aaa78deedf9", root: "inplace", loop: true },
  { name: "FT_Step_Fwd", id: "c9c720b7-b96c-11e4-a802-0aaa78deedf9", root: "inplace", loop: true },
  { name: "FT_Step_Back", id: "c9c72478-b96c-11e4-a802-0aaa78deedf9", root: "inplace", loop: true },
  { name: "FT_Step_R", id: "c9c71582-b96c-11e4-a802-0aaa78deedf9", root: "inplace", loop: true },
  { name: "FT_Step_L", id: "c9c719fe-b96c-11e4-a802-0aaa78deedf9", root: "inplace", loop: true },
  { name: "FT_Jab", id: "c9c5f7e1-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand" },
  { name: "FT_Cross", id: "c9c5f8da-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand" },
  { name: "FT_Hook_Lead", id: "c9c5f9cb-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand" },
  { name: "FT_Hook_Rear", id: "c9c5fab8-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand" },
  { name: "FT_Upper_Lead", id: "c9c71880-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand", trim: [0, 34] },
  { name: "FT_Upper_Rear", id: "c9c70319-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand", trim: [0, 34] },
  { name: "FT_Body_Jab", id: "c9cb144f-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand" },
  { name: "FT_Kick_Low", id: "c9cd28fc-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot" },
  { name: "FT_Kick_Body", id: "c9cd385b-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot" },
  { name: "FT_Kick_High", id: "c9cd39f5-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot" },
  { name: "FT_Block_High", id: "c9caee1d-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Block_Low", id: "c9caf317-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Hit_Head_L", id: "c9cb033b-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Hit_Head_R", id: "c9cb0575-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Hit_Head_F", id: "c9cb07b2-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Hit_Head_Big_F", id: "c9cb0637-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Hit_Body", id: "c9cafd3d-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Rocked", id: "c9cb0870-b96c-11e4-a802-0aaa78deedf9", root: "start" },
  { name: "FT_Dazed_Loop", id: "c9c69efe-b96c-11e4-a802-0aaa78deedf9", root: "inplace", loop: true },
  { name: "FT_Knockdown", id: "c9ca7f74-b96c-11e4-a802-0aaa78deedf9", root: "start" },
  { name: "FT_KO_Back", id: "c9c725f7-b96c-11e4-a802-0aaa78deedf9", root: "start", trim: [18, 110] },
  { name: "FT_Get_Up", id: "c9c90823-b96c-11e4-a802-0aaa78deedf9", root: "start" },
  { name: "FT_Win", id: "c9cb3a87-b96c-11e4-a802-0aaa78deedf9", root: "inplace", keepFingers: true, file: "show" },
  { name: "FT_Lose", id: "c9cb3878-b96c-11e4-a802-0aaa78deedf9", root: "inplace", file: "show" },
  { name: "FT_Pivot_L", id: "c9cb0b78-b96c-11e4-a802-0aaa78deedf9", root: "start" },
  { name: "FT_Pivot_R", id: "c9cb0cf9-b96c-11e4-a802-0aaa78deedf9", root: "start" },
  { name: "FT_Kick_Round", id: "c9cd3af5-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot" },
  { name: "FT_Kick_Side", id: "c9cd278a-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot" },
  { name: "FT_Teep", id: "c9c63e81-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot" },
  { name: "FT_Body_Hook", id: "c9cb0db7-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand" },
  { name: "FT_Knee", id: "c9cae0e3-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "knee" },
  { name: "FT_Elbow", id: "c9c61b83-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "elbow" },
  { name: "FT_Block_High_L", id: "c9caed58-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Block_High_R", id: "c9caeedc-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Dodge_Back", id: "c9c619e3-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Dodge_Fwd", id: "c9c61914-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Hit_Head_Med_L", id: "c9cb027f-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Hit_Head_Med_R", id: "c9cb04b8-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Hit_Head_Big_L", id: "c9cb01c1-b96c-11e4-a802-0aaa78deedf9", root: "start" },
  { name: "FT_Hit_Head_Big_R", id: "c9cb03fa-b96c-11e4-a802-0aaa78deedf9", root: "start" },
  { name: "FT_Hit_Ribs", id: "c9cafa24-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Hit_Body_Big", id: "c9cafc81-b96c-11e4-a802-0aaa78deedf9", root: "inplace" },
  { name: "FT_Hit_Upper", id: "c9cb0936-b96c-11e4-a802-0aaa78deedf9", root: "start" },
  { name: "FT_Sweep_Fall", id: "c9c7f722-b96c-11e4-a802-0aaa78deedf9", root: "start" },
  { name: "FT_KO_Front", id: "c9c7216e-b96c-11e4-a802-0aaa78deedf9", root: "start", trim: [24, 125] },
  { name: "FT_Fall_Over", id: "c9c91079-b96c-11e4-a802-0aaa78deedf9", root: "start" },
  { name: "FT_Throw_Pair_A", id: "c9c7a795-b96c-11e4-a802-0aaa78deedf9", root: "start", pair: "FT_Throw_Pair_B" },
  { name: "FT_Throw_Pair_B", id: "c9c7a914-b96c-11e4-a802-0aaa78deedf9", root: "start", pair: "FT_Throw_Pair_A" },
  { name: "FT_Taunt", id: "c9cb3946-b96c-11e4-a802-0aaa78deedf9", root: "inplace", keepFingers: true, file: "show" },
  { name: "FT_Flex", id: "c9c706d2-b96c-11e4-a802-0aaa78deedf9", root: "inplace", keepFingers: true, file: "show" },
  // ---- Bonk Brawl additions (docs/34 §7.1, mixamo-clips.md §6). All root "inplace": the sim owns x. `stripY`: the sim lifts the actor by f.y while these play.
  { name: "FT_Jump_Up", id: "c9c9d919-b96c-11e4-a802-0aaa78deedf9", root: "inplace", stripY: true, trim: [13, 25] },
  { name: "FT_Jump_InPlace", id: "c9ccee21-b96c-11e4-a802-0aaa78deedf9", root: "inplace", stripY: true, trim: [20, 42] },
  { name: "FT_Fall_Idle", id: "c9c991b1-b96c-11e4-a802-0aaa78deedf9", root: "inplace", loop: true, stripY: true },
  { name: "FT_Land", id: "c9c808ef-b96c-11e4-a802-0aaa78deedf9", root: "inplace", trim: [11, 40] },
  { name: "FT_Air_Kick", id: "c9ca84cb-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot", stripY: true, trim: [24, 46] },
  { name: "FT_Flip_Kick", id: "c9ca9f2f-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot", stripY: true, trim: [15, 48] },
  { name: "FT_Launched", id: "c9cdb4c8-b96c-11e4-a802-0aaa78deedf9", root: "inplace", stripY: true, trim: [0, 20] },
  { name: "FT_Juggle_Float", id: "c9c6d01a-b96c-11e4-a802-0aaa78deedf9", root: "inplace", loop: true, stripY: true, trim: [0, 53] },
  { name: "FT_Flying_Kick", id: "c9cd423b-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot", trim: [0, 34] },
  { name: "FT_Kick_Spin", id: "c9cd2845-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot", trim: [8, 46] },
  { name: "FT_Flying_Knee", id: "c9ca9a5a-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "knee", trim: [12, 56] },
  { name: "FT_Butterfly_Kick", id: "c9c62882-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot", trim: [42, 75] },
  { name: "FT_Punch_Combo4", id: "c9caf4f2-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand", trim: [10, 50] },
  { name: "FT_Punch_Combo8", id: "c9caf5b4-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand", trim: [6, 61] },
  { name: "FT_Palm_Push", id: "c9c69cbf-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand", trim: [27, 78] },
  { name: "FT_Throw_Obj", id: "c9cb09fa-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "hand", trim: [8, 46] },
  { name: "FT_Run", id: "c9c99715-b96c-11e4-a802-0aaa78deedf9", root: "inplace", loop: true },
  { name: "FT_Backflip_Upper", id: "c9c7a617-b96c-11e4-a802-0aaa78deedf9", root: "inplace", impact: "foot", trim: [30, 80] },
];

export const SHOW_CLIPS = CLIPS.filter((c) => c.file === "show").map((c) => c.name);
export const GAMEPLAY_CLIPS = CLIPS.filter((c) => c.file !== "show").map((c) => c.name);

// The original pose clips (docs/33 §9.1, research mixamo-clips.md §2 gap table), built in Blender by tools/blender/poses_fight*.py into poses.glb (no FBX; the flags live here, the motion there).
//   additive    a delta over whatever the mixer plays (three.js AnimationUtils.makeClipAdditive at load): clips.json carries `additive: true`; the clip starts on the rest pose
//   loopFrom    a hold-with-a-pulse clip: [loopFrom, dur] repeats in whole cycles (the last key equals the key at loopFrom, which is kept), so a variable-length hold loops there
//   keepFingers the 30 finger tracks stay (grips); fingersOnly: ONLY the 30 finger joints (the static fist, applied over the mixer)

/** @typedef {{ name: string, root: "inplace", loop?: boolean, additive?: boolean, loopFrom?: number, keepFingers?: boolean, fingersOnly?: boolean, impact?: number }} PoseDef */

/** @type {PoseDef[]} */
export const POSE_CLIPS = [
  { name: "HIT_Leg", root: "inplace", additive: true },
  { name: "HIT_Block", root: "inplace", additive: true },
  { name: "CTR_Stance", root: "inplace", loop: true },
  { name: "AIR_Hit", root: "inplace" },
  { name: "WALL_Splat", root: "inplace" },
  { name: "FIST", root: "inplace", fingersOnly: true },
  // Snaps' own moves (docs/42 §8, tools/blender/moves_fight.py): one frame a tick, `impact` = the move's first active tick
  { name: "SNP_Tail_Whip", root: "inplace", impact: 8 },
  { name: "SNP_Dive", root: "inplace", impact: 12 },
  { name: "SNP_Roll_A", root: "inplace" },
  { name: "SNP_Roll_B", root: "inplace" },
  { name: "SNP_Chomp", root: "inplace", impact: 5 },
  // SWAMP SPIN: the grab (and the swing that misses), and the two bodies of its 2.5 s scene (screen/scenes.js)
  { name: "SNP_Jaws", root: "inplace", impact: 6 },
  { name: "SNP_Spin_A", root: "inplace" },
  { name: "SNP_Spin_B", root: "inplace" },
];

// Every clip name the game needs (gameplay + show + poses): clips.json must hold all of them (test/anims-budget.test.js), and the screen's CLIP_OF map is checked against clips.json.
export const REQUIRED_CLIPS = [
  "FT_Idle", "FT_Step_Fwd", "FT_Step_Back", "FT_Step_L", "FT_Step_R", "FT_Run", "FT_Pivot_L", "FT_Pivot_R",
  "FT_Jump_Up", "FT_Jump_InPlace", "FT_Fall_Idle", "FT_Land",
  "FT_Jab", "FT_Cross", "FT_Hook_Lead", "FT_Hook_Rear", "FT_Upper_Lead", "FT_Upper_Rear", "FT_Body_Jab", "FT_Body_Hook", "FT_Elbow", "FT_Knee",
  "FT_Kick_Low", "FT_Kick_Body", "FT_Kick_High", "FT_Kick_Round", "FT_Kick_Side", "FT_Teep", "FT_Air_Kick", "FT_Flip_Kick",
  "FT_Flying_Kick", "FT_Kick_Spin", "FT_Flying_Knee", "FT_Butterfly_Kick", "FT_Punch_Combo4", "FT_Punch_Combo8", "FT_Palm_Push", "FT_Throw_Obj", "FT_Backflip_Upper",
  "FT_Block_High", "FT_Block_High_L", "FT_Block_High_R", "FT_Block_Low", "FT_Dodge_Back", "FT_Dodge_Fwd",
  "FT_Hit_Head_F", "FT_Hit_Head_L", "FT_Hit_Head_R", "FT_Hit_Head_Med_L", "FT_Hit_Head_Med_R", "FT_Hit_Head_Big_F", "FT_Hit_Head_Big_L", "FT_Hit_Head_Big_R",
  "FT_Hit_Body", "FT_Hit_Body_Big", "FT_Hit_Ribs", "FT_Hit_Upper", "FT_Rocked", "FT_Dazed_Loop",
  "FT_Launched", "FT_Juggle_Float", "FT_Knockdown", "FT_Sweep_Fall", "FT_Fall_Over", "FT_KO_Back", "FT_KO_Front", "FT_Get_Up",
  "FT_Throw_Pair_A", "FT_Throw_Pair_B", "FT_Win", "FT_Lose", "FT_Taunt", "FT_Flex",
  "HIT_Leg", "HIT_Block", "CTR_Stance", "AIR_Hit", "WALL_Splat", "FIST",
  "SNP_Tail_Whip", "SNP_Dive", "SNP_Roll_A", "SNP_Roll_B", "SNP_Chomp", "SNP_Jaws", "SNP_Spin_A", "SNP_Spin_B",
];
