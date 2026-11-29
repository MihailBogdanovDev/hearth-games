// @ts-check
// The asset tools run on the owner's Windows PC and on the Mac: a fixed D:\ path is only a Windows default (next to an `os.name == "nt"` check),
// and temp files go through tempfile, not the Windows-only TEMP variable (on the Mac Blender runs in / and would write there).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const tools = fileURLToPath(new URL("../tools/", import.meta.url));
const pyFiles = readdirSync(tools, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".py")).map((f) => join(tools, f));

test("Python tools: D:\\ paths only as the Windows default", () => {
  assert.ok(pyFiles.length > 10, "found the Python tools");
  for (const f of pyFiles) {
    readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (/["']D:[\\/]/.test(line)) assert.match(line, /os\.name\s*==\s*"nt"/, `${f}:${i + 1}: ${line.trim()}`);
    });
  }
});

test("Python tools: no Windows-only TEMP variable", () => {
  for (const f of pyFiles) assert.doesNotMatch(readFileSync(f, "utf8"), /environ\.get\(\s*["']TEMP["']/, f);
});
