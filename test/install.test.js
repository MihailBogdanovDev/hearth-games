// Add to Home Screen logic (docs/11 Addendum A): which install path a phone gets, and when to nag.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installMode, shouldNag, isIOS } from "../platform/client/controller/install.js";

const base = { standalone: false, inApp: false, ios: false, secure: false, hasPrompt: false };
const DAY = 24 * 3600e3;

test("installMode: already installed or inside the iOS app shows nothing", () => {
  assert.equal(installMode({ ...base, standalone: true, hasPrompt: true }), "none");
  assert.equal(installMode({ ...base, inApp: true, ios: true }), "none");
});

test("installMode: a captured beforeinstallprompt wins, then iOS, then manual", () => {
  assert.equal(installMode({ ...base, secure: true, hasPrompt: true }), "prompt");
  assert.equal(installMode({ ...base, ios: true }), "ios");
  assert.equal(installMode({ ...base }), "manual"); // Android Chrome on LAN http
  assert.equal(installMode({ ...base, secure: true }), "manual");
});

test("shouldNag: never for none, quiet for 24 h after a dismissal", () => {
  const now = 10 * DAY;
  assert.equal(shouldNag({ mode: "none", lastDismissedAt: 0, now }), false);
  for (const mode of /** @type {const} */ (["prompt", "ios", "manual"])) {
    assert.equal(shouldNag({ mode, lastDismissedAt: 0, now }), true);
    assert.equal(shouldNag({ mode, lastDismissedAt: null, now }), true);
    assert.equal(shouldNag({ mode, lastDismissedAt: now - DAY + 1000, now }), false);
    assert.equal(shouldNag({ mode, lastDismissedAt: now - DAY, now }), true);
  }
});

test("isIOS: iPhone, iPadOS posing as a Mac, not Android or desktop", () => {
  assert.equal(isIOS({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15", platform: "iPhone", maxTouchPoints: 5 }), true);
  assert.equal(isIOS({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", platform: "MacIntel", maxTouchPoints: 5 }), true);
  assert.equal(isIOS({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 0 }), false);
  assert.equal(isIOS({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile", platform: "Linux armv81", maxTouchPoints: 5 }), false);
  assert.equal(isIOS({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130", platform: "Win32", maxTouchPoints: 0 }), false);
});
