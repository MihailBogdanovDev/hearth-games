// @ts-check
// Builds games/fight/assets/{anims.glb, show.glb, poses.glb, clips.json}: the first two from the Mixamo FBX set, poses.glb from the original pose library (docs/34 §7.1, research "D").
//
//   node games/fight/tools/build-anims.js [--fbx <dir>] [--strips <dir>] [--dense <dir>] [--out <dir>]
//
//   --fbx     the raw X Bot FBX (without skin, 30 fps, keyframe reduction none), <name>.fbx per clip of tools/clips.js. Default $HEARTH_MIXAMO or ~/hearth-mixamo/fight.
//             They stay outside the repo: nothing here copies or commits them.
//   --strips  where the 3-snapshot contact strip of every pair is written. Default ~/hearth-art/fight/pairs (outside the repo).
//   --dense   skip Blender: use the dense.glb + meta.json of an earlier run in that folder.
//   --out     the assets folder (default games/fight/assets).
//   --only    mixamo | poses | all (default). poses = the original pose clips only (tools/blender/poses_fight_build.py, no FBX needed): poses.glb + their entries merged into clips.json.
//   --pose-strips  where the pose contact strips go (default ~/hearth-art/fight/poses); --poses-dense  a dense.glb + meta.json of an earlier pose run; --skins  two crew skins for the strips.
//
// Blender (tools/blender/retarget_fight.py, 30 fps bake onto the shared rig of the racer's anims.glb) writes a dense GLB; this script then drops the tracks the game does not
// play (fingers unless keepFingers, root, every translation but the hips, and a `stripY` clip's hips height), reduces keys per clip, quantises (glb-anim.js) and splits gameplay from show. The output is a pure
// function of the Blender result and Blender itself is deterministic for the same FBX set (checked: two builds are byte-identical on this machine, Blender 5.1.1).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGlb } from "./glb.js";
import { CLIPS, POSE_CLIPS } from "./clips.js";
import { FPS, buildAnimGlb, isFinger, makeContinuous, pickKeys, readClips, reduceKeys } from "./glb-anim.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const SCRIPT = join(HERE, "blender", "retarget_fight.py");
const POSES_SCRIPT = join(HERE, "blender", "poses_fight_build.py");
const RIG = join(HERE, "..", "..", "racer", "assets", "crew3d", "anims.glb");   // the shared rig: nodes, skin and rest pose are copied from it
const ASSETS = join(HERE, "..", "assets");
const MAC_DEFAULT = "/Applications/Blender.app/Contents/MacOS/Blender", WIN_DEFAULT = "D:\\Blender\\blender.exe";

/** HEARTH_BLENDER, else the Windows or macOS install if present, else `blender` on PATH. @param {{ env?: Record<string, string | undefined>, exists?: (p: string) => boolean }} [o] */
export function findBlender({ env = process.env, exists = existsSync } = {}) {
  if (env.HEARTH_BLENDER) return env.HEARTH_BLENDER;
  if (exists(WIN_DEFAULT)) return WIN_DEFAULT;
  if (exists(MAC_DEFAULT)) return MAC_DEFAULT;
  return "blender";
}

/** True when a Blender can be started here. */
export function haveBlender() {
  const b = findBlender();
  return b !== "blender" || spawnSync("blender", ["--version"]).status === 0;
}

/** Run `blender -b --factory-startup -P script -- args` (cwd = the drive root, args absolute). One Blender at a time.
 * @param {string} script @param {string[]} args @returns {Promise<void>} */
export function runBlender(script, args) {
  const abs = resolve(script);
  return new Promise((ok, fail) => {
    const p = spawn(findBlender(), ["-b", "--factory-startup", "-P", abs, "--", ...args], { cwd: parse(abs).root, stdio: "inherit" });
    p.on("error", fail);
    p.on("exit", (code) => (code === 0 ? ok() : fail(new Error(`blender exited with ${code}`))));
  });
}

/** What the Blender script is told about each clip. @param {import("./clips.js").ClipDef[]} defs */
export const manifest = (defs) => defs.map(({ name, root, trim, loop, keepFingers, impact, pair }) => ({ name, root, trim, loop, keepFingers, impact, pair }));

const r3 = (/** @type {number} */ x) => Math.round(x * 1000) / 1000;

/** One dense clip -> the keys the game keeps: tracks per the def, loop closed, hemisphere continuous, keys reduced. @param {{ name: string, root?: string, loop?: boolean, keepFingers?: boolean, fingersOnly?: boolean, loopFrom?: number, stripY?: boolean }} def
 * @param {import("./glb-anim.js").Clip} clip @param {number} [standY] the hips height a `stripY` clip is flattened to @returns {{ kept: { name: string, times: number[], tracks: import("./glb-anim.js").Track[] }, last: number }} */
function reduceClip(def, clip, standY) {
  const tracks = clip.tracks.filter((t) => {
    if (def.fingersOnly) return t.path === "rotation" && isFinger(t.node);
    return t.path === "rotation" ? t.node !== "root" && (def.keepFingers || !isFinger(t.node)) : t.node === "DEF-hips";
  });
  if (def.stripY) {                              // the sim lifts the actor: the hips' VERTICAL translation (the rig is Z-up: node translation z; y is fore/aft and follows the root mode) becomes the constant standing height, the rotation stays
    const h = tracks.find((t) => t.path === "translation" && t.node === "DEF-hips");
    if (!h || standY === undefined) throw new Error(`${def.name}: stripY needs a hips translation track and a standing height`);
    for (let i = 2; i < h.values.length; i += 3) h.values[i] = standY;
  }
  let n = clip.times.length;
  clip.times.forEach((t, i) => { if (Math.abs(t * FPS - i) > 1e-3) throw new Error(`${def.name}: key ${i} is at ${t} s, not on the ${FPS} fps grid`); });
  if (def.loop) {                                // the loop closes: one more key equal to the first, one frame after the last
    for (const t of tracks) t.values.push(...t.values.slice(0, t.path === "rotation" ? 4 : 3));
    n += 1;
  }
  for (const t of tracks) makeContinuous(t);     // after the closing key, so that it too lands in the hemisphere of the key before it (a long turn can end opposite the first key)
  const times = Array.from({ length: n }, (_, i) => i / FPS);
  const keep = reduceKeys(times, tracks, { pin: def.loopFrom === undefined ? [] : [Math.round(def.loopFrom * FPS)] });
  return { kept: { name: def.name, times: keep.map((i) => times[i]), tracks: tracks.map((t) => pickKeys(t, keep)) }, last: keep[keep.length - 1] };
}

/** The standing hips height of the build: frame 0 of FT_Idle when it is in the dense GLB, else the rest pose's. @param {import("./glb-anim.js").Clip | undefined} idle @param {{ json: any }} skeleton */
function standingHipsY(idle, skeleton) {
  const t = idle && idle.tracks.find((x) => x.path === "translation" && x.node === "DEF-hips");
  if (t) return t.values[2];
  const n = skeleton.json.nodes.find((/** @type {any} */ x) => x.name === "DEF-hips");
  return n.translation[2];
}

/**
 * The pure half of the build: a dense GLB (every clip sampled each frame) + the Blender meta -> the two GLBs and clips.json.
 * @param {{ json: any, bin: Buffer }} dense @param {{ clips: Record<string, any>, pairs: Record<string, any> }} meta
 * @param {{ json: any, bin: Buffer }} skeleton @param {import("./clips.js").ClipDef[]} [defs]
 */
export function processDense(dense, meta, skeleton, defs = CLIPS) {
  const all = readClips(dense);
  const standY = standingHipsY(all.FT_Idle, skeleton);
  /** @type {Record<string, any>} */
  const info = {};
  /** @type {{ gameplay: any[], show: any[] }} */ const out = { gameplay: [], show: [] };
  for (const def of defs) {
    const clip = all[def.name];
    if (!clip) throw new Error(`the Blender output has no clip ${def.name}`);
    const { kept, last } = reduceClip(def, clip, standY);
    out[def.file === "show" ? "show" : "gameplay"].push(kept);
    const m = meta.clips[def.name];
    /** @type {Record<string, any>} */ const e = { dur: r3(last / FPS), loop: !!def.loop, root: def.root };
    if (def.impact) e.impact = m.impact;
    if (def.stripY) e.stripY = true;
    if (m.travel) e.travel = m.travel;
    if (def.pair) e.pair = meta.pairs[def.name];
    info[def.name] = e;
  }
  return { anims: buildAnimGlb(skeleton, out.gameplay), show: buildAnimGlb(skeleton, out.show), clips: info };
}

/**
 * The pure half of the pose build (tools/blender/poses_fight_build.py): the dense GLB of the original pose clips -> poses.glb and their clips.json entries
 * ({ dur, loop, root } + additive / loopFrom from clips.js). A loop's dense clip leaves out the closing frame; reduceClip appends it.
 * @param {{ json: any, bin: Buffer }} dense @param {any} _meta @param {{ json: any, bin: Buffer }} skeleton @param {import("./clips.js").PoseDef[]} [defs]
 */
export function processPoses(dense, _meta, skeleton, defs = POSE_CLIPS) {
  const all = readClips(dense);
  /** @type {Record<string, any>} */ const info = {};
  const kept = [];
  for (const def of defs) {
    const clip = all[def.name];
    if (!clip) throw new Error(`the Blender output has no pose clip ${def.name}`);
    const r = reduceClip(def, clip);
    kept.push(r.kept);
    /** @type {Record<string, any>} */ const e = { dur: r3(r.last / FPS), loop: !!def.loop, root: def.root };
    if (def.additive) e.additive = true;
    if (def.loopFrom !== undefined) e.loopFrom = def.loopFrom;
    if (def.impact !== undefined) e.impact = def.impact;
    info[def.name] = e;
  }
  return { poses: buildAnimGlb(skeleton, kept), clips: info };
}

/** clips.json with the pose entries (re)placed after the Mixamo ones. @param {Record<string, any>} clips @param {Record<string, any>} poses */
export function mergeClips(clips, poses) {
  const out = Object.fromEntries(Object.entries(clips).filter(([k]) => !(k in poses)));
  return { ...out, ...poses };
}

/** @param {string[]} argv */
function parseArgs(argv) {
  const a = /** @type {Record<string, string>} */ ({});
  for (let i = 0; i < argv.length; i += 2) a[argv[i].replace(/^--/, "")] = argv[i + 1];
  return a;
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const out = resolve(a.out || ASSETS);
  const only = a.only || "all";
  if (!["all", "mixamo", "poses"].includes(only)) throw new Error(`--only is mixamo, poses or all, not ${only}`);
  const skeleton = parseGlb(readFileSync(RIG));
  mkdirSync(out, { recursive: true });
  const clipsPath = join(out, "clips.json");
  /** @type {Record<string, any>} */ let clips = {};
  if (only !== "poses") {
    let dir = a.dense && resolve(a.dense);
    if (!dir) {
      const fbx = resolve(a.fbx || process.env.HEARTH_MIXAMO || join(homedir(), "hearth-mixamo", "fight"));
      const missing = CLIPS.filter((c) => !existsSync(join(fbx, `${c.name}.fbx`))).map((c) => c.name);
      if (missing.length) throw new Error(`no FBX in ${fbx} for: ${missing.join(", ")}`);
      dir = mkdtempSync(join(tmpdir(), "fight-anims-"));
      const man = join(dir, "manifest.json");
      writeFileSync(man, JSON.stringify(manifest(CLIPS)));
      const strips = resolve(a.strips || join(homedir(), "hearth-art", "fight", "pairs"));
      await runBlender(SCRIPT, ["--anims", RIG, "--fbx", fbx, "--manifest", man, "--out", dir, "--strips", strips]);
    }
    const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
    const res = processDense(parseGlb(readFileSync(join(dir, "dense.glb"))), meta, skeleton);
    writeFileSync(join(out, "anims.glb"), res.anims);
    writeFileSync(join(out, "show.glb"), res.show);
    clips = res.clips;
    console.log(`anims.glb ${res.anims.length} B, show.glb ${res.show.length} B, ${Object.keys(res.clips).length} clips`);
  } else if (existsSync(clipsPath)) clips = JSON.parse(readFileSync(clipsPath, "utf8"));
  if (only !== "mixamo") {
    let dir = a["poses-dense"] && resolve(a["poses-dense"]);
    if (!dir) {
      dir = mkdtempSync(join(tmpdir(), "fight-poses-"));
      const skins = a.skins || [join("riot_skin.glb"), join("silk_skin.glb")].map((f) => join(HERE, "..", "..", "racer", "assets", "crew3d", f)).join(",");
      const strips = resolve(a["pose-strips"] || join(homedir(), "hearth-art", "fight", "poses"));
      await runBlender(POSES_SCRIPT, ["--anims", RIG, "--out", dir, "--strips", strips, "--skins", skins]);
    }
    const res = processPoses(parseGlb(readFileSync(join(dir, "dense.glb"))), JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")), skeleton);
    writeFileSync(join(out, "poses.glb"), res.poses);
    clips = mergeClips(clips, res.clips);
    console.log(`poses.glb ${res.poses.length} B, ${Object.keys(res.clips).length} clips`);
  }
  writeFileSync(clipsPath, JSON.stringify(clips, null, 1) + "\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main().catch((e) => { console.error(e.message); process.exit(1); });
