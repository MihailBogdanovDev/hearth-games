import { test } from "node:test";
import assert from "node:assert/strict";
import { installHint } from "../platform/server/hints.js";

test("installHint: brew on macOS, winget on Windows, the official page on Linux", () => {
  assert.equal(installHint("cloudflared", "darwin"), "brew install cloudflared");
  assert.equal(installHint("cloudflared", "win32"), "winget install --id Cloudflare.cloudflared");
  assert.equal(installHint("ngrok", "darwin"), "brew install ngrok");
  assert.equal(installHint("ngrok", "win32"), "winget install --id ngrok.ngrok");
  assert.match(installHint("cloudflared", "linux"), /^https:\/\/.*cloudflare/);
  assert.match(installHint("ngrok", "linux"), /^https:\/\/ngrok\.com/);
});

test("installHint: defaults to this OS; unknown tool still gives a sentence", () => {
  assert.equal(installHint("ngrok"), installHint("ngrok", process.platform));
  assert.equal(installHint("nope", "win32"), "install nope");
});
