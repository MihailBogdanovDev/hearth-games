// @ts-check
// Duration of an MP3 by walking its MPEG-1/2/2.5 Layer III frame headers (no decoding).

const BR_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/** Parse one frame header at `i`. @param {Uint8Array} b @param {number} i
 * @returns {{ len: number, samples: number, rate: number } | null} */
function header(b, i) {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3; // ver 1 reserved; layer 1 = Layer III
  if (ver === 1 || layer !== 1) return null;
  const bi = b[i + 2] >> 4, si = (b[i + 2] >> 2) & 3, pad = (b[i + 2] >> 1) & 1;
  if (bi === 0 || bi === 15 || si === 3) return null;
  const rate = /** @type {any} */ (SR)[ver][si];
  const kbps = (ver === 3 ? BR_V1 : BR_V2)[bi];
  const samples = ver === 3 ? 1152 : 576;
  const len = Math.floor(((ver === 3 ? 144 : 72) * kbps * 1000) / rate) + pad;
  return { len, samples, rate };
}

/** Seconds of audio in an MP3 buffer; 0 when no frame is found. @param {Uint8Array} buf */
export function mp3Duration(buf) {
  let i = 0, secs = 0;
  if (buf.length >= 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) { // ID3v2: skip the tag
    i = 10 + ((buf[6] & 0x7f) << 21 | (buf[7] & 0x7f) << 14 | (buf[8] & 0x7f) << 7 | (buf[9] & 0x7f)) + (buf[5] & 0x10 ? 10 : 0);
  }
  while (i < buf.length) {
    const h = header(buf, i);
    if (!h) { i++; continue; } // junk or padding between frames: resync
    secs += h.samples / h.rate;
    i += h.len;
  }
  return secs;
}
