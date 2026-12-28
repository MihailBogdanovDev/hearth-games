// @ts-check
// The alley's shipped art (docs/40 §5, §6): six phone pictures, six skins and one clip file, made by platform/tools/alley/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseGlb } from "../platform/tools/alley/glb.js";
import { readClips } from "../platform/tools/alley/glb-anim.js";
import { startServer } from "../platform/server/app.js";
import { SKIP_DIRS, watchFiles } from "../platform/server/watchfiles.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const IDS = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
const CLIPS = ["Idle_Loop", "Walk_Loop", "Jog_Fwd_Loop", "Wave", "MX_Cheer", "FT_Taunt", ...IDS.map((id) => `CEL_${id}`)];
const PICS = "platform/client/crew", ART = "platform/client/screen/alley/assets";
const read = (/** @type {string} */ f) => readFileSync(`${ROOT}${f}`);
const glb = () => parseGlb(read(`${ART}/anims.glb`));
const clips = () => readClips(glb());

/** @typedef {number[]} Q @typedef {Record<string, { rotation?: Q, translation?: number[] }>} Pose */
/** @param {Q} a @param {Q} b */
const degrees = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.reduce((s, x, i) => s + x * b[i], 0)) / Math.hypot(...a) / Math.hypot(...b))) * 180 / Math.PI;
/** Key i of a clip. @param {import("../platform/tools/alley/glb-anim.js").Clip} c @param {number} i @returns {Pose} */
function poseAt(c, i) {
  /** @type {Pose} */ const out = {};
  for (const t of c.tracks) { const n = t.path === "rotation" ? 4 : 3; (out[t.node] ??= {})[t.path] = t.values.slice(i * n, i * n + n); }
  return out;
}
/** World place of every node of a skin in a pose. @param {any} json @param {Pose} pose @returns {Record<string, number[]>} */
function places(json, pose) {
  /** @type {Record<string, number[]>} */ const out = {};
  /** @param {Q} q @param {number[]} v */
  const turn = ([x, y, z, w], [a, b, c]) => { const t = [2 * (y * c - z * b), 2 * (z * a - x * c), 2 * (x * b - y * a)]; return [a + w * t[0] + y * t[2] - z * t[1], b + w * t[1] + z * t[0] - x * t[2], c + w * t[2] + x * t[1] - y * t[0]]; };
  /** @param {Q} a @param {Q} b */
  const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const walk = (/** @type {number} */ i, /** @type {number[]} */ p, /** @type {Q} */ q) => {
    const n = json.nodes[i], at = turn(q, pose[n.name]?.translation || n.translation || [0, 0, 0]).map((x, k) => x + p[k]);
    out[n.name] = at;
    for (const c of n.children || []) walk(c, at, mul(q, pose[n.name]?.rotation || n.rotation || [0, 0, 0, 1]));
  };
  for (const i of json.scenes[0].nodes) walk(i, [0, 0, 0], [0, 0, 0, 1]);
  return out;
}

test("anims.glb holds exactly the alley's clips, in 700 KB, and nothing to draw", () => {
  const { json } = glb();
  assert.deepEqual(json.animations.map((/** @type {any} */ a) => a.name), CLIPS);
  assert.ok(read(`${ART}/anims.glb`).length <= 700 * 1024);
  assert.equal(json.meshes, undefined);
});

test("every joint a clip moves is in every skin", () => {
  const all = clips();
  for (const id of IDS) {
    const { json } = parseGlb(read(`${ART}/crew/${id}_skin.glb`));
    const names = new Set(json.skins[0].joints.map((/** @type {number} */ j) => json.nodes[j].name));
    for (const [name, c] of Object.entries(all)) for (const t of c.tracks) assert.ok(names.has(t.node), `${name}: ${t.node} is not in ${id}`);
  }
});

test("loops close: the last key is the first", () => {
  const all = clips();
  for (const name of ["Idle_Loop", "Walk_Loop", "Jog_Fwd_Loop"]) {
    const c = all[name], a = poseAt(c, 0), b = poseAt(c, c.times.length - 1);
    for (const [node, p] of Object.entries(a)) {
      if (p.rotation) assert.ok(degrees(p.rotation, /** @type {Q} */ (b[node].rotation)) < 0.1, `${name} ${node}`);
      if (p.translation) assert.ok(Math.hypot(...p.translation.map((x, i) => x - /** @type {number[]} */ (b[node].translation)[i])) < 1e-3, `${name} ${node}`);
    }
  }
});

test("every clip is played in place; the reactions stand on the ground with still feet", () => {
  const all = clips(), { json } = parseGlb(read(`${ART}/crew/snaps_skin.glb`));
  const idle = places(json, poseAt(all.Idle_Loop, 0)), floor = Math.min(idle["DEF-toe.L"][1], idle["DEF-toe.R"][1]);
  for (const [name, c] of Object.entries(all)) {
    const ps = c.times.map((_, i) => places(json, poseAt(c, i))), first = ps[0]["DEF-hips"], last = ps[ps.length - 1]["DEF-hips"];
    assert.ok(Math.hypot(last[0] - first[0], last[2] - first[2]) < 0.01, `${name} ends where it began`);
    for (const p of ps) assert.ok(Math.hypot(p["DEF-hips"][0], p["DEF-hips"][2]) < 0.2, `${name} stays at its spot`);
    if (!["Wave", "MX_Cheer", "FT_Taunt"].includes(name)) continue;
    for (const p of ps) {
      const low = Math.min(p["DEF-toe.L"][1], p["DEF-toe.R"][1]);
      assert.ok(Math.abs(low - floor) < 0.015, `${name}: lowest toe ${low.toFixed(3)}, standing ${floor.toFixed(3)}`);
      for (const f of ["DEF-foot.L", "DEF-foot.R"]) assert.ok(Math.hypot(p[f][0] - ps[0][f][0], p[f][2] - ps[0][f][2]) < 0.05, `${name}: ${f} slides`);
    }
  }
});

test("Wave: 1.2 to 2 s, from and to the idle stance, the right hand up beside the head", () => {
  const { Wave, Idle_Loop } = clips(), n = Wave.times.length, len = Wave.times[n - 1];
  assert.ok(len >= 1.2 && len <= 2, `${len} s`);
  const idle = poseAt(Idle_Loop, 0);
  for (const i of [0, n - 1]) {
    const p = poseAt(Wave, i);
    for (const [node, q] of Object.entries(idle)) if (q.rotation) assert.ok(degrees(q.rotation, /** @type {Q} */ (p[node].rotation)) < 5, `key ${i}: ${node}`);
  }
  for (const id of IDS) {
    const { json } = parseGlb(read(`${ART}/crew/${id}_skin.glb`));
    const over = Wave.times.map((_, i) => { const p = places(json, poseAt(Wave, i)); return p["DEF-hand.R"][1] - p["DEF-upper_arm.R"][1]; });
    assert.ok(Math.max(...over) > 0.2, id);
  }
});

test("six skins and nothing else (crew-copies.test.js compares them with the games')", () => {
  assert.deepEqual(readdirSync(`${ROOT}${ART}/crew`).sort(), IDS.map((id) => `${id}_skin.glb`).sort());
});

/** Size and alpha flag of an extended WebP (one with transparency has a VP8X chunk first). @param {Buffer} b */
const webp = (b) => ({ kind: b.toString("latin1", 0, 4) + b.toString("latin1", 8, 16), w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3), alpha: !!(b[20] & 0x10) });

test("six pictures: WebP, 512x640, see-through, at most 60 KB", () => {
  assert.deepEqual(readdirSync(`${ROOT}${PICS}`).sort(), IDS.map((id) => `${id}.webp`).sort());
  for (const id of IDS) {
    const b = read(`${PICS}/${id}.webp`);
    assert.deepEqual(webp(b), { kind: "RIFFWEBPVP8X", w: 512, h: 640, alpha: true }, id);
    assert.ok(b.length <= 60 * 1024, `${id}: ${b.length} B`);
  }
});

test("the server hands out the pictures at /crew, and nothing under platform/tools", async () => {
  const s = await startServer({ port: 0, log: () => {} });
  try {
    const r = await fetch(`${s.url}crew/snaps.webp`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "image/webp");
    for (const p of ["tools/alley/glb.js", "platform/tools/alley/glb.js"]) assert.equal((await fetch(s.url + p)).status, 404, p);
  } finally { await s.close(); }
  assert.ok(!watchFiles(ROOT).some((f) => f.includes("tools/")));
  assert.ok(SKIP_DIRS.has("tools")); // what desktop/scripts/stage.js leaves out of the app
});

// WebKit bug 242740 (Safari up to 26.x): two imports at once that share a module with a top-level await run before that module is done
test("the alley waits for three.js alone before it asks for anything that imports it", () => {
  const src = readFileSync(new URL("../platform/client/screen/alley/index.js", import.meta.url), "utf8");
  const alone = src.indexOf('await Promise.race([failed, import("./three.js")]);');
  assert.ok(alone > 0, "three.js is imported by itself, and a failure or an abort still ends the wait");
  for (const file of ["comic.js", "scene.js", "crew.js"]) assert.ok(src.indexOf(`import("./${file}")`) > alone, `${file} comes after`);
});
