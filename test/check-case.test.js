import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkCase } from "../scripts/check-case.js";

/** @param {Record<string, string>} files */
function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "hearth-case-"));
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), body);
  }
  return root;
}

test("an import whose case matches the file passes", () => {
  const root = fixture({ "platform/a.js": 'import { x } from "./Foo.js";\n', "platform/Foo.js": "export const x = 1;\n" });
  try { assert.deepEqual(checkCase(root), []); } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a wrong-case file name or directory is reported (even on a case-insensitive disk)", () => {
  const root = fixture({
    "games/g/server.js": 'import a from "./util.js";\nexport * from "./Lib/b.js";\nconst m = await import("./missing.js");\n',
    "games/g/Util.js": "export default 1;\n",
    "games/g/lib/b.js": "export const b = 1;\n",
  });
  try {
    const p = checkCase(root);
    assert.equal(p.length, 3);
    assert.ok(p.every((s) => s.startsWith("games/g/server.js")));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("non-relative imports and vendored code are ignored", () => {
  const root = fixture({ "platform/a.js": 'import x from "node:fs";\nimport y from "/shared/y.js";\n', "platform/vendor/v.js": 'import z from "./nope.js";\n' });
  try { assert.deepEqual(checkCase(root), []); } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the real repository has no case mismatches", () => {
  assert.deepEqual(checkCase(fileURLToPath(new URL("..", import.meta.url))), []);
});
