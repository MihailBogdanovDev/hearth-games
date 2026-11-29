// PWA controller (#73): the manifest is well-formed, its icons exist at the declared sizes, and
// nothing in it reaches off the LAN origin (docs/03 §4). Network-only SW, https origin only (docs/11 Addendum A).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const CTRL = join(dirname(fileURLToPath(import.meta.url)), "../platform/client/controller");
const manifest = JSON.parse(readFileSync(join(CTRL, "manifest.webmanifest"), "utf8"));
const html = readFileSync(join(CTRL, "index.html"), "utf8");

/** @param {string} file @returns {[number, number]} PNG width/height from the IHDR chunk */
function pngSize(file) {
  const b = readFileSync(file);
  assert.equal(b.toString("ascii", 1, 4), "PNG", `${file} is a PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

/** Resolve a manifest URL the way a browser does, for the manifest served at `base` (LAN: /controller/, hosted: /). */
const at = (/** @type {string} */ base, /** @type {string} */ ref) => new URL(ref, new URL("manifest.webmanifest", "http://x" + base)).pathname;

test("manifest: fullscreen app, orientation any, start_url + scope relative so LAN (/controller/) and hosted (/) both work", () => {
  assert.equal(manifest.display, "fullscreen");
  assert.deepEqual(manifest.display_override, ["fullscreen", "standalone"]);
  assert.equal(manifest.orientation, "any");
  assert.equal(manifest.theme_color, "#0A1738");
  assert.equal(manifest.background_color, "#0A1738");
  assert.ok(manifest.name && manifest.short_name && manifest.id, "has name + short_name + id");
  for (const base of ["/controller/", "/"]) {
    assert.ok(at(base, manifest.start_url).startsWith(at(base, manifest.scope)), `start_url is inside scope at ${base}`);
    assert.equal(at(base, manifest.scope), base);
    assert.equal(at(base, manifest.start_url), base);
  }
});

test("manifest: 192 + 512 icons exist at their declared sizes, same-origin only", () => {
  const sizes = manifest.icons.map((i) => i.sizes);
  assert.ok(sizes.includes("192x192") && sizes.includes("512x512"));
  for (const icon of manifest.icons) {
    assert.doesNotMatch(icon.src, /^(?:[a-z]+:|\/\/)/, `${icon.src} is not absolute`);
    const file = join(CTRL, icon.src);
    assert.ok(existsSync(file), `${icon.src} exists`);
    assert.equal(pngSize(file).join("x"), icon.sizes, `${icon.src} is ${icon.sizes}`);
    assert.equal(at("/", icon.src), "/" + icon.src, "resolves under the hosted root too");
  }
  assert.equal(pngSize(join(CTRL, "icons/apple-touch-icon.png")).join("x"), "180x180");
});

test("sw.js: network-only fetch handler, no caches", () => {
  const sw = readFileSync(join(CTRL, "sw.js"), "utf8");
  assert.match(sw, /addEventListener\("fetch"/);
  assert.match(sw, /respondWith\(fetch\(event\.request\)\)/);
  assert.doesNotMatch(sw, /\bcaches\b|\bcache\./, "nothing is stored (docs/03 §2)");
});

test("controller page links the manifest + Apple tags, registers the SW only on https", () => {
  assert.match(html, /<link rel="manifest" href="\/controller\/manifest\.webmanifest"/);
  assert.match(html, /apple-touch-icon/);
  assert.match(html, /apple-mobile-web-app-capable/);
  const reg = html.indexOf("serviceWorker.register");
  assert.ok(reg > 0, "registers sw.js");
  assert.match(html.slice(Math.max(0, reg - 250), reg), /isSecureContext && location\.protocol === "https:"/, "guarded by https");
  assert.match(html, /hearth_install_dismissed/);
  assert.match(html, /webkit\?\.messageHandlers\?\.hearth/);
  assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)/, "no absolute external URLs");
});

test("controller page: haptics go to the iOS app bridge when present, else navigator.vibrate (#148)", () => {
  assert.match(html, /webkit\?\.messageHandlers\?\.hearth/);
  assert.match(html, /postMessage\(\{ t: "haptic", ms \}\)/);
  assert.match(html, /navigator\.vibrate\(ms\)/);
});

test("controller page: app=ios hides the Add to Home Screen tip (#148)", () => {
  assert.match(html, /params\.get\("app"\) === "ios"/);
});
