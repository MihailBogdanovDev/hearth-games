// @ts-check
// Watch file list + build id (docs/35 §5): what a hosted watch page must match to render this host's screen.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { io as connect } from "socket.io-client";
import { watchFiles, buildId, SKIP_DIRS } from "../platform/server/watchfiles.js";
import { startServer } from "../platform/server/app.js";
import { MSG } from "../shared/protocol.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** @type {string[]} */ const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
/** @param {Record<string, string>} files @returns {string} a temp root holding them (removed when the file's tests end) */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), "hearth-watch-"));
  made.push(root);
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  }
  return root;
}

const base = () => ({
  "platform/client/screen/index.html": "<html>",
  "games/a/game.json": "{}",
  "games/a/screen/index.js": "a\nb",
});

test("watchFiles lists screen files and game files, skips test/ tools/ local/ dotfiles *.md and _template", () => {
  const root = tree({
    ...base(),
    "games/a/test/x.test.js": "x",
    "games/a/tools/t.js": "t",
    "games/a/local/l.txt": "l",
    "games/a/.DS_Store": "d",
    "games/a/README.md": "r",
    "games/_template/game.json": "{}",
    "games/b/notes.txt": "n",
  });
  assert.deepEqual(watchFiles(root), ["games/a/game.json", "games/a/screen/index.js", "platform/client/screen/index.html"]);
});

test("watchFiles skips test/ tools/ hf/ local/ node_modules/ at any depth, the same folder names the desktop stager skips", () => {
  const root = tree({
    ...base(),
    "games/a/hf/x.html": "x",
    "games/a/assets/local/y.bin": "y",
    "games/a/screen/node_modules/z.js": "z",
    "games/a/screen/deep/tools/t.js": "t",
  });
  assert.deepEqual(watchFiles(root), ["games/a/game.json", "games/a/screen/index.js", "platform/client/screen/index.html"]);
  assert.deepEqual([...SKIP_DIRS].sort(), ["hf", "local", "node_modules", "test", "tools"]);
  assert.match(readFileSync(new URL("../desktop/scripts/stage.js", import.meta.url), "utf8"), /SKIP_DIRS/);
});

test("buildId is 12 hex chars, stable, and changes when a listed file changes", () => {
  const root = tree(base());
  const id = buildId(root);
  assert.match(id, /^[0-9a-f]{12}$/);
  assert.equal(buildId(root), id);
  writeFileSync(join(root, "games/a/screen/index.js"), "a\nc");
  assert.notEqual(buildId(root), id);
});

test("buildId ignores CRLF vs LF in text files", () => {
  const a = tree({ ...base(), "games/a/screen/index.js": "a\r\nb" });
  const b = tree({ ...base(), "games/a/screen/index.js": "a\nb" });
  assert.equal(buildId(a), buildId(b));
});

test("buildId of the real repo equals the id roomInfo reports", async () => {
  const s = await startServer({ port: 0, log: () => {} });
  const c = connect(`http://127.0.0.1:${s.port}`, { transports: ["websocket"] });
  try {
    const info = await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error("no ROOM within 10 s")), 10000);
      c.on(MSG.ROOM, (i) => { clearTimeout(t); res(i); });
      c.on(MSG.JOIN_ERR, (e) => rej(new Error(e.reason)));
      c.on("connect", () => c.emit(MSG.HELLO, {}));
    });
    assert.equal(/** @type {any} */ (info).build, buildId(ROOT));
  } finally { c.close(); await s.close(); }
});
