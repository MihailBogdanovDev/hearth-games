// @ts-check
// Tilt steering maths for the browser (docs/20 §3, over HTTPS): the same rules as the iOS app's TiltMath
// (ios/HearthController/Sources/TiltMath.swift), so a phone steers the same in the app and the PWA.
// Angles in degrees. Gravity is in the device frame: +x to the right edge, +y to the top.

export const DEAD_ZONE = 3, FULL_LOCK = 35, GRIP_IN = 60, GRIP_OUT = 30;
const RAD = Math.PI / 180;

/** Gravity in the device frame from W3C deviceorientation beta/gamma (alpha doesn't matter).
 * @param {number} beta @param {number} gamma */
export function gravityFromOrientation(beta, gamma) {
  const b = beta * RAD, g = gamma * RAD;
  return { gx: Math.sin(g) * Math.cos(b), gy: -Math.sin(b), gz: -Math.cos(g) * Math.cos(b) }; // |gz| ≈ 1: lying flat
}

/** The phone's rotation in the screen plane: 0 upright, +90 top to the left, −90 top to the right.
 * @param {number} gx @param {number} gy */
export const screenAngle = (gx, gy) => Math.atan2(-gx, -gy) / RAD;

/** Which way the pad should be drawn (±90 sideways, 0 upright), with hysteresis; flat keeps the last.
 * @param {number} angle @param {boolean} flat @param {number} previous @returns {number} */
export function gripTurn(angle, flat, previous) {
  if (flat || !Number.isFinite(angle)) return previous;
  const a = Math.abs(angle);
  if (previous !== 0) return a < GRIP_OUT ? 0 : angle > 0 ? 90 : -90;
  return a > GRIP_IN ? (angle > 0 ? 90 : -90) : 0;
}

/** Steering −1 (left) … 1 (right) from the wheel turn since `zero`; clockwise lowers the angle → right.
 * @param {number} angle @param {number} zero */
export function steer(angle, zero) {
  if (!Number.isFinite(angle) || !Number.isFinite(zero)) return 0;
  let d = (zero - angle) % 360;
  if (d > 180) d -= 360; else if (d < -180) d += 360;
  const mag = Math.abs(d);
  if (mag <= DEAD_ZONE) return 0;
  const s = Math.min(1, (mag - DEAD_ZONE) / (FULL_LOCK - DEAD_ZONE));
  return d > 0 ? s : -s;
}
