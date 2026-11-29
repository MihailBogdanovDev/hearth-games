// @ts-check
// desktop/scripts/stage.js must install from the root lockfile (review I11), not resolve caret ranges afresh.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { appPackageJson } from "../desktop/scripts/stage-pkg.js";

const root = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const desktop = JSON.parse(readFileSync(new URL("../desktop/package.json", import.meta.url), "utf8"));
const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));

test("the staged package.json mirrors the root's runtime dependencies, name and version (what the lock is keyed on)", () => {
  const app = appPackageJson(root, desktop);
  assert.equal(app.name, root.name);
  assert.equal(app.version, root.version);
  assert.deepEqual(app.dependencies, root.dependencies);
  assert.deepEqual(app.workspaces, root.workspaces);
  assert.equal(app.main, "main.js");
  assert.equal(/** @type {any} */ (app).devDependencies, undefined);
});

test("the root lock records those same dependency ranges, so npm ci accepts the copy", () => {
  const app = appPackageJson(root, desktop);
  assert.deepEqual(lock.packages[""].dependencies, app.dependencies);
});

test("stage.js installs with npm ci from the copied lock", () => {
  const src = readFileSync(new URL("../desktop/scripts/stage.js", import.meta.url), "utf8");
  assert.match(src, /package-lock\.json/);
  assert.match(src, /"ci"/);
  assert.doesNotMatch(src, /"install"/);
});
