// @ts-check
// Where the alley's code board is on the page, so the start page's words can stand on it while it is dark. Without three.js, which is not there yet:
// the numbers are alley/scene.js's camera and the board in alley/signs.js and props.js, and test/lobby-sign.test.js holds them together.

const WIDE = 14.4, BOTTOM = -2.2, HIGH = 8.5, EYE = 3.3, FAR = 13.6; // the camera
const MIDDLE = 2.91, FRONT = 0.94; // the board: how high its middle is, how far its bulbs stand out
const CLEAR = { w: 6.86, h: 1.16 }; // metres between the bulbs

/** The clear inside of the board, in the window's pixels. @param {number} w @param {number} h of the window */
export function signRect(w, h) {
  const high = Math.max(HIGH, (WIDE * h) / w), top = BOTTOM - (high - HIGH) * 0.32 + high; // what the camera frames, in metres
  const px = h / high, near = FAR / (FAR - FRONT), width = CLEAR.w * near * px, height = CLEAR.h * near * px;
  return { left: (w - width) / 2, top: (top - (EYE + (MIDDLE - EYE) * near)) * px - height / 2, width, height };
}
