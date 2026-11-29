// @ts-check
// Builds games/racer/assets/crew3d/anims.glb (docs/29 §7, §9): the racer's own copy of the Couch Cup clips (no cross-game
// import). Nothing is fetched; the source is a folder holding an already-built anims.glb on this machine.
// The skins are no longer copied here: tools/build-crew.js builds them (docs/32 §3).
//
//   node games/racer/tools/build-crew3d.js <srcDir>
//     a folder holding anims.glb (art workspace: ~/hearth-art/characters/skins6; PC: games/football/assets/crew3d)
//
// Writes anims.glb trimmed to CLIPS_NEEDED (screen/crew-clips.js): unused animations, samplers and accessor data are
// dropped and the binary chunk is rebuilt. Fails fast, listing names, if a clip is missing.
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { CLIPS_NEEDED } from "../screen/crew-clips.js";
import { parseGlb, writeGlb } from "./glb.js";

const here = dirname(fileURLToPath(import.meta.url));
export const OUT = join(here, "..", "assets", "crew3d");

/** Keep only the animations named in `keep`; returns the new document or throws listing what is missing.
 * @param {{ json: any, bin: Buffer }} glb @param {string[]} keep */
export function trimAnims({ json, bin }, keep) {
  const have = new Set((json.animations || []).map((/** @type {any} */ a) => a.name));
  const missing = keep.filter((n) => !have.has(n));
  if (missing.length) throw new Error(`anims.glb is missing clips: ${missing.join(", ")}\n  it has: ${[...have].sort().join(", ")}`);
  const anims = json.animations.filter((/** @type {any} */ a) => keep.includes(a.name));
  const want = new Set();
  for (const a of anims) for (const s of a.samplers) { want.add(s.input); want.add(s.output); }
  for (const s of json.skins || []) if (s.inverseBindMatrices != null) want.add(s.inverseBindMatrices);
  const accOld = [...want].sort((a, b) => a - b);
  const accMap = new Map(accOld.map((o, n) => [o, n]));
  const bvOld = [...new Set(accOld.map((i) => json.accessors[i].bufferView))].sort((a, b) => a - b);
  const bvMap = new Map(bvOld.map((o, n) => [o, n]));
  /** @type {Buffer[]} */ const chunks = [];
  let at = 0;
  const bufferViews = bvOld.map((o) => {
    const v = json.bufferViews[o], data = bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
    const nv = { ...v, byteOffset: at, buffer: 0 };
    const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
    chunks.push(padded); at += padded.length;
    return nv;
  });
  const accessors = accOld.map((o) => ({ ...json.accessors[o], bufferView: bvMap.get(json.accessors[o].bufferView) }));
  const out = {
    ...json,
    accessors, bufferViews,
    buffers: [{ byteLength: at }],
    skins: (json.skins || []).map((/** @type {any} */ s) => ({ ...s, inverseBindMatrices: s.inverseBindMatrices != null ? accMap.get(s.inverseBindMatrices) : undefined })),
    animations: anims.map((/** @type {any} */ a) => ({ ...a, samplers: a.samplers.map((/** @type {any} */ s) => ({ ...s, input: accMap.get(s.input), output: accMap.get(s.output) })) })),
  };
  return { json: out, bin: Buffer.concat(chunks) };
}

/** @param {string} src @param {string} [out] */
export function build(src, out = OUT) {
  mkdirSync(out, { recursive: true });
  const sizes = /** @type {Record<string, number>} */ ({});
  const source = parseGlb(readFileSync(join(src, "anims.glb")));
  console.log(`source clips: ${(source.json.animations || []).map((/** @type {any} */ a) => a.name).sort().join(", ")}`);
  const trimmed = trimAnims(source, CLIPS_NEEDED);
  const glb = writeGlb(trimmed.json, trimmed.bin);
  writeFileSync(join(out, "anims.glb"), glb); sizes["anims.glb"] = glb.length;
  return sizes;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const src = process.argv[2];
  if (!src) { console.error("usage: node games/racer/tools/build-crew3d.js <srcDir>"); process.exit(1); }
  try { statSync(src); } catch { console.error(`no such folder: ${src}`); process.exit(1); }
  try {
    const sizes = build(src);
    for (const [f, n] of Object.entries(sizes)) console.log(`${f.padEnd(14)} ${(n / 1024).toFixed(0).padStart(6)} kB`);
    console.log(`${CLIPS_NEEDED.length} clips kept`);
  } catch (e) { console.error(e instanceof Error ? e.message : e); process.exit(1); }
}
