// scripts/test.js file collection (docs/12): same file set on every OS, no shell globbing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectTests } from "../scripts/test.js";

/** @param {string[]} files */
function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "hearth-runner-"));
  for (const f of files) { mkdirSync(join(root, f, ".."), { recursive: true }); writeFileSync(join(root, f), ""); }
  return root;
}

test("collects platform and per-game tests, sorted, skipping non-test files", () => {
  const root = fixture(["test/b.test.js", "test/a.test.js", "test/helper.js", "games/x/test/x.test.js", "games/x/server.js"]);
  try {
    assert.deepEqual(collectTests(root), ["test/a.test.js", "test/b.test.js", "games/x/test/x.test.js"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a game id narrows to conformance, smoke and that game's tests", () => {
  const root = fixture(["test/conformance.test.js", "test/smoke.test.js", "test/other.test.js", "games/x/test/x.test.js", "games/y/test/y.test.js"]);
  try {
    assert.deepEqual(collectTests(root, "x"), ["test/conformance.test.js", "test/smoke.test.js", "games/x/test/x.test.js"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("works when games/ is missing", () => {
  const root = fixture(["test/a.test.js"]);
  try { assert.deepEqual(collectTests(root), ["test/a.test.js"]); } finally { rmSync(root, { recursive: true, force: true }); }
});
