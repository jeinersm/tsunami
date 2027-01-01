// @ts-check
// The player in the drawings on Train at home: a jointed body in three dimensions, seen by a camera and drawn as flat
// shapes. exercise-art.js says where the body is in each exercise. Up is y, the way the player faces is x, and z is to
// their right, so z is near when the camera looks from the side. A player is about 100 tall.

/** A point or a direction. @typedef {[number, number, number]} V */
/** Three directions: forward, up and to the right. @typedef {{ f: V, u: V, r: V }} Frame */

const { sin, cos, hypot, atan2, acos, sqrt, min, max, abs, PI } = Math;
const RAD = PI / 180;
/** @param {V} a @param {V} b @returns {V} */
export const plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
/** @param {V} a @param {V} b @returns {V} */
export const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** @param {V} a @param {number} k @returns {V} */
export const times = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
/** @param {V} a @param {V} b */
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** @param {V} a @param {V} b @returns {V} */
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** @param {V} a */
export const size = (a) => hypot(a[0], a[1], a[2]);
/** @param {V} a */
export const unit = (a) => times(a, 1 / (size(a) || 1));
/** @param {V} a @param {V} b @param {number} t @returns {V} */
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** A direction given as forward, up and right of a frame. @param {Frame} o @param {number[]} v @returns {V} */
export const out = (o, v) => plus(plus(times(o.f, v[0]), times(o.u, v[1])), times(o.r, v[2]));
/** @param {Frame} o @param {V} v @returns {V} */
export const into = (o, v) => [dot(v, o.f), dot(v, o.u), dot(v, o.r)];

/** Turned from another frame: lean forward, tip to the right and turn to the right, in degrees.
 * @param {number[]} turn @param {Frame} [from] @returns {Frame} */
export function frame([lean, tip, turn], from = { f: [1, 0, 0], u: [0, 1, 0], r: [0, 0, 1] }) {
  const [a, b, c] = [lean * RAD, tip * RAD, turn * RAD];
  /** @type {V} */ let f = [cos(a), -sin(a), 0];
  /** @type {V} */ let u = [sin(a), cos(a), 0];
  /** @type {V} */ let r = [0, 0, 1];
  [u, r] = [plus(times(u, cos(b)), times(r, sin(b))), minus(times(r, cos(b)), times(u, sin(b)))];
  const spin = (
    /** @type {V} */ v,
  ) => /** @type {V} */ ([v[0] * cos(c) - v[2] * sin(c), v[1], v[0] * sin(c) + v[2] * cos(c)]);
  [f, u, r] = [spin(f), spin(u), spin(r)];
  return { f: out(from, f), u: out(from, u), r: out(from, r) };
}

export const BODY = { thigh: 24.5, shin: 24.5, upper: 17.5, fore: 15.5, hip: 5.4, neck: 31, ankle: 4.5 };
const ARM = BODY.upper + BODY.fore;

/** Where the knee or elbow goes, and where the ankle or wrist ends up if it's out of reach. A knee or elbow that would go
 * into the floor swings out to the side until it rests on it.
 * @param {V} from @param {V} to @param {number} one @param {number} two @param {V} way @param {number} [floor]
 * @returns {[V, V]} */
export function solveLimb(from, to, one, two, way, floor = -1e9) {
  const line = minus(to, from), long = size(line) || 0.01, far = min(long, one + two - 0.05);
  const d = times(line, 1 / long), along = (far * far + one * one - two * two) / (2 * far);
  const side = unit(minus(way, times(d, dot(way, d)))), wide = sqrt(max(0, one * one - along * along));
  const middle = plus(from, times(d, along)), end = plus(from, times(d, far));
  let mid = plus(middle, times(side, wide));
  if (mid[1] < floor) {
    const other = cross(d, side), high = wide * hypot(side[1], other[1]) || 0.01, best = atan2(other[1], side[1]);
    const off = acos(max(-1, min(1, (floor - middle[1]) / high)));
    const [left, right] = [best - off, best + off].map((a) => atan2(sin(a), cos(a)));
    const turn = abs(left) < abs(right) + 0.01 ? left : right;
    mid = plus(middle, plus(times(side, wide * cos(turn)), times(other, wide * sin(turn))));
  }
  return [mid, end];
}

/** @typedef {import("./exercise-players.js").Player} Player */
/** Where everything on the body is, from one moment of an exercise (exercise-art.js works these out).
 * @typedef {{ p: V, root: number[], chest: number[], head: number[], arch: number, shrug: number[],
 *   arms: Limb[], legs: Limb[] }} Moment */
/** to is the wrist or ankle, way is where the elbow or knee points, end is where the fingers or toes point.
 * @typedef {{ to: V, way: V, end?: V, grip?: number, fold?: number[], fixed?: boolean, set?: boolean, flat?: boolean, palm?: { way: V, much: number }, thumb?: V }} Limb */

/** The frames of the body, before the arms and legs. @param {Moment} m @param {Player} who */
export function trunk(m, who) {
  const pelvis = frame([0, 0, m.root[3] || 0], frame(m.root)), chest = frame(m.chest, pelvis);
  // The back bends a little at a time, so it curves.
  const at = [];
  let from = m.p;
  const steps = 8, high = BODY.neck - 3;
  for (let i = 0; i <= steps; i++) {
    const s = i / steps, share = min(1, max(0, (s - 0.1) / 0.7)), k = share * share * (3 - 2 * share);
    const o = frame(m.chest.map((x) => x * k), pelvis);
    if (i) from = plus(from, times(o.u, high / steps));
    at.push({ o, at: plus(from, times(o.f, -m.arch * sin(PI * s))), s });
  }
  const top = at[steps];
  const wide = 9.9 * (who.wide || 1);
  const shoulder = (/** @type {number} */ side) =>
    plus(top.at, out(chest, [m.shrug[0] - 0.4, m.shrug[1] - 2.6, wide * side]));
  const hip = (/** @type {number} */ side) => plus(m.p, times(pelvis.r, BODY.hip * (who.hips || 1) * side));
  return {
    pelvis,
    chest,
    at,
    neck: plus(top.at, times(chest.u, 3)),
    shoulders: [shoulder(1), shoulder(-1)],
    hips: [hip(1), hip(-1)],
  };
}

/** Every joint. @param {Moment} m @param {Player} who */
export function skeleton(m, who) {
  const t = trunk(m, who), skull = frame(m.head, t.chest);
  const head = plus(t.neck, plus(times(mix(t.chest.u, skull.u, 0.5), 8.6), times(skull.f, 1.4 + (m.head[3] || 0))));
  const arms = m.arms.map((a, i) => {
    const [elbow, wrist] = solveLimb(t.shoulders[i], a.to, BODY.upper, BODY.fore, a.way, 2.4);
    const end = a.end || unit(minus(wrist, elbow));
    return {
      from: t.shoulders[i],
      mid: elbow,
      to: wrist,
      end,
      grip: a.grip || 0,
      fold: a.fold,
      way: a.way,
      fixed: !!a.fixed,
      set: !!a.set,
      flat: /** @type {number} */ (a.flat || 0),
      palm: /** @type {{ way: V, much: number } | undefined} */ (a.palm),
      thumb: /** @type {V | undefined} */ (a.thumb),
      bar: /** @type {V | undefined} */ (undefined),
    };
  });
  const legs = m.legs.map((l, i) => {
    const [knee, ankle] = solveLimb(t.hips[i], l.to, BODY.thigh, BODY.shin, l.way, 4.2);
    return {
      from: t.hips[i],
      mid: knee,
      to: ankle,
      end: l.end || t.pelvis.f,
      grip: 0,
      fold: undefined,
      way: l.way,
      fixed: true,
      set: true,
      flat: 0,
      palm: /** @type {{ way: V, much: number } | undefined} */ (undefined),
      thumb: /** @type {V | undefined} */ (undefined),
      bar: /** @type {V | undefined} */ (undefined),
    };
  });
  return { ...t, skull, head, arms, legs, sway: /** @type {V | undefined} */ (undefined) };
}
/** @typedef {ReturnType<typeof skeleton>} Bones */
export { ARM };

// ---- The camera ----------------------------------------------------------------------------------------------------

/** yaw turns the camera from the side toward the front of the player, and pitch lifts it. @param {number[]} turn */
export function camera([yaw, pitch], scale = 1, x = 100, y = 80) {
  const a = yaw * RAD, b = pitch * RAD, FAR = 620;
  /** @type {V} */ const to = [sin(a) * cos(b), sin(b), cos(a) * cos(b)];
  /** @type {V} */ const right = [cos(a), 0, -sin(a)];
  const up = cross(to, right);
  const middle = 40;
  return {
    to,
    /** @param {V} p @returns {[number, number, number, number]} across, down, how near, and how big things are there */
    see(p) {
      const near = dot(p, to) - middle * sin(b), k = scale * FAR / (FAR - near);
      return [x + dot(p, right) * k, y - (dot(p, up) - middle * cos(b)) * k, near, k];
    },
    right,
    up,
    x,
    y,
    scale,
    middle: middle * sin(b),
    lift: middle * cos(b),
  };
}

/** Two colors mixed. @param {string} a @param {string} b @param {number} t */
export function blend(a, b, t) {
  const at = (/** @type {string} */ c, /** @type {number} */ i) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return "#" +
    [0, 1, 2].map((i) => Math.round(at(a, i) + (at(b, i) - at(a, i)) * t).toString(16).padStart(2, "0")).join("");
}
export const INK = "#1f2745";
/** @typedef {ReturnType<typeof camera>} Camera */

// ---- For the shapes ------------------------------------------------------------------------------------------------

/** Never under the floor. @param {V} p @param {number} r @returns {V} */
export const above = (p, r) => [p[0], max(p[1], r), p[2]];
export const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => {
  const t = min(1, max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** A curve through a table of places and values. @param {number[][]} table @param {number} x @param {number} [k] */
export function curve(table, x, k = 1) {
  let i = 0;
  while (i < table.length - 2 && table[i + 1][0] < x) i++;
  const p = table[i], q = table[i + 1], before = table[max(0, i - 1)], after = table[min(table.length - 1, i + 2)];
  const long = q[0] - p[0], t = min(1, max(0, (x - p[0]) / long)), a = t * t, b = a * t;
  const from = (q[k] - before[k]) / (q[0] - before[0]) * long, to = (after[k] - p[k]) / (after[0] - p[0]) * long;
  return (2 * b - 3 * a + 1) * p[k] + (b - 2 * a + t) * from + (3 * a - 2 * b) * q[k] + (b - a) * to;
}
