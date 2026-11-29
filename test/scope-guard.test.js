// scope-guard must not make a full clone shallow. Worktrees share one .git, so a local
// `npm run scope-guard` that fetched with --depth=1 broke every worktree's merge base with main.
// Builds a throwaway origin + clone in a temp dir and runs the real script against it.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/scope-guard.js", import.meta.url));

/** @param {string} cwd @param {...string} args */
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** @param {string} dir @param {string} file */
function commit(dir, file) {
  mkdirSync(join(dir, file, ".."), { recursive: true });
  writeFileSync(join(dir, file), file);
  git(dir, "add", "-A");
  git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", file);
}

/** A full (non-shallow) clone with a few commits on main and a game branch checked out. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "scope-guard-"));
  const origin = join(root, "origin");
  mkdirSync(origin);
  git(origin, "init", "-q", "-b", "main");
  for (const f of ["a.txt", "b.txt", "c.txt"]) commit(origin, f);
  const clone = join(root, "clone");
  git(root, "clone", "-q", origin, clone);
  git(clone, "checkout", "-qb", "game/racer/x");
  commit(origin, "d.txt"); // origin/main moves on after the branch was cut
  return { root, clone };
}

/** @param {string} cwd */
function run(cwd) {
  const env = { ...process.env };
  delete env.GITHUB_HEAD_REF;
  delete env.GITHUB_BASE_REF;
  return spawnSync(process.execPath, [SCRIPT], { cwd, env, encoding: "utf8" });
}

test("a local run leaves a full clone non-shallow, with a merge base against origin/main", () => {
  const { root, clone } = fixture();
  try {
    commit(clone, "games/racer/ok.js");
    const r = run(clone);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(git(clone, "rev-parse", "--is-shallow-repository"), "false");
    git(clone, "merge-base", "origin/main", "HEAD"); // throws if there is no merge base
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("still fails a game branch that reaches outside its folder", () => {
  const { root, clone } = fixture();
  try {
    commit(clone, "platform/stray.js");
    const r = run(clone);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /platform\/stray\.js/);
    assert.equal(git(clone, "rev-parse", "--is-shallow-repository"), "false");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
