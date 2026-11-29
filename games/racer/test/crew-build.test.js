// @ts-check
// tools/build-crew.js: the Blender argv of each target, pure. Repo-relative paths made absolute (the runner starts Blender in the drive root),
// --fast never writes into assets, the cache honours HEARTH_CREW_CACHE, the id list is the server's and the screen's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { CREW_IDS, crewArgs, crewCache } from "../tools/build-crew.js";
import { DRIVERS } from "../screen/karts3d.js";

const fwd = (/** @type {string} */ p) => p.replaceAll("\\", "/");
const opt = (/** @type {string[]} */ a, /** @type {string} */ k) => a[a.indexOf(k) + 1];

test("crewArgs maps an id to build.py with repo-relative paths", () => {
  const { script, args } = crewArgs("riot", [], {});
  assert.ok(fwd(script).endsWith("tools/blender/crew/build.py"));
  assert.equal(args[0], "riot");
  assert.ok(isAbsolute(opt(args, "--out")) && fwd(opt(args, "--out")).endsWith("assets/crew3d/riot_skin.glb"));
  assert.ok(isAbsolute(opt(args, "--anims")) && fwd(opt(args, "--anims")).endsWith("assets/crew3d/anims.glb"));
  assert.ok(isAbsolute(opt(args, "--kart")) && fwd(opt(args, "--kart")).endsWith("assets/karts/kart_street.glb"));
  assert.equal(opt(args, "--cache"), crewCache("riot", {}));
});

test("--fast never writes into assets", () => {
  const { args } = crewArgs("riot", ["--fast"], {});
  const out = opt(args, "--out");
  assert.ok(!out.includes("assets"), out);
  assert.ok(out.startsWith(tmpdir()), out);
  assert.ok(args.includes("--fast"));
  assert.ok(crewArgs("riot", ["--keep-going"], {}).args.includes("--keep-going"));
});

test("celebrate maps to celebrate.py", () => {
  const { script, args } = crewArgs("celebrate", [], {});
  assert.ok(fwd(script).endsWith("tools/blender/crew/celebrate.py"));
  assert.ok(fwd(opt(args, "--out")).endsWith("assets/crew3d/celebrate.glb"));
  assert.ok(fwd(opt(args, "--anims")).endsWith("assets/crew3d/anims.glb"));
  assert.throws(() => crewArgs("nobody", [], {}), /unknown crew target/);
});

test("CREW_IDS equals karts3d DRIVERS (the order the server and both screens list)", () => {
  assert.deepEqual([...CREW_IDS], [...DRIVERS]);
});

test("crewCache honours HEARTH_CREW_CACHE", () => {
  assert.equal(crewCache("riot", { HEARTH_CREW_CACHE: "X" }), join("X", "riot"));
  assert.equal(crewCache("riot", {}), join(tmpdir(), "hearth-crew", "riot"));
});
