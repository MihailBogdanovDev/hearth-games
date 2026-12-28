// Builds relay/public/: the hosted controller the Worker serves (docs/28 §Joining). It is the SAME page the host
// serves on the LAN, copied with the URL layout the hosted page expects: the page at /index.html (the SPA fallback
// serves it for /<CODE>), and everything it references by absolute path resolving from the root.
//
//   platform/client/controller/*  -> public/*            (index.html, manifest, sw.js, install.js, transport.js, icons/)
//   platform/client/crew/*        -> public/crew/        (the six character pictures)
//   shared/*.js                   -> public/shared/
//   platform/client/vendor/*      -> public/vendor/      (nipplejs.js, fonts/)
//   games/<id>/<thumbnail>        -> public/games/<id>/<same path>   (the hosted admin phone's game picker shows them)
//
//   platform/client/screen/index.html -> public/watch.html (the big-screen page for remote watchers; docs/35)
//                                     -> public/host.html  (the same page hosting a room itself; docs/38)
//   platform/web/*.js and everything the worker and page modules import -> public/<same path> (the tab host)
//   platform/client/screen/** (watchFiles, so no tests) -> public/screen/ (but not index.html, above)
//   games/<id>/** (watchFiles)        -> public/games/<id>/<same path>
//   games.json                        -> [{ id, manifest }]: the tab host cannot list folders
//   relay/pages/*.html                -> public/          (privacy, feedback, the owner's numbers; docs/44)
//   LICENSE + CREDITS.md              -> public/credits.txt
//   _headers                          -> no other site may frame a page (the Worker sets the same on "/")
//   build.json                        -> {"build": <buildId>, "site": <hash of all the above>}: "build" lets a watcher
//                                        flag a host on a different version, "site" lets a host tab see a new deploy
//
// On the LAN those controller files live under /controller/; at the relay root there is no such folder, so the
// text files that name it ("/controller/…") are rewritten to "/…". No dependencies, no network.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildId, watchFiles } from "../../platform/server/watchfiles.js";
import { importGraph } from "../../platform/server/webfiles.js";

/** No other site may put a page of ours in a frame and have a guest click on it. */
export const FRAME_HEADERS = { "content-security-policy": "frame-ancestors 'none'", "x-frame-options": "DENY" };

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = join(ROOT, "relay/public");
export const MAX_FILE_BYTES = 20 * 1024 * 1024; // Workers static assets reject bigger files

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

/** Each game's thumbnail (named in its game.json) goes to public/games/<id>/<same path>, the URL the lobby uses.
 * @param {string} root @param {(to: string, data: Buffer) => void} put */
function copyThumbnails(root, put) {
  const games = join(root, "games");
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

/** @param {string} dir @param {number} [max] @returns {string[]} files below dir bigger than max bytes */
export function tooBig(dir, max = MAX_FILE_BYTES) {
  return walk(dir).filter((f) => statSync(join(dir, f)).size > max);
}

/** The big-screen page for the hosted site: no socket.io, and marked with where its room lives: "relay" watches
 * one over WebRTC (/watch), "tab" hosts it (/host). @param {string} html @param {"relay" | "tab"} origin */
function screenPage(html, origin) {
  /** @param {string} s @param {string} from @param {string} to */
  const once = (s, from, to) => {
    if (s.split(from).length !== 2) throw new Error(`build-public: screen page edit must match once: ${from}`);
    return s.replace(from, () => to);
  };
  html = once(html, '<html lang="en">', `<html lang="en" data-origin="${origin}">`);
  return once(html, '  <script src="/socket.io/socket.io.js"></script>\n', "");
}

/** @param {string} [root] the repo @param {string} [out] emptied first */
export function build(root = ROOT, out = OUT) {
  const controller = join(root, "platform/client/controller"), screen = join(root, "platform/client/screen");
  /** @param {string} to relative to out @param {string | Buffer} data */
  const put = (to, data) => {
    mkdirSync(dirname(join(out, to)), { recursive: true });
    writeFileSync(join(out, to), data);
  };
  const copy = (/** @type {string} */ from, to = from) => put(to, readFileSync(join(root, from)));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  for (const rel of walk(controller)) {
    const src = join(controller, rel);
    if (/\.(html|js|webmanifest)$/.test(rel) && rel !== "transport.js") put(rel, rehome(readFileSync(src, "utf8")));
    else put(rel, readFileSync(src)); // transport.js names "/controller" on purpose: that is how it tells a LAN page apart
  }
  for (const rel of walk(join(root, "shared")).filter((f) => f.endsWith(".js"))) copy(`shared/${rel}`);
  cpSync(join(root, "platform/client/vendor"), join(out, "vendor"), { recursive: true });
  for (const rel of walk(join(root, "platform/client/crew"))) copy(`platform/client/crew/${rel}`, `crew/${rel}`);
  copyThumbnails(root, put);

  const page = readFileSync(join(screen, "index.html"), "utf8");
  put("watch.html", screenPage(page, "relay"));
  put("host.html", screenPage(page, "tab"));
  const files = watchFiles(root);
  for (const rel of files.filter((f) => f.startsWith("platform/client/screen/") && f !== "platform/client/screen/index.html")) {
    copy(rel, rel.slice("platform/client/".length));
  }
  for (const rel of files.filter((f) => f.startsWith("games/"))) copy(rel);

  const web = readdirSync(join(root, "platform/web")).filter((f) => f.endsWith(".js")).map((f) => `platform/web/${f}`);
  for (const rel of new Set([...web, ...["worker.js", "page.js"].flatMap((f) => importGraph(root, `platform/web/${f}`))])) copy(rel);
  const games = files.flatMap((f) => f.match(/^games\/([^/]+)\/game\.json$/)?.[1] ?? []).sort();
  put("games.json", JSON.stringify(games.map((id) => ({ id, manifest: JSON.parse(readFileSync(join(root, `games/${id}/game.json`), "utf8")) }))));
  for (const name of ["privacy", "feedback", "numbers"]) copy(`relay/pages/${name}.html`, `${name}.html`);
  put("credits.txt", `${readFileSync(join(root, "LICENSE"), "utf8")}\n${"-".repeat(72)}\n\n${readFileSync(join(root, "CREDITS.md"), "utf8")}`);
  put("_headers", `/*\n${Object.entries(FRAME_HEADERS).map(([k, v]) => `  ${k}: ${v}\n`).join("")}`);
  // last: "site" covers every file published above
  put("build.json", JSON.stringify({ build: buildId(root, files), site: buildId(out, walk(out).sort()) }));

  const big = tooBig(out);
  if (big.length) throw new Error(`build-public: ${big[0]} is ${(statSync(join(out, big[0])).size / 1048576).toFixed(1)} MiB, over the 20 MiB limit`);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = build();
  const n = walk(out).length;
  if (!existsSync(join(out, "index.html"))) throw new Error("build-public: no index.html produced");
  console.log(`relay/public: ${n} files`);
}
