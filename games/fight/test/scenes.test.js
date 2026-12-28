// scenes.js (docs/42 §8): a finisher that moves both bodies. The table first, then the real skeletons with the shipped clips.
import { test } from "node:test";
import assert from "node:assert/strict";
import { T, CHARS, DT, meta, fighter, state, mk, spot } from "./real-cast.js";

const { SCENES, SCENE_S, sceneAt, sceneCam } = await import("../screen/scenes.js");
const { ULT_IMPACT_S, STAGE_HALF } = await import("../screen/cam3d.js");
const { ultPair, ultShot } = await import("../screen/cine.js");
const { CLIPS_NEEDED } = await import("../screen/anim3d.js");

const GAP = 1.1, SPOTS = [[-0.5, 1], [0.5, -1], [STAGE_HALF - GAP, 1], [-STAGE_HALF + GAP, -1], [-STAGE_HALF, 1], [STAGE_HALF, -1]].map(([att, dir]) => ({ att, def: att + GAP * dir, dir }));
const at = (who, t, s = SPOTS[0]) => sceneAt("snaps", who, t, s);

test("only an animal with a scene has one; it is as long as the server's freeze, and its clips are there", () => {
  for (const c of [...CHARS, "nobody", "constructor"]) for (const who of ["att", "def"]) assert.equal(!!sceneAt(c, who, 1, SPOTS[0]), c === "snaps", c);
  assert.equal(sceneCam("riot", 1, { x: 0 }, { x: 1 }, 16 / 9), null);
  for (const [c, s] of Object.entries(SCENES)) for (const p of [s.att, s.def]) { assert.ok(Math.abs(meta[p.clip].dur - SCENE_S) < 0.02, `${c} ${p.clip}`); assert.ok(CLIPS_NEEDED.includes(p.clip)); assert.ok(p.keys.every((k, i) => !i || k.t > p.keys[i - 1].t)); }
});

test("both bodies start and end on the game's spots, upright and on the floor; turned round it is the same scene; nobody leaves the stage", () => {
  for (const s of SPOTS) for (const who of ["att", "def"]) {
    for (const t of [-1, 0, SCENE_S, 9]) { const p = at(who, t, s); assert.ok(Math.abs(p.x - s[who]) < 0.02 && Math.abs(p.y) < 1e-9 && Math.abs(p.roll % 360) < 1e-9, `${who} at ${t}: ${JSON.stringify(p)}`); }
    const back = { att: -s.att, def: -s.def, dir: -s.dir }; let last = at(who, 0, s);
    for (let t = 0; t <= SCENE_S; t += DT) {
      const p = at(who, t, s), q = at(who, t, back); assert.ok(Math.abs(p.x + q.x) < 1e-9 && p.yaw === -q.yaw && p.roll === q.roll && p.y === q.y);
      assert.ok(Math.abs(p.x) <= STAGE_HALF + 0.3, `${who} at ${p.x} m, ${t.toFixed(2)} s`); assert.ok(Math.abs(p.x - last.x) < 0.25, `${who} jumps ${p.x - last.x} m at ${t.toFixed(2)}`); last = p;
    }
  }
});

/** The finisher as the screen draws it: `after` is what the game has the one hit do once the shot is over. */
const LEAD = 0.3;
function run(foe, s, after, each, tag = false, more = {}) {
  // in Tag the partner knocked out earlier comes FIRST, as the server lists a team, and lies nearer than the one hit; a member who is KO'd is not active any more
  const { cast } = mk(), shot = (a, b, freeze = null) => { const st = state(fighter("a", "snaps", s.att, s.dir, a), fighter("b", foe, s.def, -s.dir, tag && b.state === "ko" ? { ...b, active: false } : b)); if (tag) { st.mode = "tag"; st.fighters.splice(1, 0, fighter("b0", "christy", s.att + 0.3 * s.dir, -s.dir, { side: "b", team: "b", state: "ko", active: false })); } st.freeze = freeze; return st; };
  for (let t = -LEAD; t < 0; t += DT) cast.sync(shot({ state: "ult", move: "ULT", mt: Math.max(0, 6 + Math.floor(t * 30)) }, more.before ?? {}), { dt: DT });
  for (let t = 0; t < 5; t += DT) {
    if (more.hidden && t > more.hidden[0] && t < more.hidden[1]) continue; // nothing is drawn
    const on = t < SCENE_S, tick = Math.floor((t - SCENE_S) * 30), b = more.foe?.(on, tick) ?? (on || after === "ko" ? { state: after } : tick < 20 ? { state: after } : tick < 26 ? { state: "getup" } : {});
    const a = more.att?.(on, tick) ?? (on || tick < 24 ? { state: "ult", move: "ULT", mt: on ? 6 : 6 + tick } : {});
    cast.sync(shot(a, b, on ? { n: 75, of: 75, kind: "cine", on: "b" } : null), { dt: DT, cine: on, cineT: on ? t : undefined }); each(cast, t);
  }
}
/** The bones of a body as lines from joint to joint. */
const bone = (cast, id, re) => { const h = cast.actors.get(id).holder, at = (n) => new T.Vector3().setFromMatrixPosition(n.matrixWorld), out = []; h.updateMatrixWorld(true); h.traverse((n) => { if (re.test(n.name)) out.push(new T.Line3(at(n.parent), at(n))); }); return out; };

for (const foe of ["silk", "dart"]) for (const s of SPOTS) test(`SWAMP SPIN on ${foe} from ${s.att} facing ${s.dir}: they go down, he flies, the tail meets him on the blow, he lies where the game has him`, () => {
  let blow = 9, high = 0, down = 0;
  run(foe, s, "knockdown", (cast, t) => {
    const head = spot(cast, "b", "DEF-head");
    if (t > 0.35 && t < 0.9) { assert.ok(head.y < 0.8 && spot(cast, "a", "DEF-head").y < 0.9, `both are down at ${t.toFixed(2)}`); down++; }
    if (t > 1.3 && t < ULT_IMPACT_S) high = Math.max(high, spot(cast, "b", "DEF-hips").y);
    if (Math.abs(t - ULT_IMPACT_S) < DT) { const him = bone(cast, "b", /^DEF-(spine|shin|foot)/); for (const p of bone(cast, "a", /^SPR_tail/)) for (const q of him) blow = Math.min(blow, q.closestPointToPoint(p.end, true, new T.Vector3()).distanceTo(p.end)); }
    if (Math.abs(t - (SCENE_S - DT)) < DT / 2) { assert.ok(head.y < 0.4, "he lies"); assert.ok(Math.abs(spot(cast, "b", "DEF-hips").x - s.def) < 0.25); assert.ok(spot(cast, "a", "DEF-head").y > 1, "the other one stands"); }
  });
  assert.ok(down > 20 && high > 1.25, `thrown ${high.toFixed(2)} m high`); assert.ok(blow < 0.3, `the tail is ${blow.toFixed(2)} m from his bones`); // the tail and a body part are each about 0.1 m thick around their bones, 0.10 m is allowed
});

for (const tag of [false, true]) test(`after the scene a knock-out${tag ? " in Tag" : ""} lies on, and a knockdown lies until the game's own get-up: no second fall`, () => {
  run("dart", SPOTS[0], "ko", (cast, t) => { if (t > SCENE_S - 0.1) { assert.equal(cast.diag().b.clip, "SNP_Spin_B"); assert.ok(spot(cast, "b", "DEF-head").y < 0.4, `up at ${t.toFixed(2)}`); } if (t > 4) assert.equal(cast.diag().a.clip, "FT_Idle"); }, tag);
  const seen = []; run("dart", SPOTS[0], "knockdown", (cast, t) => { const c = cast.diag().b.clip; if (t >= 0 && c !== seen.at(-1)) seen.push(c); if (tag) assert.ok(!/SNP/.test(cast.diag().b0.clip), "the partner who was out already is left alone"); }, tag);
  assert.deepEqual(seen, ["SNP_Spin_B", "FT_Get_Up", "FT_Idle"]);
});

test("the scene's camera keeps both bodies in the picture and moves without a cut", () => {
  for (const s of SPOTS) { let last = null; for (let t = 0; t <= SCENE_S; t += DT) { const c = sceneCam("snaps", t, { x: s.att }, { x: s.def }, 16 / 9); assert.ok(Object.values(c.pos).every(Number.isFinite) && c.fov > 10); if (last) assert.ok(Math.abs(c.pos.x - last.pos.x) < 0.25 && Math.abs(c.fov - last.fov) < 2, `at ${t.toFixed(2)}`); last = c; } }
});

test("ultPair: the one the server names, not the partner who was out before, wherever he lies; without a name the nearest", () => {
  const st = state(fighter("a", "snaps", 0, 1, { state: "ult" }), fighter("b0", "christy", 0.2, -1, { side: "b", state: "ko", active: false })); st.fighters.push(fighter("b", "dart", 1.1, -1, { state: "ko", active: false }));
  assert.equal(ultPair({ ...st, freeze: { n: 9, of: 75, kind: "cine", on: "b" } }).def.id, "b"); assert.equal(ultPair(st).def.id, "b0");
  const shot = ultShot({ ...st, freeze: { n: 9, of: 75, kind: "cine", on: "b" } }, 0); assert.deepEqual([shot.defId, shot.def.x], ["b", 1.1]);
  st.fighters[0].state = "idle"; assert.equal(ultPair(st), null); assert.equal(ultPair(null), null);
});

for (const out of [false, true]) test(`hit out of a jump${out ? ", knocked out" : ""}: he is down for the roll and lies on while the game still brings him to the floor`, () => {
  const y = 1.2, fall = (tick) => Math.max(0, y - 0.1 * tick);
  run("dart", SPOTS[0], "", (cast, t) => {
    const hips = spot(cast, "b", "DEF-hips").y;
    if (t > 0.35 && t < 0.9) assert.ok(hips < 0.75, `rolling ${hips.toFixed(2)} m up at ${t.toFixed(2)}`);
    if (t > SCENE_S - 0.1 && t < SCENE_S + (out ? 2 : 1)) { assert.equal(cast.diag().b.clip, "SNP_Spin_B"); assert.ok(hips < 0.4, `${hips.toFixed(2)} m up at ${t.toFixed(2)}`); }
  }, false, { before: { state: "air", y }, foe: (on, tick) => (out ? { state: "ko", y: on ? y : fall(tick) } : on ? { state: "hitstun", y } : fall(tick) > 0 ? { state: "hitstun", y: fall(tick) } : tick < 32 ? { state: "knockdown" } : tick < 38 ? { state: "getup" } : {}) });
});

test("a tab hidden in the middle of it: both bodies are back on the scene's time, and if it ended meanwhile he lies", () => {
  run("dart", SPOTS[0], "ko", (cast, t) => { if (t > 1.4 && t < SCENE_S) for (const id of ["a", "b"]) assert.ok(Math.abs(cast.actors.get(id).cur.time - t) < 0.12, `${id} at ${cast.actors.get(id).cur.time.toFixed(2)}, the scene at ${t.toFixed(2)}`); }, false, { hidden: [0.5, 1.4] });
  run("dart", SPOTS[0], "ko", (cast, t) => { if (t > 3) assert.ok(spot(cast, "b", "DEF-head").y < 0.4 && cast.diag().b.clip === "SNP_Spin_B"); }, false, { hidden: [0.5, 2.9] });
});

test("knocked out in the rest of his own swing, the winner of the scene falls like anyone", () => {
  run("dart", SPOTS[0], "knockdown", (cast, t) => { if (t > SCENE_S + 0.4) assert.equal(cast.diag().a.clip, "FT_KO_Back"); if (t > SCENE_S + 2) assert.ok(spot(cast, "a", "DEF-head").y < 0.5); }, false, { att: (on, tick) => (on || tick < 8 ? { state: "ult", move: "ULT", mt: on ? 6 : 6 + tick } : { state: "ko" }) });
});
