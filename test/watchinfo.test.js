import test from "node:test";
import assert from "node:assert/strict";
import { versionNote, watchLink, VERSION_NOTE } from "../platform/client/screen/watchinfo.js";

test("versionNote: only when both builds are known and differ", () => {
  assert.equal(versionNote("abc", "abc"), null);
  assert.equal(versionNote("abc", "def"), "The host is running a different version of Back Alley Arcade, so the picture may look wrong. Ask them to update.");
  assert.equal(VERSION_NOTE, versionNote("a", "b"));
  assert.equal(versionNote(undefined, "def"), null);
  assert.equal(versionNote("abc", null), null);
  assert.equal(versionNote("", "def"), null);
});

test("watchLink: host screen with online on", () => {
  const on = { status: "on", url: "https://hearth-relay.x.workers.dev" };
  assert.equal(watchLink(on, "ABCDEF", false), "https://hearth-relay.x.workers.dev/watch?c=ABCDEF");
  assert.equal(watchLink(on, "ABCDEF", true), null);
  assert.equal(watchLink({ status: "off" }, "ABCDEF", false), null);
  assert.equal(watchLink({ status: "on" }, "ABCDEF", false), null);
  assert.equal(watchLink(null, "ABCDEF", false), null);
});
