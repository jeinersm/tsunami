// @ts-check
// Mirror a draft diagram and its cap roles across the middle of the pool.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(n)));
const clone = (value) => JSON.parse(JSON.stringify(value));

function swapSides(text) {
  if (!text) return text;
  return text.replace(/\b(left|right)\b/gi, (m) => {
    const lower = m.toLowerCase() === "left" ? "right" : "left";
    return m[0] === m[0].toUpperCase() ? lower[0].toUpperCase() + lower.slice(1) : lower;
  });
}

const MIRROR_MAP = {
  "6v5": { 1: "6", 6: "1", 2: "3", 3: "2", 4: "5", 5: "4", X1: "X3", X3: "X1", X4: "X5", X5: "X4" },
  "6v6": { 1: "5", 5: "1", 2: "4", 4: "2", X1: "X5", X5: "X1", X2: "X4", X4: "X2" },
  transition: { 1: "5", 5: "1", 2: "4", 4: "2", X1: "X5", X5: "X1", X2: "X4", X4: "X2" },
};

/**
 * @param {string} spot
 * @param {string} formation
 * @returns {string}
 */
export function swapSpot(spot, formation) {
  return MIRROR_MAP[formation]?.[spot] || spot;
}

/**
 * @param {import("./types.js").PlayStep} step
 * @param {string} formation
 * @returns {import("./types.js").PlayStep}
 */
export function mirrorStep(step, formation) {
  const next = clone(step);
  const at = {};
  for (const [spot, pt] of Object.entries(next.at || {})) {
    at[swapSpot(spot, formation)] = [clamp(720 - pt[0], 0, 720), pt[1]];
  }
  next.at = at;
  if (next.ball) next.ball = [clamp(720 - next.ball[0], 0, 720), next.ball[1]];
  if (next.line) next.line = next.line.map(([x, y]) => [clamp(720 - x, 0, 720), y]);
  if (next.shooter) next.shooter = swapSpot(next.shooter, formation);
  if (next.name) {
    const trimmed = next.name.trim();
    next.name = MIRROR_MAP[formation]?.[trimmed] || swapSides(next.name);
  }
  if (next.say) next.say = swapSides(next.say);
  if (next.jobs) {
    const jobs = {};
    for (const [spot, text] of Object.entries(next.jobs)) {
      jobs[swapSpot(spot, formation)] = swapSides(text);
    }
    next.jobs = jobs;
  }
  return next;
}
