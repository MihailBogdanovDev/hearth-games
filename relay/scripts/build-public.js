// Builds relay/public/: the hosted controller the Worker serves (docs/28 §Joining). It is the SAME page the host
// serves on the LAN, copied with the URL layout the hosted page expects: the page at /index.html (the SPA fallback
// serves it for /<CODE>), and everything it references by absolute path resolving from the root.
//
//   platform/client/controller/*  -> public/*            (index.html, manifest, sw.js, install.js, transport.js, icons/)
//   shared/*.js                   -> public/shared/
//   platform/client/vendor/*      -> public/vendor/      (nipplejs.js, fonts/)
//   games/<id>/<thumbnail>        -> public/games/<id>/<same path>   (the hosted admin phone's game picker shows them)
//
// On the LAN those controller files live under /controller/; at the relay root there is no such folder, so the
// text files that name it ("/controller/…") are rewritten to "/…". No dependencies, no network.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = join(ROOT, "relay/public");
const CONTROLLER = join(ROOT, "platform/client/controller");

/** Page-visible references to the controller folder become root-relative. @param {string} text */
export function rehome(text) {
  return text.replace(/(["'`(])\/controller\//g, "$1/");
}

/** @param {string} dir @returns {string[]} files below dir, relative, forward slashes */
function walk(dir, base = dir) {
  /** @type {string[]} */ const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, base));
    else out.push(p.slice(base.length + 1).replace(/\\/g, "/"));
  }
  return out;
}

/** @param {string} to relative to OUT @param {string | Buffer} data */
function put(to, data) {
  const f = join(OUT, to);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, data);
}

/** Each game's thumbnail (named in its game.json) goes to public/games/<id>/<same path>, the URL the lobby uses. */
function copyThumbnails() {
  const games = join(ROOT, "games");
  for (const id of readdirSync(games)) {
    const dir = join(games, id);
    const manifest = join(dir, "game.json");
    if (!existsSync(manifest)) continue;
    /** @type {any} */ let thumb;
    try { thumb = JSON.parse(readFileSync(manifest, "utf8")).thumbnail; } catch { continue; }
    if (typeof thumb !== "string" || !thumb) continue;
    const src = resolve(dir, thumb);
    if (!src.startsWith(resolve(dir) + sep) || !existsSync(src) || !statSync(src).isFile()) continue; // stay inside the game's folder
    put(`games/${id}/${thumb.replace(/\\/g, "/")}`, readFileSync(src));
  }
}

export function build() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  for (const rel of walk(CONTROLLER)) {
    const src = join(CONTROLLER, rel);
    const to = rel === "index.html" ? "index.html" : rel;
    if (/\.(html|js|webmanifest)$/.test(rel) && rel !== "transport.js") put(to, rehome(readFileSync(src, "utf8")));
    else put(to, readFileSync(src)); // transport.js names "/controller" on purpose: that is how it tells a LAN page apart
  }
  for (const rel of walk(join(ROOT, "shared")).filter((f) => f.endsWith(".js"))) cpSync(join(ROOT, "shared", rel), join(OUT, "shared", rel), { recursive: true });
  cpSync(join(ROOT, "platform/client/vendor"), join(OUT, "vendor"), { recursive: true });
  copyThumbnails();
  return OUT;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = build();
  const n = walk(out).length;
  if (!existsSync(join(out, "index.html"))) throw new Error("build-public: no index.html produced");
  console.log(`relay/public: ${n} files`);
}
