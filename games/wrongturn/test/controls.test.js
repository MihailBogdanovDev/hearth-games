// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { controls } from "../controls.js";

test("no TILT button: it lies over the phone's trap line", () => {
  assert.ok(!controls.tilt);
});
