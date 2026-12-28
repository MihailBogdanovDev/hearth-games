// @ts-check
// What the website build publishes (docs/38 §7).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "../scripts/build-public.js";
import { importGraph } from "../../platform/server/webfiles.js";
import { buildId } from "../../platform/server/watchfiles.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "site-"));
const repo = join(tmp, "repo"), out = join(tmp, "out"); // a copy of the repo, so a test can change a game
const GAMES = ["fight", "football", "racer", "wrongturn"];

before(() => {
  for (const p of ["platform", "shared", "games", "relay/pages", "LICENSE", "CREDITS.md"]) cpSync(join(ROOT, p), join(repo, p), { recursive: true });
  build(repo, out);
});
after(() => rmSync(tmp, { recursive: true, force: true }));

/** @param {string} dir @returns {string[]} */
const walk = (dir, rel = "") => readdirSync(join(dir, rel)).flatMap((n) => {
  const p = rel ? `${rel}/${n}` : n;
  return statSync(join(dir, p)).isDirectory() ? walk(dir, p) : [p];
});
const read = (p) => readFileSync(join(out, p), "utf8");
const siteOf = () => JSON.parse(read("build.json")).site;

test("games.json lists the games the Node registry loads", () => {
  const list = JSON.parse(read("games.json"));
  assert.deepEqual(list.map((g) => g.id), GAMES);
  for (const { id, manifest } of list) assert.equal(manifest.id, id);
});

test("everything under the screen folder is published, subfolders too", () => {
  const files = walk(join(ROOT, "platform/client/screen")).filter((f) => f !== "index.html"); // that one is host.html and watch.html
  assert.ok(files.includes("lobby/view.js"));
  for (const f of files) assert.ok(existsSync(join(out, "screen", f)), f);
});

test("every file the tab host, the page and each game's server code import is published", () => {
  const games = JSON.parse(read("games.json")).flatMap(({ id, manifest }) =>
    [manifest.server || "server.js", manifest.controls || "controls.js"].map((f) => `games/${id}/${f}`));
  for (const entry of ["platform/web/worker.js", "platform/web/page.js", ...games]) {
    for (const f of importGraph(ROOT, entry)) assert.ok(existsSync(join(out, f)), `${f}, imported from ${entry}`);
  }
  for (const f of readdirSync(join(ROOT, "platform/web"))) assert.ok(existsSync(join(out, "platform/web", f)), f);
});

test("nothing that only the Node app runs is published", () => {
  for (const f of walk(out)) assert.doesNotMatch(f, /(^|\/)(app|tunnel|wifi)\.js$|(^|\/)tools\//);
});

test("the six crew pictures are published at /crew", () => {
  for (const id of ["snaps", "dart", "riot", "ringo", "silk", "christy"]) {
    assert.ok(readFileSync(join(out, `crew/${id}.webp`)).equals(readFileSync(join(ROOT, `platform/client/crew/${id}.webp`))), id);
  }
});

test("the phone's lobby loads at /<CODE>: every import of the hosted controller's modules is published", () => {
  assert.match(read("index.html"), /from "\/lobby\.js"/);
  const seen = new Set(["lobby.js"]);
  for (const f of seen) { // resolved as the browser does it: from the site's root, where the controller lives
    for (const [, spec] of read(f).matchAll(/\bfrom\s+"([^"]+)"/g)) seen.add(new URL(spec, `http://site/${f}`).pathname.slice(1));
  }
  assert.ok(seen.has("shared/crew.js"), [...seen].join(" "));
});

test("host.html is the screen page for a tab host, without socket.io", () => {
  const html = read("host.html");
  assert.match(html, /<html lang="en" data-origin="tab">/);
  assert.ok(!html.includes("/socket.io/socket.io.js"));
});

test("credits.txt is the licence, then the credits", () => {
  const src = (p) => readFileSync(join(ROOT, p), "utf8");
  const text = read("credits.txt");
  assert.ok(text.startsWith(src("LICENSE")));
  assert.ok(text.endsWith(src("CREDITS.md")));
});

test("privacy.html is self-contained and links home", () => {
  const html = read("privacy.html");
  assert.doesNotMatch(html, /<script|<link|<img|\bsrc=|url\(|https?:\/\//);
  assert.match(html, /href="\/"/);
});

test("feedback.html and numbers.html load nothing from elsewhere and never write markup from data", () => {
  for (const f of ["feedback.html", "numbers.html"]) assert.doesNotMatch(read(f), /<script [^>]*src|<link|<img|url\(|https?:\/\/|innerHTML/, f);
});

test("site is a hash of every published file but build.json, and changes with a game", () => {
  const hash = () => buildId(out, walk(out).filter((f) => f !== "build.json").sort());
  const was = siteOf();
  assert.match(was, /^[0-9a-f]{12}$/);
  assert.equal(was, hash());
  appendFileSync(join(repo, "games/racer/track.js"), "\n// changed\n");
  build(repo, out);
  assert.notEqual(siteOf(), was);
  assert.equal(siteOf(), hash());
});

test("a push that changes anything the website is built from deploys it", () => {
  const paths = [...readFileSync(join(ROOT, ".github/workflows/relay-deploy.yml"), "utf8").matchAll(/^ {6}- "([^"]+)"$/gm)].map((m) => m[1]);
  const covered = (p) => paths.some((pat) => (pat.endsWith("/**") ? `${p}/`.startsWith(pat.slice(0, -2)) : p === pat));
  // every folder and file of the repo that the build script names
  const script = readFileSync(join(ROOT, "relay/scripts/build-public.js"), "utf8");
  const named = [...script.matchAll(/["`]((?:platform|shared|relay|games|CREDITS|LICENSE)\b[^"`$\n]*)/g)].map((m) => m[1].replace(/\/$/, ""))
    .filter((p) => existsSync(join(ROOT, p)) && p !== "relay/public" && p !== "platform/client"); // the last is a prefix it cuts off
  assert.ok(named.includes("platform/client/crew"), named.join(" "));
  assert.deepEqual(named.filter((p) => !covered(p)), []);
});
