// @ts-check
// Builds games/football/assets/crew3d/ (docs/26 §3) from the repo's own crew skins in games/racer/assets/crew3d (written by the racer's build-crew.js, docs/32). Nothing is fetched: the source is a folder of
// already-built GLBs (by default the racer's, where build-crew.js writes them); raw Mixamo files never come near the repo.
//
//   node games/football/tools/build-crew3d.js [skinsDir] [animsDir]
//     skinsDir  default games/racer/assets/crew3d   (<id>_skin.glb for the six, docs/25 §1b)
//     animsDir  optional folder holding the full anims.glb; without it anims.glb is NOT rewritten (the shipped one stays)
//
// Copies the six skins, `celebrate.glb` (the six personal celebrations, docs/32 §8) when the source has it, and, only when animsDir is given, writes anims.glb trimmed to just the clips
// the renderer plays (CLIPS_NEEDED in screen/anim3d.js): unused animations, their samplers and accessor data are
// dropped and the binary chunk is rebuilt. Plain GLB surgery, no dependencies. Fails fast, listing every name,
// if the source lacks a clip.
import { readFileSync, writeFileSync, mkdirSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { CLIPS_NEEDED } from "../screen/anim3d.js";

const here = dirname(fileURLToPath(import.meta.url));
export const OUT = join(here, "..", "assets", "crew3d");
/** Where the skins are made (the racer's folder): the default source. */
export const SRC = join(here, "..", "..", "racer", "assets", "crew3d");
/** The six skins, shipped under their own names (docs/25 §1b). */
export const IDS = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
export const SKINS = Object.fromEntries(IDS.map((id) => [`${id}_skin.glb`, `${id}_skin.glb`]));

/** @param {Buffer} buf @returns {{ json: any, bin: Buffer }} */
export function parseGlb(buf) {
  if (buf.readUInt32LE(0) !== 0x46546c67 || buf.readUInt32LE(4) !== 2) throw new Error("not a GLB 2.0 file");
  const jl = buf.readUInt32LE(12), json = JSON.parse(buf.subarray(20, 20 + jl).toString("utf8"));
  const bl = buf.readUInt32LE(20 + jl);
  return { json, bin: buf.subarray(28 + jl, 28 + jl + bl) };
}

/** @param {any} json @param {Buffer} bin */
export function writeGlb(json, bin) {
  const pad = (/** @type {Buffer} */ b, /** @type {number} */ fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const j = pad(Buffer.from(JSON.stringify(json), "utf8"), 0x20), b = pad(bin, 0);
  const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + j.length + 8 + b.length, 8);
  jh.writeUInt32LE(j.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  bh.writeUInt32LE(b.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, jh, j, bh, b]);
}

/** Keep only the animations named in `keep`; returns the new document or throws listing what is missing.
 * @param {{ json: any, bin: Buffer }} glb @param {string[]} keep */
export function trimAnims({ json, bin }, keep) {
  const have = new Set((json.animations || []).map((/** @type {any} */ a) => a.name));
  const missing = keep.filter((n) => !have.has(n));
  if (missing.length) throw new Error(`anims.glb is missing clips: ${missing.join(", ")}\n  it has: ${[...have].sort().join(", ")}`);
  const anims = json.animations.filter((/** @type {any} */ a) => keep.includes(a.name));
  // accessors still referenced: animation samplers + skin inverse bind matrices
  const accOld = [];
  const want = new Set();
  for (const a of anims) for (const s of a.samplers) { want.add(s.input); want.add(s.output); }
  for (const s of json.skins || []) if (s.inverseBindMatrices != null) want.add(s.inverseBindMatrices);
  for (const i of [...want].sort((a, b) => a - b)) accOld.push(i);
  const accMap = new Map(accOld.map((o, n) => [o, n]));
  const bvOld = [...new Set(accOld.map((i) => json.accessors[i].bufferView))].sort((a, b) => a - b);
  const bvMap = new Map(bvOld.map((o, n) => [o, n]));
  /** @type {Buffer[]} */ const chunks = [];
  let at = 0;
  const bufferViews = bvOld.map((o) => {
    const v = json.bufferViews[o], data = bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
    const nv = { ...v, byteOffset: at }; delete nv.buffer; nv.buffer = 0;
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

/** @param {string} src skins folder @param {string} [animsSrc] folder with the full anims.glb; omitted = leave the shipped anims.glb alone */
export function build(src, animsSrc) {
  mkdirSync(OUT, { recursive: true });
  const sizes = /** @type {Record<string, number>} */ ({});
  for (const [out, from] of Object.entries(SKINS)) {
    const buf = readFileSync(join(src, from));
    parseGlb(buf); // a bad file stops here
    writeFileSync(join(OUT, out), buf); sizes[out] = buf.length;
  }
  if (existsSync(join(src, "celebrate.glb"))) {
    const buf = readFileSync(join(src, "celebrate.glb"));
    parseGlb(buf);
    writeFileSync(join(OUT, "celebrate.glb"), buf); sizes["celebrate.glb"] = buf.length;
  }
  if (animsSrc) {
    const trimmed = trimAnims(parseGlb(readFileSync(join(animsSrc, "anims.glb"))), CLIPS_NEEDED);
    const glb = writeGlb(trimmed.json, trimmed.bin);
    writeFileSync(join(OUT, "anims.glb"), glb); sizes["anims.glb"] = glb.length;
  }
  return sizes;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const src = process.argv[2] || SRC, animsSrc = process.argv[3];
  for (const d of [src, animsSrc]) if (d) try { statSync(d); } catch { console.error(`no such folder: ${d}`); process.exit(1); }
  try {
    const sizes = build(src, animsSrc);
    for (const [f, n] of Object.entries(sizes)) console.log(`${f.padEnd(14)} ${(n / 1024).toFixed(0).padStart(6)} kB`);
    console.log(animsSrc ? `${CLIPS_NEEDED.length} clips kept` : "anims.glb left alone");
  } catch (e) { console.error(e instanceof Error ? e.message : e); process.exit(1); }
}
