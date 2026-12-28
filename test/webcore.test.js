// @ts-check
// The server core the browser tab host loads (docs/38 §2): no Node modules, one host rule, one room info shape.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { importGraph } from "../platform/server/webfiles.js";
import { roomView } from "../platform/server/roomview.js";
import { Hub, MsgConn } from "../platform/server/hub.js";
import { Room } from "../platform/server/rooms.js";
import { wire } from "../platform/server/net.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** @type {string[]} */ const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
/** @param {Record<string, string>} files @returns {string} a temp root holding them (removed when the file's tests end) */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), "hearth-web-"));
  made.push(root);
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  }
  return root;
}

test("the tab host's server files and every game's server code load without Node", () => {
  for (const f of ["platform/server/net.js", "platform/server/rooms.js", "platform/server/registry-link.js", "platform/server/roomview.js", "platform/web/worker.js"]) importGraph(ROOT, f);
  for (const id of ["fight", "football", "racer"]) for (const f of ["server.js", "controls.js"]) importGraph(ROOT, `games/${id}/${f}`);
});

test("importGraph follows static imports, re-exports and import(\"./x.js\"), and names the offender", () => {
  const root = tree({ "a.js": 'import "./b.js"; export * from "./c.js";', "b.js": 'import("./d.js");', "c.js": "", "d.js": 'import fs from "node:fs";' });
  assert.throws(() => importGraph(root, "a.js"), /d\.js imports node:fs, which a browser cannot load/);
});

test("importGraph returns sorted repo-relative paths, resolving ../ and multi-line lists", () => {
  const root = tree({
    "p/a.js": 'import {\n  x, // one\n  y,\n} from "../s/z.js";\nimport * as b from "./b.js";\nexport { c } from "./c.js";\nexport * as d from "./d.js";',
    "p/b.js": 'const url = "https://example.com/*"; import "./e.js";\n/** @typedef {import("node:net").Socket} S */', "p/c.js": "", "p/d.js": "", "p/e.js": "", "s/z.js": "",
  });
  assert.deepEqual(importGraph(root, "p/a.js"), ["p/a.js", "p/b.js", "p/c.js", "p/d.js", "p/e.js", "s/z.js"]);
});

test("importGraph is not fooled by /* inside a // comment", () => {
  const root = tree({ "a.js": '// under games/*, x\nimport "node:fs";\n/** doc */' });
  assert.throws(() => importGraph(root, "a.js"), /a\.js imports node:fs/);
});

test("importGraph ignores import(expression) and refuses a non-relative literal, static or dynamic", () => {
  const root = tree({ "a.js": 'import(url); import(`./g/${id}.js`); import("./g/" + id);', "b.js": 'await import("express");', "c.js": 'export * from "/shared/x.js";' });
  assert.deepEqual(importGraph(root, "a.js"), ["a.js"]);
  assert.throws(() => importGraph(root, "b.js"), /b\.js imports express, which a browser cannot load/);
  assert.throws(() => importGraph(root, "c.js"), /c\.js imports \/shared\/x\.js, which/);
});

test("canHost decides who may host, and a refused conn gets no room info", async () => {
  const hub = new Hub(), room = new Room(hub);
  wire({ hub, room, games: new Map(), roomInfo: async () => ({ code: room.code }), canHost: (c) => c.id === "tab" });
  /** @type {string[]} */ const gotRoom = [];
  /** @type {string[]} */ const refused = [];
  const conns = /** @type {const} */ ([["tab", "lan"], ["x", "lan"], ["rtc:1", "rtc"], ["relay:1", "relay"]]).map(([id, kind]) => {
    const c = new MsgConn({ id, kind, send: (f) => {
      const { ev } = /** @type {{ ev: string }} */ (f);
      if (ev === "room") gotRoom.push(id);
      if (ev === "join-err") refused.push(id);
    } });
    hub.attach(c);
    return c;
  });
  const real = globalThis.process;
  // a browser worker has no `process`: the hello handlers run up to their first await right here
  try { Reflect.set(globalThis, "process", undefined); for (const c of conns) c.receive({ ev: "hello" }); }
  finally { Reflect.set(globalThis, "process", real); }
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(gotRoom, ["tab"]);
  assert.deepEqual(refused, ["x", "rtc:1", "relay:1"]);
  assert.equal(room.hostSocketId, "tab");
});

test("roomView is the room info the screen reads", () => {
  const room = new Room(new Hub());
  const games = new Map([["g", /** @type {any} */ ({ manifest: { id: "g", name: "G", minPlayers: 1, maxPlayers: 2 } })]]);
  const v = roomView({ room, games, url: "u", lanUrl: null, lanLabel: "Android", qr: "q", build: "b", online: { status: "off" } });
  assert.deepEqual(Object.keys(v), ["code", "url", "lanUrl", "lanLabel", "qr", "games", "players", "admin", "status", "build", "online"]);
  assert.equal(v.code, room.code);
  assert.equal(v.games[0].id, "g");
  assert.deepEqual([v.players, v.admin, v.status, v.online], [[], room.adminId(), "lobby", { status: "off" }]);
});
