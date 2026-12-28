// What the lobby shows (docs/40 §4): one plain object from the room's messages, for either picture.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { lobbyView } from "../platform/client/screen/lobby/view.js";

const game = (id, o = {}) => ({ id, name: id.toUpperCase(), minPlayers: 1, maxPlayers: 4, bots: false, tags: [], thumbnail: `/games/${id}/assets/thumb.png`, ...o });
const person = (n, o = {}) => ({ id: `p${n}`, name: `N${n}`, color: "#FF3D8B", connected: true, bot: false, char: null, ...o });
const room = (o = {}) => ({ code: "ABCD", url: "http://mac.local:5261/controller/?c=ABCD", lanUrl: "http://192.168.1.7:5261/controller/?c=ABCD", lanLabel: "Android",
  qr: "data:image/png;base64,AA", games: [game("solo"), game("duo", { minPlayers: 2 })], online: { status: "off" }, ...o });
const view = (o = {}) => lobbyView({ room: room(), players: [person(1)], admin: "p1", viewer: false, wifi: null, ...o });

test("the home network: code, QR, and what to type without a path", () => {
  const v = view();
  assert.deepEqual([v.code, v.qr, v.wifiQr, v.ssid, v.viewer, v.watchUrl], ["ABCD", "data:image/png;base64,AA", null, "", false, null]);
  assert.deepEqual(v.joinCard, { address: "mac.local:5261", plain: "192.168.1.7:5261", plainLabel: "Android", code: "ABCD" });
  assert.equal(view({ room: room({ lanUrl: null }) }).joinCard?.plain, null);
});

test("nothing yet: before the first ROOM there is nothing to show", () => {
  const v = view({ room: null, players: [] });
  assert.deepEqual([v.code, v.qr, v.joinCard, v.watchUrl, v.games], ["", null, null, null, []]);
});

test("only a picture of ours is a QR; a broken address gives no card", () => {
  assert.equal(view({ room: room({ qr: "https://evil.test/q.png" }) }).qr, null);
  assert.equal(view({ room: room({ url: "nonsense" }) }).joinCard, null);
});

test("games: too few, too many, and bots", () => {
  const games = [game("duo", { minPlayers: 2 })];
  const of = (players, g = games) => lobbyView({ room: room({ games: g }), players, admin: null, viewer: false, wifi: null }).games[0];
  assert.deepEqual(of([person(1)]), { id: "duo", name: "DUO", thumb: "/games/duo/assets/thumb.png", players: "2–4 PLAYERS", note: "NEEDS 2 PLAYERS", enabled: false, soon: false, online: false, content: "", title: "DUO" });
  assert.equal(of([], [game("solo")]).note, "NEEDS 1 PLAYER");
  const five = [1, 2, 3, 4, 5].map((n) => person(n));
  assert.deepEqual([of(five).note, of(five).enabled], ["MAX 4 PLAYERS", false]);
  assert.deepEqual([of([person(1), person(2)]).note, of([person(1), person(2)]).enabled], ["", true]);
  const withBot = [person(1), person(2, { bot: true })];
  assert.deepEqual([of(withBot).note, of(withBot).enabled], ["NEEDS 2 PLAYERS · BOTS SIT OUT", false]);
  assert.deepEqual([of([...withBot, person(3)]).note, of([...withBot, person(3)]).enabled], ["BOTS SIT OUT", true]);
  const bots = [game("duo", { minPlayers: 2, bots: true })];
  assert.deepEqual([of(withBot, bots).note, of(withBot, bots).enabled], ["", true]);
});

test("games: one that is coming soon says so and nothing else, and cannot be started", () => {
  const [g] = view({ room: room({ games: [game("duo", { minPlayers: 2, comingSoon: true })] }) }).games;
  assert.deepEqual([g.soon, g.enabled, g.note], [true, false, "COMING SOON"]);
});

test("games: the online ones come first while online, else the shelf's order; a thumbnail only from /games/", () => {
  const games = [game("a"), game("b", { tags: ["online"], thumbnail: "https://evil.test/x.png" })];
  const off = view({ room: room({ games }) }).games;
  assert.deepEqual(off.map((g) => [g.id, g.online]), [["a", false], ["b", true]]);
  assert.equal(off[1].thumb, null);
  assert.deepEqual(view({ room: room({ games, online: { status: "on", url: "https://x.test" } }) }).games.map((g) => g.id), ["b", "a"]);
});

test("games: the content label (docs/03 §3) and the description", () => {
  const games = [game("a", { content: "teen", description: "Punch your friends" }), game("b", { content: "party" }), game("c", { content: "<adult>", description: "" }), game("d")];
  assert.deepEqual(view({ room: room({ games }) }).games.map((g) => [g.content, g.title]), [["teen", "Punch your friends"], ["party", "B"], ["<adult>", "C"], ["", "D"]]);
});

test("watch link: only while online, never for a watcher", () => {
  const on = room({ online: { status: "on", url: "https://hearth-relay.x.workers.dev" }, url: "https://hearth-relay.x.workers.dev/ABCD" });
  assert.equal(view({ room: on }).watchUrl, "https://hearth-relay.x.workers.dev/watch?c=ABCD");
  assert.equal(view({ room: on }).joinCard?.address, "hearth-relay.x.workers.dev");
  assert.equal(view({ room: on, viewer: true }).watchUrl, null);
  assert.equal(view().watchUrl, null);
});

test("a watcher gets no QR, no card and no game to press", () => {
  const v = view({ viewer: true, wifi: { qr: "data:image/png;base64,BB", ssid: "Home" } });
  assert.deepEqual([v.viewer, v.qr, v.wifiQr, v.ssid, v.joinCard], [true, null, null, "", null]);
  assert.ok(v.games.length && v.games.every((g) => !g.enabled));
});

test("the Wi-Fi QR: a step of its own, gone while online", () => {
  const wifi = { qr: "data:image/png;base64,BB", ssid: "Home <1>" };
  assert.deepEqual([view({ wifi }).wifiQr, view({ wifi }).ssid], [wifi.qr, "Home <1>"]);
  const online = view({ wifi, room: room({ online: { status: "on", url: "https://x.test" } }) });
  assert.deepEqual([online.wifiQr, online.ssid], [null, ""]);
  assert.equal(view({ wifi: { qr: "javascript:1", ssid: "x" } }).wifiQr, null);
});

test("players: colour, character, host, bots and lost phones", () => {
  const v = view({ admin: "p1", players: [person(1, { char: "riot" }), person(2, { color: "red;background:url(x)", connected: false, char: "../x" }), person(3, { bot: true, char: "dart" })] });
  assert.deepEqual(v.players, [
    { id: "p1", name: "N1", color: "#FF3D8B", char: "riot", connected: true, bot: false, host: true },
    { id: "p2", name: "N2", color: "#9CE9EC", char: null, connected: false, bot: false, host: false },
    { id: "p3", name: "N3", color: "#FF3D8B", char: "dart", connected: true, bot: true, host: false },
  ]);
  assert.equal(view({ admin: "p3", players: [person(3, { bot: true })] }).players[0].host, false);
});

test("every game on the shelf, and the template, says family, teen or party", () => {
  const dir = new URL("../games/", import.meta.url);
  for (const id of readdirSync(dir)) {
    const file = new URL(`${id}/game.json`, dir);
    if (existsSync(file)) assert.ok(["family", "teen", "party"].includes(JSON.parse(readFileSync(file, "utf8")).content), id);
  }
});

test("a player with no char at all (an older host) is not taken for one who is choosing", () => {
  const { char: _, ...old } = person(1);
  assert.equal(view({ players: [old] }).players[0].char, undefined);
});
