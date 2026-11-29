import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEnv, parseArgs, voiceSettings, sfxBody } from "../tools/bake-voice.js";

test("parseEnv reads KEY=value lines, quotes and comments", () => {
  assert.deepEqual(parseEnv('# c\nELEVENLABS_API_KEY="abc"\nexport X=1\n'), { ELEVENLABS_API_KEY: "abc", X: "1" });
});
test("parseArgs: subcommand, valued and boolean flags", () => {
  const { cmd, flags } = parseArgs(["bake", "--voice", "v1", "--force", "--only", "a,b"]);
  assert.equal(cmd, "bake"); assert.deepEqual(flags, { voice: "v1", force: true, only: "a,b" });
});
test("voiceSettings: v3 uses stability 0 (Creative); plain drops style/boost", () => {
  assert.equal(voiceSettings("eleven_v3").stability, 0);
  assert.equal(voiceSettings("eleven_multilingual_v2").stability, 0.3);
  assert.deepEqual(Object.keys(voiceSettings("eleven_v3", true)), ["stability", "similarity_boost"]);
  assert.deepEqual(Object.keys(voiceSettings("eleven_v4")), ["stability", "similarity_boost"]);
});
test("sfxBody clamps duration and influence", () => {
  assert.deepEqual(sfxBody("x", 2.5, 0.3), { text: "x", duration_seconds: 2.5, prompt_influence: 0.3 });
  assert.equal(sfxBody("x", 99).duration_seconds, 22); assert.equal(sfxBody("x", 0).duration_seconds, 0.5);
  assert.equal(sfxBody("x", NaN).duration_seconds, 2.5); assert.equal(sfxBody("x", 2, 5).prompt_influence, 1);
});
