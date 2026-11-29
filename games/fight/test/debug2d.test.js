// The debug view draws a full state against a recording context without throwing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawDebug } from "../screen/debug2d.js";
import { createGame } from "../server.js";

test("drawDebug draws stage, fighters, boxes, bars and text from a real state", () => {
  const roster = [{ id: "p1", name: "A", slot: 0, color: "#fff" }];
  const game = createGame({ roomCode: "T", players: () => roster, broadcastEvent() {}, rng: () => 0.5, now: () => 0 });
  game.onPlayerJoin(roster[0]);
  game.onAction(roster[0], "punch");
  for (let i = 0; i < 300; i++) game.tick(1 / 30);
  const texts = [], rects = [];
  const g = new Proxy({}, { get: (t, k) => (k === "fillText" ? (s) => texts.push(s) : k === "fillRect" ? (...a) => rects.push(a) : t[k] ?? (() => {})), set: (t, k, v) => { t[k] = v; return true; } });
  drawDebug(g, 1280, 720, game.getState());
  assert.ok(texts.some((t) => /^R\d/.test(t)));
  assert.ok(texts.some((t) => /snaps|dart|riot|ringo|silk|christy/.test(t)));
  assert.ok(texts.some((t) => /^ULT /.test(t)) && texts.some((t) => /^GUARD /.test(t)) && texts.some((t) => /HP \d/.test(t)));
  assert.ok(rects.length > 6);
  drawDebug(g, 1280, 720, {}); // a state with nothing in it
});
