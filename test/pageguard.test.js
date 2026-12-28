// @ts-check
// What the two pages check before they trust host data (the website: any room's host can send anything).
import { test } from "node:test";
import assert from "node:assert/strict";
import { latest, onShelf, isDataImage } from "../platform/client/screen/guard.js";
import { safeColor } from "../platform/client/controller/safe.js";

test("latest: only the newest turn is still current", () => {
  const turn = latest();
  const first = turn();
  assert.equal(first(), true);
  const second = turn();
  assert.equal(first(), false);
  assert.equal(second(), true);
  turn(); // back to the lobby
  assert.equal(second(), false);
});

test("onShelf: a plain id that the shelf lists, nothing else reaches import()", () => {
  const games = [{ id: "racer" }, { id: "../../evil" }, { id: "a/b" }];
  assert.equal(onShelf("racer", games), true);
  assert.equal(onShelf("football", games), false);
  for (const id of ["../../evil", "a/b", "", "Racer", undefined, 7]) assert.equal(onShelf(id, games), false, String(id));
});

test("onShelf: before the first ROOM there is no shelf, so the id pattern alone decides", () => {
  assert.equal(onShelf("racer", null), true);
  for (const id of ["../x", "a/b", "", undefined]) assert.equal(onShelf(id, null), false, String(id));
  assert.equal(onShelf("racer", []), false, "a shelf that is known and empty still refuses");
});

test("isDataImage: only a data: image", () => {
  assert.equal(isDataImage("data:image/png;base64,AAAA"), true);
  for (const s of ["https://evil/x.png", "javascript:alert(1)", "data:text/html,x", 'x" onerror="y', "", null, {}]) assert.equal(isDataImage(s), false, String(s));
});

test("safeColor: hex, names and rgb()/hsl() pass; url() and var() do not", () => {
  for (const c of ["#FFB43B", "#abc", "tomato", "rgb(1, 2, 3)", "hsl(10 20% 30% / .5)"]) assert.equal(safeColor(c), c);
  for (const c of ["url(https://evil/x)", "var(--a, url(x))", "#fff url(x)", "red;x:y", "", null, 5]) assert.equal(safeColor(c), "", String(c));
});
