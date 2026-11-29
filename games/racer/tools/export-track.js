// @ts-check
// Track exporter (docs/29 §2.1, §9): bakes a v2 track definition and writes the JSON the Blender track
// generator and the tests read. Usage: node games/racer/tools/export-track.js <id> → tools/out/<id>.track.json
// (committed; deterministic, numbers rounded to 3 decimals).
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bakeTrack, wallOffset } from "../track.js";
import { trackById } from "../tracks/index.js";

export const NOTE = "Sim (x, y) is the ground plane, z is up (Blender is Z-up too: use x, y, z directly). three.js maps sim (x, y, z) -> (x, z, -y). nx, ny is the left normal on the ground plane; bank is degrees, + = left side up; wallOffset is the centreline-to-barrier distance (the barrier's road-facing face: the sim wall); s is the 3D arc length in metres.";

/** Only on tracks with per-point width. */
export const WIDTH_NOTE = "Per-point width: samples carry w (full road width, m) and al / ar (dirt apron beyond the left / right road edge, m). The sim wall stands at w/2 + apron + (wallOffset - width/2) on that side; width is the nominal width. itemRows may carry a box count (5 across); aprons list the dirt strips (surface 'dirt': off-road factor).";

/** @param {number} v */
const r3 = (v) => Math.round(v * 1000) / 1000 + 0;

/** @param {import('../track.js').TrackDef} def */
export function exportTrack(def) {
  const t = bakeTrack(def), look = /** @type {{ look?: "day" | "night" }} */ (def).look;
  const wide = t.samples.some((p) => p.w !== t.width || p.al || p.ar); // per-point width / apron: only then do the samples carry them
  return {
    note: NOTE, ...(wide ? { widthNote: WIDTH_NOTE } : {}), id: t.id, name: t.name, time: t.time, ...(look ? { look } : {}), width: t.width, wallOffset: r3(wallOffset(t)), length: r3(t.length),
    samples: t.samples.map((p) => ({ x: r3(p.x), y: r3(p.y), z: r3(p.z), nx: r3(p.nx), ny: r3(p.ny), bank: r3(p.bank), s: r3(p.s), ...(wide ? { w: r3(p.w), al: r3(p.al), ar: r3(p.ar) } : {}) })),
    ramps: t.ramps.map((r) => ({ s: r3(r.s), len: r3(r.len), lift: r3(r.lift) })),
    boosts: t.boosts.map((b) => ({ s: r3(b.s), lateral: r3(b.lateral), len: r3(b.len) })),
    itemRows: t.itemRows.map((i) => ({ s: r3(i.s), ...(i.count ? { count: i.count } : {}) })),
    tunnels: t.tunnels.map((u) => ({ s: r3(u.s), len: r3(u.len) })),
    checkpoints: t.checkpoints.map(r3), start: { s: 0 }, dressing: t.dressing,
    ...(t.aprons.length ? { aprons: t.aprons.map((a) => ({ s: r3(a.s), len: r3(a.len), side: a.side, width: r3(a.width), ease: r3(a.ease ?? 10), ...(a.factor !== undefined ? { factor: r3(a.factor) } : {}) })) } : {}),
  };
}

/** One sample per line: compact but diff-friendly. @param {ReturnType<typeof exportTrack>} o */
export function toJson(o) {
  const { samples, ...rest } = o;
  const head = JSON.stringify(rest).slice(0, -1);
  return `${head},"samples":[\n${samples.map((p) => JSON.stringify(p)).join(",\n")}\n]}\n`;
}

const here = dirname(fileURLToPath(import.meta.url));
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const id = process.argv[2], def = id && trackById(id);
  if (!def || !("dressing" in def)) { console.error("usage: node export-track.js <sprint|downtown|boardwalk|fair>"); process.exit(1); }
  mkdirSync(join(here, "out"), { recursive: true });
  const file = join(here, "out", `${id}.track.json`);
  writeFileSync(file, toJson(exportTrack(def)));
  console.log(file);
}
