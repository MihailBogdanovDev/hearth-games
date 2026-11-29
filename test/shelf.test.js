// The lobby shelf exposes description + tags (default []) for the "Great online" badge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { shelf, loadGames } from "../platform/server/registry.js";

const g = (m) => ({ manifest: { minPlayers: 1, maxPlayers: 4, ...m } });

test("shelf passes tags + description through and defaults them", () => {
  const games = new Map([
    ["a", g({ id: "a", name: "A", tags: ["party", "online"], description: "hi" })],
    ["b", g({ id: "b", name: "B" })],
  ]);
  const [a, b] = shelf(/** @type {any} */ (games));
  assert.deepEqual(a.tags, ["party", "online"]);
  assert.equal(a.description, "hi");
  assert.deepEqual(b.tags, []);
  assert.equal(b.description, "");
});

test("the shelf is Couch Cup and Sofa Speedway; the five removed games are gone", async () => {
  const ids = new Set(shelf(await loadGames()).map((g) => g.id));
  for (const id of ["campfire", "tug", "oddone", "readroom", "splat"]) assert.ok(!ids.has(id), `${id} is removed`);
  for (const id of ["football", "racer"]) assert.ok(ids.has(id), `${id} is on the shelf`);
});
