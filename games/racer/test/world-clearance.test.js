// @ts-check
// The landmark clearance checks of the fair (tools/blender/world/clearance.py, run by `fair.prepare`): a moved windmill, boathouse or balloon makes the check fail
// with its numbers. clearance_check.py is numpy-only; it runs in Blender's Python (the only Python this repo can count on), so the test is skipped where Blender is absent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { findBlender } from "../tools/blender.js";

const SCRIPT = new URL("../tools/blender/world/clearance_check.py", import.meta.url);
const blender = findBlender();
const have = blender !== "blender" || spawnSync("blender", ["--version"]).status === 0;

test("fair landmark clearances: a clear layout passes, a moved windmill / boathouse / balloon fails with its numbers", { skip: have ? false : "Blender not installed" }, () => {
  assert.ok(existsSync(SCRIPT), "clearance_check.py");
  const r = spawnSync(blender, ["-b", "--factory-startup", "-P", fileURLToPath(SCRIPT), "--"], { encoding: "utf8" });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`.slice(-1500));
  assert.match(r.stdout, /clearance_check ok/);
});
