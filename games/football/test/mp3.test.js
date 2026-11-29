// mp3Duration (tools/mp3.js): frame-header walking on tiny synthetic buffers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mp3Duration } from "../tools/mp3.js";

// MPEG-1 Layer III, 64 kbps, 44.1 kHz, no padding: 144*64000/44100 = 208 bytes, 1152 samples.
const frame = (hdr = [0xff, 0xfb, 0x50, 0x00], len = 208) => { const f = new Uint8Array(len); f.set(hdr); return f; };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };

test("mp3Duration sums frame samples over sample rate", () => {
  const d = mp3Duration(cat(...Array.from({ length: 10 }, () => frame())));
  assert.ok(Math.abs(d - (10 * 1152) / 44100) < 1e-9, String(d));
});

test("mp3Duration skips an ID3v2 tag and trailing junk", () => {
  const tag = new Uint8Array(10 + 300); tag.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 2, 0x2c]); // syncsafe 300
  const d = mp3Duration(cat(tag, frame(), frame(), new Uint8Array(50)));
  assert.ok(Math.abs(d - (2 * 1152) / 44100) < 1e-9, String(d));
});

test("mp3Duration handles MPEG-2 (576 samples, 22.05 kHz) and padding", () => {
  // MPEG-2 L3 (0xff 0xf3), 32 kbps (idx 4), 22050 Hz: 72*32000/22050 = 104 bytes (+1 with padding bit)
  const a = frame([0xff, 0xf3, 0x40, 0x00], 104), b = frame([0xff, 0xf3, 0x42, 0x00], 105);
  const d = mp3Duration(cat(a, b));
  assert.ok(Math.abs(d - (2 * 576) / 22050) < 1e-9, String(d));
});

test("mp3Duration is 0 for non-mp3 data", () => {
  assert.equal(mp3Duration(new Uint8Array(0)), 0);
  assert.equal(mp3Duration(new Uint8Array(500).fill(7)), 0);
});
