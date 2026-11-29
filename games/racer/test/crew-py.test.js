// @ts-check
// The Python checks of the crew pipeline (tools/blender/crew/selftest.py): every verify check fails on a broken case and passes a clean one, the mirrored-mesh
// extraction keeps the leg gap, the paint iso-cut never leaves a triangle across a region edge. numpy only; it runs in Blender's Python (the only Python this
// repo can count on), so the test is skipped where Blender is absent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { findBlender } from "../tools/blender.js";

const SCRIPT = new URL("../tools/blender/crew/selftest.py", import.meta.url);
const blender = findBlender();
const have = blender !== "blender" || spawnSync("blender", ["--version"]).status === 0;

test("crew pipeline self-test: verify checks, mirrored legs, iso-cut, weight rules", { skip: have ? false : "Blender not installed" }, () => {
  assert.ok(existsSync(SCRIPT), "selftest.py");
  const r = spawnSync(blender, ["-b", "--factory-startup", "-P", fileURLToPath(SCRIPT), "--"], { encoding: "utf8" });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`.slice(-1500));
  assert.match(r.stdout, /crew_selftest ok/);
});
