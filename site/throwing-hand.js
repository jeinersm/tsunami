// @ts-check
// The hand someone throws with, asked once in Two seconds or Play it live and used in both. Kept on this device.
const STORE = "tsunami.hand";
/** @returns {string} "right" or "left" */
export function hand() {
  try {
    return localStorage.getItem(STORE) === "left" ? "left" : "right";
  } catch (_) {
    return "right";
  }
}
/** @param {string} to */
export function keepHand(to) {
  try {
    localStorage.setItem(STORE, to);
  } catch (_) { /* no storage: it goes back to right-handed */ }
}
