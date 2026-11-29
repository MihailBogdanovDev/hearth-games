// scope-guard — enforces the #1 multi-builder rule (docs/08 §3): a `game/<id>/...` branch may
// ONLY modify files under `games/<id>/`. Platform/contract changes must ride their own
// owner-reviewed branch, never fold into a game PR.
//
// Runs in CI on pull_request. Reads the branch name and the diff against the base, and exits
// non-zero (failing the check) if a game branch reaches outside its folder.
//
//   node scripts/scope-guard.js
//
// Env (set by GitHub Actions; falls back to git for local use):
//   GITHUB_HEAD_REF  — the PR's source branch (e.g. "game/racer/faster-lap")
//   GITHUB_BASE_REF  — the PR's target branch (e.g. "main")
import { execSync } from "node:child_process";

const sh = (cmd) => execSync(cmd, { encoding: "utf8" }).trim();

const branch = process.env.GITHUB_HEAD_REF || sh("git rev-parse --abbrev-ref HEAD");
const base = process.env.GITHUB_BASE_REF || "main";

// Only `game/<id>/...` branches are constrained. platform/ docs/ fix/ infra/ (and anything else,
// e.g. dependabot) are allowed to touch broadly — the higher review bar lives in the PR process.
const m = branch.match(/^game\/([^/]+)\//);
if (!m) {
  console.log(`scope-guard: branch "${branch}" is not a game/<id>/ branch — no folder restriction. OK.`);
  process.exit(0);
}

const id = m[1];
const allowed = `games/${id}/`;

// Ensure we have the base commit, then diff the merge base against HEAD. Only fetch shallow when
// the repo already is (a CI depth-1 checkout): --depth=1 on a full clone makes the shared .git
// shallow and breaks the merge base for every worktree until `git fetch --unshallow`.
let shallow = false;
try { shallow = sh("git rev-parse --is-shallow-repository") === "true"; } catch { /* old git: assume full */ }
const depth = shallow ? "--depth=1 " : "";
try { execSync(`git fetch --no-tags ${depth}origin ${base}`, { stdio: "ignore" }); } catch { /* local runs may already have it */ }

let range = `origin/${base}...HEAD`;
try { sh(`git rev-parse origin/${base}`); } catch { range = `${base}...HEAD`; }

const changed = sh(`git diff --name-only ${range}`).split("\n").filter(Boolean);

const strays = changed.filter((f) => !f.startsWith(allowed));
if (strays.length) {
  console.error(`\n✗ scope-guard: branch "${branch}" is scoped to ${allowed} but also changed:\n`);
  for (const f of strays) console.error(`    ${f}`);
  console.error(`\nA game branch must touch ONLY its own folder. Move platform/shared/contract`);
  console.error(`changes to a separate owner-reviewed branch (docs/08 §concurrency).\n`);
  process.exit(1);
}

console.log(`✓ scope-guard: ${changed.length} changed file(s), all within ${allowed}. OK.`);
