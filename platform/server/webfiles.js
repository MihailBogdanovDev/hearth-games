// @ts-check
// Which files the browser tab host needs (docs/38 §2): a file and everything it imports. Node only.

import { readFileSync } from "node:fs";
import { join, posix } from "node:path";

// one left-to-right pass, so a "/*" inside a // comment or a "//" inside a string is not taken for a comment.
// Limit: it does not know regex literals, so one holding "/*" or a quote can hide or invent an import (none does today)
const COMMENTS = /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\/.*|\/\*[\s\S]*?\*\//g;
// static imports and re-exports, then import("literal"); import(<expression>) is left alone
const IMPORTS = [
  /(?<![\w$.])(?:import\s*(?:[\w$*{}\s,]+?\bfrom\s*)?|export\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*)(["'])([^"'\n]+)\1/g,
  /(?<![\w$.])import\s*\(\s*(["'`])((?:(?!\$\{)[^"'`\n])+)\1\s*[,)]/g,
];

/**
 * @param {string} root @param {string} entry repo-relative, with "/"
 * @returns {string[]} sorted repo-relative paths: `entry` and everything it imports
 */
export function importGraph(root, entry) {
  const seen = new Set([entry]);
  for (const file of seen) { // a Set visits what is added while it is walked
    const code = readFileSync(join(root, file), "utf8").replace(COMMENTS, (_, string) => string ?? " ");
    for (const re of IMPORTS) {
      for (const [, , spec] of code.matchAll(re)) {
        if (!/^\.\.?\//.test(spec)) throw new Error(`${file} imports ${spec}, which a browser cannot load`);
        seen.add(posix.join(posix.dirname(file), spec));
      }
    }
  }
  return [...seen].sort();
}
