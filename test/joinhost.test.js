// The join address the QR and PWA use (quick fix before the relay): the Mac's Bonjour `.local` name, which
// follows the Mac to any Wi-Fi, with the LAN IP kept as a fallback (Android doesn't always resolve .local).
import test from "node:test";
import assert from "node:assert/strict";
import { joinHosts } from "../platform/server/joinhost.js";

test("a macOS .local hostname is the join host; the IP is the fallback", () => {
  assert.deepEqual(joinHosts({ hostname: "Alexs-MacBook-Pro.local", ip: "172.20.10.2" }), { host: "Alexs-MacBook-Pro.local", fallback: "172.20.10.2" });
});

test("no .local name (Linux, a bare hostname) → the IP, no fallback", () => {
  assert.deepEqual(joinHosts({ hostname: "devbox", ip: "192.168.1.9" }), { host: "192.168.1.9", fallback: null });
});

test("HEARTH_HOST overrides; junk names are ignored", () => {
  assert.deepEqual(joinHosts({ hostname: "a.local", ip: "10.0.0.2", env: "game.example.test" }), { host: "game.example.test", fallback: "10.0.0.2" });
  assert.deepEqual(joinHosts({ hostname: "bad name!.local", ip: "10.0.0.2" }), { host: "10.0.0.2", fallback: null });
  assert.deepEqual(joinHosts({ hostname: "x.local", ip: "localhost" }), { host: "x.local", fallback: null }, "no LAN: nothing to fall back to");
});

// ---- online sharing (npm run share): a public https origin from a tunnel ----
import { publicOrigin } from "../platform/server/joinhost.js";

test("publicOrigin accepts only a bare https origin", () => {
  assert.equal(publicOrigin("https://abc-12.ngrok-free.app"), "https://abc-12.ngrok-free.app");
  assert.equal(publicOrigin("https://abc.ngrok-free.app/"), "https://abc.ngrok-free.app");
  assert.equal(publicOrigin("http://abc.ngrok-free.app"), null, "never plain http");
  assert.equal(publicOrigin("https://abc.ngrok-free.app/evil?x=1"), null);
  assert.equal(publicOrigin("javascript:alert(1)"), null);
  assert.equal(publicOrigin(""), null);
  assert.equal(publicOrigin(undefined), null);
});
